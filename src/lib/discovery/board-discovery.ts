import type {
  Json,
  TableInsert,
  TableRow,
  WatchlistAdapterType,
  WatchlistDiscoverySource,
} from "@/lib/db-types";
import { ATS_MAX_CONCURRENCY, atsFetch, mapWithConcurrency } from "./adapters/ats-http";
import { createAshbyAdapter } from "./adapters/ashby";
import { createGreenhouseAdapter } from "./adapters/greenhouse";
import { createLeverAdapter } from "./adapters/lever";
import { DEFAULT_OPEN_JOBS_BASE_URL, type OpenJobsManifest } from "./adapters/open-jobs";
import { createSmartRecruitersAdapter } from "./adapters/smartrecruiters";
import { createWorkableAdapter } from "./adapters/workable";
import { createWorkdayAdapter } from "./adapters/workday";
import { COMPANY_WATCHLIST } from "./company-watchlist";
import type { FetchResult, JobAdapter, JobFilter, RawJob } from "./types";

export interface ParsedAtsBoard {
  adapter: WatchlistAdapterType;
  slug: string;
  company: string;
  params: Record<string, string>;
}

export interface DiscoveredWatchlistCandidate extends ParsedAtsBoard {
  domain?: string | null;
  sector?: string;
  country?: string;
  discoverySource: WatchlistDiscoverySource;
}

export interface WatchlistSupabaseClient {
  from(table: "company_watchlist"): {
    select(columns?: string): {
      eq(
        column: "active",
        value: boolean
      ): PromiseLike<{
        data: TableRow<"company_watchlist">[] | null;
        error: { message: string } | null;
      }>;
    };
    upsert(
      values: TableInsert<"company_watchlist">[],
      options?: { onConflict?: string; ignoreDuplicates?: boolean }
    ): {
      select(columns?: string): PromiseLike<{
        data: TableRow<"company_watchlist">[] | null;
        error: { message: string } | null;
      }>;
    };
  };
}

const RESERVED_BOARD_SLUGS = new Set([
  "embed",
  "api",
  "assets",
  "static",
  "login",
  "signin",
  "signup",
  "privacy",
  "terms",
  "robots.txt",
  "sitemap.xml",
]);

export function humanizeBoardSlug(slug: string): string {
  const cleaned = slug
    .trim()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ");
  if (!cleaned) return "Unknown Company";
  return cleaned.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function isValidSlugSegment(segment: string | undefined): segment is string {
  if (!segment) return false;
  const lower = segment.toLowerCase();
  if (RESERVED_BOARD_SLUGS.has(lower)) return false;
  return /^[a-z0-9][a-z0-9._-]{0,120}$/i.test(segment);
}

/**
 * Parses a public ATS job or board URL into its canonical vendor adapter,
 * deduplication slug, and adapter parameters. Returns `null` for non-ATS URLs.
 */
export function parseAtsBoardUrl(rawUrl: string): ParsedAtsBoard | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const segments = url.pathname.split("/").filter(Boolean);

  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
    const slug = segments[0];
    if (!isValidSlugSegment(slug)) return null;
    const canonicalSlug = slug.toLowerCase();
    return {
      adapter: "greenhouse",
      slug: canonicalSlug,
      company: humanizeBoardSlug(canonicalSlug),
      params: { slug: canonicalSlug },
    };
  }

  if (host === "jobs.lever.co") {
    const site = segments[0];
    if (!isValidSlugSegment(site)) return null;
    const canonicalSite = site.toLowerCase();
    return {
      adapter: "lever",
      slug: canonicalSite,
      company: humanizeBoardSlug(canonicalSite),
      params: { site: canonicalSite },
    };
  }

  if (host === "jobs.ashbyhq.com") {
    const board = segments[0];
    if (!isValidSlugSegment(board)) return null;
    const canonicalBoard = board.toLowerCase();
    return {
      adapter: "ashby",
      slug: canonicalBoard,
      company: humanizeBoardSlug(canonicalBoard),
      params: { board: canonicalBoard },
    };
  }

  if (host === "apply.workable.com") {
    const account = segments[0];
    if (!isValidSlugSegment(account)) return null;
    const canonicalAccount = account.toLowerCase();
    return {
      adapter: "workable",
      slug: canonicalAccount,
      company: humanizeBoardSlug(canonicalAccount),
      params: { account: canonicalAccount },
    };
  }

  if (host === "jobs.smartrecruiters.com") {
    const companyId = segments[0];
    if (!isValidSlugSegment(companyId)) return null;
    return {
      adapter: "smartrecruiters",
      slug: companyId.toLowerCase(),
      company: humanizeBoardSlug(companyId),
      params: { companyId },
    };
  }

  const workdayMatch = host.match(/^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/i);
  if (workdayMatch) {
    const tenant = workdayMatch[1].toLowerCase();
    const dataCenter = workdayMatch[2].toLowerCase();
    // Workday URLs may include a locale prefix like /en-US/SiteName/job/...
    const first = segments[0];
    const hasLocale = Boolean(first && /^[a-z]{2}(?:-[a-z]{2})?$/i.test(first));
    const site = hasLocale ? segments[1] : first;
    if (!isValidSlugSegment(site)) return null;
    return {
      adapter: "workday",
      slug: `${tenant}:${site.toLowerCase()}:${dataCenter}`,
      company: humanizeBoardSlug(tenant),
      params: { tenant, site, dataCenter },
    };
  }

  return null;
}

function staticWatchlistSlug(entry: (typeof COMPANY_WATCHLIST)[number]): string | null {
  switch (entry.adapter) {
    case "greenhouse":
      return entry.params.slug?.toLowerCase() ?? null;
    case "lever":
      return entry.params.site?.toLowerCase() ?? null;
    case "ashby":
      return entry.params.board?.toLowerCase() ?? null;
    case "workable":
      return entry.params.account?.toLowerCase() ?? null;
    case "smartrecruiters":
      return entry.params.companyId?.toLowerCase() ?? null;
    case "workday": {
      const tenant = entry.params.tenant?.toLowerCase();
      const site = entry.params.site?.toLowerCase();
      const dc = entry.params.dataCenter?.toLowerCase();
      return tenant && site && dc ? `${tenant}:${site}:${dc}` : null;
    }
    default:
      return null;
  }
}

export function watchlistEntryKey(adapter: string, slug: string): string {
  return `${adapter.toLowerCase()}:${slug.toLowerCase()}`;
}

/**
 * Deduplicates discovered ATS board candidates against the static Company Watchlist,
 * existing DB-persisted watchlist rows, and earlier candidates in the same batch.
 */
export function deduplicateWatchlistEntries(
  candidates: readonly DiscoveredWatchlistCandidate[],
  existingRows: readonly Pick<TableRow<"company_watchlist">, "adapter" | "slug">[] = []
): DiscoveredWatchlistCandidate[] {
  const seen = new Set<string>();

  for (const entry of COMPANY_WATCHLIST) {
    const slug = staticWatchlistSlug(entry);
    if (slug) {
      seen.add(watchlistEntryKey(entry.adapter, slug));
    }
  }

  for (const row of existingRows) {
    seen.add(watchlistEntryKey(row.adapter, row.slug));
  }

  const unique: DiscoveredWatchlistCandidate[] = [];
  for (const candidate of candidates) {
    const key = watchlistEntryKey(candidate.adapter, candidate.slug);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(candidate);
  }

  return unique;
}

/**
 * Persists newly discovered ATS board slugs into `company_watchlist`, ignoring
 * duplicates on `(adapter, slug)`.
 */
export async function persistDiscoveredWatchlistEntries(
  supabase: WatchlistSupabaseClient,
  candidates: readonly DiscoveredWatchlistCandidate[]
): Promise<TableRow<"company_watchlist">[]> {
  if (candidates.length === 0) return [];

  const rows: TableInsert<"company_watchlist">[] = candidates.map((c) => ({
    company: c.company,
    adapter: c.adapter,
    slug: c.slug.toLowerCase(),
    params: c.params as Json,
    domain: c.domain ?? null,
    sector: c.sector ?? "tech",
    country: c.country ?? "Global",
    discovery_source: c.discoverySource,
    verified: false,
    active: true,
  }));

  const { data, error } = await supabase
    .from("company_watchlist")
    .upsert(rows, { onConflict: "adapter,slug", ignoreDuplicates: true })
    .select("*");

  if (error) {
    throw new Error(`Failed persisting company_watchlist: ${error.message}`);
  }
  return data ?? [];
}

/**
 * Loads all active dynamic Company Watchlist rows from Supabase.
 */
export async function loadDynamicWatchlistEntries(
  supabase: WatchlistSupabaseClient
): Promise<TableRow<"company_watchlist">[]> {
  const { data, error } = await supabase
    .from("company_watchlist")
    .select("*")
    .eq("active", true);

  if (error) {
    throw new Error(`Failed loading company_watchlist: ${error.message}`);
  }
  return data ?? [];
}

function readStringParam(params: Json, key: string): string {
  if (params && typeof params === "object" && !Array.isArray(params)) {
    const val = (params as Record<string, unknown>)[key];
    return typeof val === "string" ? val : "";
  }
  return "";
}

/**
 * Instantiates the official Layer 4 ATS Adapter for a Company Watchlist row.
 */
export function buildWatchlistAdapter(
  entry: Pick<TableRow<"company_watchlist">, "adapter" | "slug" | "company" | "params" | "sector" | "country">
): JobAdapter | null {
  const base = {
    id: `watchlist-dyn-${entry.adapter}-${entry.slug}`,
    name: entry.company,
    sector: entry.sector || "tech",
    country: entry.country || "Global",
  };

  switch (entry.adapter) {
    case "greenhouse":
      return createGreenhouseAdapter({
        ...base,
        slug: readStringParam(entry.params, "slug") || entry.slug,
      });
    case "lever":
      return createLeverAdapter({
        ...base,
        site: readStringParam(entry.params, "site") || entry.slug,
      });
    case "ashby":
      return createAshbyAdapter({
        ...base,
        board: readStringParam(entry.params, "board") || entry.slug,
      });
    case "workable":
      return createWorkableAdapter({
        ...base,
        account: readStringParam(entry.params, "account") || entry.slug,
      });
    case "smartrecruiters":
      return createSmartRecruitersAdapter({
        ...base,
        companyId: readStringParam(entry.params, "companyId") || entry.slug,
      });
    case "workday": {
      const tenant = readStringParam(entry.params, "tenant");
      const site = readStringParam(entry.params, "site");
      const dataCenter = readStringParam(entry.params, "dataCenter") || "wd5";
      if (!tenant || !site) return null;
      return createWorkdayAdapter({
        ...base,
        tenant,
        site,
        dataCenter,
      });
    }
    default:
      return null;
  }
}

export const DEFAULT_COMMON_CRAWL_CDX_URL =
  "https://index.commoncrawl.org/CC-MAIN-2024-51-index";

export const COMMON_CRAWL_ATS_PATTERNS = [
  "boards.greenhouse.io/*",
  "jobs.lever.co/*",
  "jobs.ashbyhq.com/*",
  "*.myworkdayjobs.com/*",
  "jobs.smartrecruiters.com/*",
  "apply.workable.com/*",
] as const;

export const DEFAULT_GITHUB_ATS_DIRECTORY_URLS: readonly string[] = [
  "https://raw.githubusercontent.com/elliottdehn/open-jobs/main/boards.txt",
];

const URL_EXTRACT_RE = /https?:\/\/[^\s"'<>)\]]+/gi;

function extractCandidatesFromText(
  text: string,
  discoverySource: WatchlistDiscoverySource
): DiscoveredWatchlistCandidate[] {
  const candidates: DiscoveredWatchlistCandidate[] = [];
  const seen = new Set<string>();
  const matches = text.match(URL_EXTRACT_RE) ?? [];
  for (const rawUrl of matches) {
    const parsed = parseAtsBoardUrl(rawUrl);
    if (!parsed) continue;
    const key = watchlistEntryKey(parsed.adapter, parsed.slug);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ ...parsed, discoverySource });
  }
  return candidates;
}

/**
 * Queries Common Crawl CDX API for public ATS board URLs across Greenhouse,
 * Lever, Ashby, Workday, SmartRecruiters, and Workable.
 */
export async function discoverSlugsFromCommonCrawl(options: {
  fetchImpl?: typeof fetch;
  cdxBaseUrl?: string;
  limitPerPattern?: number;
} = {}): Promise<DiscoveredWatchlistCandidate[]> {
  const cdxBase = (options.cdxBaseUrl ?? DEFAULT_COMMON_CRAWL_CDX_URL).replace(/\/+$/, "");
  const limit = options.limitPerPattern ?? 200;

  const perPattern = await mapWithConcurrency(
    COMMON_CRAWL_ATS_PATTERNS,
    ATS_MAX_CONCURRENCY,
    async (pattern) => {
      const url = `${cdxBase}?url=${encodeURIComponent(pattern)}&output=json&fl=url&limit=${limit}`;
      try {
        const res = await atsFetch(options.fetchImpl, url, {
          headers: { accept: "application/x-ndjson, application/json, text/plain" },
        });
        if (!res.ok) return [] as DiscoveredWatchlistCandidate[];
        const body = await res.text();
        const found: DiscoveredWatchlistCandidate[] = [];
        for (const line of body.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsedLine = JSON.parse(trimmed) as { url?: string };
            if (!parsedLine.url) continue;
            const parsed = parseAtsBoardUrl(parsedLine.url);
            if (parsed) {
              found.push({ ...parsed, discoverySource: "common_crawl" });
            }
          } catch {
            // Skip malformed CDX line
          }
        }
        return found;
      } catch {
        return [] as DiscoveredWatchlistCandidate[];
      }
    }
  );

  return perPattern.flat();
}

/**
 * Extracts ATS board slugs from the public `open-jobs` changes feed.
 */
export async function discoverSlugsFromOpenJobs(options: {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  maxPages?: number;
} = {}): Promise<DiscoveredWatchlistCandidate[]> {
  const baseUrl = (options.baseUrl ?? DEFAULT_OPEN_JOBS_BASE_URL).replace(/\/+$/, "");
  const maxPages = options.maxPages ?? 5;
  const candidates: DiscoveredWatchlistCandidate[] = [];

  try {
    const latestRes = await atsFetch(
      options.fetchImpl,
      `${baseUrl}/data/changes/latest.json`,
      { headers: { accept: "application/json" } }
    );
    if (!latestRes.ok) return [];
    let manifest = (await latestRes.json()) as OpenJobsManifest;
    if (!manifest?.generation) return [];

    if (!Array.isArray(manifest.pages)) {
      const mRes = await atsFetch(
        options.fetchImpl,
        `${baseUrl}/data/changes/${encodeURIComponent(manifest.generation)}/manifest.json`,
        { headers: { accept: "application/json" } }
      );
      if (!mRes.ok) return [];
      manifest = (await mRes.json()) as OpenJobsManifest;
    }

    const pages = (manifest.pages ?? []).slice(0, maxPages);
    const pageCandidates = await mapWithConcurrency(
      pages,
      ATS_MAX_CONCURRENCY,
      async (page) => {
        if (!page?.file) return [] as DiscoveredWatchlistCandidate[];
        try {
          const pageUrl = `${baseUrl}/data/changes/${encodeURIComponent(manifest.generation)}/${encodeURIComponent(page.file)}`;
          const res = await atsFetch(options.fetchImpl, pageUrl, {
            headers: { accept: "application/x-ndjson, text/plain" },
          });
          if (!res.ok) return [] as DiscoveredWatchlistCandidate[];
          const text = await res.text();
          const out: DiscoveredWatchlistCandidate[] = [];
          for (const line of text.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const row = JSON.parse(trimmed) as {
                op?: string;
                job?: { url?: string; ats?: string; slug?: string };
              };
              if (row.op !== "upsert" || !row.job?.url) continue;
              const parsed = parseAtsBoardUrl(row.job.url);
              if (parsed) {
                out.push({ ...parsed, discoverySource: "open_jobs" });
              }
            } catch {
              // Skip invalid NDJSON line
            }
          }
          return out;
        } catch {
          return [] as DiscoveredWatchlistCandidate[];
        }
      }
    );
    candidates.push(...pageCandidates.flat());
  } catch {
    return [];
  }

  return candidates;
}

/**
 * Harvests ATS board URLs from public GitHub ATS directory lists.
 */
export async function discoverSlugsFromGitHubDirectories(options: {
  fetchImpl?: typeof fetch;
  urls?: readonly string[];
} = {}): Promise<DiscoveredWatchlistCandidate[]> {
  const urls = options.urls ?? DEFAULT_GITHUB_ATS_DIRECTORY_URLS;
  const results = await mapWithConcurrency(
    urls,
    ATS_MAX_CONCURRENCY,
    async (url) => {
      try {
        const res = await atsFetch(options.fetchImpl, url, {
          headers: { accept: "text/plain, application/json, */*" },
        });
        if (!res.ok) return [] as DiscoveredWatchlistCandidate[];
        const text = await res.text();
        return extractCandidatesFromText(text, "github_directory");
      } catch {
        return [] as DiscoveredWatchlistCandidate[];
      }
    }
  );
  return results.flat();
}

export interface ZeroCostBoardDiscoveryOptions {
  fetchImpl?: typeof fetch;
  supabase?: WatchlistSupabaseClient;
  cdxBaseUrl?: string;
  openJobsBaseUrl?: string;
  githubDirectoryUrls?: readonly string[];
  maxPollEntries?: number;
  filter?: JobFilter;
}

export interface ZeroCostBoardDiscoveryResult {
  discoveredCount: number;
  newEntries: DiscoveredWatchlistCandidate[];
  polledCount: number;
  jobs: RawJob[];
  errors: Array<{ adapterId: string; message: string }>;
}

/**
 * Scheduled $0 ATS board discovery stage:
 * 1. Harvests board slugs from Common Crawl CDX, open-jobs, and GitHub ATS directories.
 * 2. Deduplicates against static Company Watchlist and DB-persisted watchlist entries.
 * 3. Persists newly discovered employers into `company_watchlist` (when supabase is provided).
 * 4. Polls dynamic watchlist employers via official ATS Adapters with bounded concurrency.
 */
export async function runZeroCostBoardDiscovery(
  options: ZeroCostBoardDiscoveryOptions = {}
): Promise<ZeroCostBoardDiscoveryResult> {
  const existingRows = options.supabase
    ? await loadDynamicWatchlistEntries(options.supabase)
    : [];

  const cdxCandidates = await discoverSlugsFromCommonCrawl({
    fetchImpl: options.fetchImpl,
    cdxBaseUrl: options.cdxBaseUrl,
  });
  const openJobsCandidates = await discoverSlugsFromOpenJobs({
    fetchImpl: options.fetchImpl,
    baseUrl: options.openJobsBaseUrl,
  });
  const githubCandidates = await discoverSlugsFromGitHubDirectories({
    fetchImpl: options.fetchImpl,
    urls: options.githubDirectoryUrls,
  });

  const allCandidates = [...cdxCandidates, ...openJobsCandidates, ...githubCandidates];
  const newEntries = deduplicateWatchlistEntries(allCandidates, existingRows);

  let persistedRows: TableRow<"company_watchlist">[] = [];
  if (options.supabase && newEntries.length > 0) {
    persistedRows = await persistDiscoveredWatchlistEntries(options.supabase, newEntries);
  }

  const toPoll: Array<
    Pick<
      TableRow<"company_watchlist">,
      "adapter" | "slug" | "company" | "params" | "sector" | "country"
    >
  > = options.supabase
    ? [...existingRows, ...persistedRows]
    : newEntries.map((entry) => ({
        adapter: entry.adapter,
        slug: entry.slug,
        company: entry.company,
        params: entry.params as Json,
        sector: entry.sector ?? "tech",
        country: entry.country ?? "Global",
      }));

  const maxPoll = options.maxPollEntries ?? 250;
  const boundedPoll = toPoll.slice(0, maxPoll);
  const adapters = boundedPoll
    .map((entry) => buildWatchlistAdapter(entry))
    .filter((a): a is JobAdapter => a !== null);

  const jobs: RawJob[] = [];
  const errors: Array<{ adapterId: string; message: string }> = [];

  await mapWithConcurrency(adapters, ATS_MAX_CONCURRENCY, async (adapter) => {
    try {
      const res: FetchResult = await adapter.fetchJobs({
        ...options.filter,
        fetchImpl: options.fetchImpl ?? options.filter?.fetchImpl,
      });
      if (res.status === "ok") {
        jobs.push(...res.jobs);
      } else if (res.status === "error") {
        errors.push({ adapterId: adapter.id, message: res.message });
      }
    } catch (err) {
      errors.push({
        adapterId: adapter.id,
        message: err instanceof Error ? err.message : "Unknown ATS adapter error",
      });
    }
  });

  return {
    discoveredCount: allCandidates.length,
    newEntries,
    polledCount: adapters.length,
    jobs,
    errors,
  };
}

/**
 * JobAdapter wrapper for the scheduled $0 ATS board discovery stage.
 */
export class ZeroCostBoardDiscoveryAdapter implements JobAdapter {
  readonly id = "zero-cost-board-discovery";
  readonly name = "$0 ATS Board Discovery";
  readonly sector = "all";
  readonly country = "Global";
  readonly layer = 4 as const;
  readonly cadence = "direct" as const;
  readonly sourceKind = "direct_ats" as const;
  readonly enabled = true;

  constructor(private readonly config: Omit<ZeroCostBoardDiscoveryOptions, "filter"> = {}) {}

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    const res = await runZeroCostBoardDiscovery({
      ...this.config,
      fetchImpl: filter?.fetchImpl ?? this.config.fetchImpl,
      filter,
    });
    return {
      status: "ok",
      jobs: res.jobs,
    };
  }
}
