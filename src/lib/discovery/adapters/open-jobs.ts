import type { FetchResult, JobAdapter, JobFilter, RawJob } from "../types";
import { classifyJobSectorAndHub } from "@/lib/sectors";
import { canonicalizeSourceUrl } from "../url";
import { computeFreshnessVerdict } from "../freshness";
import { isMexicoOrLatamEligible } from "../location";

export const DEFAULT_OPEN_JOBS_BASE_URL = "https://backend.dehnbostele.workers.dev";
export const DEFAULT_OPEN_JOBS_TIMEOUT_MS = 15_000;
export const DEFAULT_OPEN_JOBS_MAX_PAGES = 50;
export const DEFAULT_OPEN_JOBS_USER_AGENT = "FlowFRU-Ingest/1.0 (+https://flowfru.app)";

export interface OpenJobsManifestPage {
  file: string;
  rows?: number;
  bytes?: number;
  sha256?: string;
}

export interface OpenJobsManifest {
  version?: number;
  scope?: string;
  kind?: "bootstrap" | "delta";
  cursor?: string;
  previous?: string | null;
  generation: string;
  snapshot_at?: number;
  counts?: { upsert?: number; remove?: number };
  pages?: OpenJobsManifestPage[];
}

interface OpenJobsUpsertRow {
  op: "upsert";
  key?: string;
  job?: {
    ats?: string;
    slug?: string;
    id?: string | number;
    title?: string;
    company?: string | null;
    location?: string | null;
    url?: string;
    content?: string | null;
    embed_status?: string;
    published_at?: string | null;
    first_seen_at?: string | null;
  };
}

interface OpenJobsRemoveRow {
  op: "remove";
  key?: string;
  removal?: "closed" | "left_dataset" | "unknown";
  removed_at_crawler?: string | null;
  url?: string | null;
}

type OpenJobsChangeRow = OpenJobsUpsertRow | OpenJobsRemoveRow;

export interface OpenJobsAdapterConfig {
  id?: string;
  name?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxPages?: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  enabledSectorsOnly?: boolean;
  now?: () => Date;
}

function humanizeSlug(slug?: string | null): string {
  if (!slug) return "Unknown Company";
  const cleaned = slug
    .trim()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ");
  if (!cleaned) return "Unknown Company";
  return cleaned.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function createTimeoutController(timeoutMs: number): {
  signal: AbortSignal;
  clear: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError"));
  }, timeoutMs);
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer),
  };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number,
  userAgent: string,
  accept: string
): Promise<Response> {
  const { signal, clear } = createTimeoutController(timeoutMs);
  try {
    return await fetchImpl(url, {
      method: "GET",
      headers: {
        "User-Agent": userAgent,
        Accept: accept,
      },
      signal,
    });
  } finally {
    clear();
  }
}

/**
 * Layer 1 Ingest Pipeline adapter consuming the public `open-jobs` paged NDJSON
 * daily changes feed (`/data/changes/latest.json` -> `/data/changes/<generation>/<page>.ndjson`).
 * Filters to Mexico locations and Mexico/LatAm/Worldwide remote roles in active sectors,
 * computes Freshness Verdicts, and collects upstream removals.
 */
export class OpenJobsAdapter implements JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector = "all";
  readonly country = "MX";
  readonly layer = 1 as const;
  readonly enabled = true;

  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxPages: number;
  private readonly userAgent: string;
  private readonly fetchImpl?: typeof fetch;
  private readonly enabledSectorsOnly: boolean;
  private readonly nowFn: () => Date;

  constructor(config: OpenJobsAdapterConfig = {}) {
    this.id = config.id ?? "open-jobs";
    this.name = config.name ?? "open-jobs Daily Changes Feed";
    this.baseUrl = (config.baseUrl ?? DEFAULT_OPEN_JOBS_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = config.timeoutMs ?? DEFAULT_OPEN_JOBS_TIMEOUT_MS;
    this.maxPages = config.maxPages ?? DEFAULT_OPEN_JOBS_MAX_PAGES;
    this.userAgent = config.userAgent ?? DEFAULT_OPEN_JOBS_USER_AGENT;
    this.fetchImpl = config.fetchImpl;
    this.enabledSectorsOnly = config.enabledSectorsOnly ?? true;
    this.nowFn = config.now ?? (() => new Date());
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    const fetchImpl = filter?.fetchImpl ?? this.fetchImpl ?? globalThis.fetch;
    const now = filter?.now ?? this.nowFn();

    try {
      const latestUrl = `${this.baseUrl}/data/changes/latest.json`;
      const latestRes = await fetchWithTimeout(
        fetchImpl,
        latestUrl,
        this.timeoutMs,
        this.userAgent,
        "application/json"
      );

      if (!latestRes.ok) {
        return {
          status: "error",
          message: `open-jobs latest.json HTTP ${latestRes.status}`,
        };
      }

      let manifest = (await latestRes.json()) as OpenJobsManifest;
      if (!manifest?.generation) {
        return {
          status: "error",
          message: "open-jobs latest.json missing generation identifier",
        };
      }

      if (!Array.isArray(manifest.pages)) {
        const manifestUrl = `${this.baseUrl}/data/changes/${encodeURIComponent(manifest.generation)}/manifest.json`;
        const manifestRes = await fetchWithTimeout(
          fetchImpl,
          manifestUrl,
          this.timeoutMs,
          this.userAgent,
          "application/json"
        );
        if (!manifestRes.ok) {
          return {
            status: "error",
            message: `open-jobs manifest.json HTTP ${manifestRes.status}`,
          };
        }
        manifest = (await manifestRes.json()) as OpenJobsManifest;
      }

      const pages = Array.isArray(manifest.pages)
        ? manifest.pages.slice(0, this.maxPages)
        : [];

      const jobs: RawJob[] = [];
      const removedIds: string[] = [];
      const removedUrls: string[] = [];
      const seenRemovedIds = new Set<string>();
      const seenRemovedUrls = new Set<string>();

      const requestedSector =
        filter?.sector && filter.sector.trim().toLowerCase() !== "all"
          ? filter.sector.trim().toLowerCase()
          : null;
      const maxJobs =
        typeof filter?.limit === "number" && filter.limit > 0
          ? filter.limit
          : Number.POSITIVE_INFINITY;

      for (const page of pages) {
        if (!page?.file) continue;
        const pageUrl = `${this.baseUrl}/data/changes/${encodeURIComponent(manifest.generation)}/${encodeURIComponent(page.file)}`;
        const pageRes = await fetchWithTimeout(
          fetchImpl,
          pageUrl,
          this.timeoutMs,
          this.userAgent,
          "application/x-ndjson, text/plain, */*"
        );
        if (!pageRes.ok) {
          return {
            status: "error",
            message: `open-jobs page ${page.file} HTTP ${pageRes.status}`,
          };
        }

        const bodyText = await pageRes.text();
        const lines = bodyText.split(/\r?\n/);

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;

          let record: OpenJobsChangeRow;
          try {
            record = JSON.parse(line) as OpenJobsChangeRow;
          } catch {
            continue;
          }

          if (record.op === "remove") {
            if (record.key) {
              const externalId = `open-jobs:${record.key}`;
              if (!seenRemovedIds.has(externalId)) {
                seenRemovedIds.add(externalId);
                removedIds.push(externalId);
              }
            }
            if (record.url) {
              const canonical = canonicalizeSourceUrl(record.url);
              if (canonical && !seenRemovedUrls.has(canonical)) {
                seenRemovedUrls.add(canonical);
                removedUrls.push(canonical);
              }
            }
            continue;
          }

          if (record.op !== "upsert" || !record.job) continue;
          if (jobs.length >= maxJobs) continue;

          const item = record.job;
          const title = (item.title ?? "").trim();
          const url = (item.url ?? "").trim();
          if (!title || !url) continue;

          const location = (item.location ?? "").trim();
          const content = item.content ?? "";

          const geo = isMexicoOrLatamEligible({
            location,
            title,
            description: content,
          });
          if (!geo.eligible) continue;

          const { sector } = classifyJobSectorAndHub(
            {
              title,
              description: content,
              location: location || "Remote (Mexico/LatAm)",
              workplaceType: geo.workplaceType,
            },
            { enabledOnly: this.enabledSectorsOnly }
          );
          if (!sector) continue;
          if (requestedSector && sector !== requestedSector) continue;

          const rawId = String(item.id ?? record.key ?? url);
          const key = record.key ?? `${item.ats ?? "ats"}/${item.slug ?? "org"}#${rawId}`;
          const company =
            (item.company && item.company.trim()) || humanizeSlug(item.slug);
          const postedAt = item.published_at ?? item.first_seen_at ?? null;
          const firstSeenAt = item.first_seen_at ?? item.published_at ?? null;
          const freshnessVerdict = computeFreshnessVerdict({
            firstSeenAt,
            lastSeenAt: now,
            postedAt,
            now,
          });

          jobs.push({
            id: rawId,
            externalKey: `open-jobs:${key}`,
            source: item.ats ? `open-jobs:${item.ats.toLowerCase()}` : "open-jobs",
            title,
            company,
            location: location || "Remote (Mexico/LatAm)",
            url,
            departments: [],
            postedAt,
            firstSeenAt,
            content,
            sector,
            country: geo.countryCode,
            workplaceType: geo.workplaceType,
            freshnessVerdict,
          });
        }
      }

      return {
        status: "ok",
        jobs,
        removedIds,
        removedUrls,
      };
    } catch (err) {
      const error = err as Error;
      return {
        status: "error",
        message: error?.message || "Failed to fetch open-jobs daily feed",
      };
    }
  }
}

export function createOpenJobsAdapter(config?: OpenJobsAdapterConfig): OpenJobsAdapter {
  return new OpenJobsAdapter(config);
}

export const openJobsAdapter = createOpenJobsAdapter();
