import type { WorkplaceType } from "@/lib/db-types";
import { classifyJobSectorAndHub } from "@/lib/sectors";
import { computeFreshnessVerdict } from "../freshness";
import { isMexicoOrLatamEligible } from "../location";
import { GLOBAL_MIDDLEMAN_REMOTE_PREFIX } from "../source-classification";
import type {
  FetchResult,
  IngestCadence,
  IngestLayer,
  JobAdapter,
  JobFilter,
  JobSourceKind,
  RawJob,
} from "../types";
import { canonicalizeSourceUrl } from "../url";
import { ATS_FETCH_TIMEOUT_MS, ATS_MAX_CONCURRENCY, atsFetch, mapWithConcurrency } from "./ats-http";

export const FEED_TIMEOUT_MS = ATS_FETCH_TIMEOUT_MS;
export const FEED_USER_AGENT = "FlowFRU-Ingest/1.0 (+https://flowfru.app)";

/** A source-specific job before shared geo filtering and Sector/Hub classification. */
export interface FeedCandidate {
  id: string;
  title: string;
  company: string;
  location: string | null;
  url: string;
  postedAt: string | null;
  /** Optional upstream first-seen timestamp (used when postedAt is null/unlisted). */
  firstSeenAt?: string | null;
  content: string | null;
  employmentType?: string | null;
  /** Optional upstream skill list (e.g. from freehire.me). */
  requiredSkills?: string[];
  /** Remote-board candidates are remote by definition; location only narrows eligibility. */
  workplaceType?: WorkplaceType;
  /** Used when the upstream query was already scoped to Mexico and gives no location. */
  fallbackLocation?: string;
}

export interface FeedRequest {
  url: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: unknown;
  /** Response body format; defaults to JSON. */
  format?: "json" | "text";
  parse: (payload: unknown) => FeedCandidate[];
}

export interface FeedAdapterConfig {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  enabledSectorsOnly?: boolean;
  now?: () => Date;
}

export function toIsoDate(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const date =
    typeof value === "number"
      ? new Date(value < 1e12 ? value * 1000 : value)
      : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

async function fetchFeedRequest(
  fetchImpl: typeof fetch,
  request: FeedRequest,
  timeoutMs: number
): Promise<Response> {
  const hasBody = request.body !== undefined;
  return atsFetch(
    fetchImpl,
    request.url,
    {
      method: request.method ?? "GET",
      headers: {
        "User-Agent": FEED_USER_AGENT,
        Accept:
          request.format === "text"
            ? "application/rss+xml, application/xml, text/xml, */*"
            : "application/json",
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
        ...request.headers,
      },
      body: hasBody ? JSON.stringify(request.body) : undefined,
    },
    timeoutMs
  );
}

/**
 * Shared behavior for Layer 2 and Layer 3 Ingest Pipeline adapters: 15s timeout per
 * request, per-request error isolation, Mexico/LatAm eligibility, and Sector/Hub
 * classification. Subclasses only describe their requests and payload mapping.
 */
export abstract class FeedAdapter implements JobAdapter {
  abstract readonly id: string;
  abstract readonly name: string;
  abstract readonly layer: IngestLayer;
  readonly cadence?: IngestCadence;
  readonly sourceKind?: JobSourceKind;
  readonly sector = "all";
  readonly country = "MX";

  protected readonly timeoutMs: number;
  protected readonly fetchImpl?: typeof fetch;
  protected readonly enabledSectorsOnly: boolean;
  protected readonly nowFn: () => Date;

  constructor(config: FeedAdapterConfig = {}) {
    this.timeoutMs = config.timeoutMs ?? FEED_TIMEOUT_MS;
    this.fetchImpl = config.fetchImpl;
    this.enabledSectorsOnly = config.enabledSectorsOnly ?? true;
    this.nowFn = config.now ?? (() => new Date());
  }

  get enabled(): boolean {
    return true;
  }

  protected abstract requests(filter: JobFilter): FeedRequest[];

  protected async enrichJobs(
    jobs: RawJob[],
    _filter: JobFilter | undefined,
    _fetchImpl: typeof fetch
  ): Promise<RawJob[]> {
    return jobs;
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    if (!this.enabled) return { status: "ok", jobs: [] };

    const fetchImpl = filter?.fetchImpl ?? this.fetchImpl ?? globalThis.fetch;
    const now = filter?.now ?? this.nowFn();
    const requests = this.requests(filter ?? {});

    const settled = await mapWithConcurrency(
      requests,
      ATS_MAX_CONCURRENCY,
      async (
        request
      ): Promise<
        { status: "fulfilled"; value: FeedCandidate[] } | { status: "rejected"; reason: unknown }
      > => {
        try {
          const res = await fetchFeedRequest(fetchImpl, request, this.timeoutMs);
          if (!res.ok) throw new Error(`${this.id} HTTP ${res.status}`);
          const payload = request.format === "text" ? await res.text() : await res.json();
          return { status: "fulfilled", value: request.parse(payload) };
        } catch (reason) {
          return { status: "rejected", reason };
        }
      }
    );

    const candidates: FeedCandidate[] = [];
    const failures: string[] = [];
    for (const result of settled) {
      if (result.status === "fulfilled") candidates.push(...result.value);
      else failures.push((result.reason as Error)?.message || `${this.id} request failed`);
    }

    const baseJobs = this.toRawJobs(candidates, filter, now);
    const jobs = await this.enrichJobs(baseJobs, filter, fetchImpl);
    if (jobs.length === 0 && failures.length > 0) {
      return { status: "error", message: failures.join("; ") };
    }
    return { status: "ok", jobs };
  }

  private toRawJobs(candidates: FeedCandidate[], filter: JobFilter | undefined, now: Date): RawJob[] {
    const requestedSector =
      filter?.sector && filter.sector.trim().toLowerCase() !== "all"
        ? filter.sector.trim().toLowerCase()
        : null;
    const maxJobs =
      typeof filter?.limit === "number" && filter.limit > 0 ? filter.limit : Number.POSITIVE_INFINITY;

    const jobs: RawJob[] = [];
    const seen = new Set<string>();

    for (const c of candidates) {
      if (jobs.length >= maxJobs) break;
      const title = c.title.trim();
      const url = c.url.trim();
      if (!title || !url) continue;

      const canonical = canonicalizeSourceUrl(url) ?? url;
      if (seen.has(canonical)) continue;

      const location = (c.location ?? "").trim() || c.fallbackLocation || "";
      const content = c.content ?? "";
      const geo = isMexicoOrLatamEligible({
        location,
        title,
        description: content,
        workplaceType: c.workplaceType,
      });
      if (!geo.eligible) continue;

      const { sector } = classifyJobSectorAndHub(
        { title, description: content, location, workplaceType: geo.workplaceType },
        { enabledOnly: this.enabledSectorsOnly }
      );
      if (!sector) continue;
      if (requestedSector && sector !== requestedSector) continue;

      seen.add(canonical);
      const sourceTag =
        this.sourceKind === "global_remote_board"
          ? `${GLOBAL_MIDDLEMAN_REMOTE_PREFIX}${this.id}`
          : this.id;
      const effectiveFirstSeen = c.firstSeenAt ?? c.postedAt;
      jobs.push({
        id: c.id,
        externalKey: `${this.id}:${c.id}`,
        source: sourceTag,
        title,
        company: c.company.trim() || "Unknown Company",
        location,
        url,
        departments: [],
        postedAt: c.postedAt,
        firstSeenAt: effectiveFirstSeen,
        content,
        employmentType: c.employmentType ?? null,
        requiredSkills: c.requiredSkills,
        sector,
        country: geo.countryCode,
        workplaceType: geo.workplaceType,
        freshnessVerdict: computeFreshnessVerdict({
          firstSeenAt: effectiveFirstSeen,
          lastSeenAt: now,
          postedAt: c.postedAt,
          now,
        }),
      });
    }
    return jobs;
  }
}
