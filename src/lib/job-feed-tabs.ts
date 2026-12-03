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
      return jobs.filter((job) => !resolveJobState(job, stateMap).isApplied);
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
    if (!state.isApplied) counts.recommended += 1;
    if (state.isLiked) counts.liked += 1;
    if (state.isApplied) counts.applied += 1;
    if (isExternalJobPosting(job)) counts.external += 1;
  }

  return counts;
}
