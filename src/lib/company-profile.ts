import { classifyApplyUrl } from "@/lib/discovery/source-classification";
import { resolveCompanyDomain } from "@/lib/company-logo";
import { getSectorById, normalizeSectorId } from "@/lib/sectors";
import {
  getEmploymentTypeLabel,
  getWorkplaceTypeLabel,
} from "@/lib/job-feed-format";
import { normalizeGeoText } from "@/lib/countries";
import type { JobPosting } from "@/lib/types";

export interface ObservedCompanyLocation {
  location: string;
  countryCode: string;
  count: number;
}

export interface CompanyActiveSector {
  id: string;
  name: string;
  count: number;
}

export interface DeterministicCompanyLinks {
  websiteUrl: string | null;
  careersUrl: string | null;
  linkedinUrl: string;
}

export interface DeterministicCompanyProfile {
  companyName: string;
  openRoleCount: number;
  allCompanyJobs: JobPosting[];
  otherOpenJobs: JobPosting[];
  observedLocations: ObservedCompanyLocation[];
  activeSectors: CompanyActiveSector[];
  workplaceTypes: string[];
  employmentTypes: string[];
  links: DeterministicCompanyLinks;
}

function normalizeCompanyKey(name: string): string {
  return normalizeGeoText(name);
}

function inferDomainFromCompanyName(companyName: string): string | null {
  const tokens = normalizeGeoText(companyName)
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return null;
  return `${tokens.join("")}.com`;
}

function extractCareersRootFromUrl(rawUrl: string, companyName: string): {
  careersUrl: string | null;
  corporateWebsiteUrl: string | null;
  priority: number;
} {
  const classification = classifyApplyUrl(rawUrl, { companyName });
  if (!classification.isDirect) {
    return { careersUrl: null, corporateWebsiteUrl: null, priority: 0 };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { careersUrl: null, corporateWebsiteUrl: null, priority: 0 };
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split("/").filter(Boolean);

  // Direct ATS roots
  if (
    host.endsWith("greenhouse.io") ||
    host.endsWith("lever.co") ||
    host.endsWith("ashbyhq.com")
  ) {
    const boardSlug = segments[0];
    return {
      careersUrl: boardSlug ? `${parsed.origin}/${boardSlug}` : parsed.origin,
      corporateWebsiteUrl: null,
      priority: 100,
    };
  }

  if (
    host.endsWith("myworkdayjobs.com") ||
    host.endsWith("myworkdaysite.com") ||
    host.endsWith("workday.com")
  ) {
    // Workday URLs are typically /{locale}/{site}/job/... or /{site}/job/...
    const jobIdx = segments.findIndex((s) => s.toLowerCase() === "job");
    const prefix =
      jobIdx > 0 ? segments.slice(0, jobIdx) : segments.slice(0, 1);
    return {
      careersUrl: prefix.length > 0 ? `${parsed.origin}/${prefix.join("/")}` : parsed.origin,
      corporateWebsiteUrl: null,
      priority: 95,
    };
  }

  if (classification.tier === "direct_ats") {
    return {
      careersUrl: parsed.origin,
      corporateWebsiteUrl: null,
      priority: 90,
    };
  }

  // Corporate career site: strip career subdomain for root website if present
  const rootHost = host.replace(
    /^(?:careers?|jobs?|empleo|empleos|talento?|work|join|hiring|apply|recruit(?:ing)?)\./i,
    ""
  );
  const corporateWebsiteUrl = rootHost ? `https://${rootHost}` : null;
  const careersUrl =
    classification.tier === "corporate_career" ? parsed.origin : null;

  return {
    careersUrl,
    corporateWebsiteUrl,
    priority: classification.score,
  };
}

function buildLinkedInCompanyUrl(companyName: string): string {
  const encoded = encodeURIComponent(companyName.trim());
  return `https://www.linkedin.com/search/results/companies/?keywords=${encoded}`;
}

/**
 * Aggregates 100% deterministic employer details for the Job Detail Company tab
 * purely from FlowFRU's active Job Postings — zero AI calls.
 */
export function buildDeterministicCompanyProfile(
  companyName: string,
  allJobs: JobPosting[],
  currentJobId?: string | null
): DeterministicCompanyProfile {
  const cleanName = companyName.trim() || "Unknown Employer";
  const targetKey = normalizeCompanyKey(cleanName);

  const companyOpenJobs = allJobs.filter(
    (job) =>
      job.status !== "closed" &&
      normalizeCompanyKey(job.company) === targetKey
  );

  const otherOpenJobs = companyOpenJobs.filter((job) => job.id !== currentJobId);

  // Observed hiring locations (deduplicated, sorted by role count descending)
  const locationMap = new Map<string, ObservedCompanyLocation>();
  for (const job of companyOpenJobs) {
    const loc = job.location.trim();
    if (!loc) continue;
    const key = normalizeGeoText(loc);
    const existing = locationMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      locationMap.set(key, {
        location: loc,
        countryCode: (job.countryCode ?? "MX").toUpperCase(),
        count: 1,
      });
    }
  }
  const observedLocations = Array.from(locationMap.values()).sort(
    (a, b) => b.count - a.count || a.location.localeCompare(b.location)
  );

  // Active canonical Sectors observed at this company
  const sectorMap = new Map<string, CompanyActiveSector>();
  for (const job of companyOpenJobs) {
    const sectorId = normalizeSectorId(job.sector);
    if (!sectorId) continue;
    const sectorDef = getSectorById(sectorId);
    const existing = sectorMap.get(sectorId);
    if (existing) {
      existing.count += 1;
    } else {
      sectorMap.set(sectorId, {
        id: sectorId,
        name: sectorDef?.name ?? sectorId,
        count: 1,
      });
    }
  }
  const activeSectors = Array.from(sectorMap.values()).sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  );

  // Observed workplace & employment modes
  const workplaceSet = new Set<string>();
  const employmentSet = new Set<string>();
  let bestCareersUrl: string | null = null;
  let bestCareersPriority = 0;
  let corporateWebsiteUrl: string | null = null;

  for (const job of companyOpenJobs) {
    workplaceSet.add(getWorkplaceTypeLabel(job.workplaceType, job.remote));
    employmentSet.add(getEmploymentTypeLabel(job));

    if (job.url) {
      const extracted = extractCareersRootFromUrl(job.url, cleanName);
      if (extracted.careersUrl && extracted.priority > bestCareersPriority) {
        bestCareersUrl = extracted.careersUrl;
        bestCareersPriority = extracted.priority;
      }
      if (!corporateWebsiteUrl && extracted.corporateWebsiteUrl) {
        corporateWebsiteUrl = extracted.corporateWebsiteUrl;
      }
    }
  }

  const verifiedDomain = resolveCompanyDomain(cleanName);
  const fallbackDomain = verifiedDomain ?? inferDomainFromCompanyName(cleanName);
  const websiteUrl =
    corporateWebsiteUrl ?? (fallbackDomain ? `https://${fallbackDomain}` : null);

  return {
    companyName: cleanName,
    openRoleCount: companyOpenJobs.length,
    allCompanyJobs: companyOpenJobs,
    otherOpenJobs,
    observedLocations,
    activeSectors,
    workplaceTypes: Array.from(workplaceSet),
    employmentTypes: Array.from(employmentSet),
    links: {
      websiteUrl,
      careersUrl: bestCareersUrl,
      linkedinUrl: buildLinkedInCompanyUrl(cleanName),
    },
  };
}
