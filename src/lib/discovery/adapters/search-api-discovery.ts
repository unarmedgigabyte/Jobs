import {
  buildWatchlistAdapter,
  deduplicateWatchlistEntries,
  loadDynamicWatchlistEntries,
  parseAtsBoardUrl,
  persistDiscoveredWatchlistEntries,
  watchlistEntryKey,
  type DiscoveredWatchlistCandidate,
  type WatchlistSupabaseClient,
} from "../board-discovery";
import { ATS_MAX_CONCURRENCY, atsFetch, mapWithConcurrency } from "./ats-http";
import { clampLayer3QueryBudget } from "./mx-aggregators";
import type { FetchResult, JobAdapter, JobFilter, JobSourceKind, RawJob } from "../types";

export const BRAVE_SEARCH_ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
export const SERPER_SEARCH_ENDPOINT = "https://google.serper.dev/search";

const ATS_SITE_QUERIES = [
  'site:boards.greenhouse.io ("data" OR "engineer" OR "analyst") ("Mexico" OR "CDMX" OR "Remote")',
  'site:jobs.lever.co ("data" OR "engineer" OR "analyst") ("Mexico" OR "CDMX" OR "Remote")',
  'site:jobs.ashbyhq.com ("data" OR "engineer" OR "analyst") ("Mexico" OR "CDMX" OR "Remote")',
  'site:myworkdayjobs.com ("data" OR "engineer") ("Mexico" OR "CDMX")',
  'site:apply.workable.com ("data" OR "engineer") ("Mexico" OR "CDMX" OR "Remote")',
] as const;

const LINKEDIN_HIRING_EMAIL_QUERIES = [
  'site:linkedin.com/posts "hiring" ("data" OR "engineer" OR "analyst") ("Mexico" OR "CDMX" OR "Remote") "@"',
  'site:linkedin.com/posts "we\'re hiring" ("developer" OR "analytics" OR "python") ("Mexico" OR "LATAM") "@"',
] as const;

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const IGNORED_EMAIL_LOCAL_RE = /^(?:no-?reply|donotreply|mailer-daemon|postmaster|support|privacy|legal)$/i;
const IGNORED_EMAIL_DOMAINS = new Set([
  "linkedin.com",
  "example.com",
  "example.org",
  "test.com",
  "sentry.io",
  "wixpress.com",
  "schema.org",
]);

interface SearchHit {
  title: string;
  url: string;
  description: string;
}

export interface SearchApiDiscoveryConfig {
  env?: Record<string, string | undefined>;
  supabase?: WatchlistSupabaseClient;
  fetchImpl?: typeof fetch;
  maxQueriesPerRun?: number;
}

/**
 * Extracts the first valid public recruiter email from a search snippet/title,
 * filtering out automated no-reply addresses and platform domains.
 */
export function extractPublicRecruiterEmail(text: string): string | null {
  const matches = text.match(EMAIL_RE) ?? [];
  for (const raw of matches) {
    const email = raw.trim().replace(/[.,;:!?]+$/, "").toLowerCase();
    const atIdx = email.indexOf("@");
    if (atIdx <= 0) continue;
    const local = email.slice(0, atIdx);
    const domain = email.slice(atIdx + 1);
    if (IGNORED_EMAIL_LOCAL_RE.test(local)) continue;
    if (IGNORED_EMAIL_DOMAINS.has(domain)) continue;
    return email;
  }
  return null;
}

function humanizeDomainCompany(email: string): string {
  const domain = email.split("@")[1] ?? "";
  const root = domain.split(".")[0] ?? "";
  if (!root || ["gmail", "outlook", "hotmail", "yahoo", "proton", "icloud"].includes(root)) {
    return "Hiring Team";
  }
  return root.charAt(0).toUpperCase() + root.slice(1);
}

function inferCompanyFromPostTitle(title: string, email: string): string {
  const atMatch = title.match(/\bat\s+([A-Z0-9][A-Za-z0-9&.\- ]{1,40})/i);
  if (atMatch?.[1]) {
    return atMatch[1].replace(/\s+(?:in|mexico|cdmx|remote).*$/i, "").trim();
  }
  return humanizeDomainCompany(email);
}

function inferTitleFromPost(title: string, description: string): string {
  const cleaned = title
    .replace(/^(?:hiring|we(?:'re| are)\s+hiring)\s*:?\s*/i, "")
    .replace(/\s*\|\s*linkedin.*$/i, "")
    .trim();
  if (cleaned.length >= 4) return cleaned;
  const descMatch = description.match(/hiring\s+(?:an?\s+)?([A-Z][A-Za-z0-9/+\- ]{3,50})/i);
  return descMatch?.[1]?.trim() || "Open Role (LinkedIn Hiring Post)";
}

/**
 * Parses a public `site:linkedin.com/posts` search hit into an email-apply RawJob
 * when a valid public recruiter email is present.
 */
export function parseLinkedInHiringPostHit(hit: SearchHit): RawJob | null {
  if (!hit.url || !/linkedin\.com\/posts\//i.test(hit.url)) return null;
  const combined = `${hit.title} ${hit.description}`;
  const recruiterEmail = extractPublicRecruiterEmail(combined);
  if (!recruiterEmail) return null;

  const title = inferTitleFromPost(hit.title, hit.description);
  const company = inferCompanyFromPostTitle(hit.title, recruiterEmail);
  const location = /\b(?:cdmx|ciudad de mexico|mexico city)\b/i.test(combined)
    ? "Mexico City, Mexico"
    : /\b(?:monterrey|guadalajara|queretaro|mexico|latam)\b/i.test(combined)
      ? "Mexico"
      : "Remote (Mexico/LatAm)";

  return {
    id: hit.url,
    title,
    company,
    location,
    url: hit.url,
    departments: [],
    postedAt: null,
    content: hit.description || hit.title,
    source: "search-api:linkedin-posts",
    applyMethod: "email",
    recruiterEmail,
  };
}

/**
 * Optional Layer 3 Search-API discovery adapter (Brave Search API / Serper):
 * 1. Executes Google-style `site:` ATS board queries, hydrates matched roles via
 *    official ATS Adapters, and registers newly discovered slugs into `company_watchlist`.
 * 2. Executes `site:linkedin.com/posts` `"hiring"` email queries and ingests valid
 *    public recruiter email leads with `applyMethod = "email"`.
 */
export class SearchApiDiscoveryAdapter implements JobAdapter {
  readonly id = "search-api-discovery";
  readonly name = "Search API ATS & LinkedIn Email Discovery";
  readonly sector = "all";
  readonly country = "MX";
  readonly layer = 3 as const;
  readonly cadence = "quota" as const;
  readonly sourceKind: JobSourceKind = "mx_aggregator";

  private readonly env: Record<string, string | undefined>;
  private readonly supabase?: WatchlistSupabaseClient;
  private readonly fetchImpl?: typeof fetch;
  private readonly maxQueriesPerRun: number;

  constructor(config: SearchApiDiscoveryConfig = {}) {
    this.env = config.env ?? process.env;
    this.supabase = config.supabase;
    this.fetchImpl = config.fetchImpl;
    this.maxQueriesPerRun = clampLayer3QueryBudget(config.maxQueriesPerRun);
  }

  private env_(name: string): string {
    return (this.env[name] ?? "").trim();
  }

  get enabled(): boolean {
    return Boolean(this.env_("BRAVE_SEARCH_API_KEY") || this.env_("SERPER_API_KEY"));
  }

  private buildQueryPlan(budget: number): Array<{ kind: "ats" | "linkedin"; q: string }> {
    const plan: Array<{ kind: "ats" | "linkedin"; q: string }> = [];
    const maxBudget = Math.max(1, budget);
    let atsIdx = 0;
    let liIdx = 0;

    while (plan.length < maxBudget) {
      if (atsIdx < ATS_SITE_QUERIES.length) {
        plan.push({ kind: "ats", q: ATS_SITE_QUERIES[atsIdx++] });
      }
      if (plan.length < maxBudget && liIdx < LINKEDIN_HIRING_EMAIL_QUERIES.length) {
        plan.push({ kind: "linkedin", q: LINKEDIN_HIRING_EMAIL_QUERIES[liIdx++] });
      }
      if (atsIdx >= ATS_SITE_QUERIES.length && liIdx >= LINKEDIN_HIRING_EMAIL_QUERIES.length) {
        break;
      }
    }
    return plan;
  }

  private async runSearchQuery(
    query: string,
    fetchImpl?: typeof fetch
  ): Promise<SearchHit[]> {
    const braveKey = this.env_("BRAVE_SEARCH_API_KEY");
    if (braveKey) {
      const url = `${BRAVE_SEARCH_ENDPOINT}?q=${encodeURIComponent(query)}&count=20`;
      const res = await atsFetch(fetchImpl, url, {
        headers: {
          Accept: "application/json",
          "X-Subscription-Token": braveKey,
        },
      });
      if (!res.ok) {
        throw new Error(`Brave Search API HTTP ${res.status}`);
      }
      const payload = (await res.json()) as {
        web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
      };
      return (payload.web?.results ?? [])
        .filter((r) => Boolean(r.url))
        .map((r) => ({
          title: r.title ?? "",
          url: r.url ?? "",
          description: r.description ?? "",
        }));
    }

    const serperKey = this.env_("SERPER_API_KEY");
    if (serperKey) {
      const res = await atsFetch(fetchImpl, SERPER_SEARCH_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-API-KEY": serperKey,
        },
        body: JSON.stringify({ q: query, num: 20 }),
      });
      if (!res.ok) {
        throw new Error(`Serper API HTTP ${res.status}`);
      }
      const payload = (await res.json()) as {
        organic?: Array<{ title?: string; link?: string; snippet?: string }>;
      };
      return (payload.organic ?? [])
        .filter((r) => Boolean(r.link))
        .map((r) => ({
          title: r.title ?? "",
          url: r.link ?? "",
          description: r.snippet ?? "",
        }));
    }

    return [];
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    if (!this.enabled) {
      return { status: "ok", jobs: [] };
    }

    const fetchImpl = filter?.fetchImpl ?? this.fetchImpl;
    const budget = clampLayer3QueryBudget(filter?.maxQueries ?? this.maxQueriesPerRun);
    const plan = this.buildQueryPlan(budget);

    const atsCandidatesByKey = new Map<string, DiscoveredWatchlistCandidate>();
    const emailJobs: RawJob[] = [];

    try {
      for (const item of plan) {
        const hits = await this.runSearchQuery(item.q, fetchImpl);
        if (item.kind === "ats") {
          for (const hit of hits) {
            const parsed = parseAtsBoardUrl(hit.url);
            if (!parsed) continue;
            const key = watchlistEntryKey(parsed.adapter, parsed.slug);
            if (!atsCandidatesByKey.has(key)) {
              atsCandidatesByKey.set(key, {
                ...parsed,
                discoverySource: "search_api",
              });
            }
          }
        } else {
          for (const hit of hits) {
            const emailJob = parseLinkedInHiringPostHit(hit);
            if (emailJob) {
              emailJobs.push(emailJob);
            }
          }
        }
      }

      const discoveredAts = Array.from(atsCandidatesByKey.values());
      const existingRows = this.supabase
        ? await loadDynamicWatchlistEntries(this.supabase)
        : [];
      const newWatchlistEntries = deduplicateWatchlistEntries(discoveredAts, existingRows);

      if (this.supabase && newWatchlistEntries.length > 0) {
        await persistDiscoveredWatchlistEntries(this.supabase, newWatchlistEntries);
      }

      // Hydrate all matched ATS boards via official ATS Adapters
      const adapters = discoveredAts
        .map((entry) =>
          buildWatchlistAdapter({
            adapter: entry.adapter,
            slug: entry.slug,
            company: entry.company,
            params: entry.params,
            sector: entry.sector ?? "tech",
            country: entry.country ?? "MX",
          })
        )
        .filter((a): a is JobAdapter => a !== null);

      const hydratedJobs: RawJob[] = [];
      await mapWithConcurrency(adapters, ATS_MAX_CONCURRENCY, async (adapter) => {
        try {
          const res = await adapter.fetchJobs({ ...filter, fetchImpl });
          if (res.status === "ok") {
            hydratedJobs.push(...res.jobs);
          }
        } catch {
          // Individual ATS board errors should not fail the whole discovery run
        }
      });

      return {
        status: "ok",
        jobs: [...hydratedJobs, ...emailJobs],
      };
    } catch (err) {
      return {
        status: "error",
        message: err instanceof Error ? err.message : "Search API discovery failed",
      };
    }
  }
}

export function createSearchApiDiscoveryAdapter(
  config?: SearchApiDiscoveryConfig
): SearchApiDiscoveryAdapter {
  return new SearchApiDiscoveryAdapter(config);
}
