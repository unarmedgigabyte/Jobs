import type { jsPDF } from "jspdf";
import type { ParsedCvResult } from "@/lib/cv-parser";
import {
  formatPdfFilename,
  generateAtsVectorPdf,
  type PdfExportOptions,
} from "@/lib/pdf/vector-pdf";
import {
  normalizeStructuredResume,
  parseResumeTextToStructured,
  resolveStructuredResumeContent,
  serializeStructuredResumeToMarkdown,
  type StructuredCertificationEntry,
  type StructuredEducationEntry,
  type StructuredExperienceEntry,
  type StructuredProjectEntry,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import type { CloudResumeProfile, ResumeProfile } from "@/lib/types";

export type CvRowMenuActionId =
  | "use_as_primary"
  | "edit_resume_info"
  | "update_to_profile"
  | "export_pdf"
  | "delete";

export interface CvRowMenuAction {
  id: CvRowMenuActionId;
  label: string;
  disabled: boolean;
  destructive?: boolean;
}

export function getCvRowMenuActions(
  profile: Pick<CloudResumeProfile, "id" | "isActive">,
  activeProfileId: string | null
): CvRowMenuAction[] {
  const isPrimary = activeProfileId !== null ? profile.id === activeProfileId : Boolean(profile.isActive);
  return [
    {
      id: "use_as_primary",
      label: "Use as primary",
      disabled: isPrimary,
    },
    {
      id: "edit_resume_info",
      label: "Edit resume info",
      disabled: false,
    },
    {
      id: "update_to_profile",
      label: "Update to profile",
      disabled: false,
    },
    {
      id: "export_pdf",
      label: "Export PDF",
      disabled: false,
    },
    {
      id: "delete",
      label: "Delete",
      disabled: false,
      destructive: true,
    },
  ];
}

export interface ParsedCvCreatePayload {
  name: string;
  targetRole: string;
  structuredContent: StructuredResumeContent;
  content: string;
  parsedSkills: string[];
  isActive: boolean;
}

/**
 * Strip `.pdf` or `.docx` extension (case-insensitive) from an uploaded CV filename
 * so the initial Resume Profile name preserves the candidate's filename.
 */
export function formatUploadedResumeProfileName(fileName: string | null | undefined): string {
  return (fileName ?? "").trim().replace(/\.(pdf|docx)$/i, "").trim();
}

export function buildParsedCvCreatePayload(
  parsed: Partial<ParsedCvResult>,
  fileName: string,
  existingProfileCount: number
): ParsedCvCreatePayload {
  const normalizedStructured =
    normalizeStructuredResume(parsed.structuredContent) ??
    parseResumeTextToStructured(parsed.rawText ?? "");

  const fullName = normalizedStructured.contact.fullName || (parsed.fullName ?? "").trim();
  const baseFileName = formatUploadedResumeProfileName(fileName);
  const name = baseFileName || (fullName ? `${fullName} — Resume` : "Uploaded Resume");

  const inferredRole = normalizedStructured.experience[0]?.title?.trim() || "Data & Tech Specialist";
  const content = serializeStructuredResumeToMarkdown(normalizedStructured);
  const parsedSkills = Array.isArray(parsed.skills) && parsed.skills.length > 0
    ? parsed.skills
    : normalizedStructured.skills;

  return {
    name,
    targetRole: inferredRole,
    structuredContent: normalizedStructured,
    content,
    parsedSkills,
    isActive: existingProfileCount === 0,
  };
}

export function createEmptyExperienceEntry(index: number): StructuredExperienceEntry {
  return {
    id: `exp-${Date.now()}-${index}`,
    title: "",
    company: "",
    location: "",
    startDate: "",
    endDate: "",
    current: false,
    bullets: [""],
  };
}

export function createEmptyEducationEntry(index: number): StructuredEducationEntry {
  return {
    id: `edu-${Date.now()}-${index}`,
    school: "",
    degree: "",
    field: "",
    startDate: "",
    endDate: "",
  };
}

export function createEmptyProjectEntry(index: number): StructuredProjectEntry {
  return {
    id: `proj-${Date.now()}-${index}`,
    name: "",
    role: "",
    startDate: "",
    endDate: "",
    url: "",
    bullets: [""],
  };
}

export function createEmptyCertificationEntry(index: number): StructuredCertificationEntry {
  return {
    id: `cert-${Date.now()}-${index}`,
    name: "",
    issuer: "",
    issueDate: "",
    expirationDate: "",
    credentialId: "",
    url: "",
  };
}

/**
 * Serializes `StructuredResumeContent` into canonical Markdown for the live
 * click-to-edit paper canvas.
 */
export function syncStructuredToPaper(structured: StructuredResumeContent): string {
  return serializeStructuredResumeToMarkdown(structured);
}

/**
 * Parses an edited live paper preview Markdown string back into canonical
 * `StructuredResumeContent`, preserving entry IDs by index so React form cards
 * stay stable without losing focus or remounting.
 */
export function syncPaperToStructured(
  markdown: string,
  previous?: StructuredResumeContent
): StructuredResumeContent {
  const parsed = parseResumeTextToStructured(markdown);
  if (!previous) return parsed;

  return {
    ...parsed,
    experience: parsed.experience.map((entry, idx) => ({
      ...entry,
      id: previous.experience[idx]?.id || entry.id,
    })),
    education: parsed.education.map((entry, idx) => ({
      ...entry,
      id: previous.education[idx]?.id || entry.id,
    })),
    projects: parsed.projects.map((entry, idx) => ({
      ...entry,
      id: previous.projects[idx]?.id || entry.id,
    })),
    certifications: (parsed.certifications ?? []).map((entry, idx) => ({
      ...entry,
      id: previous.certifications?.[idx]?.id || entry.id,
    })),
  };
}

export interface CvPdfExportArtifact {
  doc: jsPDF;
  fileName: string;
}

export function buildCvPdfExport(
  profile: Pick<
    ResumeProfile,
    "name" | "targetRole" | "content" | "structuredContent" | "parsedSkills" | "styleProfile"
  >,
  options: PdfExportOptions = {}
): CvPdfExportArtifact {
  const resolvedStructured = resolveStructuredResumeContent({
    content: profile.content,
    structuredContent: profile.structuredContent,
    parsedSkills: profile.parsedSkills,
  });

  const candidateName = options.candidateName || profile.name;
  const jobTitle = options.jobTitle || profile.targetRole;
  const templateFormat = options.templateFormat ?? (options.company ? "name-company-role" : "name-role");

  const fileName = formatPdfFilename({
    candidateName,
    company: options.company,
    jobTitle,
    templateFormat,
    fileName: options.fileName,
  });

  const hasStructuredFields =
    Boolean(resolvedStructured.contact.fullName) ||
    Boolean(resolvedStructured.summary) ||
    resolvedStructured.skills.length > 0 ||
    resolvedStructured.experience.length > 0 ||
    resolvedStructured.education.length > 0 ||
    resolvedStructured.projects.length > 0 ||
    (resolvedStructured.certifications?.length ?? 0) > 0 ||
    (resolvedStructured.languages?.length ?? 0) > 0 ||
    (options.candidateLanguages?.length ?? 0) > 0;

  const doc = generateAtsVectorPdf(
    hasStructuredFields ? resolvedStructured : profile.content,
    {
      ...options,
      styleProfile: options.styleProfile ?? profile.styleProfile ?? undefined,
      candidateName,
      jobTitle,
      templateFormat,
    }
  );

  return { doc, fileName };
}
