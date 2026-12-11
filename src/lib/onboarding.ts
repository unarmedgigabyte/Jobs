import type { Json } from "@/lib/db-types";
import type { EncryptedField } from "@/lib/encryption";
import type { PdfStyleProfile } from "@/lib/pdf/style-dna";
import { sanitizeNextPath } from "@/lib/redirect-next";
import {
  createEmptyStructuredResume,
  normalizeStructuredResume,
  parseResumeTextToStructured,
  projectLanguagesForResume,
  serializeStructuredResumeToMarkdown,
  type LanguageProficiencyEntry,
  type StructuredEducationEntry,
  type StructuredExperienceEntry,
  type StructuredResumeContent,
} from "@/lib/structured-resume";

export type OnboardingDraft = {
  next?: string; // destination path or job id to return to after onboarding, if any

  // Step 1 — Resume Upload & Structured Review
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  skills?: string[];
  workHistory?: string[];
  education?: string[];
  structuredResume?: StructuredResumeContent;
  languageProficiencies?: LanguageProficiencyEntry[];
  rawText?: string;
  resumeFileName?: string;
  styleProfile?: PdfStyleProfile | null;
  originalFilePath?: string | null;
  originalFileMime?: string | null;
  originalDocxPath?: string | null;

  // Step 2 — Contact & Location
  address?: string;
  city?: string;
  region?: string;
  country?: string;

  // Step 3 — Career & Preferences (merged Basics + Preferences)
  headline?: string;
  linkedin?: string;
  employmentTypes?: string[];
  primaryCitizenship?: string;
  secondaryCitizenship?: string;
  citizenshipStatus?: string;
  hideRestrictedCitizenshipJobs?: boolean;
  applyScope?: "worldwide" | "specific";
  applyCountries?: string[] | string;

  // Step 4 — Voluntary EEO (self-identification)
  gender?: string;
  raceEthnicity?: string;
  veteranStatus?: string;
  disabilityStatus?: string;
};

export type PersistedOnboardingDraft = Omit<OnboardingDraft, "phone" | "address"> & {
  phoneEncrypted?: EncryptedField | null;
  addressEncrypted?: EncryptedField | null;
};

export function parseDraftJson(
  value: Json | null | undefined
): PersistedOnboardingDraft & Partial<Pick<OnboardingDraft, "phone" | "address">> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as unknown as PersistedOnboardingDraft &
    Partial<Pick<OnboardingDraft, "phone" | "address">>;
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

export function parseSkillsInput(raw: string): string[] {
  return raw
    .split(",")
    .map((skill) => skill.trim())
    .filter(Boolean);
}

export function normalizeNullableIsoCode(value: string | null | undefined): string | null {
  const trimmed = value?.trim().toUpperCase() ?? "";
  return trimmed ? trimmed : null;
}

export const ONBOARDING_STEP_PATHS = [
  "/onboarding/resume",
  "/onboarding/name",
  "/onboarding/career",
  "/onboarding/eeo",
] as const;

export function resolveOnboardingStepRedirect(
  value: FormDataEntryValue | null | undefined,
  fallbackPath: string
): string {
  if (typeof value !== "string") return fallbackPath;
  const trimmed = value.trim();
  return (ONBOARDING_STEP_PATHS as readonly string[]).includes(trimmed)
    ? trimmed
    : fallbackPath;
}

export function resolveOnboardingRedirect(next?: string): string {
  const safePath = sanitizeNextPath(next);
  if (!safePath || safePath === "/onboarding" || safePath.startsWith("/onboarding/")) {
    return "/dashboard";
  }
  return safePath;
}

export function resolveLegacyOnboardingStepPath(stepSegment: string): string {
  const normalized = stepSegment.trim().toLowerCase().replace(/^\/+|\/+$/g, "");
  switch (normalized) {
    case "basics":
    case "preferences":
    case "career":
      return "/onboarding/career";
    case "name":
      return "/onboarding/name";
    case "eeo":
      return "/onboarding/eeo";
    case "resume":
    default:
      return "/onboarding/resume";
  }
}

export function flattenStructuredExperience(entries: StructuredExperienceEntry[]): string[] {
  return entries.flatMap((entry) => {
    const headerParts = [entry.title.trim(), entry.company.trim()].filter(Boolean).join(" — ");
    const endLabel = entry.current ? entry.endDate.trim() || "Present" : entry.endDate.trim();
    const dates = [entry.startDate.trim(), endLabel].filter(Boolean).join(" - ");
    const meta = [entry.location.trim(), dates].filter(Boolean).join(" | ");
    const headerLine = [headerParts, meta ? `(${meta})` : ""].filter(Boolean).join(" ");
    const lines: string[] = [];
    if (headerLine) lines.push(headerLine);
    for (const bullet of entry.bullets) {
      const clean = bullet.trim();
      if (clean) lines.push(`- ${clean}`);
    }
    return lines;
  });
}

export function flattenStructuredEducation(entries: StructuredEducationEntry[]): string[] {
  return entries
    .map((entry) => {
      const degreeField = [entry.degree.trim(), entry.field.trim()].filter(Boolean).join(" ");
      const main = [degreeField, entry.school.trim()].filter(Boolean).join(" — ");
      const dates = [entry.startDate.trim(), entry.endDate.trim()].filter(Boolean).join(" - ");
      const tail = [dates, entry.gpa?.trim() ? `GPA: ${entry.gpa.trim()}` : ""]
        .filter(Boolean)
        .join(" | ");
      return [main, tail ? `(${tail})` : ""].filter(Boolean).join(" ");
    })
    .filter(Boolean);
}

function buildLegacyResumeMarkdownFromDraft(draft: OnboardingDraft): string {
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

export function buildStructuredResumeFromDraft(
  draft: OnboardingDraft
): StructuredResumeContent {
  const composedLocation =
    [draft.city?.trim(), draft.region?.trim(), draft.country?.trim()]
      .filter(Boolean)
      .join(", ") ||
    draft.location?.trim() ||
    draft.structuredResume?.contact.location?.trim() ||
    "";

  const baseStructured = draft.structuredResume
    ? normalizeStructuredResume(draft.structuredResume)
    : null;

  const projectedLanguages =
    draft.languageProficiencies && draft.languageProficiencies.length > 0
      ? projectLanguagesForResume(draft.languageProficiencies)
      : undefined;

  if (baseStructured) {
    const mergedContact = {
      fullName: draft.fullName?.trim() || baseStructured.contact.fullName || "Candidate",
      email: draft.email?.trim() || baseStructured.contact.email || "",
      phone: draft.phone?.trim() || baseStructured.contact.phone || "",
      location: composedLocation,
      ...(draft.linkedin?.trim() || baseStructured.contact.linkedin
        ? { linkedin: draft.linkedin?.trim() || baseStructured.contact.linkedin }
        : {}),
      ...(baseStructured.contact.website
        ? { website: baseStructured.contact.website }
        : {}),
    };

    const resolvedLanguages =
      projectedLanguages ??
      (baseStructured.languages && baseStructured.languages.length > 0
        ? baseStructured.languages
        : undefined);

    return {
      ...baseStructured,
      contact: mergedContact,
      summary: draft.summary !== undefined ? draft.summary.trim() : baseStructured.summary,
      skills:
        draft.skills && draft.skills.length > 0
          ? draft.skills.map((s) => s.trim()).filter(Boolean)
          : baseStructured.skills,
      ...(resolvedLanguages ? { languages: resolvedLanguages } : {}),
    };
  }

  const legacyMarkdown = buildLegacyResumeMarkdownFromDraft(draft);
  const parsed = parseResumeTextToStructured(legacyMarkdown);
  const skills = (draft.skills ?? []).map((s) => s.trim()).filter(Boolean);
  const resolvedLanguages =
    projectedLanguages ??
    (parsed.languages && parsed.languages.length > 0 ? parsed.languages : undefined);

  return createEmptyStructuredResume({
    contact: {
      fullName: draft.fullName?.trim() || parsed.contact.fullName || "Candidate",
      email: draft.email?.trim() || parsed.contact.email || "",
      phone: draft.phone?.trim() || parsed.contact.phone || "",
      location: composedLocation || parsed.contact.location,
      ...(draft.linkedin?.trim() ? { linkedin: draft.linkedin.trim() } : {}),
    },
    summary: draft.summary?.trim() || parsed.summary,
    skills: skills.length > 0 ? skills : parsed.skills,
    experience: parsed.experience,
    education: parsed.education,
    projects: parsed.projects,
    ...(parsed.certifications && parsed.certifications.length > 0
      ? { certifications: parsed.certifications }
      : {}),
    ...(resolvedLanguages ? { languages: resolvedLanguages } : {}),
  });
}

export function buildResumeMarkdownFromDraft(draft: OnboardingDraft): string {
  if (draft.structuredResume || (draft.languageProficiencies?.length ?? 0) > 0) {
    return serializeStructuredResumeToMarkdown(buildStructuredResumeFromDraft(draft));
  }
  return buildLegacyResumeMarkdownFromDraft(draft);
}
