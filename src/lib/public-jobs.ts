import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import type { TableRow } from "@/lib/db-types";
import { createClient } from "@/lib/supabase/server";
import { computeReadTimeFreshnessVerdict } from "@/lib/discovery/freshness";
import { normalizeCompanyName } from "@/lib/company-logo";
import { sanitizeJobDescription, sanitizeJobDescriptionHtml } from "@/lib/job-description";
import {
  GLOBAL_MIDDLEMAN_BOARD_IDS,
  GLOBAL_MIDDLEMAN_REMOTE_PREFIX,
  isGlobalMiddlemanRemoteJob,
} from "@/lib/discovery/source-classification";
import {
  evaluateExperienceTierMatch,
  normalizeExperienceTier,
  type ExperienceTierId,
} from "@/lib/landing-search";
import { getCountryByCode } from "@/lib/countries";
import {
  ALLOWED_FEED_PAGE_SIZES,
  computeTotalPages,
  DEFAULT_FEED_PAGE,
  DEFAULT_FEED_PAGE_SIZE,
  normalizeFeedPage,
  normalizeFeedPageSize,
  type FeedPageSize,
} from "@/lib/feed-pagination";
import {
  isWorldwideLocationQuery,
  matchesDatePosted,
  matchesEmploymentType,
} from "@/lib/dashboard-jobs";
import {
  normalizeEmploymentType,
  type DatePostedFilter,
  type EmploymentTypeFilter,
} from "@/lib/job-feed-format";
import { classifyJobHub, normalizeHubId, normalizeSectorId } from "@/lib/sectors";
import { mapUserJobStateRow, type UserJobStateRecord } from "@/lib/user-job-states";
import type { JobPosting } from "@/lib/types";

export {
  ALLOWED_FEED_PAGE_SIZES,
  computeTotalPages,
  DEFAULT_FEED_PAGE,
  DEFAULT_FEED_PAGE_SIZE,
  normalizeFeedPage,
  normalizeFeedPageSize,
  type FeedPageSize,
};

export const DEFAULT_PUBLIC_JOBS_LIMIT = 50;
export const MAX_PUBLIC_JOBS_LIMIT = 200;
export const SUMMARY_DESCRIPTION_MAX_CHARS = 360;
export const PUBLIC_JOBS_CACHE_TAG = "public-job-postings";

const LEGACY_GLOBAL_MIDDLEMAN_IN_LIST = `(${GLOBAL_MIDDLEMAN_BOARD_IDS.join(",")})`;

/**
 * Invalidates the Next.js Data Cache tag for public Job Posting feed reads
 * after an Ingest Pipeline sync or Manual Job Entry write.
 */
export function revalidatePublicJobsFeed(
  invalidateFn?: (tag: string) => void
): void {
  if (invalidateFn) {
    invalidateFn(PUBLIC_JOBS_CACHE_TAG);
    return;
  }
  try {
    revalidateTag(PUBLIC_JOBS_CACHE_TAG);
  } catch {
    // Outside a Next.js request/cache context (e.g. CLI scripts or unit tests)
  }
}

/**
 * Pushes exclusion of global middleman remote boards (Himalayas, RemoteOK,
 * Remotive, Jobicy, We Work Remotely — both `global-remote:*` tagged and legacy
 * untagged source IDs) directly into the Supabase/PostgREST query before paging.
 */
export function applyExcludeGlobalMiddlemanBoards<
  T extends {
    not(column: JobPostingColumn, operator: string, value: unknown): T;
  },
>(query: T): T {
  return query
    .not("source", "ilike", `${GLOBAL_MIDDLEMAN_REMOTE_PREFIX}%`)
    .not("source", "in", LEGACY_GLOBAL_MIDDLEMAN_IN_LIST);
}

export const MEXICO_REGIONAL_COUNTRY_OR_FILTER =
  "country_code.in.(MX,LATAM,GLOBAL),country_code.is.null";

/**
 * Restricts default Mexico/regional job queries at the DB level to Mexico,
 * LatAm, global, or untagged (`null`) country codes so domestic foreign ATS
 * postings (e.g., `US`, `GB`, `DE`, `IN`) cannot crowd out Mexico roles in the
 * initial paged slice.
 */
export function applyMexicoRegionalCountryFilter<T>(query: {
  or(filters: string): T;
}): T {
  return query.or(MEXICO_REGIONAL_COUNTRY_OR_FILTER);
}

export type PublicExperienceLevel = ExperienceTierId;

export interface PublicJobsQuery {
  tab?: string | null;
  role?: string | null;
  title?: string | null;
  q?: string | null;
  location?: string | null;
  level?: string | null;
  sector?: string | null;
  company?: string | null;
  workplaceType?: string | null;
  employmentType?: string | null;
  datePosted?: string | null;
  includeUnlistedExperience?: boolean;
  summary?: boolean;
  regionalOnly?: boolean;
  page?: string | number | null;
  pageSize?: string | number | null;
  limit?: string | number | null;
  offset?: string | number | null;
}

export interface PublicJobsResult {
  jobs: JobPosting[];
  total: number;
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

/**
 * Minimal structural Supabase client contract satisfied by both the real
 * `@supabase/ssr` client and the in-memory Supabase test double.
 */
type JobPostingColumn = keyof TableRow<"job_postings">;

export interface JobPostingsSelectQuery {
  eq(column: JobPostingColumn, value: unknown): JobPostingsSelectQuery;
  is?(column: JobPostingColumn, value: null | boolean): JobPostingsSelectQuery;
  ilike(column: JobPostingColumn, pattern: string): JobPostingsSelectQuery;
  not(
    column: JobPostingColumn,
    operator: string,
    value: unknown
  ): JobPostingsSelectQuery;
  or(filters: string): JobPostingsSelectQuery;
  order(
    column: JobPostingColumn,
    options?: { ascending?: boolean; nullsFirst?: boolean }
  ): JobPostingsSelectQuery;
  range(from: number, to: number): JobPostingsSelectQuery;
  maybeSingle(): PromiseLike<{
    data: TableRow<"job_postings"> | null;
    error: { message: string } | null;
  }>;
  then<
    TResult1 = {
      data: TableRow<"job_postings">[] | null;
      error: { message: string } | null;
      count?: number | null;
    },
    TResult2 = never,
  >(
    onfulfilled?:
      | ((value: {
          data: TableRow<"job_postings">[] | null;
          error: { message: string } | null;
          count?: number | null;
        }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2>;
}

export interface PublicJobsSupabaseClient {
  from(table: "job_postings"): {
    select(
      columns?: "*",
      options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }
    ): JobPostingsSelectQuery;
  };
}

export function clampPaginationLimit(
  rawLimit?: string | number | null,
  defaultLimit = DEFAULT_PUBLIC_JOBS_LIMIT,
  maxLimit = MAX_PUBLIC_JOBS_LIMIT
): number {
  if (rawLimit === undefined || rawLimit === null) return defaultLimit;
  if (typeof rawLimit === "string" && rawLimit.trim() === "") return defaultLimit;

  const parsed =
    typeof rawLimit === "number" ? rawLimit : Number.parseInt(rawLimit, 10);
  if (!Number.isFinite(parsed)) return defaultLimit;
  return Math.min(maxLimit, Math.max(1, Math.trunc(parsed)));
}

export function clampPaginationOffset(rawOffset?: string | number | null): number {
  if (rawOffset === undefined || rawOffset === null) return 0;
  if (typeof rawOffset === "string" && rawOffset.trim() === "") return 0;

  const parsed =
    typeof rawOffset === "number" ? rawOffset : Number.parseInt(rawOffset, 10);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.trunc(parsed));
}

export function matchesExperienceLevel(
  row: Pick<TableRow<"job_postings">, "title" | "experience_years"> & {
    raw_text?: string | null;
    description?: string | null;
  },
  level: PublicExperienceLevel,
  options: { includeUnlistedExperience?: boolean } = {}
): boolean {
  const includeUnlisted = options.includeUnlistedExperience ?? true;
  const matchKind = evaluateExperienceTierMatch(
    {
      title: row.title,
      experienceYears: row.experience_years,
      description: row.description ?? row.raw_text ?? null,
    },
    level
  );
  if (matchKind === "explicit") return true;
  if (matchKind === "unlisted") return includeUnlisted;
  return false;
}

function sanitizeFilterToken(raw: string): string {
  // Strip PostgREST `.or(...)` syntax delimiters and wildcards from user search input
  return raw.trim().replace(/[,()%_*\\]/g, " ").replace(/\s+/g, " ").trim();
}

function buildSummaryDescription(rawText: string | null | undefined): string {
  const sanitized = sanitizeJobDescription(rawText).replace(/\s+/g, " ").trim();
  if (!sanitized || sanitized.length <= SUMMARY_DESCRIPTION_MAX_CHARS) {
    return sanitized;
  }
  const clipped = sanitized.slice(0, SUMMARY_DESCRIPTION_MAX_CHARS - 1);
  const lastSpace = clipped.lastIndexOf(" ");
  const boundary =
    lastSpace > Math.floor(SUMMARY_DESCRIPTION_MAX_CHARS * 0.6)
      ? clipped.slice(0, lastSpace)
      : clipped;
  return `${boundary.trimEnd()}…`;
}

function mapJobPostingBase(
  row: TableRow<"job_postings">,
  now?: Date
): Omit<JobPosting, "description" | "descriptionHtml" | "isSummary"> {
  const requiredSkills = Array.isArray(row.required_skills) ? row.required_skills : [];
  const canonicalHub =
    normalizeHubId(row.hub) ?? classifyJobHub(row.location, row.workplace_type);
  const normalizedSector = normalizeSectorId(row.sector) ?? (row.sector?.trim() || undefined);
  const refNow = now instanceof Date ? now : new Date();
  const freshnessVerdict = computeReadTimeFreshnessVerdict({
    postedAt: row.posted_at,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    upstreamVerdict: row.freshness_verdict,
    now: refNow,
  });

  return {
    id: row.id,
    title: row.title,
    company: normalizeCompanyName(row.company, row.source_url) || row.company,
    location: row.location,
    countryCode: row.country_code || "MX",
    remote: row.workplace_type === "remote",
    workplaceType: row.workplace_type,
    employmentType: row.employment_type ?? undefined,
    source: row.source,
    postedAt: row.posted_at ?? null,
    firstSeenAt: row.first_seen_at,
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: requiredSkills,
    requiredSkills,
    url: row.source_url,
    applyMethod: row.apply_method === "email" ? "email" : "ats",
    recruiterEmail: row.recruiter_email ?? null,
    hub: canonicalHub,
    cluster: canonicalHub,
    sector: normalizedSector,
    requiresCitizenship: Array.isArray(row.requires_citizenship)
      ? row.requires_citizenship
      : [],
    itarRestricted: row.itar_restricted,
    status: row.status,
    freshnessVerdict,
    experienceYears: row.experience_years ?? undefined,
    submittedByUserId: row.submitted_by_user_id ?? null,
    isExternal:
      Boolean(row.submitted_by_user_id) ||
      row.source === "manual" ||
      row.source === "extension",
  };
}

/**
 * Lightweight Job Posting projection for paginated feeds and Next.js Data Cache.
 * Excludes full plain-text and HTML descriptions so cached payloads stay well below 2 MB.
 */
export function mapJobPostingSummaryRowAt(
  row: TableRow<"job_postings">,
  now: Date
): JobPosting {
  return {
    ...mapJobPostingBase(row, now),
    description: buildSummaryDescription(row.raw_text),
    descriptionHtml: undefined,
    isSummary: true,
  };
}

export function mapJobPostingSummaryRow(row: TableRow<"job_postings">): JobPosting {
  return mapJobPostingSummaryRowAt(row, new Date());
}

export function mapJobPostingRowAt(
  row: TableRow<"job_postings">,
  now: Date
): JobPosting {
  return {
    ...mapJobPostingBase(row, now),
    description: sanitizeJobDescription(row.raw_text),
    descriptionHtml: sanitizeJobDescriptionHtml(row.raw_text) || undefined,
    isSummary: false,
  };
}

export function mapJobPostingRow(row: TableRow<"job_postings">): JobPosting {
  return mapJobPostingRowAt(row, new Date());
}

function hasNonEmptyParam(value: string | number | null | undefined): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim() !== "";
  return Number.isFinite(value);
}

function resolvePaginationParams(filters: PublicJobsQuery): {
  page: number;
  pageSize: number;
  limit: number;
  offset: number;
} {
  const hasPageParams =
    hasNonEmptyParam(filters.page) || hasNonEmptyParam(filters.pageSize);
  const hasLegacyParams =
    hasNonEmptyParam(filters.limit) || hasNonEmptyParam(filters.offset);

  if (hasPageParams) {
    const pageSize = normalizeFeedPageSize(filters.pageSize);
    const page = normalizeFeedPage(filters.page);
    return {
      page,
      pageSize,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    };
  }

  if (hasLegacyParams) {
    const limit = clampPaginationLimit(filters.limit);
    const offset = clampPaginationOffset(filters.offset);
    return {
      page: Math.floor(offset / Math.max(1, limit)) + 1,
      pageSize: limit,
      limit,
      offset,
    };
  }

  return {
    page: DEFAULT_FEED_PAGE,
    pageSize: DEFAULT_FEED_PAGE_SIZE,
    limit: DEFAULT_FEED_PAGE_SIZE,
    offset: 0,
  };
}

async function resolveOptionalAuthUserId(
  supabase: PublicJobsSupabaseClient
): Promise<string | null> {
  try {
    const clientAny = supabase as unknown as {
      auth?: {
        getUser?: () => PromiseLike<{
          data?: { user?: { id?: string | null } | null };
        }>;
      };
    };
    if (typeof clientAny.auth?.getUser !== "function") return null;
    const res = await clientAny.auth.getUser();
    const userId = res?.data?.user?.id;
    return typeof userId === "string" && userId.length > 0 ? userId : null;
  } catch {
    return null;
  }
}

async function attachUserJobStatesToFeed(
  supabase: PublicJobsSupabaseClient,
  jobs: JobPosting[],
  userId?: string | null
): Promise<JobPosting[]> {
  if (jobs.length === 0) return jobs;
  const resolvedUserId =
    userId !== undefined ? userId : await resolveOptionalAuthUserId(supabase);
  if (!resolvedUserId) return jobs;

  try {
    const clientAny = supabase as unknown as {
      from?: (table: string) => {
        select?: (cols?: string) => {
          eq: (
            col: string,
            val: unknown
          ) => {
            in?: (
              col: string,
              vals: string[]
            ) => PromiseLike<{
              data: TableRow<"user_job_states">[] | null;
              error: { message: string } | null;
            }>;
          } & PromiseLike<{
            data: TableRow<"user_job_states">[] | null;
            error: { message: string } | null;
          }>;
        };
      };
    };

    const baseQuery = clientAny
      .from?.("user_job_states")
      ?.select?.("*")
      ?.eq("user_id", resolvedUserId);
    if (!baseQuery) return jobs;

    const ids = jobs.map((j) => j.id);
    const { data, error } =
      typeof baseQuery.in === "function"
        ? await baseQuery.in("job_posting_id", ids)
        : await baseQuery;

    if (error || !Array.isArray(data)) return jobs;

    const stateMap = new Map<string, UserJobStateRecord>();
    for (const row of data) {
      const mapped = mapUserJobStateRow(row);
      stateMap.set(mapped.jobPostingId, mapped);
    }

    return jobs.map((job) => {
      const st = stateMap.get(job.id);
      return {
        ...job,
        isLiked: st?.isLiked ?? false,
        likedAt: st?.likedAt ?? null,
        isApplied: st?.isApplied ?? false,
        appliedAt: st?.appliedAt ?? null,
      };
    });
  } catch {
    return jobs;
  }
}

async function fetchJobPostingsByIds(
  supabase: PublicJobsSupabaseClient,
  ids: string[]
): Promise<TableRow<"job_postings">[]> {
  if (ids.length === 0) return [];
  const clientAny = supabase as unknown as {
    from: (table: "job_postings") => {
      select: (cols?: string) => {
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

  const rows: TableRow<"job_postings">[] = [];
  const chunkSize = 100;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const query = clientAny.from("job_postings").select("*");
    if (typeof query.in !== "function") break;
    const { data, error } = await query.in("id", chunk);
    if (error) {
      throw new Error(`Failed to hydrate saved job postings: ${error.message}`);
    }
    if (Array.isArray(data)) {
      rows.push(...data);
    }
  }
  return rows;
}

async function queryUserStateTabJobs(
  tab: "liked" | "applied",
  filters: PublicJobsQuery,
  supabase: PublicJobsSupabaseClient
): Promise<PublicJobsResult> {
  const { page, pageSize, limit, offset } = resolvePaginationParams(filters);
  const userId = await resolveOptionalAuthUserId(supabase);
  if (!userId) {
    return {
      jobs: [],
      total: 0,
      totalCount: 0,
      page,
      pageSize,
      totalPages: 0,
      limit,
      offset,
      hasMore: false,
    };
  }

  const clientAny = supabase as unknown as {
    from?: (table: string) => {
      select?: (cols?: string) => {
        eq: (
          col: string,
          val: unknown
        ) => {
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
  };

  const stateQuery = clientAny.from?.("user_job_states")?.select?.("*");
  if (!stateQuery) {
    return {
      jobs: [],
      total: 0,
      totalCount: 0,
      page,
      pageSize,
      totalPages: 0,
      limit,
      offset,
      hasMore: false,
    };
  }

  const stateColumn = tab === "liked" ? "is_liked" : "is_applied";
  const { data: stateRows, error: stateErr } = await stateQuery
    .eq("user_id", userId)
    .eq(stateColumn, true);

  if (stateErr) {
    throw new Error(`Failed to load ${tab} job states: ${stateErr.message}`);
  }

  const states = (stateRows ?? []).map(mapUserJobStateRow);
  if (states.length === 0) {
    return {
      jobs: [],
      total: 0,
      totalCount: 0,
      page,
      pageSize,
      totalPages: 0,
      limit,
      offset,
      hasMore: false,
    };
  }

  const stateMap = new Map<string, UserJobStateRecord>();
  for (const st of states) {
    stateMap.set(st.jobPostingId, st);
  }

  const jobRows = await fetchJobPostingsByIds(
    supabase,
    states.map((s) => s.jobPostingId)
  );

  const searchRaw = (
    filters.q?.trim() ||
    filters.role?.trim() ||
    filters.title?.trim() ||
    ""
  ).toLowerCase();

  let hydrated: JobPosting[] = jobRows.map((row) => {
    const mapped =
      filters.summary && row.status === "active"
        ? mapJobPostingSummaryRow(row)
        : mapJobPostingRow(row);
    const st = stateMap.get(row.id);
    return {
      ...mapped,
      isLiked: st?.isLiked ?? false,
      likedAt: st?.likedAt ?? null,
      isApplied: st?.isApplied ?? false,
      appliedAt: st?.appliedAt ?? null,
    };
  });

  if (searchRaw) {
    hydrated = hydrated.filter(
      (job) =>
        job.title.toLowerCase().includes(searchRaw) ||
        job.company.toLowerCase().includes(searchRaw) ||
        job.location.toLowerCase().includes(searchRaw) ||
        (job.description ? job.description.toLowerCase().includes(searchRaw) : false)
    );
  }

  hydrated.sort((a, b) => {
    const aStamp =
      tab === "liked"
        ? Date.parse(a.likedAt ?? a.postedAt ?? a.firstSeenAt ?? "") || 0
        : Date.parse(a.appliedAt ?? a.postedAt ?? a.firstSeenAt ?? "") || 0;
    const bStamp =
      tab === "liked"
        ? Date.parse(b.likedAt ?? b.postedAt ?? b.firstSeenAt ?? "") || 0
        : Date.parse(b.appliedAt ?? b.postedAt ?? b.firstSeenAt ?? "") || 0;
    return bStamp - aStamp;
  });

  const totalCount = hydrated.length;
  const totalPages = computeTotalPages(totalCount, pageSize);
  const pagedJobs = hydrated.slice(offset, offset + limit);

  return {
    jobs: pagedJobs,
    total: totalCount,
    totalCount,
    page,
    pageSize,
    totalPages,
    limit,
    offset,
    hasMore: offset + pagedJobs.length < totalCount,
  };
}

async function queryExternalTabJobs(
  filters: PublicJobsQuery,
  supabase: PublicJobsSupabaseClient
): Promise<PublicJobsResult> {
  const { page, pageSize, limit, offset } = resolvePaginationParams(filters);
  const auth = (
    supabase as unknown as {
      auth?: {
        getUser?: () => Promise<{ data: { user: { id: string } | null } }>;
      };
    }
  ).auth;
  const userId = auth?.getUser ? (await auth.getUser()).data.user?.id ?? null : null;

  if (!userId) {
    return {
      jobs: [],
      total: 0,
      totalCount: 0,
      page,
      pageSize,
      totalPages: 0,
      limit,
      offset,
      hasMore: false,
    };
  }

  let query = supabase
    .from("job_postings")
    .select("*", { count: "exact" })
    .eq("status", "active")
    .eq("submitted_by_user_id", userId);

  const searchRaw = (
    filters.q?.trim() ||
    filters.role?.trim() ||
    filters.title?.trim() ||
    ""
  ).toLowerCase();

  const { data, error } = await query
    .order("first_seen_at", { ascending: false })
    .range(0, 999);

  if (error) {
    throw new Error(`Failed to load external jobs: ${error.message}`);
  }

  let mapped = (data ?? []).map((row) =>
    filters.summary ? mapJobPostingSummaryRow(row) : mapJobPostingRow(row)
  );

  if (searchRaw) {
    mapped = mapped.filter(
      (job) =>
        job.title.toLowerCase().includes(searchRaw) ||
        job.company.toLowerCase().includes(searchRaw) ||
        job.location.toLowerCase().includes(searchRaw) ||
        (job.description ? job.description.toLowerCase().includes(searchRaw) : false)
    );
  }

  const totalCount = mapped.length;
  const totalPages = computeTotalPages(totalCount, pageSize);
  const pagedJobs = mapped.slice(offset, offset + limit);

  return {
    jobs: pagedJobs,
    total: totalCount,
    totalCount,
    page,
    pageSize,
    totalPages,
    limit,
    offset,
    hasMore: offset + pagedJobs.length < totalCount,
  };
}

export async function queryPublicJobs(
  filters: PublicJobsQuery = {},
  supabaseClient?: PublicJobsSupabaseClient
): Promise<PublicJobsResult> {
  const supabase: PublicJobsSupabaseClient =
    supabaseClient ?? ((await createClient()) as unknown as PublicJobsSupabaseClient);

  const normalizedTab = (filters.tab ?? "").trim().toLowerCase();
  if (normalizedTab === "liked" || normalizedTab === "applied") {
    return queryUserStateTabJobs(normalizedTab, filters, supabase);
  }
  if (normalizedTab === "external") {
    return queryExternalTabJobs(filters, supabase);
  }

  const { page, pageSize, limit, offset } = resolvePaginationParams(filters);

  const roleRaw = (filters.role?.trim() || filters.title?.trim() || "").trim();
  const searchRaw = (filters.q?.trim() || "").trim();
  const locationRaw = (filters.location?.trim() || "").trim();
  const isWorldwide = isWorldwideLocationQuery(locationRaw);
  const level = normalizeExperienceTier(filters.level) || null;
  const sectorRaw = (filters.sector?.trim() || "").trim();
  const companyRaw = (filters.company?.trim() || "").trim();
  const workplaceRaw = (filters.workplaceType?.trim() || "").toLowerCase();
  const employmentRaw = (filters.employmentType?.trim() || "").toLowerCase();
  const normalizedEmployment =
    employmentRaw && employmentRaw !== "all"
      ? normalizeEmploymentType(employmentRaw)
      : null;
  const employmentFilter: EmploymentTypeFilter = normalizedEmployment ?? "all";
  const datePostedRaw = (filters.datePosted?.trim() || "").toLowerCase();
  const datePostedFilter: DatePostedFilter =
    datePostedRaw === "24h" ||
    datePostedRaw === "week" ||
    datePostedRaw === "month"
      ? datePostedRaw
      : "any";
  const includeUnlistedExperience = filters.includeUnlistedExperience ?? true;
  const mapRow = filters.summary ? mapJobPostingSummaryRow : mapJobPostingRow;
  const regionalOnly = filters.regionalOnly ?? false;

  let query = supabase
    .from("job_postings")
    .select("*", { count: "exact" })
    .eq("status", "active");

  // External Jobs live in the External tab (not the general Recommended catalog feed)
  if (typeof query.is === "function") {
    query = query.is("submitted_by_user_id", null);
  }

  if (roleRaw) {
    const safeRole = sanitizeFilterToken(roleRaw);
    if (safeRole) {
      query = query.ilike("title", `%${safeRole}%`);
    }
  } else if (searchRaw) {
    const safeSearch = sanitizeFilterToken(searchRaw);
    if (safeSearch) {
      query = query.or(
        [
          `title.ilike.%${safeSearch}%`,
          `company.ilike.%${safeSearch}%`,
          `location.ilike.%${safeSearch}%`,
          `raw_text.ilike.%${safeSearch}%`,
        ].join(",")
      );
    }
  }

  if (!isWorldwide && typeof query.not === "function") {
    query = applyExcludeGlobalMiddlemanBoards(query);
  }

  if (sectorRaw && sectorRaw.toLowerCase() !== "all") {
    const canonicalSector =
      normalizeSectorId(sectorRaw) ?? sectorRaw.toLowerCase();
    if (canonicalSector === "tech") {
      query = query.or("sector.eq.tech,sector.eq.software");
    } else {
      query = query.eq("sector", canonicalSector);
    }
  }

  if (companyRaw && companyRaw.toLowerCase() !== "all") {
    const safeCompany = sanitizeFilterToken(companyRaw);
    if (safeCompany) {
      query = query.ilike("company", safeCompany);
    }
  }

  if (
    workplaceRaw === "remote" ||
    workplaceRaw === "hybrid" ||
    workplaceRaw === "onsite"
  ) {
    query = query.eq("workplace_type", workplaceRaw);
  }

  if (locationRaw && !isWorldwide) {
    const safeLocation = sanitizeFilterToken(locationRaw);
    if (safeLocation) {
      const clauses = [
        `location.ilike.%${safeLocation}%`,
        `hub.ilike.%${safeLocation}%`,
      ];
      if (safeLocation.toLowerCase().includes("remote")) {
        clauses.push("workplace_type.eq.remote");
      }
      const matchedCountry = !locationRaw.includes(",")
        ? getCountryByCode(safeLocation)
        : undefined;
      if (matchedCountry) {
        clauses.push(`country_code.eq.${matchedCountry.code.toUpperCase()}`);
      }
      query = query.or(clauses.join(","));
    }
  } else if (regionalOnly && !isWorldwide && typeof query.or === "function") {
    query = applyMexicoRegionalCountryFilter(query);
  }

  query = query
    .order("posted_at", { ascending: false, nullsFirst: false })
    .order("first_seen_at", { ascending: false });

  const needsJsPostFilter =
    Boolean(level) ||
    datePostedFilter !== "any" ||
    employmentFilter !== "all" ||
    (!isWorldwide && typeof query.not !== "function");

  if (!needsJsPostFilter) {
    query = query.range(offset, offset + limit - 1);
    const { data, error, count } = await query;
    if (error) {
      throw new Error(`Failed to query public job postings: ${error.message}`);
    }
    const rows = data ?? [];
    const totalCount = typeof count === "number" ? count : rows.length;
    const totalPages = computeTotalPages(totalCount, pageSize);
    const jobs = await attachUserJobStatesToFeed(supabase, rows.map(mapRow));
    return {
      jobs,
      total: totalCount,
      totalCount,
      page,
      pageSize,
      totalPages,
      limit,
      offset,
      hasMore: offset + jobs.length < totalCount,
    };
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to query public job postings: ${error.message}`);
  }
  const explicitRows: Array<{ row: TableRow<"job_postings">; unlisted: boolean }> = [];
  const unlistedRows: Array<{ row: TableRow<"job_postings">; unlisted: boolean }> = [];
  const referenceDate = new Date();

  for (const row of data ?? []) {
    if (!isWorldwide && isGlobalMiddlemanRemoteJob(row)) {
      continue;
    }
    if (
      datePostedFilter !== "any" &&
      !matchesDatePosted(
        { postedAt: row.posted_at ?? null, firstSeenAt: row.first_seen_at },
        datePostedFilter,
        referenceDate
      )
    ) {
      continue;
    }
    if (
      employmentFilter !== "all" &&
      !matchesEmploymentType(
        {
          title: row.title,
          employmentType: row.employment_type ?? undefined,
          description: row.raw_text,
        },
        employmentFilter
      )
    ) {
      continue;
    }
    if (!level) {
      explicitRows.push({ row, unlisted: false });
      continue;
    }
    const matchKind = evaluateExperienceTierMatch(
      {
        title: row.title,
        experienceYears: row.experience_years,
        description: row.raw_text,
      },
      level
    );
    if (matchKind === "explicit") {
      explicitRows.push({ row, unlisted: false });
    } else if (matchKind === "unlisted" && includeUnlistedExperience) {
      unlistedRows.push({ row, unlisted: true });
    }
  }

  const orderedEntries = [...explicitRows, ...unlistedRows];
  const totalCount = orderedEntries.length;
  const totalPages = computeTotalPages(totalCount, pageSize);
  const pagedEntries = orderedEntries.slice(offset, offset + limit);

  const pagedJobs = await attachUserJobStatesToFeed(
    supabase,
    pagedEntries.map(({ row, unlisted }) => ({
      ...mapRow(row),
      ...(level ? { experienceUnlisted: unlisted } : {}),
    }))
  );

  return {
    jobs: pagedJobs,
    total: totalCount,
    totalCount,
    page,
    pageSize,
    totalPages,
    limit,
    offset,
    hasMore: offset + pagedJobs.length < totalCount,
  };
}

export async function getPublicJobById(
  jobId: string,
  supabaseClient?: PublicJobsSupabaseClient
): Promise<JobPosting | null> {
  const trimmedId = jobId.trim();
  if (!trimmedId) return null;

  const supabase: PublicJobsSupabaseClient =
    supabaseClient ?? ((await createClient()) as unknown as PublicJobsSupabaseClient);
  const { data, error } = await supabase
    .from("job_postings")
    .select("*")
    .eq("id", trimmedId)
    .eq("status", "active")
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load job posting: ${error.message}`);
  }

  return data ? mapJobPostingRow(data) : null;
}

export async function handleGetPublicJobById(
  _request: NextRequest,
  jobId: string,
  supabase?: PublicJobsSupabaseClient
): Promise<NextResponse> {
  try {
    const trimmedId = jobId.trim();
    if (!trimmedId) {
      return NextResponse.json({ error: "Missing job ID" }, { status: 400 });
    }
    const job = await getPublicJobById(trimmedId, supabase);
    if (!job) {
      return NextResponse.json({ error: "Job posting not found" }, { status: 404 });
    }
    return NextResponse.json({ job }, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Failed to load job posting",
      },
      { status: 500 }
    );
  }
}

export async function handleGetPublicJobs(
  request: NextRequest,
  supabase?: PublicJobsSupabaseClient
): Promise<NextResponse> {
  try {
    const { searchParams } = request.nextUrl;
    const rawIncludeUnlisted = searchParams.get("includeUnlistedExperience");
    const rawSummary = searchParams.get("summary");
    const rawRegionalOnly = searchParams.get("regionalOnly");
    const result = await queryPublicJobs(
      {
        tab: searchParams.get("tab"),
        role: searchParams.get("role"),
        title: searchParams.get("title"),
        q: searchParams.get("q"),
        location: searchParams.get("location"),
        level: searchParams.get("experience") ?? searchParams.get("level"),
        sector: searchParams.get("sector"),
        company: searchParams.get("company"),
        workplaceType: searchParams.get("workplaceType"),
        employmentType: searchParams.get("employmentType"),
        datePosted: searchParams.get("datePosted"),
        includeUnlistedExperience:
          rawIncludeUnlisted === null
            ? undefined
            : rawIncludeUnlisted.toLowerCase() !== "false",
        summary: rawSummary === "true" || rawSummary === "1",
        regionalOnly: rawRegionalOnly === "true" || rawRegionalOnly === "1",
        page: searchParams.get("page"),
        pageSize: searchParams.get("pageSize"),
        limit: searchParams.get("limit"),
        offset: searchParams.get("offset"),
      },
      supabase
    );

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return NextResponse.json(
      {
        jobs: [],
        total: 0,
        totalCount: 0,
        page: DEFAULT_FEED_PAGE,
        pageSize: DEFAULT_FEED_PAGE_SIZE,
        totalPages: 0,
        error: error instanceof Error ? error.message : "Failed to load jobs",
      },
      { status: 500 }
    );
  }
}
