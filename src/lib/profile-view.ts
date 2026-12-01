import { getCountryByCode } from "@/lib/countries";
import type { SyncedCareerSnapshot } from "@/lib/structured-resume";

export const PROFILE_EMPLOYMENT_TYPES = [
  "Full-time",
  "Part-time",
  "Contract",
  "Internship",
] as const;

export function buildProfileEditHref(syncedResumeId?: string | null): string {
  const trimmed = typeof syncedResumeId === "string" ? syncedResumeId.trim() : "";
  if (!trimmed) return "/cv-customizer";
  return `/cv-customizer?profileId=${encodeURIComponent(trimmed)}`;
}

export interface ApplyScopeSummary {
  label: string;
  flagCodes: string[];
  isWorldwide: boolean;
}

export function formatApplyScopeSummary(
  applyScope: "specific" | "worldwide",
  applyCountries: string[]
): ApplyScopeSummary {
  if (applyScope === "worldwide") {
    return {
      label: "Worldwide (all countries)",
      flagCodes: ["Worldwide"],
      isWorldwide: true,
    };
  }

  const codes = applyCountries.length > 0 ? applyCountries : ["MX"];
  const names = codes.map((code) => getCountryByCode(code)?.name ?? code);
  const label =
    names.length <= 2
      ? names.join(", ")
      : `${names[0]}, ${names[1]} +${names.length - 2} more`;

  return {
    label,
    flagCodes: codes,
    isWorldwide: false,
  };
}

export function formatEmploymentTypesSummary(employmentTypes: string[]): string {
  const clean = employmentTypes.map((t) => t.trim()).filter(Boolean);
  if (clean.length === 0) return "Select employment types";
  if (clean.length <= 2) return clean.join(", ");
  return `${clean[0]}, ${clean[1]} +${clean.length - 2} more`;
}

export interface SyncedCareerSummary {
  hasContent: boolean;
  skillsCount: number;
  experienceCount: number;
  educationCount: number;
  projectsCount: number;
  certificationsCount: number;
}

export function summarizeSyncedCareer(
  syncedCareer: SyncedCareerSnapshot | null | undefined
): SyncedCareerSummary {
  if (!syncedCareer) {
    return {
      hasContent: false,
      skillsCount: 0,
      experienceCount: 0,
      educationCount: 0,
      projectsCount: 0,
      certificationsCount: 0,
    };
  }

  const skillsCount = syncedCareer.skills.length;
  const experienceCount = syncedCareer.experience.length;
  const educationCount = syncedCareer.education.length;
  const projectsCount = syncedCareer.projects.length;
  const certificationsCount = syncedCareer.certifications?.length ?? 0;
  const hasContent =
    Boolean(syncedCareer.headline.trim()) ||
    Boolean(syncedCareer.summary.trim()) ||
    skillsCount > 0 ||
    experienceCount > 0 ||
    educationCount > 0 ||
    projectsCount > 0 ||
    certificationsCount > 0;

  return {
    hasContent,
    skillsCount,
    experienceCount,
    educationCount,
    projectsCount,
    certificationsCount,
  };
}
