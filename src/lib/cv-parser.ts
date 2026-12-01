import {
  createLanguageProficiencyFromGeneral,
  extractContactAndLocationFromText,
  parseResumeTextToStructured,
  type LanguageProficiencyEntry,
  type StructuredCertificationEntry,
  type StructuredEducationEntry,
  type StructuredExperienceEntry,
  type StructuredProjectEntry,
  type StructuredResumeContent,
} from "./structured-resume";

export const MAX_RESUME_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const SUPPORTED_RESUME_EXTENSIONS = ["pdf", "docx"] as const;

export class UnsupportedResumeFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedResumeFormatError";
  }
}

export class ResumeExtractionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ResumeExtractionError";
  }
}

export interface ParsedCvResult {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  city?: string;
  region?: string;
  country?: string;
  linkedin?: string;
  website?: string;
  summary: string;
  skills: string[];
  workHistory: string[];
  education: string[];
  experienceEntries: StructuredExperienceEntry[];
  educationEntries: StructuredEducationEntry[];
  projectEntries: StructuredProjectEntry[];
  certificationEntries: StructuredCertificationEntry[];
  languageProficiencies: LanguageProficiencyEntry[];
  structuredContent: StructuredResumeContent;
  rawText: string;
}

export function getResumeExtension(fileName: string): string {
  const trimmed = fileName.trim().toLowerCase();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx < 0 || dotIdx === trimmed.length - 1) return "";
  return trimmed.slice(dotIdx + 1);
}

export async function extractTextFromFile(buffer: Buffer, fileName: string): Promise<string> {
  if (!buffer || buffer.length === 0) {
    throw new ResumeExtractionError("Uploaded resume file is empty.");
  }

  const ext = getResumeExtension(fileName);

  if (ext === "pdf") {
    let parser: {
      getText: () => Promise<{ text?: string }>;
      destroy: () => Promise<void>;
    } | null = null;
    try {
      const { PDFParse } = await import("pdf-parse");
      parser = new PDFParse({ data: new Uint8Array(buffer) });
      const data = await parser.getText();
      const text = (data.text ?? "").trim();
      if (!text) {
        throw new ResumeExtractionError(
          "No selectable text could be extracted from this PDF. Please upload a text-based PDF or DOCX."
        );
      }
      return text;
    } catch (error) {
      if (error instanceof ResumeExtractionError) throw error;
      const errName = error instanceof Error ? error.name : "";
      const errMessage = error instanceof Error ? error.message : String(error ?? "");
      if (/password|encrypt/i.test(`${errName} ${errMessage}`)) {
        throw new ResumeExtractionError(
          "This PDF is password-protected or encrypted. Please unlock it or upload an unencrypted .pdf or .docx file.",
          { cause: error }
        );
      }
      throw new ResumeExtractionError(
        "Unable to read PDF file. It may be corrupted, encrypted, or not a valid PDF.",
        { cause: error }
      );
    } finally {
      if (parser) {
        await parser.destroy().catch(() => {});
      }
    }
  }

  if (ext === "docx") {
    try {
      const mammothModule = await import("mammoth");
      const mammoth = mammothModule.default ?? mammothModule;
      const result = await mammoth.extractRawText({ buffer });
      const text = (result.value ?? "").trim();
      if (!text) {
        throw new ResumeExtractionError(
          "No readable text was found inside this DOCX file."
        );
      }
      return text;
    } catch (error) {
      if (error instanceof ResumeExtractionError) throw error;
      throw new ResumeExtractionError(
        "Unable to read DOCX file. Please ensure it is a valid Word (.docx) document.",
        { cause: error }
      );
    }
  }

  throw new UnsupportedResumeFormatError(
    "Unsupported file format. Please upload a .pdf or .docx resume."
  );
}

function flattenExperienceEntry(entry: StructuredExperienceEntry): string[] {
  const headerParts = [entry.title, entry.company].filter(Boolean).join(" — ");
  const dates = [entry.startDate, entry.endDate].filter(Boolean).join(" - ");
  const meta = [entry.location, dates].filter(Boolean).join(" | ");
  const headerLine = [headerParts, meta ? `(${meta})` : ""].filter(Boolean).join(" ");
  const lines: string[] = [];
  if (headerLine) lines.push(headerLine);
  for (const bullet of entry.bullets) {
    lines.push(`- ${bullet}`);
  }
  return lines;
}

function flattenEducationEntry(entry: StructuredEducationEntry): string {
  const degreeField = [entry.degree, entry.field].filter(Boolean).join(" ");
  const main = [degreeField, entry.school].filter(Boolean).join(" — ");
  const dates = [entry.startDate, entry.endDate].filter(Boolean).join(" - ");
  const tail = [dates, entry.gpa ? `GPA: ${entry.gpa}` : ""].filter(Boolean).join(" | ");
  return [main, tail ? `(${tail})` : ""].filter(Boolean).join(" ");
}

export function parseCvTextWithHeuristics(text: string): ParsedCvResult {
  const structured = parseResumeTextToStructured(text);
  const headerLines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8);
  const { locationInfo } = extractContactAndLocationFromText(text, headerLines);

  const workHistory = structured.experience.flatMap(flattenExperienceEntry);
  const education = structured.education.map(flattenEducationEntry).filter(Boolean);
  const languageProficiencies = (structured.languages ?? []).map((entry, idx) =>
    createLanguageProficiencyFromGeneral(entry.language, entry.general, `lang-${idx + 1}`)
  );

  return {
    fullName: structured.contact.fullName || "Applicant",
    email: structured.contact.email,
    phone: structured.contact.phone,
    location: locationInfo.location || structured.contact.location || "Mexico",
    city: locationInfo.city,
    region: locationInfo.region,
    country: locationInfo.country || "Mexico",
    ...(structured.contact.linkedin ? { linkedin: structured.contact.linkedin } : {}),
    ...(structured.contact.website ? { website: structured.contact.website } : {}),
    summary: structured.summary,
    skills: structured.skills,
    workHistory,
    education,
    experienceEntries: structured.experience,
    educationEntries: structured.education,
    projectEntries: structured.projects,
    certificationEntries: structured.certifications ?? [],
    languageProficiencies,
    structuredContent: structured,
    rawText: text,
  };
}
