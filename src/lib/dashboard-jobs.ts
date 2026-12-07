import type { ApplyScope } from "@/lib/db-types";
import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import { isExternalJobPosting } from "@/lib/job-feed-tabs";
import { computeTailoringPotential } from "@/lib/tailoring-potential";
import {
  classifyJobHub,
  normalizeHubId,
  normalizeSectorId,
  type CanonicalMexicoHubId,
} from "@/lib/sectors";
import {
  computeMultidimensionalMatchScore,
  evaluateCandidateJobEligibility,
  type ScoringOptions,
} from "@/lib/scoring";
import {
  classifyJobExperience,
  evaluateExperienceTierMatch,
  matchesLocationQuery,
  normalizeExperienceTier,
} from "@/lib/landing-search";
import { isGlobalMiddlemanRemoteJob } from "@/lib/discovery/source-classification";
import { getCountryByCode, normalizeGeoText } from "@/lib/countries";
import {
  MEXICO_CITY_LOCATION_OPTION,
  type LocationOption,
} from "@/lib/location-types";
import {
  inferJobEmploymentType,
  normalizeEmploymentType,
  type DatePostedFilter,
  type EmploymentTypeFilter,
  type WorkplaceTypeFilter,
} from "@/lib/job-feed-format";

export const DEFAULT_FEED_LOCATION: LocationOption = MEXICO_CITY_LOCATION_OPTION;

export interface CandidateDashboardContext {
  primaryCitizenship: string | null;
  secondaryCitizenship: string | null;
  applyScope: ApplyScope;
  applyCountries: string[];
  hideRestrictedCitizenshipJobs: boolean;
}

export const DEFAULT_CANDIDATE_DASHBOARD_CONTEXT: CandidateDashboardContext = {
  primaryCitizenship: null,
  secondaryCitizenship: null,
  applyScope: "specific",
  applyCountries: ["MX"],
  hideRestrictedCitizenshipJobs: false,
};

export interface DashboardFilterOptions {
  activeSector?: string;
  /** Legacy Hub filter retained for backward compatibility; UI uses unified Location filter. */
  activeHub?: string;
  searchQuery?: string;
  locationQuery?: string;
  locationOption?: LocationOption | null;
  datePosted?: DatePostedFilter;
  company?: string;
  workplaceType?: WorkplaceTypeFilter;
  experienceLevel?: string;
  /** When true (default), includes Experience-unlisted roles ranked strictly below explicit tier matches. */
  includeUnlistedExperience?: boolean;
  employmentType?: EmploymentTypeFilter;
  filterItarOnly?: boolean;
  filterActiveOnly?: boolean;
  sortByMatch?: boolean;
  /** When true, includes global middleman remote boards (e.g. when Location is set to Worldwide). */
  includeGlobalRemoteBoards?: boolean;
  activeProfile?: CloudResumeProfile | null;
  /** Optional verified Career Memories used strictly for secondary Tailoring Potential (never mutates primary Match Score). */
  careerMemories?: readonly CareerMemoryRecord[];
  candidate?: CandidateDashboardContext | null;
  referenceDate?: Date;
}

export interface CompanyFilterOption {
  name: string;
  count: number;
}

export function resolveJobHubId(job: Partial<JobPosting>): CanonicalMexicoHubId {
  const fromField = normalizeHubId(job.hub ?? job.cluster);
  if (fromField) return fromField;
  return classifyJobHub(job.location ?? "", job.workplaceType ?? (job.remote ? "remote" : null));
}

export function isWorldwideLocationQuery(
  locationQuery?: string | null,
  locationOption?: LocationOption | null
): boolean {
  if (locationOption?.kind === "worldwide") return true;
  const norm = normalizeGeoText(locationQuery ?? "");
  return norm === "worldwide" || norm === "global";
}

function isMexicoCityLocationQuery(
  locationQuery: string,
  locationOption?: LocationOption | null
): boolean {
  const cityNorm = normalizeGeoText(locationOption?.city ?? "");
  if (
    cityNorm === "mexico city" ||
    cityNorm === "ciudad de mexico" ||
    cityNorm === "cdmx"
  ) {
    return true;
  }
  const norm = normalizeGeoText(locationQuery);
  return (
    norm === "mexico city" ||
    norm.startsWith("mexico city,") ||
    norm === "cdmx" ||
    norm.startsWith("cdmx,") ||
    norm === "ciudad de mexico" ||
    norm.startsWith("ciudad de mexico,")
  );
}

function isMexicoEligibleRemoteJob(job: Partial<JobPosting>): boolean {
  if (isGlobalMiddlemanRemoteJob(job)) return false;
  const hubId = resolveJobHubId(job);
  const jobCountry = (job.countryCode ?? "MX").trim().toUpperCase();
  const isRemote =
    Boolean(job.remote) ||
    job.workplaceType === "remote" ||
    hubId === "remote_mx_latam";
  if (!isRemote) return false;
  return jobCountry === "MX" || hubId === "remote_mx_latam";
}

/**
 * Matches a Job Posting against the unified Location filter (Mexico City default,
 * any worldwide city, any country, Remote, or Worldwide).
 */
export function matchesUnifiedLocationFilter(
  job: Partial<JobPosting>,
  locationQuery: string,
  locationOption?: LocationOption | null
): boolean {
  const trimmed = locationQuery.trim();
  if (!trimmed && !locationOption) return true;

  if (isWorldwideLocationQuery(trimmed, locationOption)) {
    return true;
  }

  // Remote preset
  if (
    locationOption?.kind === "remote" ||
    normalizeGeoText(trimmed) === "remote" ||
    normalizeGeoText(trimmed) === "remoto"
  ) {
    return matchesLocationQuery(job, "remote");
  }

  // Mexico City default / selection: CDMX postings + Mexico-eligible remote roles
  if (isMexicoCityLocationQuery(trimmed, locationOption)) {
    if (matchesLocationQuery(job, trimmed)) return true;
    return isMexicoEligibleRemoteJob(job);
  }

  // Country-level selection (from structured LocationOption or exact country name/code)
  const resolvedCountry =
    locationOption?.kind === "country" && locationOption.countryCode
      ? getCountryByCode(locationOption.countryCode)
      : !trimmed.includes(",")
        ? getCountryByCode(trimmed)
        : undefined;

  if (resolvedCountry) {
    const targetCode = resolvedCountry.code.toUpperCase();
    const jobCountry = (job.countryCode ?? "").trim().toUpperCase();
    if (jobCountry && jobCountry === targetCode) {
      return true;
    }
    if (targetCode === "MX" && isMexicoEligibleRemoteJob(job)) {
      return true;
    }
    const normLoc = normalizeGeoText(job.location ?? "");
    const normCountryName = normalizeGeoText(resolvedCountry.name);
    return Boolean(normCountryName && normLoc.includes(normCountryName));
  }

  // Structured city selection: match city text + enforce country code when known
  if (locationOption?.kind === "city" && locationOption.city) {
    const cityNorm = normalizeGeoText(locationOption.city);
    const jobLocNorm = normalizeGeoText(job.location ?? "");
    const jobHubNorm = normalizeGeoText(resolveJobHubId(job));
    const matchesCity =
      jobLocNorm.includes(cityNorm) ||
      (cityNorm.length >= 4 && jobHubNorm.includes(cityNorm));
    if (!matchesCity) return false;
    if (locationOption.countryCode && job.countryCode) {
      return job.countryCode.trim().toUpperCase() === locationOption.countryCode.toUpperCase();
    }
    return true;
  }

  return matchesLocationQuery(job, trimmed);
}

const DATE_POSTED_WINDOW_MS: Record<Exclude<DatePostedFilter, "any">, number> = {
  "24h": 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000,
};

export function matchesDatePosted(
  job: Pick<JobPosting, "postedAt" | "firstSeenAt">,
  datePosted: DatePostedFilter = "any",
  referenceDate: Date = new Date()
): boolean {
  if (!datePosted || datePosted === "any") return true;
  const parsed = Date.parse(job.postedAt ?? job.firstSeenAt ?? "");
  if (!Number.isFinite(parsed)) return false;
  const ageMs = referenceDate.getTime() - parsed;
  const maxAgeMs = DATE_POSTED_WINDOW_MS[datePosted];
  return ageMs <= maxAgeMs;
}

export function matchesWorkplaceType(
  job: Pick<JobPosting, "workplaceType" | "remote" | "location" | "hub" | "cluster">,
  workplaceType: WorkplaceTypeFilter = "all"
): boolean {
  if (!workplaceType || workplaceType === "all") return true;
  const effective =
    job.workplaceType ?? (job.remote ? "remote" : "onsite");
  return effective === workplaceType;
}

export function matchesEmploymentType(
  job: Pick<JobPosting, "title" | "employmentType" | "description">,
  employmentType: EmploymentTypeFilter = "all"
): boolean {
  if (!employmentType || employmentType === "all") return true;
  const target = normalizeEmploymentType(employmentType);
  if (!target) return true;
  return inferJobEmploymentType(job) === target;
}

export function extractAvailableCompanies(jobs: JobPosting[]): CompanyFilterOption[] {
  const map = new Map<string, { name: string; count: number }>();
  for (const job of jobs) {
    if (job.status === "closed") continue;
    const trimmed = job.company.trim();
    if (!trimmed) continue;
    const key = normalizeGeoText(trimmed);
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, { name: trimmed, count: 1 });
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  );
}

export function matchesCandidateApplyScope(
  job: Partial<JobPosting>,
  candidate?: CandidateDashboardContext | null,
  options?: { includeGlobalRemoteBoards?: boolean; ignoreApplyCountries?: boolean }
): boolean {
  const includeGlobal =
    options?.includeGlobalRemoteBoards ?? candidate?.applyScope === "worldwide";
  if (!includeGlobal && isGlobalMiddlemanRemoteJob(job)) {
    return false;
  }

  if (options?.ignoreApplyCountries) {
    return true;
  }

  if (!candidate || candidate.applyScope === "worldwide") {
    return true;
  }

  const countries = (candidate.applyCountries ?? [])
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  if (countries.length === 0) {
    return true;
  }

  const countrySet = new Set(countries);
  const jobCountry = (job.countryCode ?? "MX").trim().toUpperCase();
  if (countrySet.has(jobCountry)) {
    return true;
  }

  // Mexico/LatAm-eligible remote postings remain visible when MX is in applyCountries
  const hubId = resolveJobHubId(job);
  if (hubId === "remote_mx_latam" && countrySet.has("MX")) {
    return true;
  }

  return false;
}

/**
 * Pure filtering and live 4-axis Match Score computation for the dashboard JobBoard.
 * - Strict Sector filtering: when a specific Sector ("data" | "tech") is chosen, hides
 *   untagged or non-matching Job Postings.
 * - Unified Location filtering (Mexico City default, specific city, country, Remote, Worldwide)
 *   excluding global middleman remote boards unless Worldwide is explicitly selected.
 * - LinkedIn filter bar dimensions: Date Posted, Company, Workplace Type, Experience Level,
 *   Employment Type, and Keyword search.
 * - Honors dual Citizenship, ITAR eligibility, hide_restricted_citizenship_jobs, and apply_countries.
 * - Recomputes Match Score purely from (Active Resume, Job Posting, Citizenship).
 */
export function filterAndScoreDashboardJobs(
  jobs: JobPosting[],
  options: DashboardFilterOptions = {}
): JobPosting[] {
  const activeSectorRaw = options.activeSector ?? "all";
  const activeSector =
    activeSectorRaw === "all"
      ? "all"
      : normalizeSectorId(activeSectorRaw) ?? activeSectorRaw.toLowerCase();
  const activeHubRaw = options.activeHub ?? "all";
  const activeHub =
    activeHubRaw === "all"
      ? "all"
      : normalizeHubId(activeHubRaw) ?? activeHubRaw.toLowerCase();
  const searchQuery = (options.searchQuery ?? "").trim().toLowerCase();
  const locationQuery = (options.locationQuery ?? "").trim();
  const locationOption = options.locationOption ?? null;
  const hasExplicitLocationFilter = Boolean(locationQuery || locationOption);
  const isWorldwideLocation = isWorldwideLocationQuery(locationQuery, locationOption);
  const datePosted = options.datePosted ?? "any";
  const companyFilter = normalizeGeoText(
    options.company && options.company !== "all" ? options.company : ""
  );
  const workplaceType = options.workplaceType ?? "all";
  const experienceTier = normalizeExperienceTier(options.experienceLevel);
  const includeUnlistedExperience = options.includeUnlistedExperience ?? true;
  const employmentType = options.employmentType ?? "all";
  const filterItarOnly = Boolean(options.filterItarOnly);
  const filterActiveOnly = Boolean(options.filterActiveOnly);
  const sortByMatch = Boolean(options.sortByMatch);
  const activeProfile = options.activeProfile ?? null;
  const verifiedCareerMemories = (options.careerMemories ?? []).filter(
    (memory) => memory.status === "verified"
  );
  const candidate = options.candidate ?? null;
  const referenceDate = options.referenceDate ?? new Date();

  const includeGlobalRemoteBoards =
    options.includeGlobalRemoteBoards !== undefined
      ? options.includeGlobalRemoteBoards
      : hasExplicitLocationFilter
        ? isWorldwideLocation
        : candidate?.applyScope === "worldwide";

  const scoringOptions: ScoringOptions = {
    candidateCitizenship: candidate?.primaryCitizenship ?? undefined,
    secondaryCitizenship: candidate?.secondaryCitizenship ?? undefined,
    referenceDate: options.referenceDate,
  };

  const rankedResults: Array<{
    job: JobPosting;
    experienceRank: number;
    originalIndex: number;
  }> = [];

  for (let originalIndex = 0; originalIndex < jobs.length; originalIndex++) {
    const job = jobs[originalIndex];
    const canonicalHub = resolveJobHubId(job);
    const canonicalSector = normalizeSectorId(job.sector);

    // 1. Strict Sector filtering: hide untagged or non-matching Job Postings when a specific Sector is chosen
    if (activeSector !== "all") {
      if (!canonicalSector || canonicalSector !== activeSector) {
        continue;
      }
    }

    // 2. Legacy Hub filter (for backward compatibility when passed programmatically)
    if (activeHub !== "all" && canonicalHub !== activeHub) {
      continue;
    }

    // 3. Apply Scope & global middleman board exclusion
    //    User-owned External Jobs are always exempt from Apply Scope & location caps.
    const isExternal = isExternalJobPosting(job);
    if (
      !isExternal &&
      !matchesCandidateApplyScope(job, candidate, {
        includeGlobalRemoteBoards,
        ignoreApplyCountries: hasExplicitLocationFilter,
      })
    ) {
      continue;
    }

    // 4. Unified Location filter (Mexico City default, specific city, country, Remote, Worldwide)
    if (
      !isExternal &&
      hasExplicitLocationFilter &&
      !matchesUnifiedLocationFilter(job, locationQuery, locationOption)
    ) {
      continue;
    }

    // 5. Active-only filter
    if (filterActiveOnly && job.status === "closed") {
      continue;
    }

    // 6. ITAR-only filter
    if (filterItarOnly && !job.itarRestricted) {
      continue;
    }

    // 7. Hide citizenship/ITAR-restricted jobs when candidate is ineligible
    //    (dual MX+US citizens remain eligible for ITAR jobs and still see them!)
    const eligibility = evaluateCandidateJobEligibility(
      job,
      scoringOptions,
      activeProfile?.content
    );
    if (
      candidate?.hideRestrictedCitizenshipJobs &&
      !filterItarOnly &&
      !eligibility.eligible
    ) {
      continue;
    }

    // 8. Date Posted filter
    if (datePosted !== "any" && !matchesDatePosted(job, datePosted, referenceDate)) {
      continue;
    }

    // 9. Company filter
    if (companyFilter && normalizeGeoText(job.company) !== companyFilter) {
      continue;
    }

    // 10. Workplace Type filter
    if (workplaceType !== "all" && !matchesWorkplaceType(job, workplaceType)) {
      continue;
    }

    // 11. Employment Type filter
    if (employmentType !== "all" && !matchesEmploymentType(job, employmentType)) {
      continue;
    }

    // 12. Keyword search filter
    if (searchQuery) {
      const matchesQuery =
        job.title.toLowerCase().includes(searchQuery) ||
        job.company.toLowerCase().includes(searchQuery) ||
        job.location.toLowerCase().includes(searchQuery) ||
        (job.description ? job.description.toLowerCase().includes(searchQuery) : false) ||
        (job.requiredSkills?.some((s) => s.toLowerCase().includes(searchQuery)) ?? false);
      if (!matchesQuery) {
        continue;
      }
    }

    // 13. Bilingual Experience tier filter:
    //     Strictly hides mismatched tiers, ranks explicit tier matches first (0),
    //     and places "Experience unlisted" roles below explicit matches (1) when toggle is ON.
    const experienceClassification = classifyJobExperience(job);
    let experienceRank = 0;
    if (experienceTier) {
      const matchKind = evaluateExperienceTierMatch(job, experienceTier);
      if (matchKind === "mismatch") {
        continue;
      }
      if (matchKind === "unlisted") {
        if (!includeUnlistedExperience) {
          continue;
        }
        experienceRank = 1;
      }
    }

    // 14. Compute dynamic 4-axis Match Score purely from Active Resume + Job Posting + Citizenship
    if (activeProfile) {
      const breakdown = computeMultidimensionalMatchScore(
        activeProfile,
        job,
        scoringOptions
      );
      const potential =
        verifiedCareerMemories.length > 0
          ? computeTailoringPotential(
              activeProfile,
              job,
              verifiedCareerMemories,
              scoringOptions,
              breakdown
            )
          : null;
      const tailoringPotential =
        potential &&
        (potential.delta > 0 || potential.coveredMissingSkills.length > 0)
          ? {
              delta: potential.delta,
              potentialScore: potential.potentialScore,
              coveredMissingSkills: potential.coveredMissingSkills,
              supportingMemoryIds: potential.supportingMemoryIds,
            }
          : undefined;

      rankedResults.push({
        experienceRank,
        originalIndex,
        job: {
          ...job,
          sector: canonicalSector ?? job.sector,
          hub: canonicalHub,
          cluster: canonicalHub,
          experienceUnlisted: experienceClassification.isUnlisted,
          matchScore: breakdown.overall,
          keySkillsMatched: breakdown.technicalSkills.matched,
          keySkillsMissing: breakdown.technicalSkills.missing,
          multidimensionalScore: breakdown,
          tailoringPotential,
        },
      });
    } else {
      rankedResults.push({
        experienceRank,
        originalIndex,
        job: {
          ...job,
          sector: canonicalSector ?? job.sector,
          hub: canonicalHub,
          cluster: canonicalHub,
          experienceUnlisted: experienceClassification.isUnlisted,
          matchScore: 0,
          multidimensionalScore: undefined,
          tailoringPotential: undefined,
        },
      });
    }
  }

  rankedResults.sort((a, b) => {
    if (a.experienceRank !== b.experienceRank) {
      return a.experienceRank - b.experienceRank;
    }
    if (sortByMatch && b.job.matchScore !== a.job.matchScore) {
      return b.job.matchScore - a.job.matchScore;
    }
    return a.originalIndex - b.originalIndex;
  });

  return rankedResults.map((entry) => entry.job);
}

/**
 * Prepends a newly saved Manual Job Entry to the dashboard feed (or replaces an
 * existing posting with the same ID and moves it to the top) without mutating input.
 */
export function upsertJobPostingInFeed(
  currentJobs: JobPosting[],
  savedJob: JobPosting
): JobPosting[] {
  const remaining = currentJobs.filter((job) => job.id !== savedJob.id);
  return [savedJob, ...remaining];
}

/**
 * Appends newly fetched paginated Job Postings to the existing feed without
 * duplicating IDs or mutating input arrays.
 */
export function mergePaginatedJobPostings(
  currentJobs: JobPosting[],
  incomingJobs: JobPosting[]
): JobPosting[] {
  if (incomingJobs.length === 0) return currentJobs;
  const seen = new Set(currentJobs.map((job) => job.id));
  const merged = [...currentJobs];
  for (const job of incomingJobs) {
    if (!seen.has(job.id)) {
      seen.add(job.id);
      merged.push(job);
    }
  }
  return merged;
}

/**
 * Merges an on-demand full Job Posting detail payload onto a feed summary card
 * while preserving client-side saved/applied state and computed scores.
 */
export function mergeJobPostingDetail(
  summaryJob: JobPosting,
  detailJob: JobPosting
): JobPosting {
  return {
    ...summaryJob,
    ...detailJob,
    isSummary: false,
    isLiked: summaryJob.isLiked ?? detailJob.isLiked,
    likedAt: summaryJob.likedAt ?? detailJob.likedAt,
    isApplied: summaryJob.isApplied ?? detailJob.isApplied,
    appliedAt: summaryJob.appliedAt ?? detailJob.appliedAt,
  };
}
