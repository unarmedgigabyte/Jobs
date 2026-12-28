"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { JobBoardCard } from "./JobBoardCard";
import { JobBoardDetail } from "./JobBoardDetail";
import { JobPaginationBar } from "./JobPaginationBar";
import { FilterDropdownPill, type DropdownPillOption } from "./FilterDropdownPill";
import { WindLines } from "./WindLines";
import {
  buildPublicJobsApiUrl,
  computeTotalPages,
  DEFAULT_FEED_PAGE,
  DEFAULT_FEED_PAGE_SIZE,
  normalizeFeedPage,
  normalizeFeedPageSize,
  type FeedPageSize,
} from "@/lib/feed-pagination";
import { LocationSearchInput } from "@/components/geo";
import {
  MEXICO_CITY_LOCATION_OPTION,
  REMOTE_LOCATION_OPTION,
  WORLDWIDE_LOCATION_OPTION,
  type LocationOption,
} from "@/lib/location-types";
import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import { getEnabledSectors, getSectorById } from "@/lib/sectors";
import {
  fetchResumeProfiles,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import {
  DEFAULT_FEED_LOCATION,
  extractAvailableCompanies,
  filterAndScoreDashboardJobs,
  isWorldwideLocationQuery,
  mergePaginatedJobPostings,
  type CandidateDashboardContext,
} from "@/lib/dashboard-jobs";
import {
  buildCompanyContextJobs,
  createInitialJobSelectionState,
  findJobPostingAcrossSources,
  needsJobPostingDetailFetch,
  resolveSelectedJobPosting,
  selectJobPosting,
  syncSelectedJobSnapshot,
} from "@/lib/job-feed-selection";
import {
  EXPERIENCE_TIERS,
  normalizeExperienceTier,
} from "@/lib/landing-search";
import {
  DATE_POSTED_OPTIONS,
  EMPLOYMENT_TYPE_OPTIONS,
  WORKPLACE_TYPE_OPTIONS,
  type DatePostedFilter,
  type EmploymentTypeFilter,
  type WorkplaceTypeFilter,
} from "@/lib/job-feed-format";
import { normalizeGeoText } from "@/lib/countries";
import { getGuestGatedHref } from "@/lib/redirect-next";
import {
  computeFeedTabCounts,
  FEED_TAB_DEFINITIONS,
  filterJobsByFeedTab,
  isExternalJobPosting,
  persistUserJobStateToggle,
  resolveJobState,
  type FeedJobState,
  type FeedTabId,
} from "@/lib/job-feed-tabs";

export interface JobBoardProps {
  jobs: JobPosting[];
  savedJobs?: JobPosting[];
  initialFeedTab?: FeedTabId;
  initialPage?: number;
  initialPageSize?: FeedPageSize;
  totalCount?: number;
  totalPages?: number;
  totalPublicJobs?: number;
  hasMorePublicJobs?: boolean;
  profiles?: CloudResumeProfile[];
  activeProfile?: CloudResumeProfile | null;
  careerMemories?: CareerMemoryRecord[];
  candidate?: CandidateDashboardContext | null;
  isGuest?: boolean;
  initialSearchQuery?: string;
  initialLocationQuery?: string;
  initialExperienceLevel?: string;
  initialSelectedJobId?: string | null;
  initialStateSaveError?: string | null;
  /** Optional external job selection trigger (e.g. newly added Manual Job Entry). */
  externalSelectedJobId?: string | null;
  onSelectActiveProfile?: (profileId: string) => void | Promise<void>;
  onProfilesUpdated?: (payload: ResumeProfilesPayload) => void;
  onSelectionChange?: (hasSelectedJob: boolean) => void;
  /** Opens the instant Manual Job Entry modal on /dashboard instead of navigating away. */
  onAddJobClick?: () => void;
  /**
   * Hook point for downstream #46 (Slide-over AI Tailoring Session Drawer).
   */
  onCustomizeResume?: (job: JobPosting) => void;
}

function resolveInitialLocationState(initialLocationQuery: string): {
  query: string;
  option: LocationOption | null;
} {
  const trimmed = initialLocationQuery.trim();
  if (!trimmed) {
    return {
      query: DEFAULT_FEED_LOCATION.label,
      option: DEFAULT_FEED_LOCATION,
    };
  }
  const norm = normalizeGeoText(trimmed);
  if (norm === "worldwide" || norm === "global") {
    return {
      query: WORLDWIDE_LOCATION_OPTION.label,
      option: WORLDWIDE_LOCATION_OPTION,
    };
  }
  if (norm === "remote" || norm === "remoto") {
    return {
      query: REMOTE_LOCATION_OPTION.label,
      option: REMOTE_LOCATION_OPTION,
    };
  }
  if (
    norm === "mexico city" ||
    norm === "cdmx" ||
    norm === "ciudad de mexico" ||
    norm.startsWith("mexico city,")
  ) {
    return {
      query: MEXICO_CITY_LOCATION_OPTION.label,
      option: MEXICO_CITY_LOCATION_OPTION,
    };
  }
  return { query: trimmed, option: null };
}

export function JobBoard({
  jobs,
  savedJobs = [],
  initialFeedTab = "recommended",
  initialPage = DEFAULT_FEED_PAGE,
  initialPageSize = DEFAULT_FEED_PAGE_SIZE,
  totalCount: propTotalCount,
  totalPages: propTotalPages,
  totalPublicJobs,
  profiles: propProfiles,
  activeProfile: propActiveProfile,
  careerMemories = [],
  candidate = null,
  isGuest = false,
  initialSearchQuery = "",
  initialLocationQuery = "",
  initialExperienceLevel = "",
  initialSelectedJobId = null,
  initialStateSaveError = null,
  externalSelectedJobId = null,
  onProfilesUpdated,
  onSelectionChange,
  onAddJobClick,
  onCustomizeResume,
}: JobBoardProps) {
  const initialLocation = useMemo(
    () => resolveInitialLocationState(initialLocationQuery),
    [initialLocationQuery]
  );

  const normalizedInitialPage = normalizeFeedPage(initialPage);
  const normalizedInitialPageSize = normalizeFeedPageSize(initialPageSize);
  const resolvedInitialTotalCount =
    propTotalCount ?? totalPublicJobs ?? jobs.length;
  const resolvedInitialTotalPages =
    propTotalPages ??
    computeTotalPages(resolvedInitialTotalCount, normalizedInitialPageSize);

  const [initialSelection] = useState(() =>
    createInitialJobSelectionState(initialSelectedJobId, jobs, savedJobs)
  );
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelection.selectedId
  );
  const [selectedJobSnapshot, setSelectedJobSnapshot] =
    useState<JobPosting | null>(initialSelection.selectedJobSnapshot);
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery);
  const [locationQuery, setLocationQuery] = useState<string>(initialLocation.query);
  const [locationOption, setLocationOption] = useState<LocationOption | null>(
    initialLocation.option
  );
  const [datePosted, setDatePosted] = useState<DatePostedFilter>("any");
  const [selectedCompany, setSelectedCompany] = useState<string>("all");
  const [workplaceType, setWorkplaceType] = useState<WorkplaceTypeFilter>("all");
  const [experienceLevel, setExperienceLevel] = useState<string>(
    normalizeExperienceTier(initialExperienceLevel)
  );
  const [employmentType, setEmploymentType] = useState<EmploymentTypeFilter>("all");
  const [activeSector, setActiveSector] = useState<string>("all");
  const [sortByMatch, setSortByMatch] = useState<boolean>(false);
  const [activeFeedTab, setActiveFeedTab] = useState<FeedTabId>(initialFeedTab);
  const [jobStateOverrides, setJobStateOverrides] = useState<
    Record<string, FeedJobState>
  >({});
  const [currentPage, setCurrentPage] = useState<number>(normalizedInitialPage);
  const [pageSize, setPageSize] = useState<FeedPageSize>(
    normalizedInitialPageSize
  );
  const [pageJobs, setPageJobs] = useState<JobPosting[]>(jobs);
  const [retainedSpecialJobs, setRetainedSpecialJobs] = useState<JobPosting[]>(
    () =>
      mergePaginatedJobPostings(
        savedJobs,
        jobs.filter((job) => job.isExternal || job.isLiked || job.isApplied)
      )
  );
  const [totalCount, setTotalCount] = useState<number>(
    resolvedInitialTotalCount
  );
  const [totalPages, setTotalPages] = useState<number>(
    resolvedInitialTotalPages
  );
  const [isPageLoading, setIsPageLoading] = useState<boolean>(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [stateSaveError, setStateSaveError] = useState<string | null>(
    initialStateSaveError
  );
  const [jobDetailCache, setJobDetailCache] = useState<
    Record<string, JobPosting>
  >({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);

  useEffect(() => {
    setPageJobs(jobs);
    setRetainedSpecialJobs((prev) =>
      mergePaginatedJobPostings(
        prev,
        mergePaginatedJobPostings(
          savedJobs,
          jobs.filter((job) => job.isExternal || job.isLiked || job.isApplied)
        )
      )
    );
  }, [jobs, savedJobs]);

  const [localProfiles, setLocalProfiles] = useState<CloudResumeProfile[]>(
    propProfiles ?? []
  );
  const [localActiveProfileId, setLocalActiveProfileId] = useState<string | null>(
    propActiveProfile?.id ?? null
  );

  // Kept mounted across split-pane transitions so clicking between roles preserves exact list scroll position
  const listScrollRef = useRef<HTMLDivElement>(null);

  const enabledSectors = useMemo(() => getEnabledSectors(), []);

  const activeSectorLabel =
    activeSector === "all"
      ? "All Sectors"
      : getSectorById(activeSector)?.name ?? activeSector;

  // Fallback cloud fetch only when JobBoard is mounted authenticated without parent-managed profiles
  useEffect(() => {
    if (isGuest || propProfiles !== undefined) return;
    let cancelled = false;
    fetchResumeProfiles()
      .then((payload) => {
        if (cancelled) return;
        setLocalProfiles(payload.profiles);
        setLocalActiveProfileId(payload.activeProfileId);
      })
      .catch(() => {
        // Ignore if unauthenticated or offline
      });
    return () => {
      cancelled = true;
    };
  }, [isGuest, propProfiles]);

  const profiles = propProfiles ?? localProfiles;
  const activeProfile =
    propActiveProfile !== undefined
      ? propActiveProfile
      : profiles.find((p) => p.id === localActiveProfileId) ??
        profiles.find((p) => p.isActive) ??
        profiles[0] ??
        null;

  const handleProfilesUpdated = (payload: ResumeProfilesPayload) => {
    if (onProfilesUpdated) {
      onProfilesUpdated(payload);
      return;
    }
    setLocalProfiles(payload.profiles);
    setLocalActiveProfileId(payload.activeProfileId);
  };

  const includeGlobalRemoteBoards = isWorldwideLocationQuery(
    locationQuery,
    locationOption
  );

  const currentApiUrl = useMemo(
    () =>
      buildPublicJobsApiUrl({
        page: currentPage,
        pageSize,
        searchQuery,
        locationQuery,
        locationOption,
        includeGlobalRemoteBoards,
        activeSector,
        selectedCompany,
        workplaceType,
        experienceLevel,
        employmentType,
        datePosted,
      }),
    [
      currentPage,
      pageSize,
      searchQuery,
      locationQuery,
      locationOption,
      includeGlobalRemoteBoards,
      activeSector,
      selectedCompany,
      workplaceType,
      experienceLevel,
      employmentType,
      datePosted,
    ]
  );

  const lastFetchedUrlRef = useRef<string>(currentApiUrl);

  // Server-side numbered pagination fetch when page, pageSize, or active filters change
  useEffect(() => {
    if (activeFeedTab !== "recommended") return;
    if (currentApiUrl === lastFetchedUrlRef.current) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIsPageLoading(true);
      setPageError(null);
      fetch(currentApiUrl, { signal: controller.signal })
        .then((res) => {
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          return res.json();
        })
        .then(
          (payload: {
            jobs?: JobPosting[];
            total?: number;
            totalCount?: number;
            totalPages?: number;
            page?: number;
          }) => {
            lastFetchedUrlRef.current = currentApiUrl;
            const incoming = Array.isArray(payload.jobs) ? payload.jobs : [];
            const nextTotal =
              typeof payload.totalCount === "number"
                ? payload.totalCount
                : typeof payload.total === "number"
                  ? payload.total
                  : incoming.length;
            const nextTotalPages =
              typeof payload.totalPages === "number"
                ? payload.totalPages
                : computeTotalPages(nextTotal, pageSize);
            setPageJobs(incoming);
            const specialIncoming = incoming.filter(
              (job) => job.isExternal || job.isLiked || job.isApplied
            );
            if (specialIncoming.length > 0) {
              setRetainedSpecialJobs((prev) =>
                mergePaginatedJobPostings(prev, specialIncoming)
              );
            }
            setTotalCount(nextTotal);
            setTotalPages(nextTotalPages);
          }
        )
        .catch((err) => {
          if ((err as { name?: string })?.name === "AbortError") return;
          setPageError(
            "Could not load Job Postings for this page. Please try again."
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsPageLoading(false);
          }
        });
    }, 120);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeFeedTab, currentApiUrl, pageSize]);

  // Hydrate Liked / Applied tabs directly from persisted user_job_states across the full catalog
  useEffect(() => {
    if (isGuest) return;
    if (activeFeedTab !== "liked" && activeFeedTab !== "applied") return;

    const controller = new AbortController();
    fetch(`/api/jobs?tab=${activeFeedTab}&limit=200&summary=true`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { jobs?: JobPosting[] } | null) => {
        if (!payload || !Array.isArray(payload.jobs) || payload.jobs.length === 0) {
          return;
        }
        const incomingById = new Map(payload.jobs.map((job) => [job.id, job]));
        setRetainedSpecialJobs((prev) => {
          const updated = prev.map((existing) => incomingById.get(existing.id) ?? existing);
          return mergePaginatedJobPostings(updated, payload.jobs!);
        });
      })
      .catch(() => {
        // Keep SSR-hydrated savedJobs fallback if background refresh fails
      });

    return () => {
      controller.abort();
    };
  }, [activeFeedTab, isGuest]);

  const allLoadedJobs = useMemo(
    () => mergePaginatedJobPostings(pageJobs, retainedSpecialJobs),
    [pageJobs, retainedSpecialJobs]
  );

  const scrollFeedToTop = () => {
    if (listScrollRef.current) {
      listScrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handlePageChange = (nextPage: number) => {
    const clamped = Math.min(Math.max(1, totalPages), Math.max(1, nextPage));
    if (clamped === currentPage) return;
    setCurrentPage(clamped);
    scrollFeedToTop();
  };

  const handlePageSizeChange = (nextSize: FeedPageSize) => {
    const normalized = normalizeFeedPageSize(nextSize);
    if (normalized === pageSize) return;
    setPageSize(normalized);
    setCurrentPage(DEFAULT_FEED_PAGE);
    scrollFeedToTop();
  };

  const shouldFetchDetail = needsJobPostingDetailFetch(
    { selectedId, selectedJobSnapshot },
    { allLoadedJobs, jobDetailCache }
  );

  // Fetch full Job Posting description on demand when opening a summary card
  useEffect(() => {
    if (!selectedId || !shouldFetchDetail) {
      setLoadingDetailId(null);
      return;
    }
    const controller = new AbortController();
    setLoadingDetailId(selectedId);
    fetch(`/api/jobs/${encodeURIComponent(selectedId)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { job?: JobPosting } | null) => {
        if (payload?.job) {
          const fullJob = payload.job;
          setJobDetailCache((prev) => ({
            ...prev,
            [selectedId]: fullJob,
          }));
          setSelectedJobSnapshot((prev) =>
            syncSelectedJobSnapshot(
              { selectedId, selectedJobSnapshot: prev },
              fullJob
            ).selectedJobSnapshot
          );
        }
      })
      .catch(() => {
        // Keep summary fallback if detail fetch fails or is aborted
      })
      .finally(() => {
        setLoadingDetailId((curr) => (curr === selectedId ? null : curr));
      });
    return () => {
      controller.abort();
    };
  }, [selectedId, shouldFetchDetail]);

  const stateMap = useMemo(() => {
    const map = new Map<string, FeedJobState>();
    for (const [id, st] of Object.entries(jobStateOverrides)) {
      map.set(id, st);
    }
    return map;
  }, [jobStateOverrides]);

  const tabCounts = useMemo(
    () => computeFeedTabCounts(allLoadedJobs, stateMap),
    [allLoadedJobs, stateMap]
  );

  const availableCompanies = useMemo(
    () => extractAvailableCompanies(allLoadedJobs),
    [allLoadedJobs]
  );

  // Live 4-axis Match Score + unified Location + full LinkedIn filter bar
  const filteredJobs = useMemo(() => {
    if (activeFeedTab === "recommended") {
      const baseFiltered = filterAndScoreDashboardJobs(pageJobs, {
        activeSector,
        searchQuery,
        locationQuery,
        locationOption,
        datePosted,
        company: selectedCompany,
        workplaceType,
        experienceLevel,
        employmentType,
        includeGlobalRemoteBoards,
        sortByMatch: isGuest ? false : sortByMatch,
        activeProfile: isGuest ? null : activeProfile,
        careerMemories: isGuest ? [] : careerMemories,
        candidate,
      });
      return filterJobsByFeedTab(baseFiltered, "recommended", stateMap);
    }

    const tabSubset = filterJobsByFeedTab(allLoadedJobs, activeFeedTab, stateMap);
    return filterAndScoreDashboardJobs(tabSubset, {
      activeSector: "all",
      searchQuery,
      locationQuery: "",
      locationOption: null,
      includeGlobalRemoteBoards: true,
      sortByMatch: isGuest ? false : sortByMatch,
      activeProfile: isGuest ? null : activeProfile,
      careerMemories: isGuest ? [] : careerMemories,
      candidate: candidate
        ? { ...candidate, hideRestrictedCitizenshipJobs: false, applyScope: "worldwide" }
        : null,
    });
  }, [
    activeFeedTab,
    pageJobs,
    allLoadedJobs,
    stateMap,
    activeSector,
    searchQuery,
    locationQuery,
    locationOption,
    datePosted,
    selectedCompany,
    workplaceType,
    experienceLevel,
    employmentType,
    includeGlobalRemoteBoards,
    sortByMatch,
    isGuest,
    activeProfile,
    careerMemories,
    candidate,
  ]);

  const toggleJobState = async (
    jobId: string,
    patch: { isLiked?: boolean; isApplied?: boolean }
  ) => {
    if (isGuest) {
      if (typeof window !== "undefined") {
        window.location.assign("/signup?next=%2Fdashboard");
      }
      return;
    }

    const baseJob = findJobPostingAcrossSources(jobId, {
      filteredJobs,
      allLoadedJobs,
      jobDetailCache,
      selectedJobSnapshot,
    });
    const prev = resolveJobState(
      baseJob ?? { id: jobId, isLiked: false, isApplied: false },
      stateMap
    );
    const nowIso = new Date().toISOString();
    const optimistic: FeedJobState = {
      isLiked: patch.isLiked ?? prev.isLiked,
      likedAt:
        patch.isLiked !== undefined
          ? patch.isLiked
            ? prev.likedAt ?? nowIso
            : null
          : prev.likedAt,
      isApplied: patch.isApplied ?? prev.isApplied,
      appliedAt:
        patch.isApplied !== undefined
          ? patch.isApplied
            ? prev.appliedAt ?? nowIso
            : null
          : prev.appliedAt,
    };

    setStateSaveError(null);
    setJobStateOverrides((curr) => ({ ...curr, [jobId]: optimistic }));
    if (baseJob) {
      setRetainedSpecialJobs((prevList) =>
        mergePaginatedJobPostings(prevList, [baseJob])
      );
    }

    const saveResult = await persistUserJobStateToggle(jobId, patch);
    if (saveResult.ok) {
      setJobStateOverrides((curr) => ({ ...curr, [jobId]: saveResult.state }));
    } else {
      setJobStateOverrides((curr) => ({ ...curr, [jobId]: prev }));
      setStateSaveError(saveResult.error);
    }
  };

  // Keep selected Job Posting pinned and dynamically scored across pagination, filters, and tabs
  const selected = useMemo(
    () =>
      resolveSelectedJobPosting(
        { selectedId, selectedJobSnapshot },
        {
          filteredJobs,
          allLoadedJobs,
          jobDetailCache,
          isGuest,
          activeProfile,
          careerMemories,
          candidate,
        }
      ),
    [
      selectedId,
      selectedJobSnapshot,
      filteredJobs,
      allLoadedJobs,
      jobDetailCache,
      isGuest,
      activeProfile,
      careerMemories,
      candidate,
    ]
  );

  const detailCompanyJobs = useMemo(
    () => buildCompanyContextJobs(allLoadedJobs, selected),
    [allLoadedJobs, selected]
  );

  const selectionSourcesRef = useRef({
    jobs,
    savedJobs,
    filteredJobs,
    allLoadedJobs,
    jobDetailCache,
    selectedJobSnapshot,
  });
  selectionSourcesRef.current = {
    jobs,
    savedJobs,
    filteredJobs,
    allLoadedJobs,
    jobDetailCache,
    selectedJobSnapshot,
  };

  useEffect(() => {
    if (!externalSelectedJobId) return;
    const sources = selectionSourcesRef.current;
    const nextSelection = selectJobPosting(externalSelectedJobId, {
      filteredJobs: sources.filteredJobs,
      allLoadedJobs: mergePaginatedJobPostings(
        sources.jobs,
        mergePaginatedJobPostings(sources.allLoadedJobs, sources.savedJobs)
      ),
      jobDetailCache: sources.jobDetailCache,
      selectedJobSnapshot: sources.selectedJobSnapshot,
    });
    setSelectedId(nextSelection.selectedId);
    setSelectedJobSnapshot(nextSelection.selectedJobSnapshot);
    if (nextSelection.selectedJobSnapshot && isExternalJobPosting(nextSelection.selectedJobSnapshot)) {
      setActiveFeedTab("external");
    }
    onSelectionChange?.(Boolean(nextSelection.selectedJobSnapshot));
  }, [externalSelectedJobId, onSelectionChange]);

  const selectJob = (id: string | null) => {
    const nextSelection = selectJobPosting(id, {
      filteredJobs,
      allLoadedJobs,
      jobDetailCache,
      selectedJobSnapshot,
    });
    setSelectedId(nextSelection.selectedId);
    setSelectedJobSnapshot(nextSelection.selectedJobSnapshot);
    onSelectionChange?.(Boolean(nextSelection.selectedJobSnapshot));
  };

  // Dropdown options
  const datePostedOptions: DropdownPillOption[] = useMemo(
    () => DATE_POSTED_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
    []
  );

  const companyOptions: DropdownPillOption[] = useMemo(
    () => [
      { value: "all", label: "All companies" },
      ...availableCompanies.map((c) => ({
        value: c.name,
        label: c.name,
        count: c.count,
      })),
    ],
    [availableCompanies]
  );

  const workplaceOptions: DropdownPillOption[] = useMemo(
    () => [
      { value: "all", label: "All workplaces" },
      ...WORKPLACE_TYPE_OPTIONS.filter((o) => o.value !== "all").map((o) => ({
        value: o.value,
        label: o.label,
      })),
    ],
    []
  );

  const experienceOptions: DropdownPillOption[] = useMemo(
    () =>
      EXPERIENCE_TIERS.map((tier) => ({
        value: tier.id,
        label: tier.shortLabel,
        subtitle: tier.yearsRange || undefined,
      })),
    []
  );

  const employmentOptions: DropdownPillOption[] = useMemo(
    () => [
      { value: "all", label: "All types" },
      ...EMPLOYMENT_TYPE_OPTIONS.filter((o) => o.value !== "all").map((o) => ({
        value: o.value,
        label: o.label,
      })),
    ],
    []
  );

  const sectorOptions: DropdownPillOption[] = useMemo(
    () => [
      { value: "all", label: "All Sectors" },
      ...enabledSectors.map((sec) => ({ value: sec.id, label: sec.name })),
    ],
    [enabledSectors]
  );

  const hasNonDefaultFilters =
    Boolean(searchQuery.trim()) ||
    locationQuery !== DEFAULT_FEED_LOCATION.label ||
    datePosted !== "any" ||
    selectedCompany !== "all" ||
    workplaceType !== "all" ||
    experienceLevel !== "" ||
    employmentType !== "all" ||
    activeSector !== "all";

  const resetAllFilters = () => {
    setSearchQuery("");
    setLocationQuery(DEFAULT_FEED_LOCATION.label);
    setLocationOption(DEFAULT_FEED_LOCATION);
    setDatePosted("any");
    setSelectedCompany("all");
    setWorkplaceType("all");
    setExperienceLevel("");
    setEmploymentType("all");
    setActiveSector("all");
    setCurrentPage(DEFAULT_FEED_PAGE);
  };

  const isSplitPane = Boolean(selected);
  const prevIsSplitPaneRef = useRef<boolean>(isSplitPane);

  useEffect(() => {
    if (prevIsSplitPaneRef.current !== isSplitPane) {
      prevIsSplitPaneRef.current = isSplitPane;
      onSelectionChange?.(isSplitPane);
    }
  }, [isSplitPane, onSelectionChange]);

  return (
    <div className="flex h-full min-w-0 flex-col space-y-4">
      {/* Compact Header Row */}
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
          Job Feed
        </h1>
        <p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-slate">
          {isGuest ? (
            <span className="min-w-0">
              Browsing live Job Postings in{" "}
              <span className="font-semibold text-sky-deep">Guest Preview</span>.{" "}
              <Link
                href="/signup?next=%2Fdashboard"
                className="font-semibold text-sky-deep underline"
              >
                Sign up free
              </Link>{" "}
              for personalized Match Scores &amp; AI tailoring.
            </span>
          ) : activeProfile ? (
            <>
              <span className="shrink-0">Scoring against Active Resume:</span>
              <strong
                data-testid="job-feed-active-resume-name"
                title={activeProfile.name}
                className="min-w-0 truncate font-semibold text-sky-deep"
              >
                {activeProfile.name}
              </strong>
            </>
          ) : (
            <span className="min-w-0">
              No Active Resume yet —{" "}
              <Link href="/cv-customizer" className="font-semibold text-sky-deep underline">
                upload or create one
              </Link>{" "}
              to see your 0–100 Match Scores.
            </span>
          )}
        </p>
      </div>

      {/* Single-Line Status Tabs + Add External Job + Sort Controls */}
      <div
        data-testid="job-feed-toolbar-row"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5 lg:flex-nowrap"
      >
        <div
          role="tablist"
          aria-label="Job feed status tabs"
          className="flex min-w-0 flex-wrap items-center gap-1 lg:flex-nowrap"
        >
          {FEED_TAB_DEFINITIONS.map((tab) => {
            const isActive = activeFeedTab === tab.id;
            const count =
              tab.id === "recommended" && totalCount > pageJobs.length
                ? totalCount
                : tabCounts[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`feed-tab-${tab.id}`}
                onClick={() => setActiveFeedTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold transition-all ${
                  isActive
                    ? "bg-sky-deep text-white shadow-2xs"
                    : "border border-line bg-white text-slate hover:border-sky-deep/35 hover:text-ink"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    isActive
                      ? "bg-white/20 text-white"
                      : "bg-surface-raised text-slate"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:flex-nowrap">
          {!isGuest && onAddJobClick ? (
            <button
              type="button"
              onClick={onAddJobClick}
              className="whitespace-nowrap rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-sky-deep transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/45"
            >
              + Add External Job
            </button>
          ) : (
            <Link
              href={getGuestGatedHref("/dashboard/add-job", isGuest, "signup")}
              className="whitespace-nowrap rounded-full border border-line bg-white px-2.5 py-1 text-xs font-semibold text-sky-deep transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/45"
            >
              + Add External Job
            </Link>
          )}

          <div className="flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-white p-0.5 shadow-2xs">
            <button
              type="button"
              onClick={() => setSortByMatch(false)}
              className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold transition-all ${
                !sortByMatch || isGuest
                  ? "bg-sky-soft text-sky-deep"
                  : "text-slate hover:text-ink"
              }`}
            >
              Most recent
            </button>
            {isGuest ? (
              <Link
                href="/signup?next=%2Fdashboard"
                className="whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold text-slate transition-all hover:text-sky-deep"
                title="Sign up to sort by Match Score"
              >
                Best Match
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => setSortByMatch(true)}
                className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold transition-all ${
                  sortByMatch
                    ? "bg-sky-soft text-sky-deep"
                    : "text-slate hover:text-ink"
                }`}
              >
                Best Match
              </button>
            )}
          </div>
        </div>
      </div>

      {/* LinkedIn + Jobright Unified Filter Bar */}
      <section
        aria-label="Job Feed filters"
        className="space-y-3 rounded-2xl border border-line bg-white/95 p-3.5 shadow-sm shadow-ink/5 backdrop-blur-xs"
      >
        {/* Primary Search Row: Role/Keyword + Unified Flagged Location Autocomplete */}
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[minmax(0,1.25fr)_minmax(240px,0.95fr)]">
          <div className="relative flex items-center rounded-xl border border-line bg-surface-raised/40 px-3 py-2 transition-colors focus-within:border-sky-deep focus-within:bg-white focus-within:ring-2 focus-within:ring-sky-soft">
            <svg
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
              className="mr-2 h-4 w-4 shrink-0 text-slate/70"
            >
              <circle
                cx="9"
                cy="9"
                r="5.75"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path
                d="m13.5 13.5 3.25 3.25"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
            <input
              type="text"
              aria-label="Search roles, skills, or companies"
              placeholder="Search title, skill, or keyword (e.g. Data Analyst, SQL)..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(DEFAULT_FEED_PAGE);
              }}
              className="w-full bg-transparent text-xs font-medium text-ink placeholder:font-normal placeholder:text-slate/70 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => {
                  setSearchQuery("");
                  setCurrentPage(DEFAULT_FEED_PAGE);
                }}
                className="ml-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate/70 hover:bg-ink/5 hover:text-ink"
              >
                ×
              </button>
            )}
          </div>

          <LocationSearchInput
            aria-label="Location filter"
            variant="compact"
            value={locationQuery}
            selectedOption={locationOption}
            includeWorldwide={true}
            includeRemote={true}
            clearable={true}
            placeholder="City, country, Remote, or Worldwide..."
            onChange={(nextText) => {
              setLocationQuery(nextText);
              setLocationOption(null);
              setCurrentPage(DEFAULT_FEED_PAGE);
            }}
            onSelect={(option) => {
              setLocationQuery(option.label);
              setLocationOption(option);
              setCurrentPage(DEFAULT_FEED_PAGE);
            }}
            onClear={() => {
              setLocationQuery("");
              setLocationOption(null);
              setCurrentPage(DEFAULT_FEED_PAGE);
            }}
          />
        </div>

        {/* LinkedIn Filter Pill Dropdowns Row */}
        <div className="flex flex-wrap items-center gap-2">
          <FilterDropdownPill
            label="Date posted"
            value={datePosted}
            defaultValue="any"
            options={datePostedOptions}
            onChange={(v) => {
              setDatePosted(v as DatePostedFilter);
              setCurrentPage(DEFAULT_FEED_PAGE);
            }}
          />

          <FilterDropdownPill
            label="Company"
            value={selectedCompany}
            defaultValue="all"
            options={companyOptions}
            searchable={true}
            searchPlaceholder="Search company..."
            onChange={(v) => {
              setSelectedCompany(v);
              setCurrentPage(DEFAULT_FEED_PAGE);
            }}
          />

          <FilterDropdownPill
            label="Workplace"
            value={workplaceType}
            defaultValue="all"
            options={workplaceOptions}
            onChange={(v) => {
              setWorkplaceType(v as WorkplaceTypeFilter);
              setCurrentPage(DEFAULT_FEED_PAGE);
            }}
          />

          <FilterDropdownPill
            label="Experience"
            value={experienceLevel}
            defaultValue=""
            options={experienceOptions}
            onChange={(v) => {
              setExperienceLevel(v);
              setCurrentPage(DEFAULT_FEED_PAGE);
            }}
          />

          <FilterDropdownPill
            label="Employment"
            value={employmentType}
            defaultValue="all"
            options={employmentOptions}
            onChange={(v) => {
              setEmploymentType(v as EmploymentTypeFilter);
              setCurrentPage(DEFAULT_FEED_PAGE);
            }}
          />

          <FilterDropdownPill
            label="Sector"
            value={activeSector}
            defaultValue="all"
            options={sectorOptions}
            onChange={(v) => {
              setActiveSector(v);
              setCurrentPage(DEFAULT_FEED_PAGE);
            }}
          />

          {hasNonDefaultFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="ml-auto rounded-full px-3 py-1.5 text-xs font-semibold text-slate transition-colors hover:bg-surface-raised hover:text-ink"
            >
              Reset
            </button>
          )}
        </div>
      </section>

      {stateSaveError && (
        <div
          role="alert"
          data-testid="job-state-error"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
        >
          <span>{stateSaveError}</span>
          <button
            type="button"
            aria-label="Dismiss status error"
            onClick={() => setStateSaveError(null)}
            className="shrink-0 rounded-full px-1.5 py-0.5 text-rose-700 transition-colors hover:bg-rose-100 hover:text-rose-900"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Feed / LinkedIn Split-Pane Workspace */}
      <div
        data-testid="split-pane-container"
        className={
          isSplitPane
            ? "grid min-h-0 flex-1 grid-cols-1 gap-4 lg:h-[calc(100dvh-13rem)] lg:min-h-[480px] lg:max-h-[calc(100dvh-2rem)] lg:grid-cols-[minmax(340px,410px)_minmax(0,1fr)] lg:items-start lg:overflow-hidden"
            : "flex min-h-0 flex-1 flex-col"
        }
      >
        {/* Persistent Scrollable Job List Column (stays mounted across role switches to preserve scrollTop) */}
        <div
          ref={listScrollRef}
          data-testid="job-list-scroll-pane"
          className={`min-h-0 min-w-0 space-y-2.5 ${
            isSplitPane
              ? "hidden lg:block lg:h-full lg:overflow-y-auto lg:pr-1.5"
              : "w-full"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate">
            <span>
              Showing <strong className="text-ink">{filteredJobs.length}</strong>{" "}
              {activeFeedTab === "recommended" && totalCount > filteredJobs.length ? (
                <>
                  of <strong className="text-ink">{totalCount}</strong>{" "}
                </>
              ) : null}
              {filteredJobs.length === 1 ? "Job Posting" : "Job Postings"}
              {locationQuery ? (
                <>
                  {" "}
                  in <strong className="text-ink">{locationQuery}</strong>
                </>
              ) : null}
              {activeSector !== "all" ? ` · ${activeSectorLabel}` : ""}
            </span>

            {!includeGlobalRemoteBoards && (
              <button
                type="button"
                onClick={() => {
                  setLocationQuery(WORLDWIDE_LOCATION_OPTION.label);
                  setLocationOption(WORLDWIDE_LOCATION_OPTION);
                  setCurrentPage(DEFAULT_FEED_PAGE);
                }}
                className="text-[11px] font-medium text-sky-deep hover:underline"
              >
                Expand to Worldwide
              </button>
            )}
          </div>

          {activeFeedTab === "recommended" && totalCount > 0 && (
            <JobPaginationBar
              position="top"
              page={currentPage}
              pageSize={pageSize}
              totalCount={totalCount}
              totalPages={totalPages}
              isLoading={isPageLoading}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
            />
          )}

          {pageError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {pageError}
            </div>
          )}

          {filteredJobs.length === 0 ? (
            <div className="rounded-2xl border border-line bg-white px-6 py-14 text-center shadow-sm shadow-ink/5">
              <WindLines className="mx-auto mb-4 h-7 w-28 text-sky" />
              <p className="font-display text-base font-bold text-ink">
                No matching Job Postings found.
              </p>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate">
                Try switching Location to{" "}
                <strong className="text-ink">Mexico</strong> or{" "}
                <strong className="text-ink">Worldwide</strong>, or reset your active
                filter pills.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {!includeGlobalRemoteBoards && (
                  <button
                    type="button"
                    onClick={() => {
                      setLocationQuery(WORLDWIDE_LOCATION_OPTION.label);
                      setLocationOption(WORLDWIDE_LOCATION_OPTION);
                      setCurrentPage(DEFAULT_FEED_PAGE);
                    }}
                    className="rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky"
                  >
                    Search Worldwide
                  </button>
                )}
                {hasNonDefaultFilters && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="rounded-full border border-line bg-white px-4 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-raised"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className={isPageLoading ? "space-y-2.5 opacity-60 transition-opacity" : "space-y-2.5"}>
                {filteredJobs.map((job) => {
                  const jobState = resolveJobState(job, stateMap);
                  return (
                    <JobBoardCard
                      key={job.id}
                      job={job}
                      isSelected={job.id === selectedId}
                      compact={isSplitPane}
                      isGuest={isGuest}
                      hasActiveResume={Boolean(activeProfile)}
                      isLiked={jobState.isLiked}
                      isApplied={jobState.isApplied}
                      onSelect={() => selectJob(job.id)}
                      onToggleLike={(jobId, nextLiked) => {
                        void toggleJobState(jobId, { isLiked: nextLiked });
                      }}
                    />
                  );
                })}
              </div>
              {activeFeedTab === "recommended" && totalCount > 0 && (
                <div className="pt-1 pb-4">
                  <JobPaginationBar
                    position="bottom"
                    page={currentPage}
                    pageSize={pageSize}
                    totalCount={totalCount}
                    totalPages={totalPages}
                    isLoading={isPageLoading}
                    onPageChange={handlePageChange}
                    onPageSizeChange={handlePageSizeChange}
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Split-Pane Jobright Detail Panel */}
        {selected && (
          <div
            data-testid="job-detail-scroll-pane"
            className="min-h-0 min-w-0 lg:sticky lg:top-4 lg:flex lg:max-h-full lg:flex-col lg:overflow-hidden"
          >
            <JobBoardDetail
              job={selected}
              allJobs={detailCompanyJobs}
              isLoadingDescription={loadingDetailId === selected.id}
              onBack={() => selectJob(null)}
              onSelectJob={(nextJobId) => selectJob(nextJobId)}
              onCustomizeResume={onCustomizeResume}
              profiles={profiles}
              activeProfile={activeProfile}
              careerMemories={careerMemories}
              candidate={candidate}
              isGuest={isGuest}
              isLiked={resolveJobState(selected, stateMap).isLiked}
              isApplied={resolveJobState(selected, stateMap).isApplied}
              onToggleLike={(jobId, nextLiked) => {
                void toggleJobState(jobId, { isLiked: nextLiked });
              }}
              onToggleApplied={(jobId, nextApplied) => {
                void toggleJobState(jobId, { isApplied: nextApplied });
              }}
              onProfilesUpdated={handleProfilesUpdated}
            />
          </div>
        )}
      </div>
    </div>
  );
}
