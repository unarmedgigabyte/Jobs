import type { JobPosting } from "@/lib/types";

export type FeedTabId = "recommended" | "liked" | "applied" | "external";

export interface FeedJobState {
  isLiked?: boolean;
  likedAt?: string | null;
  isApplied?: boolean;
  appliedAt?: string | null;
}

export const FEED_TAB_DEFINITIONS: ReadonlyArray<{
  id: FeedTabId;
  label: string;
}> = [
  { id: "recommended", label: "Recommended" },
  { id: "liked", label: "Liked" },
  { id: "applied", label: "Applied" },
  { id: "external", label: "External" },
];

export function isExternalJobPosting(job: Partial<JobPosting>): boolean {
  return (
    Boolean(job.isExternal) ||
    Boolean(job.submittedByUserId) ||
    job.source === "manual" ||
    job.source === "extension"
  );
}

export function resolveJobState(
  job: Pick<JobPosting, "id" | "isLiked" | "likedAt" | "isApplied" | "appliedAt">,
  stateMap?: ReadonlyMap<string, FeedJobState>
): {
  isLiked: boolean;
  likedAt: string | null;
  isApplied: boolean;
  appliedAt: string | null;
} {
  const override = stateMap?.get(job.id);
  return {
    isLiked: override?.isLiked ?? Boolean(job.isLiked),
    likedAt: override?.likedAt ?? job.likedAt ?? null,
    isApplied: override?.isApplied ?? Boolean(job.isApplied),
    appliedAt: override?.appliedAt ?? job.appliedAt ?? null,
  };
}

export function filterJobsByFeedTab(
  jobs: readonly JobPosting[],
  tab: FeedTabId,
  stateMap?: ReadonlyMap<string, FeedJobState>
): JobPosting[] {
  switch (tab) {
    case "recommended":
      return jobs.filter(
        (job) => !isExternalJobPosting(job) && !resolveJobState(job, stateMap).isApplied
      );
    case "liked":
      return jobs.filter((job) => resolveJobState(job, stateMap).isLiked);
    case "applied":
      return jobs.filter((job) => resolveJobState(job, stateMap).isApplied);
    case "external":
      return jobs.filter((job) => isExternalJobPosting(job));
  }
}

export function computeFeedTabCounts(
  jobs: readonly JobPosting[],
  stateMap?: ReadonlyMap<string, FeedJobState>
): Record<FeedTabId, number> {
  const counts: Record<FeedTabId, number> = {
    recommended: 0,
    liked: 0,
    applied: 0,
    external: 0,
  };

  for (const job of jobs) {
    const state = resolveJobState(job, stateMap);
    const isExternal = isExternalJobPosting(job);
    if (!isExternal && !state.isApplied) counts.recommended += 1;
    if (state.isLiked) counts.liked += 1;
    if (state.isApplied) counts.applied += 1;
    if (isExternal) counts.external += 1;
  }

  return counts;
}

export type PersistJobStateResult =
  | { ok: true; state: FeedJobState }
  | { ok: false; error: string };

/**
 * Persists a Liked / Mark Applied toggle to `/api/jobs/[jobId]/state` and
 * returns a structured result so callers can surface explicit save errors
 * instead of silently reverting UI state.
 */
export async function persistUserJobStateToggle(
  jobId: string,
  patch: { isLiked?: boolean; isApplied?: boolean },
  fetchImpl: typeof fetch = fetch
): Promise<PersistJobStateResult> {
  const actionLabel =
    patch.isApplied !== undefined && patch.isLiked === undefined
      ? "Applied status"
      : patch.isLiked !== undefined && patch.isApplied === undefined
        ? "Liked status"
        : "job status";

  try {
    const res = await fetchImpl(`/api/jobs/${encodeURIComponent(jobId)}/state`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });

    let body: { state?: FeedJobState; error?: string } | null = null;
    try {
      body = (await res.json()) as { state?: FeedJobState; error?: string };
    } catch {
      body = null;
    }

    if (!res.ok) {
      const serverMessage =
        typeof body?.error === "string" && body.error.trim().length > 0
          ? body.error.trim()
          : `Could not save ${actionLabel} (HTTP ${res.status}). Please try again.`;
      return { ok: false, error: serverMessage };
    }

    if (!body?.state) {
      return {
        ok: false,
        error: `Could not confirm saved ${actionLabel}. Please try again.`,
      };
    }

    return { ok: true, state: body.state };
  } catch {
    return {
      ok: false,
      error: `Could not save ${actionLabel}. Check your connection and try again.`,
    };
  }
}
