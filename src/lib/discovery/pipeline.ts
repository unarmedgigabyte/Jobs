import { defaultRegistry, AdapterRegistry } from "./registry";
import { normalizeToDbJobPosting, normalizeToJobPosting } from "./normalize";
import { runDiscoveryFilter } from "./filters";
import { canonicalizeSourceUrl } from "./url";
import { MS_PER_DAY, STALE_CLOSE_AFTER_DAYS } from "./freshness";
import { ATS_MAX_CONCURRENCY, mapWithConcurrency } from "./adapters/ats-http";
import { mapJobPostingRow } from "@/lib/public-jobs";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { TableInsert, TableRow, TableUpdate } from "@/lib/db-types";
import type { JobPosting } from "@/lib/types";
import type { IngestCadence, IngestLayer, JobAdapter, JobFilter, RawJob } from "./types";

const DB_CHUNK_SIZE = 100;

/**
 * Minimal structural Supabase client contract for Ingest Pipeline persistence.
 * Satisfied by both the real Supabase service-role client and InMemorySupabaseStore.asServiceRole().
 */
export interface IngestSupabaseClient {
  from(table: "job_postings"): {
    select(columns?: string): {
      in(
        column: "source_url" | "id",
        values: string[]
      ): PromiseLike<{
        data: Array<
          Pick<
            TableRow<"job_postings">,
            "id" | "source_url" | "first_seen_at" | "posted_at" | "status"
          >
        > | null;
        error: { message: string } | null;
      }>;
    };
    upsert(
      values: TableInsert<"job_postings">[],
      options?: { onConflict?: string; ignoreDuplicates?: boolean }
    ): {
      select(columns?: string): PromiseLike<{
        data: TableRow<"job_postings">[] | null;
        error: { message: string } | null;
      }>;
    };
    update(values: TableUpdate<"job_postings">): {
      eq(
        column: "status",
        value: "active" | "closed"
      ): {
        in(
          column: "source_url" | "id",
          values: string[]
        ): {
          select(columns?: string): PromiseLike<{
            data: Array<{ id: string }> | null;
            error: { message: string } | null;
          }>;
        };
        lte(
          column: "last_seen_at",
          value: string
        ): {
          select(columns?: string): PromiseLike<{
            data: Array<{ id: string }> | null;
            error: { message: string } | null;
          }>;
        };
      };
    };
  };
}

export interface SyncOptions {
  sector?: string;
  country?: string;
  location?: string;
  title?: string;
  limit?: number;
  layer?: IngestLayer;
  /** Optional scheduling cadence filter ("direct" for 6h unlimited, "quota" for daily Layer 3). */
  cadence?: IngestCadence;
  /** Optional per-run query cap forwarded to quota-budgeted Layer 3 adapters. */
  maxQueries?: number;
  /** When true, skips global middleman remote boards during sync. */
  excludeGlobalRemoteBoards?: boolean;
  adapterId?: string;
  persist?: boolean;
  registry?: AdapterRegistry;
  supabase?: IngestSupabaseClient;
  fetchImpl?: typeof fetch;
  now?: Date;
  staleAfterDays?: number;
  enabledSectorsOnly?: boolean;
  requireEntryLevel?: boolean;
}

export interface SyncResult {
  success: boolean;
  total: number;
  sector: string | null;
  location: string | null;
  syncedAt: string;
  adaptersRun: string[];
  jobs: JobPosting[];
  coverage: { covered: number; total: number };
  errors: Array<{ adapterId: string; message: string }>;
  upserted?: number;
  removedClosed?: number;
  staleClosed?: number;
}

export function parseJobDate(dateStr: string | null | undefined): number {
  if (!dateStr || dateStr === "date unknown") return 0;
  const parsed = Date.parse(dateStr);
  if (!isNaN(parsed)) return parsed;

  // Handle Workday relative format like "Posted 3 Days Ago", "Posted Today", "Posted Yesterday"
  const lower = dateStr.toLowerCase();
  const now = Date.now();
  if (lower.includes("today") || lower.includes("just posted")) return now;
  if (lower.includes("yesterday")) return now - MS_PER_DAY;
  const daysMatch = lower.match(/posted\s+(\d+)\+?\s+days?\s+ago/);
  if (daysMatch) {
    const days = parseInt(daysMatch[1], 10);
    return now - days * MS_PER_DAY;
  }
  return 0;
}

export function deduplicateRawJobs(jobs: RawJob[]): RawJob[] {
  const seen = new Set<string>();
  return jobs.filter((job) => {
    const canonical = job.url ? canonicalizeSourceUrl(job.url) : "";
    const key =
      canonical ||
      `${job.company}:${job.title}:${job.location || ""}`.toLowerCase().trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function deduplicateJobs(jobs: JobPosting[]): JobPosting[] {
  const seenUrls = new Set<string>();
  const seenIds = new Set<string>();
  const deduplicated: JobPosting[] = [];

  for (const job of jobs) {
    const normUrl = job.url ? canonicalizeSourceUrl(job.url) : "";
    const id = job.id.trim();

    if (normUrl && seenUrls.has(normUrl)) continue;
    if (seenIds.has(id)) continue;

    if (normUrl) seenUrls.add(normUrl);
    seenIds.add(id);
    deduplicated.push(job);
  }

  return deduplicated;
}

export function sortJobsByNewest(jobs: JobPosting[]): JobPosting[] {
  return [...jobs].sort((a, b) => {
    const timeA = parseJobDate(a.postedAt);
    const timeB = parseJobDate(b.postedAt);
    return timeB - timeA;
  });
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Upserts a batch of raw jobs into Supabase `job_postings` deduplicated on
 * canonical `source_url`, updating `last_seen_at` and preserving `first_seen_at`
 * across repeated sightings.
 */
export async function upsertNormalizedJobPostings(
  supabase: IngestSupabaseClient,
  rawJobs: Array<{ raw: RawJob; adapterId: string }>,
  options: { now: Date; enabledSectorsOnly: boolean }
): Promise<{ rows: TableRow<"job_postings">[]; upserted: number }> {
  // Deduplicate incoming batch by canonical source_url before DB lookup/upsert
  // so a single batch never conflicts with itself on unique(source_url).
  const byCanonicalUrl = new Map<string, { raw: RawJob; adapterId: string }>();
  for (const item of rawJobs) {
    const canonical = canonicalizeSourceUrl(item.raw.url);
    if (!canonical) continue;
    if (!byCanonicalUrl.has(canonical)) {
      byCanonicalUrl.set(canonical, item);
    }
  }

  const canonicalUrls = Array.from(byCanonicalUrl.keys());
  if (canonicalUrls.length === 0) {
    return { rows: [], upserted: 0 };
  }

  // Load existing rows so we preserve id & first_seen_at and detect re-stamping
  const existingByUrl = new Map<
    string,
    Pick<TableRow<"job_postings">, "id" | "source_url" | "first_seen_at" | "posted_at" | "status">
  >();

  for (const urlChunk of chunkArray(canonicalUrls, DB_CHUNK_SIZE)) {
    const { data, error } = await supabase
      .from("job_postings")
      .select("id, source_url, first_seen_at, posted_at, status")
      .in("source_url", urlChunk);

    if (error) {
      throw new Error(`Failed reading existing job_postings: ${error.message}`);
    }
    for (const row of data ?? []) {
      existingByUrl.set(row.source_url, row);
    }
  }

  const inserts: TableInsert<"job_postings">[] = [];
  for (const [canonicalUrl, { raw, adapterId }] of byCanonicalUrl.entries()) {
    const existing = existingByUrl.get(canonicalUrl);
    const normalized = normalizeToDbJobPosting(raw, {
      source: raw.source ?? adapterId,
      now: options.now,
      enabledSectorsOnly: options.enabledSectorsOnly,
      existingFirstSeenAt: existing?.first_seen_at ?? null,
      existingPostedAt: existing?.posted_at ?? null,
      existingId: existing?.id ?? null,
    });
    if (normalized) {
      inserts.push(normalized);
    }
  }

  if (inserts.length === 0) {
    return { rows: [], upserted: 0 };
  }

  const persistedRows: TableRow<"job_postings">[] = [];
  for (const chunk of chunkArray(inserts, DB_CHUNK_SIZE)) {
    const { data, error } = await supabase
      .from("job_postings")
      .upsert(chunk, { onConflict: "source_url" })
      .select("*");

    if (error) {
      throw new Error(`Failed upserting job_postings: ${error.message}`);
    }
    persistedRows.push(...(data ?? []));
  }

  return { rows: persistedRows, upserted: persistedRows.length };
}

/**
 * Transitions active Job Postings explicitly flagged as removed upstream
 * (matched by canonical `source_url` or deterministic `id`) to `status = "closed"`.
 */
export async function closeRemovedJobPostings(
  supabase: IngestSupabaseClient,
  removals: { removedUrls?: string[]; removedIds?: string[] }
): Promise<number> {
  const closedIds = new Set<string>();

  const canonicalUrls = Array.from(
    new Set(
      (removals.removedUrls ?? [])
        .map((url) => canonicalizeSourceUrl(url))
        .filter(Boolean)
    )
  );
  for (const chunk of chunkArray(canonicalUrls, DB_CHUNK_SIZE)) {
    const { data, error } = await supabase
      .from("job_postings")
      .update({ status: "closed" })
      .eq("status", "active")
      .in("source_url", chunk)
      .select("id");

    if (error) {
      throw new Error(`Failed closing removed job_postings by URL: ${error.message}`);
    }
    for (const row of data ?? []) {
      closedIds.add(row.id);
    }
  }

  const ids = Array.from(
    new Set((removals.removedIds ?? []).map((id) => id.trim()).filter(Boolean))
  );
  for (const chunk of chunkArray(ids, DB_CHUNK_SIZE)) {
    const { data, error } = await supabase
      .from("job_postings")
      .update({ status: "closed" })
      .eq("status", "active")
      .in("id", chunk)
      .select("id");

    if (error) {
      throw new Error(`Failed closing removed job_postings by ID: ${error.message}`);
    }
    for (const row of data ?? []) {
      closedIds.add(row.id);
    }
  }

  return closedIds.size;
}

/**
 * Transitions active Job Postings unseen for `staleAfterDays` (default 30 days)
 * or longer to `status = "closed"`.
 */
export async function closeStaleJobPostings(
  supabase: IngestSupabaseClient,
  now: Date = new Date(),
  staleAfterDays = STALE_CLOSE_AFTER_DAYS
): Promise<number> {
  const cutoffIso = new Date(now.getTime() - staleAfterDays * MS_PER_DAY).toISOString();
  const { data, error } = await supabase
    .from("job_postings")
    .update({ status: "closed" })
    .eq("status", "active")
    .lte("last_seen_at", cutoffIso)
    .select("id");

  if (error) {
    throw new Error(`Failed closing stale job_postings: ${error.message}`);
  }

  return (data ?? []).length;
}

/**
 * Runs the Supabase-backed Ingest Pipeline across registered adapters:
 * 1. Fetches raw jobs and upstream removal signals from selected adapters.
 * 2. Normalizes and deduplicates on canonical `source_url`, preserving `first_seen_at`
 *    and computing Freshness Verdicts.
 * 3. Persists into Supabase `job_postings` via service-role client (zero local disk writes).
 * 4. Closes upstream-removed postings and active postings unseen for 30+ days.
 */
export async function runJobSync(options: SyncOptions = {}): Promise<SyncResult> {
  const registry = options.registry ?? defaultRegistry;
  const sector = options.sector?.trim();
  const country = options.country?.trim();
  const location = options.location?.trim();
  const persist = options.persist ?? true;
  const now = options.now ?? new Date();
  const staleAfterDays = options.staleAfterDays ?? STALE_CLOSE_AFTER_DAYS;
  const enabledSectorsOnly = options.enabledSectorsOnly ?? true;

  const targetAdapters: JobAdapter[] = registry.filter({
    id: options.adapterId,
    layer: options.layer,
    cadence: options.cadence,
    excludeSourceKinds: options.excludeGlobalRemoteBoards
      ? ["global_remote_board"]
      : undefined,
    sector: sector && sector.toLowerCase() !== "all" ? sector : undefined,
    country,
    enabledOnly: true,
  });

  const filterParam: JobFilter = {
    sector,
    country,
    location,
    title: options.title,
    limit: options.limit,
    maxQueries: options.maxQueries,
    requireEntryLevel: options.requireEntryLevel,
    fetchImpl: options.fetchImpl,
    now,
  };

  const fetchedItems: Array<{ raw: RawJob; adapterId: string }> = [];
  const removedUrls: string[] = [];
  const removedIds: string[] = [];
  const errors: Array<{ adapterId: string; message: string }> = [];
  const adaptersRun: string[] = [];

  const results = await mapWithConcurrency(
    targetAdapters,
    ATS_MAX_CONCURRENCY,
    async (adapter) => {
      adaptersRun.push(adapter.id);
      try {
        const res = await adapter.fetchJobs(filterParam);
        if (res.status === "ok") {
          return {
            adapterId: adapter.id,
            jobs: res.jobs,
            removedUrls: res.removedUrls ?? [],
            removedIds: res.removedIds ?? [],
            error: null,
          };
        }
        if (res.status === "gone") {
          return {
            adapterId: adapter.id,
            jobs: [] as RawJob[],
            removedUrls: [] as string[],
            removedIds: [] as string[],
            error: "Source returned 404 (gone)",
          };
        }
        return {
          adapterId: adapter.id,
          jobs: [] as RawJob[],
          removedUrls: [] as string[],
          removedIds: [] as string[],
          error: res.message,
        };
      } catch (err) {
        return {
          adapterId: adapter.id,
          jobs: [] as RawJob[],
          removedUrls: [] as string[],
          removedIds: [] as string[],
          error: (err as Error).message,
        };
      }
    }
  );
  let totalRawCount = 0;

  for (const result of results) {
    const { adapterId, jobs, removedUrls: remUrls, removedIds: remIds, error } = result;
    if (error) {
      errors.push({ adapterId, message: error });
    } else {
      totalRawCount += jobs.length;
      for (const raw of jobs) {
        fetchedItems.push({ raw, adapterId });
      }
      removedUrls.push(...remUrls);
      removedIds.push(...remIds);
    }
  }

  // Optional location or entry-level filtering
  let survivingItems = fetchedItems;
  let coverage = { covered: fetchedItems.length, total: totalRawCount };

  if (location || options.requireEntryLevel) {
    const rawList = fetchedItems.map((item) => item.raw);
    const filterRes = runDiscoveryFilter(rawList, {
      locationSubstring: location || "",
      requireEntryLevelSignal: options.requireEntryLevel ?? false,
    });
    const survivorSet = new Set(filterRes.survivors);
    survivingItems = fetchedItems.filter((item) => survivorSet.has(item.raw));
    coverage = filterRes.coverage;
  }

  let upserted = 0;
  let removedClosed = 0;
  let staleClosed = 0;
  let newestJobs: JobPosting[];

  if (persist) {
    const supabase: IngestSupabaseClient =
      options.supabase ?? (createServiceRoleClient() as unknown as IngestSupabaseClient);

    const upsertRes = await upsertNormalizedJobPostings(supabase, survivingItems, {
      now,
      enabledSectorsOnly,
    });
    upserted = upsertRes.upserted;

    removedClosed = await closeRemovedJobPostings(supabase, {
      removedUrls,
      removedIds,
    });

    staleClosed = await closeStaleJobPostings(supabase, now, staleAfterDays);
    newestJobs = sortJobsByNewest(upsertRes.rows.map(mapJobPostingRow));
  } else {
    const normalized = survivingItems.map(({ raw, adapterId }) =>
      normalizeToJobPosting(raw, raw.source ?? adapterId)
    );
    newestJobs = sortJobsByNewest(deduplicateJobs(normalized));
  }

  return {
    success: errors.length === 0 || survivingItems.length > 0 || removedClosed > 0 || staleClosed > 0,
    total: newestJobs.length,
    sector: sector ?? null,
    location: location ?? null,
    syncedAt: now.toISOString(),
    adaptersRun,
    jobs: newestJobs,
    coverage,
    errors,
    upserted,
    removedClosed,
    staleClosed,
  };
}
