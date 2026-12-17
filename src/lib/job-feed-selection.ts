import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import {
  filterAndScoreDashboardJobs,
  mergeJobPostingDetail,
  mergePaginatedJobPostings,
  type CandidateDashboardContext,
} from "@/lib/dashboard-jobs";

export interface JobSelectionState {
  selectedId: string | null;
  selectedJobSnapshot: JobPosting | null;
}

export interface JobSelectionSources {
  filteredJobs?: readonly JobPosting[];
  allLoadedJobs?: readonly JobPosting[];
  jobDetailCache?: Readonly<Record<string, JobPosting>>;
  selectedJobSnapshot?: JobPosting | null;
}

/**
 * Resolves a Job Posting across the unified feed fallback chain:
 * filteredJobs -> allLoadedJobs -> jobDetailCache -> selectedJobSnapshot.
 */
export function findJobPostingAcrossSources(
  jobId: string | null | undefined,
  sources: JobSelectionSources
): JobPosting | null {
  if (!jobId) return null;

  const fromFiltered = sources.filteredJobs?.find((job) => job.id === jobId);
  if (fromFiltered) return fromFiltered;

  const fromLoaded = sources.allLoadedJobs?.find((job) => job.id === jobId);
  if (fromLoaded) return fromLoaded;

  const fromDetailCache = sources.jobDetailCache?.[jobId];
  const snapshotMatch =
    sources.selectedJobSnapshot && sources.selectedJobSnapshot.id === jobId
      ? sources.selectedJobSnapshot
      : null;

  if (fromDetailCache) {
    return snapshotMatch
      ? mergeJobPostingDetail(snapshotMatch, fromDetailCache)
      : fromDetailCache;
  }

  if (snapshotMatch) {
    return snapshotMatch;
  }

  return null;
}

/**
 * Creates the initial Job Posting selection state from an optional deep-linked
 * job ID across page 1 jobs and hydrated saved jobs.
 */
export function createInitialJobSelectionState(
  initialSelectedJobId: string | null | undefined,
  initialJobs: readonly JobPosting[],
  savedJobs: readonly JobPosting[] = []
): JobSelectionState {
  if (!initialSelectedJobId) {
    return { selectedId: null, selectedJobSnapshot: null };
  }

  const found =
    initialJobs.find((job) => job.id === initialSelectedJobId) ??
    savedJobs.find((job) => job.id === initialSelectedJobId) ??
    null;

  if (!found) {
    return { selectedId: null, selectedJobSnapshot: null };
  }

  return {
    selectedId: found.id,
    selectedJobSnapshot: found,
  };
}

/**
 * Updates selection state when the candidate picks another Job Posting or
 * explicitly closes the detail panel (`nextJobId === null`).
 */
export function selectJobPosting(
  nextJobId: string | null,
  sources: JobSelectionSources
): JobSelectionState {
  if (!nextJobId) {
    return { selectedId: null, selectedJobSnapshot: null };
  }

  const base = findJobPostingAcrossSources(nextJobId, sources);
  if (!base) {
    return { selectedId: null, selectedJobSnapshot: null };
  }

  const cachedDetail = sources.jobDetailCache?.[nextJobId];
  const snapshot =
    cachedDetail && cachedDetail !== base
      ? mergeJobPostingDetail(base, cachedDetail)
      : base;

  return {
    selectedId: nextJobId,
    selectedJobSnapshot: snapshot,
  };
}

/**
 * Determines whether the currently selected Job Posting still requires an
 * on-demand full-description fetch via `/api/jobs/[id]`.
 */
export function needsJobPostingDetailFetch(
  state: JobSelectionState,
  sources: Omit<JobSelectionSources, "selectedJobSnapshot">
): boolean {
  if (!state.selectedId) return false;
  if (sources.jobDetailCache?.[state.selectedId]) return false;

  const targetJob = findJobPostingAcrossSources(state.selectedId, {
    ...sources,
    selectedJobSnapshot: state.selectedJobSnapshot,
  });
  return Boolean(targetJob?.isSummary);
}

/**
 * Merges a newly fetched full Job Posting detail record into the active
 * selection snapshot while preserving client-side saved/applied metadata.
 */
export function syncSelectedJobSnapshot(
  state: JobSelectionState,
  detailJob: JobPosting
): JobSelectionState {
  if (!state.selectedId || state.selectedId !== detailJob.id) {
    return state;
  }

  return {
    selectedId: state.selectedId,
    selectedJobSnapshot: state.selectedJobSnapshot
      ? mergeJobPostingDetail(state.selectedJobSnapshot, detailJob)
      : detailJob,
  };
}

export interface ResolveSelectedJobOptions
  extends Omit<JobSelectionSources, "selectedJobSnapshot"> {
  isGuest?: boolean;
  activeProfile?: CloudResumeProfile | null;
  careerMemories?: readonly CareerMemoryRecord[];
  candidate?: CandidateDashboardContext | null;
}

/**
 * Resolves and dynamically scores the active Job Posting detail view across
 * pagination, page-size changes, search/filters, and feed tab switches.
 */
export function resolveSelectedJobPosting(
  state: JobSelectionState,
  options: ResolveSelectedJobOptions
): JobPosting | null {
  if (!state.selectedId) return null;

  const cachedDetail = options.jobDetailCache?.[state.selectedId];
  const baseInFiltered = options.filteredJobs?.find(
    (job) => job.id === state.selectedId
  );
  const baseFromLoaded = options.allLoadedJobs?.find(
    (job) => job.id === state.selectedId
  );
  const snapshotMatch =
    state.selectedJobSnapshot && state.selectedJobSnapshot.id === state.selectedId
      ? state.selectedJobSnapshot
      : null;

  const baseRaw =
    baseInFiltered ?? baseFromLoaded ?? cachedDetail ?? snapshotMatch;
  if (!baseRaw) return null;

  if (!cachedDetail && baseInFiltered) {
    if (baseInFiltered.isSummary && snapshotMatch && !snapshotMatch.isSummary) {
      return mergeJobPostingDetail(baseInFiltered, snapshotMatch);
    }
    return baseInFiltered;
  }

  let hydrated: JobPosting;
  if (cachedDetail) {
    // Preserve feed/snapshot user state (isLiked/isApplied) when merging public detail payload
    const metadataSource = baseInFiltered ?? baseFromLoaded ?? snapshotMatch ?? cachedDetail;
    hydrated =
      metadataSource === cachedDetail
        ? cachedDetail
        : mergeJobPostingDetail(metadataSource, cachedDetail);
  } else {
    hydrated =
      baseRaw.isSummary && snapshotMatch && !snapshotMatch.isSummary
        ? mergeJobPostingDetail(baseRaw, snapshotMatch)
        : baseRaw;
  }

  const rescored = filterAndScoreDashboardJobs([hydrated], {
    activeSector: "all",
    includeGlobalRemoteBoards: true,
    activeProfile: options.isGuest ? null : options.activeProfile ?? null,
    careerMemories: options.isGuest ? [] : options.careerMemories ?? [],
    candidate: options.candidate
      ? {
          ...options.candidate,
          hideRestrictedCitizenshipJobs: false,
          applyScope: "worldwide",
        }
      : null,
  });

  return rescored[0] ?? hydrated;
}

/**
 * Ensures the Job Posting list supplied to the Company tab always includes the
 * currently pinned Job Posting, even when browsing another page or filter view.
 */
export function buildCompanyContextJobs(
  allLoadedJobs: JobPosting[],
  selectedJob: JobPosting | null
): JobPosting[] {
  if (!selectedJob) return allLoadedJobs;
  if (allLoadedJobs.some((job) => job.id === selectedJob.id)) {
    return allLoadedJobs;
  }
  return mergePaginatedJobPostings(allLoadedJobs, [selectedJob]);
}
