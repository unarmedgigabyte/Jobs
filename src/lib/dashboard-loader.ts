import { unstable_cache } from "next/cache";
import type { TableRow } from "@/lib/db-types";
import {
  createClient,
  createPublicAnonClient,
  getRequestAuthUser,
} from "@/lib/supabase/server";
import {
  applyExcludeGlobalMiddlemanBoards,
  applyMexicoRegionalCountryFilter,
  mapJobPostingRow,
  mapJobPostingSummaryRow,
  PUBLIC_JOBS_CACHE_TAG,
} from "@/lib/public-jobs";
import {
  computePaginationRange,
  computeTotalPages,
  DEFAULT_FEED_PAGE,
  DEFAULT_FEED_PAGE_SIZE,
  normalizeFeedPage,
  normalizeFeedPageSize,
  type FeedPageSize,
} from "@/lib/feed-pagination";
import {
  listResumeProfiles,
  type ResumeProfilesSupabaseClient,
} from "@/lib/resume-profiles";
import {
  mapCareerMemoryRow,
  type CareerMemoryRecord,
} from "@/lib/career-memory-types";
import {
  normalizeLanguageProficiencies,
  type LanguageProficiencyEntry,
} from "@/lib/structured-resume";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import { mapUserJobStateRow, type UserJobStateRecord } from "@/lib/user-job-states";
import {
  DEFAULT_CANDIDATE_DASHBOARD_CONTEXT,
  isWorldwideLocationQuery,
  type CandidateDashboardContext,
} from "@/lib/dashboard-jobs";

export interface DashboardPageData {
  jobs: JobPosting[];
  /** All Liked and Applied Job Postings hydrated directly from user_job_states across the full catalog. */
  savedJobs: JobPosting[];
  page: number;
  pageSize: FeedPageSize;
  totalCount: number;
  totalPages: number;
  totalPublicJobs: number;
  hasMorePublicJobs: boolean;
  fullName: string | null;
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
  careerMemories: CareerMemoryRecord[];
  candidate: CandidateDashboardContext;
  candidateLanguages: LanguageProficiencyEntry[];
  isGuest: boolean;
}

export interface LoadDashboardOptions {
  /** Initial location query (e.g. from URL searchParams). Default excludes global middleman boards in SQL. */
  location?: string | null;
  /** Explicitly override whether global middleman remote boards are included in the DB query. */
  includeGlobalRemoteBoards?: boolean;
  /** 1-based page number (defaults to 1). */
  page?: string | number | null;
  /** Selectable page size (25 or 50; defaults to 25). */
  pageSize?: string | number | null;
}

type ProfileDashboardRow = Pick<
  TableRow<"profiles">,
  | "full_name"
  | "primary_citizenship"
  | "secondary_citizenship"
  | "apply_scope"
  | "apply_countries"
  | "hide_restricted_citizenship_jobs"
  | "languages_json"
>;

type JobPostingColumn = keyof TableRow<"job_postings">;

export interface DashboardJobPostingsQuery {
  eq(column: JobPostingColumn, value: unknown): DashboardJobPostingsQuery;
  not(
    column: JobPostingColumn,
    operator: string,
    value: unknown
  ): DashboardJobPostingsQuery;
  or?(filters: string): DashboardJobPostingsQuery;
  order(
    column: JobPostingColumn,
    options?: { ascending?: boolean; nullsFirst?: boolean }
  ): DashboardJobPostingsQuery;
  range(
    from: number,
    to: number
  ): PromiseLike<{
    data: TableRow<"job_postings">[] | null;
    error: { message: string } | null;
    count?: number | null;
  }>;
}

export interface DashboardSupabaseClient {
  auth: {
    getUser(): PromiseLike<{
      data: {
        user: {
          id: string;
          email?: string | null;
          user_metadata?: Record<string, unknown>;
        } | null;
      };
      error?: unknown;
    }>;
  };
  from(table: "job_postings"): {
    select(
      columns?: "*",
      options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }
    ): DashboardJobPostingsQuery;
  };
  from(table: "profiles"): {
    select(columns: string): {
      eq(
        column: "user_id",
        value: string
      ): {
        maybeSingle(): PromiseLike<{
          data: ProfileDashboardRow | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
  from(table: "resume_profiles"): ReturnType<ResumeProfilesSupabaseClient["from"]>;
}

interface CachedPublicDashboardJobsResult {
  jobs: JobPosting[];
  total: number;
  totalCount: number;
  page: number;
  pageSize: FeedPageSize;
  totalPages: number;
}

async function fetchActiveJobPostingRows(
  client: Pick<DashboardSupabaseClient, "from">,
  includeGlobalRemoteBoards: boolean,
  page = DEFAULT_FEED_PAGE,
  pageSize: FeedPageSize = DEFAULT_FEED_PAGE_SIZE
): Promise<{
  data: TableRow<"job_postings">[] | null;
  error: { message: string } | null;
  count?: number | null;
}> {
  const { from, to } = computePaginationRange(page, pageSize);
  let query = client
    .from("job_postings")
    .select("*", { count: "exact" })
    .eq("status", "active");

  if (!includeGlobalRemoteBoards && typeof query.not === "function") {
    query = applyExcludeGlobalMiddlemanBoards(query);
  }
  if (!includeGlobalRemoteBoards && typeof query.or === "function") {
    query = applyMexicoRegionalCountryFilter({ or: (filters) => query.or!(filters) });
  }

  return query
    .order("posted_at", { ascending: false, nullsFirst: false })
    .order("first_seen_at", { ascending: false })
    .range(from, to);
}

const getCachedPublicDashboardJobs = unstable_cache(
  async (
    includeGlobalRemoteBoards: boolean,
    page: number,
    pageSize: FeedPageSize
  ): Promise<CachedPublicDashboardJobsResult> => {
    const publicClient =
      createPublicAnonClient() as unknown as Pick<DashboardSupabaseClient, "from">;
    const { data, error, count } = await fetchActiveJobPostingRows(
      publicClient,
      includeGlobalRemoteBoards,
      page,
      pageSize
    );
    if (error) {
      console.warn(
        "Could not load cached active job_postings from Supabase:",
        error.message
      );
      return {
        jobs: [],
        total: 0,
        totalCount: 0,
        page,
        pageSize,
        totalPages: 0,
      };
    }
    const jobs = (data ?? []).map(mapJobPostingSummaryRow);
    const totalCount = typeof count === "number" ? count : jobs.length;
    return {
      jobs,
      total: totalCount,
      totalCount,
      page,
      pageSize,
      totalPages: computeTotalPages(totalCount, pageSize),
    };
  },
  ["dashboard-public-job-postings-v3"],
  {
    revalidate: 300,
    tags: [PUBLIC_JOBS_CACHE_TAG],
  }
);

async function loadPublicDashboardJobs(
  supabase: DashboardSupabaseClient,
  useCache: boolean,
  includeGlobalRemoteBoards: boolean,
  page: number,
  pageSize: FeedPageSize
): Promise<CachedPublicDashboardJobsResult> {
  if (useCache) {
    try {
      return await getCachedPublicDashboardJobs(
        includeGlobalRemoteBoards,
        page,
        pageSize
      );
    } catch {
      // Fallback gracefully when running outside a Next.js incremental cache context
    }
  }

  const jobsRes = await fetchActiveJobPostingRows(
    supabase,
    includeGlobalRemoteBoards,
    page,
    pageSize
  );
  if (jobsRes.error) {
    console.warn(
      "Could not load active job_postings from Supabase:",
      jobsRes.error.message
    );
  }
  const jobs = (jobsRes.data ?? []).map(mapJobPostingSummaryRow);
  const totalCount = typeof jobsRes.count === "number" ? jobsRes.count : jobs.length;
  return {
    jobs,
    total: totalCount,
    totalCount,
    page,
    pageSize,
    totalPages: computeTotalPages(totalCount, pageSize),
  };
}

/**
 * Loads active Job Postings (filtering out global middleman remote boards inside
 * Supabase before applying server-side numbered page limits for default
 * Mexico/local queries, with Next.js Data Cache invalidated on sync), user
 * preferences (never touching eeo_responses), and cloud Resume Profiles
 * directly from Supabase.
 */
export async function loadDashboardData(
  supabaseClient?: DashboardSupabaseClient,
  options: LoadDashboardOptions = {}
): Promise<DashboardPageData> {
  const supabase =
    supabaseClient ?? ((await createClient()) as unknown as DashboardSupabaseClient);

  const page = normalizeFeedPage(options.page);
  const pageSize = normalizeFeedPageSize(options.pageSize);
  const includeGlobalRemoteBoards =
    options.includeGlobalRemoteBoards ??
    isWorldwideLocationQuery(options.location);

  const [publicJobsResult, authRes] = await Promise.all([
    loadPublicDashboardJobs(
      supabase,
      !supabaseClient,
      includeGlobalRemoteBoards,
      page,
      pageSize
    ),
    getRequestAuthUser(supabase),
  ]);
  const jobs = [...publicJobsResult.jobs];
  let savedJobs: JobPosting[] = [];
  const totalCount = publicJobsResult.totalCount;
  const totalPages = publicJobsResult.totalPages;
  const totalPublicJobs = totalCount;
  const hasMorePublicJobs = page < totalPages;

  const user = authRes.data.user;
  const isGuest = !user;

  let fullName: string | null = null;
  let profiles: CloudResumeProfile[] = [];
  let activeProfileId: string | null = null;
  let careerMemories: CareerMemoryRecord[] = [];
  let candidateLanguages: LanguageProficiencyEntry[] = [];
  let candidate: CandidateDashboardContext = isGuest
    ? {
        ...DEFAULT_CANDIDATE_DASHBOARD_CONTEXT,
        applyScope: "worldwide",
        applyCountries: [],
      }
    : { ...DEFAULT_CANDIDATE_DASHBOARD_CONTEXT };

  if (user) {
    try {
      const loadVerifiedMemories = async (): Promise<CareerMemoryRecord[]> => {
        try {
          const clientAny = supabase as unknown as {
            from?: (table: string) => {
              select?: (cols?: string) => {
                eq: (col: string, val: unknown) => {
                  eq: (col: string, val: unknown) => {
                    order: (
                      col: string,
                      opts?: { ascending?: boolean }
                    ) => PromiseLike<{
                      data: TableRow<"career_memories">[] | null;
                      error: { message: string } | null;
                    }>;
                  };
                };
              };
            };
          };
          const query = clientAny.from?.("career_memories")?.select?.("*");
          if (!query) return [];
          const { data, error } = await query
            .eq("user_id", user.id)
            .eq("status", "verified")
            .order("updated_at", { ascending: false });
          if (error || !Array.isArray(data)) return [];
          return data.map(mapCareerMemoryRow);
        } catch {
          return [];
        }
      };

      const loadUserJobStates = async (): Promise<
        Map<string, UserJobStateRecord>
      > => {
        try {
          const clientAny = supabase as unknown as {
            from?: (table: string) => {
              select?: (cols?: string) => {
                eq: (
                  col: string,
                  val: unknown
                ) => PromiseLike<{
                  data: TableRow<"user_job_states">[] | null;
                  error: { message: string } | null;
                }>;
              };
            };
          };
          const query = clientAny.from?.("user_job_states")?.select?.("*");
          if (!query) return new Map();
          const { data, error } = await query.eq("user_id", user.id);
          if (error || !Array.isArray(data)) return new Map();
          const map = new Map<string, UserJobStateRecord>();
          for (const row of data) {
            const mapped = mapUserJobStateRow(row);
            map.set(mapped.jobPostingId, mapped);
          }
          return map;
        } catch {
          return new Map();
        }
      };

      const loadUserExternalJobs = async (): Promise<JobPosting[]> => {
        try {
          const { data, error } = await supabase
            .from("job_postings")
            .select("*")
            .eq("status", "active")
            .eq("submitted_by_user_id", user.id)
            .order("first_seen_at", { ascending: false })
            .range(0, 999);
          if (error || !Array.isArray(data)) return [];
          return data.map(mapJobPostingRow);
        } catch {
          return [];
        }
      };

      const [profileRes, resumeLibrary, verifiedMemories, jobStateMap, externalJobs] =
        await Promise.all([
          supabase
            .from("profiles")
            .select(
              "full_name, primary_citizenship, secondary_citizenship, apply_scope, apply_countries, hide_restricted_citizenship_jobs, languages_json"
            )
            .eq("user_id", user.id)
            .maybeSingle(),
          listResumeProfiles({
            supabase: supabase as unknown as ResumeProfilesSupabaseClient,
            user,
          }),
          loadVerifiedMemories(),
          loadUserJobStates(),
          loadUserExternalJobs(),
        ]);

      const profileRow = profileRes.data;
      fullName =
        profileRow?.full_name ??
        (user.user_metadata?.full_name as string | undefined) ??
        null;

      if (profileRow) {
        candidateLanguages = normalizeLanguageProficiencies(
          profileRow.languages_json
        );
        candidate = {
          primaryCitizenship: profileRow.primary_citizenship ?? null,
          secondaryCitizenship: profileRow.secondary_citizenship ?? null,
          applyScope: profileRow.apply_scope ?? "specific",
          applyCountries:
            Array.isArray(profileRow.apply_countries) &&
            profileRow.apply_countries.length > 0
              ? profileRow.apply_countries
              : ["MX"],
          hideRestrictedCitizenshipJobs: Boolean(
            profileRow.hide_restricted_citizenship_jobs
          ),
        };
      }

      profiles = resumeLibrary.profiles;
      activeProfileId = resumeLibrary.activeProfileId;
      careerMemories = verifiedMemories;

      if (jobStateMap.size > 0 || jobs.length > 0) {
        for (const job of jobs) {
          const st = jobStateMap.get(job.id);
          job.isLiked = st?.isLiked ?? false;
          job.likedAt = st?.likedAt ?? null;
          job.isApplied = st?.isApplied ?? false;
          job.appliedAt = st?.appliedAt ?? null;
        }
      }

      for (const extJob of externalJobs) {
        const st = jobStateMap.get(extJob.id);
        extJob.isLiked = st?.isLiked ?? false;
        extJob.likedAt = st?.likedAt ?? null;
        extJob.isApplied = st?.isApplied ?? false;
        extJob.appliedAt = st?.appliedAt ?? null;
      }

      // Hydrate all Liked, Applied, and private External Job Postings into savedJobs
      // while keeping External Jobs strictly out of the general Recommended feed (`jobs`).
      const activeStateEntries = Array.from(jobStateMap.values()).filter(
        (st) => st.isLiked || st.isApplied
      );
      const savedById = new Map<string, JobPosting>();
      for (const extJob of externalJobs) {
        savedById.set(extJob.id, extJob);
      }

      if (activeStateEntries.length > 0) {
        const loadedById = new Map<string, JobPosting>(
          jobs.map((job) => [job.id, job])
        );
        for (const extJob of externalJobs) {
          loadedById.set(extJob.id, extJob);
        }
        const missingIds = activeStateEntries
          .map((st) => st.jobPostingId)
          .filter((id) => !loadedById.has(id));

        const fetchedSavedById = new Map<string, JobPosting>();
        if (missingIds.length > 0) {
          try {
            const clientAny = supabase as unknown as {
              from?: (table: string) => {
                select?: (cols?: string) => {
                  in?: (
                    col: string,
                    vals: string[]
                  ) => PromiseLike<{
                    data: TableRow<"job_postings">[] | null;
                    error: { message: string } | null;
                  }>;
                };
              };
            };
            const chunkSize = 100;
            for (let i = 0; i < missingIds.length; i += chunkSize) {
              const chunk = missingIds.slice(i, i + chunkSize);
              const query = clientAny.from?.("job_postings")?.select?.("*");
              if (!query || typeof query.in !== "function") break;
              const { data: stateJobRows, error: stateJobsErr } =
                await query.in("id", chunk);
              if (stateJobsErr || !Array.isArray(stateJobRows)) continue;
              for (const row of stateJobRows) {
                const st = jobStateMap.get(row.id);
                const mapped =
                  row.status === "closed"
                    ? mapJobPostingRow(row)
                    : mapJobPostingSummaryRow(row);
                fetchedSavedById.set(row.id, {
                  ...mapped,
                  isLiked: st?.isLiked ?? false,
                  likedAt: st?.likedAt ?? null,
                  isApplied: st?.isApplied ?? false,
                  appliedAt: st?.appliedAt ?? null,
                });
              }
            }
          } catch {
            // Non-fatal fallback: keep whatever saved jobs were already loaded
          }
        }

        for (const st of activeStateEntries) {
          const found =
            loadedById.get(st.jobPostingId) ?? fetchedSavedById.get(st.jobPostingId);
          if (found) {
            savedById.set(found.id, found);
          }
        }
      }

      if (savedById.size > 0) {
        savedJobs = Array.from(savedById.values()).sort((a, b) => {
          const aTime = Math.max(
            Date.parse(a.appliedAt ?? "") || 0,
            Date.parse(a.likedAt ?? "") || 0,
            Date.parse(a.postedAt ?? a.firstSeenAt ?? "") || 0
          );
          const bTime = Math.max(
            Date.parse(b.appliedAt ?? "") || 0,
            Date.parse(b.likedAt ?? "") || 0,
            Date.parse(b.postedAt ?? b.firstSeenAt ?? "") || 0
          );
          return bTime - aTime;
        });
      }
    } catch (err) {
      console.warn(
        "Could not load user profile or cloud Resume Profiles for Dashboard:",
        err
      );
      fullName = (user.user_metadata?.full_name as string) ?? null;
    }
  }

  return {
    jobs,
    savedJobs,
    page,
    pageSize,
    totalCount,
    totalPages,
    totalPublicJobs,
    hasMorePublicJobs,
    fullName,
    profiles,
    activeProfileId,
    careerMemories,
    candidate,
    candidateLanguages,
    isGuest,
  };
}
