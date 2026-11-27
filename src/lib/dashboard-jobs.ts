import type { ApplyScope } from "@/lib/db-types";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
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
  matchesExperienceTier,
  matchesLocationQuery,
  normalizeExperienceTier,
} from "@/lib/landing-search";
import { isGlobalMiddlemanRemoteJob } from "@/lib/discovery/source-classification";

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
  activeHub?: string;
  searchQuery?: string;
  locationQuery?: string;
  experienceLevel?: string;
  filterItarOnly?: boolean;
  filterActiveOnly?: boolean;
  sortByMatch?: boolean;
  /** When true, includes global middleman remote boards (e.g. when Location is set to Worldwide). */
  includeGlobalRemoteBoards?: boolean;
  activeProfile?: CloudResumeProfile | null;
  candidate?: CandidateDashboardContext | null;
  referenceDate?: Date;
}

export function resolveJobHubId(job: Partial<JobPosting>): CanonicalMexicoHubId {
  const fromField = normalizeHubId(job.hub ?? job.cluster);
  if (fromField) return fromField;
  return classifyJobHub(job.location ?? "", job.workplaceType ?? (job.remote ? "remote" : null));
}

export function matchesCandidateApplyScope(
  job: Partial<JobPosting>,
  candidate?: CandidateDashboardContext | null,
  options?: { includeGlobalRemoteBoards?: boolean }
): boolean {
  const includeGlobal =
    options?.includeGlobalRemoteBoards ?? candidate?.applyScope === "worldwide";
  if (!includeGlobal && isGlobalMiddlemanRemoteJob(job)) {
    return false;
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
 * - Unified Mexico Hub filtering by canonical Hub ID.
 * - Honors dual Citizenship, ITAR eligibility, hide_restricted_citizenship_jobs, and apply_countries.
 * - Recomputes Match Score & Score Breakdown purely from (Active Resume, Job Posting, Citizenship).
 */
export function filterAndScoreDashboardJobs(
  jobs: JobPosting[],
  options: DashboardFilterOptions = {}
): JobPosting[] {
  const activeSectorRaw = options.activeSector ?? "all";
  const activeSector =
    activeSectorRaw === "all" ? "all" : normalizeSectorId(activeSectorRaw) ?? activeSectorRaw.toLowerCase();
  const activeHubRaw = options.activeHub ?? "all";
  const activeHub =
    activeHubRaw === "all" ? "all" : normalizeHubId(activeHubRaw) ?? activeHubRaw.toLowerCase();
  const searchQuery = (options.searchQuery ?? "").trim().toLowerCase();
  const locationQuery = (options.locationQuery ?? "").trim();
  const experienceTier = normalizeExperienceTier(options.experienceLevel);
  const filterItarOnly = Boolean(options.filterItarOnly);
  const filterActiveOnly = Boolean(options.filterActiveOnly);
  const sortByMatch = Boolean(options.sortByMatch);
  const activeProfile = options.activeProfile ?? null;
  const candidate = options.candidate ?? null;

  const scoringOptions: ScoringOptions = {
    candidateCitizenship: candidate?.primaryCitizenship ?? undefined,
    secondaryCitizenship: candidate?.secondaryCitizenship ?? undefined,
    referenceDate: options.referenceDate,
  };

  const results: JobPosting[] = [];

  for (const job of jobs) {
    const canonicalHub = resolveJobHubId(job);
    const canonicalSector = normalizeSectorId(job.sector);

    // 1. Strict Sector filtering: hide untagged or non-matching Job Postings when a specific Sector is chosen
    if (activeSector !== "all") {
      if (!canonicalSector || canonicalSector !== activeSector) {
        continue;
      }
    }

    // 2. Unified Mexico Hub filtering
    if (activeHub !== "all" && canonicalHub !== activeHub) {
      continue;
    }

    // 3. Apply Scope / apply_countries filtering (excludes global middleman remote boards unless Worldwide)
    if (
      !matchesCandidateApplyScope(job, candidate, {
        includeGlobalRemoteBoards: options.includeGlobalRemoteBoards,
      })
    ) {
      continue;
    }

    // 4. Active-only filter
    if (filterActiveOnly && job.status === "closed") {
      continue;
    }

    // 5. ITAR-only filter
    if (filterItarOnly && !job.itarRestricted) {
      continue;
    }

    // 6. Hide citizenship/ITAR-restricted jobs when candidate is ineligible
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

    // 7. Keyword search filter
    if (searchQuery) {
      const matchesQuery =
        job.title.toLowerCase().includes(searchQuery) ||
        job.company.toLowerCase().includes(searchQuery) ||
        job.location.toLowerCase().includes(searchQuery) ||
        (job.description ? job.description.toLowerCase().includes(searchQuery) : false);
      if (!matchesQuery) {
        continue;
      }
    }

    // 7b. Location query filter (from landing search or unified location filter)
    if (locationQuery && !matchesLocationQuery(job, locationQuery)) {
      continue;
    }

    // 7c. Experience tier filter (from landing search or experience dropdown)
    if (experienceTier && !matchesExperienceTier(job, experienceTier)) {
      continue;
    }

    // 8. Compute dynamic 4-axis Match Score purely from Active Resume + Job Posting + Citizenship
    if (activeProfile) {
      const breakdown = computeMultidimensionalMatchScore(
        activeProfile,
        job,
        scoringOptions
      );
      results.push({
        ...job,
        sector: canonicalSector ?? job.sector,
        hub: canonicalHub,
        cluster: canonicalHub,
        matchScore: breakdown.overall,
        keySkillsMatched: breakdown.technicalSkills.matched,
        keySkillsMissing: breakdown.technicalSkills.missing,
        multidimensionalScore: breakdown,
      });
    } else {
      results.push({
        ...job,
        sector: canonicalSector ?? job.sector,
        hub: canonicalHub,
        cluster: canonicalHub,
        matchScore: 0,
        multidimensionalScore: undefined,
      });
    }
  }

  if (sortByMatch) {
    results.sort((a, b) => b.matchScore - a.matchScore);
  }

  return results;
}
