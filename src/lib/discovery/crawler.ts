import { parseCommunitySubmission } from "./community";
import type { RawJob } from "./types";

export type RecruiterSource = { url: string; company?: string };

export async function crawlRecruiterSources(sources: RecruiterSource[]): Promise<RawJob[]> {
  const jobs: RawJob[] = [];
  for (const source of sources) {
    try {
      const raw = await parseCommunitySubmission({ url: source.url });
      jobs.push({ ...raw, company: source.company || raw.company, id: `recruiter-${raw.id}` });
    } catch {
      // Skip unavailable public sources; next scheduled run retries.
    }
  }
  return jobs;
}

export function deduplicateRawJobs(jobs: RawJob[]): RawJob[] {
  const seen = new Set<string>();
  return jobs.filter((job) => {
    const key = (job.url || `${job.company}:${job.title}:${job.location || ""}`).toLowerCase().replace(/\/$/, "");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
