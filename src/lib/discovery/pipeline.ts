import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { defaultRegistry, AdapterRegistry } from "./registry";
import { normalizeToJobPosting } from "./normalize";
import { runDiscoveryFilter } from "./filters";
import type { JobPosting } from "@/lib/types";
import type { JobAdapter, JobFilter, RawJob } from "./types";

export interface SyncOptions {
  sector?: string;
  country?: string;
  location?: string;
  title?: string;
  limit?: number;
  persist?: boolean;
  registry?: AdapterRegistry;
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
}

export function parseJobDate(dateStr: string | null | undefined): number {
  if (!dateStr || dateStr === "date unknown") return 0;
  const parsed = Date.parse(dateStr);
  if (!isNaN(parsed)) return parsed;

  // Handle Workday relative format like "Posted 3 Days Ago", "Posted Today", "Posted Yesterday"
  const lower = dateStr.toLowerCase();
  const now = Date.now();
  if (lower.includes("today") || lower.includes("just posted")) return now;
  if (lower.includes("yesterday")) return now - 24 * 60 * 60 * 1000;
  const daysMatch = lower.match(/posted\s+(\d+)\+?\s+days?\s+ago/);
  if (daysMatch) {
    const days = parseInt(daysMatch[1], 10);
    return now - days * 24 * 60 * 60 * 1000;
  }
  return 0;
}

export function deduplicateRawJobs(jobs: RawJob[]): RawJob[] {
  const seen = new Set<string>();
  return jobs.filter((job) => {
    const key = (job.url || `${job.company}:${job.title}:${job.location || ""}`)
      .toLowerCase()
      .replace(/\/$/, "");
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
    const normUrl = job.url ? job.url.trim().toLowerCase().replace(/\/+$/, "") : "";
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

function loadPersistedJobs(filePath: string): JobPosting[] {
  if (!existsSync(filePath)) return [];
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf-8"));
    return Array.isArray(raw.jobs) ? raw.jobs : [];
  } catch {
    return [];
  }
}

function persistJobs(filePath: string, jobs: JobPosting[]): void {
  const dir = join(filePath, "..");
  mkdirSync(dir, { recursive: true });
  writeFileSync(filePath, JSON.stringify({ fetchedAt: new Date().toISOString(), jobs }, null, 2));
}

export async function runJobSync(options: SyncOptions = {}): Promise<SyncResult> {
  const registry = options.registry ?? defaultRegistry;
  const sector = options.sector?.trim();
  const country = options.country?.trim();
  const location = options.location?.trim();
  const persist = options.persist ?? true;

  const targetAdapters: JobAdapter[] = registry.filter({
    sector: sector && sector.toLowerCase() !== "all" ? sector : undefined,
    country,
  });

  const filterParam: JobFilter = {
    sector,
    country,
    location,
    title: options.title,
    limit: options.limit,
    requireEntryLevel: options.requireEntryLevel,
  };

  const rawJobs: RawJob[] = [];
  const errors: Array<{ adapterId: string; message: string }> = [];
  const adaptersRun: string[] = [];

  const fetchPromises = targetAdapters.map(async (adapter) => {
    adaptersRun.push(adapter.id);
    try {
      const res = await adapter.fetchJobs(filterParam);
      if (res.status === "ok") {
        return { adapterId: adapter.id, jobs: res.jobs, error: null };
      } else if (res.status === "gone") {
        return { adapterId: adapter.id, jobs: [], error: "Source returned 404 (gone)" };
      } else {
        return { adapterId: adapter.id, jobs: [], error: res.message };
      }
    } catch (err) {
      return { adapterId: adapter.id, jobs: [], error: (err as Error).message };
    }
  });

  const results = await Promise.allSettled(fetchPromises);

  for (const settled of results) {
    if (settled.status === "fulfilled") {
      const { adapterId, jobs, error } = settled.value;
      if (error) {
        errors.push({ adapterId, message: error });
      } else {
        rawJobs.push(...jobs);
      }
    } else {
      errors.push({ adapterId: "unknown", message: settled.reason?.message ?? "Promise rejected" });
    }
  }

  // Apply location or entry-level filtering if rules are set
  let survivors = rawJobs;
  let coverage = { covered: rawJobs.length, total: rawJobs.length };

  if (location || options.requireEntryLevel) {
    const filterRes = runDiscoveryFilter(rawJobs, {
      locationSubstring: location || "",
      requireEntryLevelSignal: options.requireEntryLevel ?? false,
    });
    survivors = filterRes.survivors;
    coverage = filterRes.coverage;
  }

  // Normalize into standard JobPosting shape
  const normalized = survivors.map((raw) =>
    normalizeToJobPosting(raw, raw.company.toLowerCase().replace(/\s+/g, "-"))
  );

  // Deduplicate and sort newest first
  const deduplicated = deduplicateJobs(normalized);
  const newestJobs = sortJobsByNewest(deduplicated);

  if (persist) {
    const dataPath = join(process.cwd(), "data", "jobs.json");
    const existing = loadPersistedJobs(dataPath);
    // Merge new scraped jobs with existing jobs (new jobs take precedence on duplicate URLs/IDs)
    const merged = sortJobsByNewest(deduplicateJobs([...newestJobs, ...existing]));
    persistJobs(dataPath, merged);
  }

  return {
    success: errors.length === 0 || rawJobs.length > 0,
    total: newestJobs.length,
    sector: sector ?? null,
    location: location ?? null,
    syncedAt: new Date().toISOString(),
    adaptersRun,
    jobs: newestJobs,
    coverage,
    errors,
  };
}
