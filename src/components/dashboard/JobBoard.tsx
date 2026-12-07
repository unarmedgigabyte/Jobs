"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { JobBoardCard } from "./JobBoardCard";
import { JobBoardDetail } from "./JobBoardDetail";
import { FilterDropdownPill, type DropdownPillOption } from "./FilterDropdownPill";
import { WindLines } from "./WindLines";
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
  mergeJobPostingDetail,
  mergePaginatedJobPostings,
  type CandidateDashboardContext,
} from "@/lib/dashboard-jobs";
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
import { buildAtsBrowserSearchLinks } from "@/lib/ats-browser-links";
import {
  computeFeedTabCounts,
  FEED_TAB_DEFINITIONS,
  filterJobsByFeedTab,
  resolveJobState,
  type FeedJobState,
  type FeedTabId,
} from "@/lib/job-feed-tabs";

export interface JobBoardProps {
  jobs: JobPosting[];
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

const PAGINATED_PAGE_SIZE = 50;

export function JobBoard({
  jobs,
  totalPublicJobs,
  hasMorePublicJobs = false,
  profiles: propProfiles,
  activeProfile: propActiveProfile,
  careerMemories = [],
  candidate = null,
  isGuest = false,
  initialSearchQuery = "",
  initialLocationQuery = "",
  initialExperienceLevel = "",
  initialSelectedJobId = null,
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

  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedJobId && jobs.some((job) => job.id === initialSelectedJobId)
      ? initialSelectedJobId
      : null
  );

  useEffect(() => {
    if (!externalSelectedJobId) return;
    setSelectedId(externalSelectedJobId);
    onSelectionChange?.(true);
  }, [externalSelectedJobId, onSelectionChange]);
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
  const [includeUnlistedExperience, setIncludeUnlistedExperience] =
    useState<boolean>(true);
  const [employmentType, setEmploymentType] = useState<EmploymentTypeFilter>("all");
  const [activeSector, setActiveSector] = useState<string>("all");
  const [sortByMatch, setSortByMatch] = useState<boolean>(false);
  const [activeFeedTab, setActiveFeedTab] = useState<FeedTabId>("recommended");
  const [jobStateOverrides, setJobStateOverrides] = useState<
    Record<string, FeedJobState>
  >({});
  const [extraPublicJobs, setExtraPublicJobs] = useState<JobPosting[]>([]);
  const [publicTotalCount, setPublicTotalCount] = useState<number>(
    totalPublicJobs ?? jobs.length
  );
  const [hasMorePublic, setHasMorePublic] = useState<boolean>(hasMorePublicJobs);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [regionalOffset, setRegionalOffset] = useState<number>(() =>
    jobs.filter((job) => !job.isExternal).length
  );
  const [worldwideOffset, setWorldwideOffset] = useState<number>(0);
  const worldwideFetchedRef = useRef(false);
  const [jobDetailCache, setJobDetailCache] = useState<
    Record<string, JobPosting>
  >({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);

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

  // Hydrate global remote boards on demand when user expands from default Mexico feed to Worldwide
  useEffect(() => {
    if (!includeGlobalRemoteBoards || worldwideFetchedRef.current) return;
    worldwideFetchedRef.current = true;
    const controller = new AbortController();
    fetch(`/api/jobs?location=Worldwide&limit=${PAGINATED_PAGE_SIZE}&offset=0&summary=true`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { jobs?: JobPosting[]; total?: number; hasMore?: boolean } | null) => {
        if (payload && Array.isArray(payload.jobs)) {
          setExtraPublicJobs((prev) => mergePaginatedJobPostings(prev, payload.jobs!));
          setWorldwideOffset(payload.jobs.length);
          if (typeof payload.total === "number") {
            setPublicTotalCount(payload.total);
          }
          if (typeof payload.hasMore === "boolean") {
            setHasMorePublic(payload.hasMore);
          }
        }
      })
      .catch(() => {
        // Non-fatal; keep existing jobs
      });
    return () => {
      controller.abort();
    };
  }, [includeGlobalRemoteBoards]);

  const allLoadedJobs = useMemo(
    () => mergePaginatedJobPostings(jobs, extraPublicJobs),
    [jobs, extraPublicJobs]
  );

  const handleLoadMoreJobs = async () => {
    if (isLoadingMore || !hasMorePublic) return;
    setIsLoadingMore(true);
    setLoadMoreError(null);
    const params = new URLSearchParams({
      limit: String(PAGINATED_PAGE_SIZE),
      summary: "true",
    });
    if (includeGlobalRemoteBoards) {
      params.set("location", "Worldwide");
      params.set("offset", String(worldwideOffset));
    } else {
      params.set("regionalOnly", "true");
      params.set("offset", String(regionalOffset));
    }
    try {
      const res = await fetch(`/api/jobs?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const payload = (await res.json()) as {
        jobs?: JobPosting[];
        total?: number;
        hasMore?: boolean;
      };
      const incoming = Array.isArray(payload.jobs) ? payload.jobs : [];
      setExtraPublicJobs((prev) => mergePaginatedJobPostings(prev, incoming));
      if (includeGlobalRemoteBoards) {
        setWorldwideOffset((prev) => prev + incoming.length);
      } else {
        setRegionalOffset((prev) => prev + incoming.length);
      }
      if (typeof payload.total === "number") {
        setPublicTotalCount(payload.total);
      }
      setHasMorePublic(Boolean(payload.hasMore));
    } catch {
      setLoadMoreError("Could not load additional Job Postings. Please try again.");
    } finally {
      setIsLoadingMore(false);
    }
  };

  // Fetch full Job Posting description on demand when opening a summary card
  useEffect(() => {
    if (!selectedId) {
      setLoadingDetailId(null);
      return;
    }
    const targetJob = allLoadedJobs.find((job) => job.id === selectedId);
    if (!targetJob || !targetJob.isSummary || jobDetailCache[selectedId]) {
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
          setJobDetailCache((prev) => ({
            ...prev,
            [selectedId]: payload.job!,
          }));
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
  }, [selectedId, allLoadedJobs, jobDetailCache]);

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

    const baseJob = allLoadedJobs.find((j) => j.id === jobId);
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

    setJobStateOverrides((curr) => ({ ...curr, [jobId]: optimistic }));

    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/state`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as { state?: FeedJobState };
      if (data.state) {
        setJobStateOverrides((curr) => ({ ...curr, [jobId]: data.state! }));
      }
    } catch {
      setJobStateOverrides((curr) => ({ ...curr, [jobId]: prev }));
    }
  };

  const availableCompanies = useMemo(
    () => extractAvailableCompanies(allLoadedJobs),
    [allLoadedJobs]
  );

  // Live 4-axis Match Score + unified Location + full LinkedIn filter bar
  const filteredJobs = useMemo(() => {
    if (activeFeedTab === "recommended") {
      const baseFiltered = filterAndScoreDashboardJobs(allLoadedJobs, {
        activeSector,
        searchQuery,
        locationQuery,
        locationOption,
        datePosted,
        company: selectedCompany,
        workplaceType,
        experienceLevel,
        includeUnlistedExperience,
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
    includeUnlistedExperience,
    employmentType,
    includeGlobalRemoteBoards,
    sortByMatch,
    isGuest,
    activeProfile,
    careerMemories,
    candidate,
  ]);

  const atsBrowserLinks = useMemo(
    () =>
      buildAtsBrowserSearchLinks({
        role: searchQuery,
        location: locationQuery,
        sector: activeSector,
      }),
    [searchQuery, locationQuery, activeSector]
  );

  // Keep selected Job Posting dynamically scored against the current Active Resume
  const selected = useMemo(() => {
    if (!selectedId) return null;
    const cachedDetail = jobDetailCache[selectedId];
    const baseInFiltered = filteredJobs.find((job) => job.id === selectedId);
    const baseRaw = baseInFiltered ?? allLoadedJobs.find((job) => job.id === selectedId);
    if (!baseRaw) return null;
    if (!cachedDetail && baseInFiltered) return baseInFiltered;

    const hydrated = cachedDetail ? mergeJobPostingDetail(baseRaw, cachedDetail) : baseRaw;
    const rescored = filterAndScoreDashboardJobs([hydrated], {
      activeSector: "all",
      includeGlobalRemoteBoards: true,
      activeProfile: isGuest ? null : activeProfile,
      careerMemories: isGuest ? [] : careerMemories,
      candidate: candidate
        ? { ...candidate, hideRestrictedCitizenshipJobs: false, applyScope: "worldwide" }
        : null,
    });
    return rescored[0] ?? hydrated;
  }, [
    selectedId,
    filteredJobs,
    allLoadedJobs,
    jobDetailCache,
    isGuest,
    activeProfile,
    careerMemories,
    candidate,
  ]);

  const selectJob = (id: string | null) => {
    setSelectedId(id);
    onSelectionChange?.(Boolean(id));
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
    !includeUnlistedExperience ||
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
    setIncludeUnlistedExperience(true);
    setEmploymentType("all");
    setActiveSector("all");
  };

  const isSplitPane = Boolean(selected);

  return (
    <div className="flex h-full min-w-0 flex-col space-y-4">
      {/* Compact Header Row */}
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            Job Feed
          </h1>
          <p className="mt-0.5 text-xs text-slate">
            {isGuest ? (
              <>
                Browsing live Job Postings in{" "}
                <span className="font-semibold text-sky-deep">Guest Preview</span>.{" "}
                <Link
                  href="/signup?next=%2Fdashboard"
                  className="font-semibold text-sky-deep underline"
                >
                  Sign up free
                </Link>{" "}
                for personalized Match Scores &amp; AI tailoring.
              </>
            ) : activeProfile ? (
              <>
                Scoring against Active Resume:{" "}
                <strong className="font-semibold text-sky-deep">
                  {activeProfile.name}
                </strong>
              </>
            ) : (
              <>
                No Active Resume yet —{" "}
                <Link href="/cv-customizer" className="font-semibold text-sky-deep underline">
                  upload or create one
                </Link>{" "}
                to see your 0–100 Match Scores.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isGuest && onAddJobClick ? (
            <button
              type="button"
              onClick={onAddJobClick}
              className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/45"
            >
              + Add External Job
            </button>
          ) : (
            <Link
              href={getGuestGatedHref("/dashboard/add-job", isGuest, "signup")}
              className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/45"
            >
              + Add External Job
            </Link>
          )}

          <div className="flex items-center gap-1 rounded-full border border-line bg-white p-1 shadow-2xs">
            <button
              type="button"
              onClick={() => setSortByMatch(false)}
              className={`rounded-full px-3.5 py-1 text-xs font-semibold transition-all ${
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
                className="rounded-full px-3.5 py-1 text-xs font-semibold text-slate transition-all hover:text-sky-deep"
                title="Sign up to sort by Match Score"
              >
                Best Match Score
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => setSortByMatch(true)}
                className={`rounded-full px-3.5 py-1 text-xs font-semibold transition-all ${
                  sortByMatch
                    ? "bg-sky-soft text-sky-deep"
                    : "text-slate hover:text-ink"
                }`}
              >
                Best Match Score
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Jobright-Style Status Tabs: Recommended, Liked, Applied, External */}
      <div
        role="tablist"
        aria-label="Job feed status tabs"
        className="flex flex-wrap items-center gap-1.5 border-b border-line pb-2.5"
      >
        {FEED_TAB_DEFINITIONS.map((tab) => {
          const isActive = activeFeedTab === tab.id;
          const count = tabCounts[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`feed-tab-${tab.id}`}
              onClick={() => setActiveFeedTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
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
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-transparent text-xs font-medium text-ink placeholder:font-normal placeholder:text-slate/70 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => setSearchQuery("")}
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
            }}
            onSelect={(option) => {
              setLocationQuery(option.label);
              setLocationOption(option);
            }}
            onClear={() => {
              setLocationQuery("");
              setLocationOption(null);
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
            onChange={(v) => setDatePosted(v as DatePostedFilter)}
          />

          <FilterDropdownPill
            label="Company"
            value={selectedCompany}
            defaultValue="all"
            options={companyOptions}
            searchable={true}
            searchPlaceholder="Search company..."
            onChange={(v) => setSelectedCompany(v)}
          />

          <FilterDropdownPill
            label="Workplace"
            value={workplaceType}
            defaultValue="all"
            options={workplaceOptions}
            onChange={(v) => setWorkplaceType(v as WorkplaceTypeFilter)}
          />

          <FilterDropdownPill
            label="Experience"
            value={experienceLevel}
            defaultValue=""
            options={experienceOptions}
            onChange={(v) => setExperienceLevel(v)}
          />

          {experienceLevel && (
            <label
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                includeUnlistedExperience
                  ? "border-sky-deep/35 bg-sky-soft/60 text-sky-deep"
                  : "border-line bg-white text-slate hover:border-sky-deep/30 hover:text-ink"
              }`}
              title="Ranks explicit experience matches first and shows Experience unlisted roles below them"
            >
              <input
                type="checkbox"
                checked={includeUnlistedExperience}
                onChange={(e) => setIncludeUnlistedExperience(e.target.checked)}
                className="h-3.5 w-3.5 accent-sky-deep"
              />
              <span>Include unlisted experience</span>
            </label>
          )}

          <FilterDropdownPill
            label="Employment"
            value={employmentType}
            defaultValue="all"
            options={employmentOptions}
            onChange={(v) => setEmploymentType(v as EmploymentTypeFilter)}
          />

          <FilterDropdownPill
            label="Sector"
            value={activeSector}
            defaultValue="all"
            options={sectorOptions}
            onChange={(v) => setActiveSector(v)}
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

        {/* 1-Click Browser Google site: ATS Launch Links (zero server-side scraping) */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-2.5 text-[11px]">
          <span className="font-semibold text-slate">Search ATS in Google:</span>
          {atsBrowserLinks.map((link) => (
            <a
              key={link.id}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              title={`Open Google search in your browser: ${link.query}`}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-raised/60 px-2.5 py-0.5 font-medium text-ink/85 transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/50 hover:text-sky-deep"
            >
              <span>{link.label}</span>
              <span aria-hidden="true" className="text-[10px] opacity-75">
                ↗
              </span>
            </a>
          ))}
        </div>
      </section>

      {/* Main Feed / LinkedIn Split-Pane Workspace */}
      <div
        data-testid="split-pane-container"
        className={
          isSplitPane
            ? "grid min-h-0 flex-1 grid-cols-1 gap-4 lg:h-[calc(100dvh-20.5rem)] lg:min-h-[460px] lg:grid-cols-[minmax(340px,410px)_minmax(0,1fr)] lg:items-start lg:overflow-hidden"
            : "flex min-h-0 flex-1 flex-col"
        }
      >
        {/* Persistent Scrollable Job List Column (stays mounted across role switches to preserve scrollTop) */}
        <div
          ref={listScrollRef}
          data-testid="job-list-scroll-pane"
          className={`min-w-0 space-y-2.5 ${
            isSplitPane
              ? "hidden lg:block lg:h-full lg:overflow-y-auto lg:pr-1.5"
              : "w-full"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate">
            <span>
              Showing <strong className="text-ink">{filteredJobs.length}</strong>{" "}
              {hasMorePublic && publicTotalCount > allLoadedJobs.length ? (
                <>
                  of <strong className="text-ink">{publicTotalCount}</strong>{" "}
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
                }}
                className="text-[11px] font-medium text-sky-deep hover:underline"
              >
                Expand to Worldwide
              </button>
            )}
          </div>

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
              {hasMorePublic && activeFeedTab === "recommended" && (
                <div className="flex flex-col items-center gap-2 pt-2 pb-4">
                  {loadMoreError && (
                    <p className="text-xs text-rose-700">{loadMoreError}</p>
                  )}
                  <button
                    type="button"
                    data-testid="load-more-jobs-button"
                    disabled={isLoadingMore}
                    onClick={() => void handleLoadMoreJobs()}
                    className="rounded-full border border-line bg-white px-5 py-2 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/45 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isLoadingMore
                      ? "Loading more Job Postings..."
                      : `Load more Job Postings (${Math.max(0, publicTotalCount - allLoadedJobs.length)} remaining)`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Split-Pane Jobright Detail Panel */}
        {selected && (
          <div
            data-testid="job-detail-scroll-pane"
            className="min-h-0 min-w-0 lg:max-h-full lg:flex lg:flex-col lg:overflow-hidden"
          >
            <JobBoardDetail
              job={selected}
              allJobs={allLoadedJobs}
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
