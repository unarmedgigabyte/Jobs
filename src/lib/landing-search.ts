import { normalizeGeoText } from "@/lib/countries";
import { extractYearsOfExperience } from "@/lib/sectors";
import { stripDiacritics } from "@/lib/skill-match";

export type ExperienceTierId = "entry" | "junior" | "mid" | "senior" | "lead";

export interface ExperienceTierOption {
  id: ExperienceTierId | "";
  label: string;
  shortLabel: string;
  yearsRange: string;
}

export const EXPERIENCE_TIERS: readonly ExperienceTierOption[] = [
  {
    id: "",
    label: "Any experience",
    shortLabel: "Any experience",
    yearsRange: "",
  },
  {
    id: "entry",
    label: "Internship / Entry (0–1 yrs)",
    shortLabel: "Internship / Entry",
    yearsRange: "0–1 yrs",
  },
  {
    id: "junior",
    label: "Junior (1–3 yrs)",
    shortLabel: "Junior",
    yearsRange: "1–3 yrs",
  },
  {
    id: "mid",
    label: "Mid-level (3–5 yrs)",
    shortLabel: "Mid-level",
    yearsRange: "3–5 yrs",
  },
  {
    id: "senior",
    label: "Senior (5–8 yrs)",
    shortLabel: "Senior",
    yearsRange: "5–8 yrs",
  },
  {
    id: "lead",
    label: "Lead / Staff (8+ yrs)",
    shortLabel: "Lead / Staff",
    yearsRange: "8+ yrs",
  },
] as const;

export const CANONICAL_ROLE_SUGGESTIONS: readonly string[] = [
  "Data Analyst",
  "Senior Data Analyst",
  "Data Engineer",
  "Senior Data Engineer",
  "Data Scientist",
  "Analytics Engineer",
  "Business Intelligence Analyst",
  "BI Developer",
  "Product Analyst",
  "Machine Learning Engineer",
  "AI Engineer",
  "Quantitative Analyst",
  "Financial Data Analyst",
  "Software Engineer",
  "Senior Software Engineer",
  "Full Stack Engineer",
  "Backend Engineer",
  "Frontend Engineer",
  "Staff Software Engineer",
  "DevOps Engineer",
  "Cloud Engineer",
  "Site Reliability Engineer",
  "Mobile Engineer",
  "iOS Engineer",
  "Android Engineer",
  "QA Automation Engineer",
  "Security Engineer",
  "Platform Engineer",
  "Engineering Manager",
  "Product Manager",
  "Technical Product Manager",
  "Product Designer",
  "UX Designer",
] as const;

export function suggestRoles(query: string, limit = 8): string[] {
  const safeLimit = Math.max(1, Math.min(20, limit));
  const normalized = normalizeGeoText(query);
  if (!normalized) {
    return CANONICAL_ROLE_SUGGESTIONS.slice(0, safeLimit);
  }

  const prefixMatches: string[] = [];
  const wordPrefixMatches: string[] = [];
  const substringMatches: string[] = [];

  for (const role of CANONICAL_ROLE_SUGGESTIONS) {
    const normRole = normalizeGeoText(role);
    if (normRole.startsWith(normalized)) {
      prefixMatches.push(role);
    } else if (
      normRole
        .split(/\s+/)
        .some((token) => token.startsWith(normalized))
    ) {
      wordPrefixMatches.push(role);
    } else if (normRole.includes(normalized)) {
      substringMatches.push(role);
    }
  }

  return [...prefixMatches, ...wordPrefixMatches, ...substringMatches].slice(
    0,
    safeLimit
  );
}

export function normalizeExperienceTier(
  raw?: string | null
): ExperienceTierId | "" {
  const value = raw?.trim().toLowerCase() ?? "";
  if (!value) return "";
  if (
    value === "entry" ||
    value === "intern" ||
    value === "internship" ||
    value === "entry-level"
  ) {
    return "entry";
  }
  if (value === "junior" || value === "jr") {
    return "junior";
  }
  if (value === "mid" || value === "mid-level" || value === "intermediate") {
    return "mid";
  }
  if (value === "senior" || value === "sr") {
    return "senior";
  }
  if (
    value === "lead" ||
    value === "staff" ||
    value === "principal" ||
    value === "lead-staff"
  ) {
    return "lead";
  }
  return "";
}

export function getExperienceTierOption(
  tier?: string | null
): ExperienceTierOption {
  const normalized = normalizeExperienceTier(tier);
  return (
    EXPERIENCE_TIERS.find((option) => option.id === normalized) ??
    EXPERIENCE_TIERS[0]
  );
}

export function buildLandingDashboardUrl(input: {
  role?: string | null;
  location?: string | null;
  experience?: string | null;
}): string {
  const params = new URLSearchParams();
  const role = input.role?.trim() ?? "";
  const location = input.location?.trim() ?? "";
  const experience = normalizeExperienceTier(input.experience);

  if (role) params.set("role", role);
  if (location) params.set("location", location);
  if (experience) params.set("experience", experience);

  const query = params.toString();
  return query ? `/dashboard?${query}` : "/dashboard";
}

export interface ParsedDashboardSearchParams {
  role: string;
  location: string;
  experience: ExperienceTierId | "";
  jobId: string | null;
}

export function parseDashboardSearchParams(params: {
  role?: string | null;
  title?: string | null;
  location?: string | null;
  experience?: string | null;
  level?: string | null;
  jobId?: string | null;
}): ParsedDashboardSearchParams {
  const role = (params.role?.trim() || params.title?.trim() || "").trim();
  const location = (params.location?.trim() || "").trim();
  const experience = normalizeExperienceTier(
    params.experience?.trim() || params.level?.trim() || ""
  );
  const jobId = params.jobId?.trim() || null;

  return { role, location, experience, jobId };
}

const ENTRY_TIER_RE =
  /\b(intern|internship|trainee|entry(?:[\s-]level)?|graduate|new\s+grad|recent\s+grad|becari[oa]|practicante|pasante|estadias|recien\s+egresad[oa]|recien\s+graduad[oa]|primer\s+empleo)\b/i;
const JUNIOR_TIER_RE = /\b(junior|jr\.?|associate|auxiliar|asistente)\b/i;
const MID_TIER_RE =
  /\b(mid(?:[\s-]level)?|intermediate|intermedio|semi[\s-]?senior|ssr|pleno)\b/i;
const SENIOR_TIER_RE = /\b(senior|sr\.?)\b/i;
const LEAD_TIER_RE =
  /\b(lead|staff|principal|director[a]?|head|vp|vice\s+president|architect|arquitect[oa]|manager|gerente|lider\s+tecnic[oa]|tech\s+lead|jefe|coordinador[a]?|subgerente)\b/i;

const JUNIOR_RANGE_RE =
  /\b1\+?\s*(?:to|a|-|–|—)\s*[23]\+?\s*(?:years?|yrs?|anos?)\b/i;

export type ExperienceTierMatchKind = "explicit" | "unlisted" | "mismatch";

export interface JobExperienceClassification {
  tiers: ExperienceTierId[];
  isUnlisted: boolean;
  resolvedYears: number | null;
}

export function classifyJobExperience(job: {
  title: string;
  experienceYears?: number | null;
  description?: string | null;
}): JobExperienceClassification {
  const foldedTitle = stripDiacritics(job.title || "").toLowerCase();
  const foldedText = stripDiacritics(
    `${job.title || ""} ${job.description || ""}`
  ).toLowerCase();

  const resolvedYears =
    typeof job.experienceYears === "number" && Number.isFinite(job.experienceYears)
      ? job.experienceYears
      : extractYearsOfExperience(foldedText);

  const isEntry = ENTRY_TIER_RE.test(foldedTitle);
  const isJunior = JUNIOR_TIER_RE.test(foldedTitle);
  const isMid = MID_TIER_RE.test(foldedTitle);
  const isSenior = SENIOR_TIER_RE.test(foldedTitle);
  const isLead = LEAD_TIER_RE.test(foldedTitle);

  if (isEntry) {
    return { tiers: ["entry"], isUnlisted: false, resolvedYears };
  }
  if (isJunior) {
    return { tiers: ["junior"], isUnlisted: false, resolvedYears };
  }
  if (isMid) {
    return { tiers: ["mid"], isUnlisted: false, resolvedYears };
  }
  if (isLead) {
    return { tiers: ["lead"], isUnlisted: false, resolvedYears };
  }
  if (isSenior) {
    return { tiers: ["senior"], isUnlisted: false, resolvedYears };
  }

  if (resolvedYears !== null) {
    const tiers: ExperienceTierId[] = [];
    if (resolvedYears === 0) {
      tiers.push("entry");
    } else if (resolvedYears === 1) {
      if (JUNIOR_RANGE_RE.test(foldedText)) {
        tiers.push("junior");
      } else {
        tiers.push("entry", "junior");
      }
    } else if (resolvedYears === 2) {
      tiers.push("junior");
    } else if (resolvedYears === 3) {
      tiers.push("junior", "mid");
    } else if (resolvedYears === 4) {
      tiers.push("mid");
    } else if (resolvedYears === 5) {
      tiers.push("mid", "senior");
    } else if (resolvedYears >= 6 && resolvedYears <= 7) {
      tiers.push("senior");
    } else if (resolvedYears === 8) {
      tiers.push("senior", "lead");
    } else {
      tiers.push("lead");
    }
    return { tiers, isUnlisted: false, resolvedYears };
  }

  return { tiers: [], isUnlisted: true, resolvedYears: null };
}

export function evaluateExperienceTierMatch(
  job: {
    title: string;
    experienceYears?: number | null;
    description?: string | null;
  },
  tier: ExperienceTierId
): ExperienceTierMatchKind {
  const classification = classifyJobExperience(job);
  if (classification.isUnlisted) return "unlisted";
  return classification.tiers.includes(tier) ? "explicit" : "mismatch";
}

export function matchesExperienceTier(
  job: {
    title: string;
    experienceYears?: number | null;
    description?: string | null;
  },
  tier: ExperienceTierId
): boolean {
  return evaluateExperienceTierMatch(job, tier) === "explicit";
}

export function matchesLocationQuery(
  job: {
    location?: string | null;
    hub?: string | null;
    cluster?: string | null;
    countryCode?: string | null;
    remote?: boolean;
    workplaceType?: string | null;
  },
  rawLocationQuery: string
): boolean {
  const normQuery = normalizeGeoText(rawLocationQuery);
  if (!normQuery || normQuery === "worldwide" || normQuery === "global") {
    return true;
  }

  const normLocation = normalizeGeoText(job.location ?? "");
  const normHub = normalizeGeoText(job.hub ?? job.cluster ?? "");
  const normCountry = normalizeGeoText(job.countryCode ?? "");

  if (normQuery === "remote" || normQuery === "remoto") {
    return Boolean(
      job.remote ||
        job.workplaceType === "remote" ||
        normLocation.includes("remote") ||
        normLocation.includes("remoto") ||
        normHub.includes("remote")
    );
  }

  if (
    normQuery.includes("mexico city") ||
    normQuery === "cdmx" ||
    normQuery.includes("ciudad de mexico")
  ) {
    return (
      normHub === "cdmx" ||
      normLocation.includes("mexico city") ||
      normLocation.includes("ciudad de mexico") ||
      normLocation.includes("cdmx")
    );
  }

  // Match full query or leading city/country segment (e.g. "Madrid, Spain" -> "madrid" or "spain")
  if (
    normLocation.includes(normQuery) ||
    normHub.includes(normQuery) ||
    (normCountry && normCountry === normQuery)
  ) {
    return true;
  }

  const segments = rawLocationQuery
    .split(",")
    .map((segment) => normalizeGeoText(segment))
    .filter(Boolean);

  if (segments.length > 1) {
    const primarySegment = segments[0];
    if (
      primarySegment &&
      (normLocation.includes(primarySegment) || normHub.includes(primarySegment))
    ) {
      return true;
    }
  }

  return false;
}
