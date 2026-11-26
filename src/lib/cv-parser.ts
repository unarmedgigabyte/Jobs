import { ISO_COUNTRIES, POPULAR_LOCATIONS } from "./countries";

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
  summary: string;
  skills: string[];
  workHistory: string[];
  education: string[];
  rawText: string;
}

const COMMON_SKILLS = [
  "JavaScript", "TypeScript", "React", "Next.js", "Node.js", "Python", "Java", "C++", "C#", ".NET",
  "ASP.NET", "Go", "Rust", "Scala", "FastAPI", "HTML", "CSS", "TailwindCSS",
  "SQL", "PostgreSQL", "MySQL", "MongoDB", "Redis", "Power BI", "Tableau", "Looker",
  "dbt", "Airflow", "Spark", "PySpark", "Snowflake", "BigQuery", "Databricks", "Pandas", "NumPy",
  "Excel", "ETL", "DAX", "Docker", "Kubernetes", "Terraform",
  "AWS", "GCP", "Azure", "Git", "GitHub", "Linux", "REST API", "GraphQL", "CI/CD",
  "SolidWorks", "CATIA", "AutoCAD", "ANSYS", "Matlab", "Simulink", "Aerospace Engineering",
  "Mechanical Engineering", "Finite Element Analysis", "Aerodynamics", "Avionics", "CAD", "CAM",
  "Project Management", "Agile", "Scrum", "Jira", "Figma", "Quality Assurance", "Six Sigma",
];

function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSkillRegex(skill: string): RegExp {
  const escaped = escapeRegex(skill);
  const leading = skill.startsWith(".")
    ? "(?<![\\p{L}\\p{N}_@.-])"
    : "(?<![\\p{L}\\p{N}_])";
  const trailing = "(?![\\p{L}\\p{N}_+#])";
  return new RegExp(`${leading}${escaped}${trailing}`, "iu");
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
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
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
      throw new ResumeExtractionError(
        "Unable to read PDF file. It may be corrupted, encrypted, or not a valid PDF.",
        { cause: error }
      );
    } finally {
      await parser.destroy().catch(() => {});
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

export function parseCvTextWithHeuristics(text: string): ParsedCvResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. Extract Email
  const emailRegex = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i;
  const emailMatch = text.match(emailRegex);
  const email = emailMatch ? emailMatch[1].toLowerCase() : "";

  // 2. Extract Phone
  const phoneRegex = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}/;
  const phoneMatch = text.match(phoneRegex);
  const phone = phoneMatch ? phoneMatch[0].trim() : "";

  // 3. Extract Full Name (preserve Unicode/Spanish diacritics)
  const nonNameKeywords = [
    "resume", "curriculum", "vitae", "cv", "page", "phone", "email",
    "address", "contact", "summary", "profile", "objective", "experience", "education",
    "resumen", "perfil", "experiencia", "educacion", "habilidades", "skills",
  ];
  let fullName = "";
  for (let i = 0; i < Math.min(lines.length, 8); i++) {
    const rawLine = lines[i];
    if (rawLine.includes("@") || /\d/.test(rawLine) || rawLine.includes("|")) {
      continue;
    }
    const line = rawLine.replace(/[^\p{L}\p{M}\s'-]/gu, "").replace(/\s+/g, " ").trim();
    const normalized = stripDiacritics(line).toLowerCase();
    const words = line.split(/\s+/).filter(Boolean);
    if (
      words.length >= 2 &&
      words.length <= 5 &&
      !nonNameKeywords.some((kw) => normalized.includes(kw))
    ) {
      fullName = line;
      break;
    }
  }

  // 4. Extract Location (diacritic-insensitive matching, earliest occurrence wins so header beats education)
  let city = "";
  let region = "";
  let country = "";
  let location = "";
  const normalizedText = stripDiacritics(text).toLowerCase();

  let bestCityIndex = Infinity;
  for (const loc of POPULAR_LOCATIONS) {
    const normalizedCity = stripDiacritics(loc.city).toLowerCase();
    const cityAliases =
      loc.city === "Mexico City"
        ? [normalizedCity, "ciudad de mexico", "cdmx"]
        : [normalizedCity];
    for (const alias of cityAliases) {
      const idx = normalizedText.indexOf(alias);
      if (idx !== -1 && idx < bestCityIndex) {
        bestCityIndex = idx;
        city = loc.city;
        region = loc.region;
        country = loc.countryName;
        location = `${loc.city}, ${loc.countryName}`;
      }
    }
  }

  if (!location) {
    let bestCountryIndex = Infinity;
    for (const c of ISO_COUNTRIES) {
      const idx = normalizedText.indexOf(stripDiacritics(c.name).toLowerCase());
      if (idx !== -1 && idx < bestCountryIndex) {
        bestCountryIndex = idx;
        country = c.name;
        location = c.name;
      }
    }
  }

  // 5. Extract Skills (punctuation-safe boundaries; ignore email/URL domains for .NET)
  const textWithoutEmails = text.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, " ");
  const foundSkills = new Set<string>();
  for (const skill of COMMON_SKILLS) {
    const regex = buildSkillRegex(skill);
    if (regex.test(textWithoutEmails)) {
      foundSkills.add(skill);
    }
  }

  // 6. Section parsing (English + Spanish headers)
  let currentSection = "";
  const summaryLines: string[] = [];
  const experienceLines: string[] = [];
  const educationLines: string[] = [];

  for (const line of lines) {
    const lower = stripDiacritics(line).toLowerCase();
    if (
      lower.startsWith("summary") ||
      lower.startsWith("profile") ||
      lower.startsWith("about me") ||
      lower.startsWith("resumen") ||
      lower.startsWith("perfil")
    ) {
      currentSection = "summary";
      continue;
    } else if (
      lower.startsWith("experience") ||
      lower.startsWith("work experience") ||
      lower.startsWith("employment") ||
      lower.startsWith("work history") ||
      lower.startsWith("experiencia")
    ) {
      currentSection = "experience";
      continue;
    } else if (
      lower.startsWith("education") ||
      lower.startsWith("academic") ||
      lower.startsWith("university") ||
      lower.startsWith("educacion")
    ) {
      currentSection = "education";
      continue;
    } else if (
      lower.startsWith("skills") ||
      lower.startsWith("technical skills") ||
      lower.startsWith("competencies") ||
      lower.startsWith("habilidades") ||
      lower.startsWith("competencias")
    ) {
      currentSection = "skills";
      continue;
    } else if (
      lower.startsWith("projects") ||
      lower.startsWith("proyectos") ||
      lower.startsWith("certifications") ||
      lower.startsWith("certificaciones")
    ) {
      currentSection = "other";
      continue;
    }

    if (currentSection === "summary" && summaryLines.length < 5) {
      summaryLines.push(line);
    } else if (currentSection === "experience" && experienceLines.length < 15) {
      experienceLines.push(line);
    } else if (currentSection === "education" && educationLines.length < 6) {
      educationLines.push(line);
    }
  }

  return {
    fullName: fullName || "Applicant",
    email,
    phone,
    location: location || "Mexico",
    city,
    region,
    country: country || "Mexico",
    summary: summaryLines.join(" "),
    skills: Array.from(foundSkills),
    workHistory: experienceLines,
    education: educationLines,
    rawText: text,
  };
}
