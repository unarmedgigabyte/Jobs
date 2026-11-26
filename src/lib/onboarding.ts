import type { Json } from "@/lib/db-types";

// Legacy cookie name kept exported for compatibility while auth handoff transitions
// to cloud-persisted Onboarding Drafts in Supabase `onboarding_drafts`.
export const ONBOARDING_COOKIE = "onboarding_draft";

export type OnboardingDraft = {
  next?: string; // destination path or job id to return to after onboarding, if any

  // Step 1 — resume
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  skills?: string[];
  workHistory?: string[];
  education?: string[];
  rawText?: string;
  resumeFileName?: string;

  // Step 2 — name & address
  address?: string;
  city?: string;
  region?: string;
  country?: string;

  // Step 3 — basics
  headline?: string;
  linkedin?: string;

  // Step 4 — preferences
  employmentTypes?: string[];
  primaryCitizenship?: string;
  secondaryCitizenship?: string;
  citizenshipStatus?: string;
  hideRestrictedCitizenshipJobs?: boolean;
  applyScope?: "worldwide" | "specific";
  applyCountries?: string[] | string;

  // Step 5 — EEO (voluntary self-identification)
  gender?: string;
  raceEthnicity?: string;
  veteranStatus?: string;
  disabilityStatus?: string;
};

export function parseDraft(raw: string | undefined): OnboardingDraft {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as OnboardingDraft)
      : {};
  } catch {
    return {};
  }
}

export function parseDraftJson(value: Json | null | undefined): OnboardingDraft {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as unknown as OnboardingDraft;
}

export function normalizeCountryCodeList(
  value: string[] | string | null | undefined,
  fallback: string[] = ["MX"]
): string[] {
  const rawItems = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];

  const normalized = Array.from(
    new Set(
      rawItems
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean)
    )
  );

  return normalized.length > 0 ? normalized : fallback;
}

export function normalizeNullableIsoCode(value: string | null | undefined): string | null {
  const trimmed = value?.trim().toUpperCase() ?? "";
  return trimmed ? trimmed : null;
}

export function resolveOnboardingRedirect(next?: string): string {
  const trimmed = next?.trim();
  if (!trimmed) return "/dashboard";
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  if (/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return `/cv-customizer?jobId=${encodeURIComponent(trimmed)}`;
  }
  return "/dashboard";
}

export function buildResumeMarkdownFromDraft(draft: OnboardingDraft): string {
  const sections: string[] = [];

  const name = draft.fullName?.trim() || "Candidate";
  sections.push(`# ${name}`);

  const headline = draft.headline?.trim();
  if (headline) {
    sections.push(`**${headline}**`);
  }

  const contactParts = [
    draft.email?.trim(),
    draft.phone?.trim(),
    [draft.city?.trim(), draft.region?.trim(), draft.country?.trim()]
      .filter(Boolean)
      .join(", ") || draft.location?.trim(),
    draft.linkedin?.trim(),
  ].filter(Boolean);

  if (contactParts.length > 0) {
    sections.push(contactParts.join(" | "));
  }

  const summary = draft.summary?.trim();
  if (summary) {
    sections.push(`## Summary\n${summary}`);
  }

  const skills = (draft.skills ?? []).map((s) => s.trim()).filter(Boolean);
  if (skills.length > 0) {
    sections.push(`## Technical Skills\n${skills.join(", ")}`);
  }

  const workHistory = (draft.workHistory ?? []).map((line) => line.trim()).filter(Boolean);
  if (workHistory.length > 0) {
    sections.push(`## Work Experience\n${workHistory.join("\n")}`);
  }

  const education = (draft.education ?? []).map((line) => line.trim()).filter(Boolean);
  if (education.length > 0) {
    sections.push(`## Education\n${education.join("\n")}`);
  }

  // If user uploaded raw text without structured sections parsed, preserve rawText
  if (!summary && skills.length === 0 && workHistory.length === 0 && education.length === 0) {
    const raw = draft.rawText?.trim();
    if (raw) {
      sections.push(raw);
    }
  }

  return sections.join("\n\n");
}
