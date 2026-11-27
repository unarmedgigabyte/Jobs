import type { Json } from "./db-types";
import { ISO_COUNTRIES, POPULAR_LOCATIONS } from "./countries";

export interface StructuredResumeContact {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  linkedin?: string;
  website?: string;
}

export interface StructuredExperienceEntry {
  id: string;
  title: string;
  company: string;
  location: string;
  startDate: string;
  endDate: string;
  current: boolean;
  bullets: string[];
}

export interface StructuredEducationEntry {
  id: string;
  school: string;
  degree: string;
  field: string;
  startDate: string;
  endDate: string;
  gpa?: string;
}

export interface StructuredProjectEntry {
  id: string;
  name: string;
  role?: string;
  startDate?: string;
  endDate?: string;
  url?: string;
  bullets: string[];
}

export interface StructuredResumeContent {
  contact: StructuredResumeContact;
  summary: string;
  skills: string[];
  experience: StructuredExperienceEntry[];
  education: StructuredEducationEntry[];
  projects: StructuredProjectEntry[];
}

/**
 * Career-only snapshot persisted in `profiles.synced_career_json` for future
 * browser-extension autofill. Explicitly excludes contact PII (phone/address/email),
 * Citizenship, Apply Scope, and EEO Responses (ADR-0005).
 */
export interface SyncedCareerSnapshot {
  headline: string;
  summary: string;
  skills: string[];
  experience: StructuredExperienceEntry[];
  education: StructuredEducationEntry[];
  projects: StructuredProjectEntry[];
  syncedAt?: string;
}

/**
 * Typed serializer for `profiles.synced_career_json`. Copies each entry into a
 * plain object literal so the result satisfies the Supabase `Json` type
 * without `as unknown as Json` casts. Omits `syncedAt` when unset.
 */
export function serializeSyncedCareerSnapshot(snapshot: SyncedCareerSnapshot): Json {
  return {
    headline: snapshot.headline,
    summary: snapshot.summary,
    skills: [...snapshot.skills],
    experience: snapshot.experience.map((entry) => ({ ...entry, bullets: [...entry.bullets] })),
    education: snapshot.education.map((entry) => ({ ...entry })),
    projects: snapshot.projects.map((entry) => ({ ...entry, bullets: [...entry.bullets] })),
    ...(snapshot.syncedAt ? { syncedAt: snapshot.syncedAt } : {}),
  };
}

export const CANONICAL_COMMON_SKILLS = [
  "JavaScript", "TypeScript", "React", "Next.js", "Node.js", "Python", "Java", "C++", "C#", ".NET",
  "ASP.NET", "Go", "Rust", "Scala", "FastAPI", "Django", "Flask", "HTML", "CSS", "TailwindCSS", "Tailwind CSS",
  "SQL", "PostgreSQL", "MySQL", "MongoDB", "Redis", "Power BI", "Tableau", "Looker", "Looker Studio",
  "dbt", "Airflow", "Spark", "PySpark", "Snowflake", "BigQuery", "Redshift", "Databricks", "Kafka",
  "Pandas", "NumPy", "Scikit-learn", "TensorFlow", "PyTorch", "Machine Learning", "Statistics",
  "Excel", "ETL", "ELT", "DAX", "Power Query", "Docker", "Kubernetes", "Terraform",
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

function stripBulletPrefix(line: string): string {
  return line.replace(/^\s*(?:[-*+•▪◦‣–—]|\d+[.)])\s+/, "").trim();
}

function stripMarkdownDecorators(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\*{1,3}(.+?)\*{1,3}$/, "$1")
    .replace(/^_{1,3}(.+?)_{1,3}$/, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .trim();
}

const PRESENT_TOKENS_RE =
  /^(?:present|presente|current|now|actual|actualidad|hoy|ongoing|date)$/i;

const MONTH_NAMES_ALT = [
  "septiembre", "noviembre", "diciembre", "february", "september", "november", "december",
  "january", "october", "febrero", "octubre", "august", "agosto", "april", "abril",
  "march", "marzo", "enero", "junio", "julio", "june", "july", "mayo", "sept",
  "jan", "ene", "feb", "mar", "apr", "abr", "may", "jun", "jul", "aug", "ago",
  "sep", "oct", "nov", "dec", "dic",
].join("|");

const PRESENT_ALT = "present|presente|current|now|actual|actualidad|hoy|ongoing";

const DATE_TOKEN = `(?:(?:${MONTH_NAMES_ALT})\\.?\\s+(?:19|20)\\d{2}|(?:0?[1-9]|1[0-2])\\/(?:19|20)\\d{2}|(?:19|20)\\d{2}-(?:0?[1-9]|1[0-2])|(?:19|20)\\d{2})`;
const END_DATE_TOKEN = `(?:${DATE_TOKEN}|${PRESENT_ALT})`;

const DATE_RANGE_RE = new RegExp(
  `(?<![a-z0-9:])(${DATE_TOKEN})\\s*(?:[-–—]|\\b(?:to|a|al|hasta)\\b)\\s*(${END_DATE_TOKEN})(?![a-z0-9])`,
  "i"
);

const SINGLE_DATE_RE = new RegExp(
  `(?<![a-z0-9:])((?:${MONTH_NAMES_ALT})\\.?\\s+(?:19|20)\\d{2}|(?:0?[1-9]|1[0-2])\\/(?:19|20)\\d{2}|(?:19|20)\\d{2})(?![a-z0-9])`,
  "i"
);

const PAGE_MARKER_RE = /^(?:--\s*\d+\s+of\s+\d+\s*--|page\s+\d+(?:\s+of\s+\d+)?|p[aá]gina\s+\d+(?:\s+de\s+\d+)?)$/i;
const HORIZONTAL_RULE_RE = /^(?:[-*_]\s*){3,}$/;
const BULLET_LINE_RE = /^\s*(?:[-*+•▪◦‣]|\d+[.)])\s+/;

const DEGREE_KEYWORDS_RE =
  /\b(b\.?s\.?c?\.?|b\.?a\.?|b\.?eng\.?|bachelor'?s?|m\.?s\.?c?\.?|m\.?a\.?|mba|master'?s?|ph\.?d\.?|doctorate|doctorado|maestr[ií]a|licenciatura|ingenier[ií]a|ing\.|lic\.|diplomado|associate'?s?|t[eé]cnico|especialidad|postgrado|posgrado|bootcamp)\b/i;

const SCHOOL_KEYWORDS_RE =
  /\b(university|universidad|institute|instituto|tecnol[oó]gico|college|school|escuela|facultad|polytechnic|polit[eé]cnico|unam|ipn|itam|itesm|uam|udlap|udeg|uanl|an[aá]huac|ibero|iberoamericana|mit|stanford|harvard|berkeley|oxford|cambridge|coursera|udemy|platzi)\b/i;

const GPA_RE = /\b(?:gpa|promedio|grade)\s*[:=]?\s*([0-9]+(?:\.[0-9]+)?(?:\s*\/\s*[0-9]+(?:\.[0-9]+)?)?)/i;

const URL_RE = /(https?:\/\/[^\s|),]+|(?:www\.|github\.com\/|linkedin\.com\/)[^\s|),]+)/i;

function dedupeSkills(skills: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of skills) {
    if (typeof raw !== "string") continue;
    const cleaned = raw.trim().replace(/^[-*+•]\s*/, "").trim();
    if (!cleaned || cleaned.length > 60) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
  }
  return result;
}

export function createEmptyStructuredResume(
  overrides: Partial<StructuredResumeContent> = {}
): StructuredResumeContent {
  return {
    contact: {
      fullName: "",
      email: "",
      phone: "",
      location: "",
      ...(overrides.contact ?? {}),
    },
    summary: overrides.summary ?? "",
    skills: overrides.skills ? dedupeSkills(overrides.skills) : [],
    experience: overrides.experience ?? [],
    education: overrides.education ?? [],
    projects: overrides.projects ?? [],
  };
}

function asTrimmedString(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

function asOptionalTrimmedString(val: unknown): string | undefined {
  const trimmed = asTrimmedString(val);
  return trimmed ? trimmed : undefined;
}

function cleanBullets(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => (typeof item === "string" ? stripBulletPrefix(item) : ""))
    .filter(Boolean);
}

/**
 * Validates and normalizes an unknown JSONB or API payload into a canonical
 * `StructuredResumeContent` object, returning `null` if the input is not an object.
 */
export function normalizeStructuredResume(
  input: unknown
): StructuredResumeContent | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }
  const obj = input as Record<string, unknown>;
  const hasAnyKnownKey =
    "contact" in obj ||
    "summary" in obj ||
    "skills" in obj ||
    "experience" in obj ||
    "education" in obj ||
    "projects" in obj;
  if (!hasAnyKnownKey) return null;

  const rawContact =
    obj.contact && typeof obj.contact === "object" && !Array.isArray(obj.contact)
      ? (obj.contact as Record<string, unknown>)
      : {};

  const contact: StructuredResumeContact = {
    fullName: asTrimmedString(rawContact.fullName),
    email: asTrimmedString(rawContact.email),
    phone: asTrimmedString(rawContact.phone),
    location: asTrimmedString(rawContact.location),
  };
  const linkedin = asOptionalTrimmedString(rawContact.linkedin);
  if (linkedin) contact.linkedin = linkedin;
  const website = asOptionalTrimmedString(rawContact.website);
  if (website) contact.website = website;

  const summary = asTrimmedString(obj.summary);
  const skills = Array.isArray(obj.skills)
    ? dedupeSkills(obj.skills.filter((s): s is string => typeof s === "string"))
    : [];

  const experience: StructuredExperienceEntry[] = Array.isArray(obj.experience)
    ? obj.experience
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item, idx) => {
          const startDate = asTrimmedString(item.startDate);
          const endDate = asTrimmedString(item.endDate);
          const explicitCurrent = typeof item.current === "boolean" ? item.current : undefined;
          const inferredCurrent = PRESENT_TOKENS_RE.test(endDate);
          const current = explicitCurrent ?? inferredCurrent;
          const normalizedEndDate = current && !endDate ? "Present" : endDate;
          return {
            id: asTrimmedString(item.id) || `exp-${idx + 1}`,
            title: asTrimmedString(item.title),
            company: asTrimmedString(item.company),
            location: asTrimmedString(item.location),
            startDate,
            endDate: normalizedEndDate,
            current,
            bullets: cleanBullets(item.bullets),
          };
        })
        .filter((entry) => Boolean(entry.title || entry.company || entry.bullets.length > 0))
    : [];

  const education: StructuredEducationEntry[] = Array.isArray(obj.education)
    ? obj.education
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item, idx) => {
          const entry: StructuredEducationEntry = {
            id: asTrimmedString(item.id) || `edu-${idx + 1}`,
            school: asTrimmedString(item.school),
            degree: asTrimmedString(item.degree),
            field: asTrimmedString(item.field),
            startDate: asTrimmedString(item.startDate),
            endDate: asTrimmedString(item.endDate),
          };
          const gpa = asOptionalTrimmedString(item.gpa);
          if (gpa) entry.gpa = gpa;
          return entry;
        })
        .filter((entry) => Boolean(entry.school || entry.degree || entry.field))
    : [];

  const projects: StructuredProjectEntry[] = Array.isArray(obj.projects)
    ? obj.projects
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item, idx) => {
          const entry: StructuredProjectEntry = {
            id: asTrimmedString(item.id) || `proj-${idx + 1}`,
            name: asTrimmedString(item.name),
            bullets: cleanBullets(item.bullets),
          };
          const role = asOptionalTrimmedString(item.role);
          if (role) entry.role = role;
          const startDate = asOptionalTrimmedString(item.startDate);
          if (startDate) entry.startDate = startDate;
          const endDate = asOptionalTrimmedString(item.endDate);
          if (endDate) entry.endDate = endDate;
          const url = asOptionalTrimmedString(item.url);
          if (url) entry.url = url;
          return entry;
        })
        .filter((entry) => Boolean(entry.name || entry.bullets.length > 0))
    : [];

  return {
    contact,
    summary,
    skills,
    experience,
    education,
    projects,
  };
}

export function normalizeSyncedCareerSnapshot(
  input: unknown
): SyncedCareerSnapshot | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }
  const obj = input as Record<string, unknown>;
  const normalized = normalizeStructuredResume({
    contact: {},
    summary: obj.summary,
    skills: obj.skills,
    experience: obj.experience,
    education: obj.education,
    projects: obj.projects,
  });
  if (!normalized) return null;

  const snapshot: SyncedCareerSnapshot = {
    headline: asTrimmedString(obj.headline),
    summary: normalized.summary,
    skills: normalized.skills,
    experience: normalized.experience,
    education: normalized.education,
    projects: normalized.projects,
  };
  const syncedAt = asOptionalTrimmedString(obj.syncedAt);
  if (syncedAt) snapshot.syncedAt = syncedAt;
  return snapshot;
}

/**
 * Extracts only career fields from a structured Resume Profile for syncing into
 * `profiles.synced_career_json` (never including contact PII, Citizenship, Apply Scope, or EEO).
 */
export function extractSyncedCareerSnapshot(
  structured: StructuredResumeContent,
  targetRole?: string
): SyncedCareerSnapshot {
  const latestRole = structured.experience[0]?.title?.trim() || "";
  const headline = (targetRole ?? "").trim() || latestRole;

  return {
    headline,
    summary: structured.summary.trim(),
    skills: dedupeSkills(structured.skills),
    experience: structured.experience.map((e, idx) => ({
      id: e.id || `exp-${idx + 1}`,
      title: e.title,
      company: e.company,
      location: e.location,
      startDate: e.startDate,
      endDate: e.endDate,
      current: e.current,
      bullets: [...e.bullets],
    })),
    education: structured.education.map((ed, idx) => ({
      id: ed.id || `edu-${idx + 1}`,
      school: ed.school,
      degree: ed.degree,
      field: ed.field,
      startDate: ed.startDate,
      endDate: ed.endDate,
      ...(ed.gpa ? { gpa: ed.gpa } : {}),
    })),
    projects: structured.projects.map((p, idx) => ({
      id: p.id || `proj-${idx + 1}`,
      name: p.name,
      ...(p.role ? { role: p.role } : {}),
      ...(p.startDate ? { startDate: p.startDate } : {}),
      ...(p.endDate ? { endDate: p.endDate } : {}),
      ...(p.url ? { url: p.url } : {}),
      bullets: [...p.bullets],
    })),
    syncedAt: new Date().toISOString(),
  };
}

/**
 * Deterministically renders `StructuredResumeContent` into clean canonical Markdown.
 * Output is compatible with Match Score extraction, PaperResumeCanvas, and round-trip parsing.
 */
export function serializeStructuredResumeToMarkdown(
  structured: StructuredResumeContent
): string {
  const blocks: string[] = [];

  const fullName = structured.contact.fullName.trim();
  const contactParts = [
    structured.contact.email.trim(),
    structured.contact.phone.trim(),
    structured.contact.location.trim(),
    structured.contact.linkedin?.trim(),
    structured.contact.website?.trim(),
  ].filter(Boolean);

  const headerLines: string[] = [];
  if (fullName) {
    headerLines.push(`# ${fullName}`);
  }
  if (contactParts.length > 0) {
    headerLines.push(contactParts.join(" | "));
  }
  if (headerLines.length > 0) {
    blocks.push(headerLines.join("\n"));
  }

  const summary = structured.summary.trim();
  if (summary) {
    blocks.push(`## Professional Summary\n${summary}`);
  }

  const skills = dedupeSkills(structured.skills);
  if (skills.length > 0) {
    blocks.push(`## Technical Skills\n- ${skills.join(", ")}`);
  }

  if (structured.experience.length > 0) {
    const expBlocks: string[] = ["## Professional Experience"];
    for (const entry of structured.experience) {
      const heading = [entry.title.trim(), entry.company.trim()]
        .filter(Boolean)
        .join(" | ");
      const endLabel = entry.current
        ? entry.endDate.trim() || "Present"
        : entry.endDate.trim();
      const dateRange =
        entry.startDate.trim() && endLabel
          ? `${entry.startDate.trim()} - ${endLabel}`
          : entry.startDate.trim() || endLabel;
      const metaParts = [entry.location.trim(), dateRange].filter(Boolean);

      const entryLines: string[] = [];
      if (heading) entryLines.push(`### ${heading}`);
      if (metaParts.length > 0) entryLines.push(`*${metaParts.join(" | ")}*`);
      for (const bullet of entry.bullets) {
        const clean = stripBulletPrefix(bullet);
        if (clean) entryLines.push(`- ${clean}`);
      }
      if (entryLines.length > 0) {
        expBlocks.push(entryLines.join("\n"));
      }
    }
    if (expBlocks.length > 1) {
      blocks.push(expBlocks.join("\n\n"));
    }
  }

  if (structured.education.length > 0) {
    const eduBlocks: string[] = ["## Education"];
    for (const entry of structured.education) {
      const degreeAndField = [entry.degree.trim(), entry.field.trim()]
        .filter(Boolean)
        .join(", ");
      const heading = [degreeAndField, entry.school.trim()]
        .filter(Boolean)
        .join(" | ");
      const dateRange =
        entry.startDate.trim() && entry.endDate.trim()
          ? `${entry.startDate.trim()} - ${entry.endDate.trim()}`
          : entry.startDate.trim() || entry.endDate.trim();
      const metaParts = [
        dateRange,
        entry.gpa?.trim() ? `GPA: ${entry.gpa.trim()}` : "",
      ].filter(Boolean);

      const entryLines: string[] = [];
      if (heading) entryLines.push(`### ${heading}`);
      if (metaParts.length > 0) entryLines.push(`*${metaParts.join(" | ")}*`);
      if (entryLines.length > 0) {
        eduBlocks.push(entryLines.join("\n"));
      }
    }
    if (eduBlocks.length > 1) {
      blocks.push(eduBlocks.join("\n\n"));
    }
  }

  if (structured.projects.length > 0) {
    const projBlocks: string[] = ["## Projects"];
    for (const entry of structured.projects) {
      const heading = [entry.name.trim(), entry.role?.trim()]
        .filter(Boolean)
        .join(" | ");
      const dateRange =
        entry.startDate?.trim() && entry.endDate?.trim()
          ? `${entry.startDate.trim()} - ${entry.endDate.trim()}`
          : entry.startDate?.trim() || entry.endDate?.trim() || "";
      const metaParts = [dateRange, entry.url?.trim()].filter(Boolean);

      const entryLines: string[] = [];
      if (heading) entryLines.push(`### ${heading}`);
      if (metaParts.length > 0) entryLines.push(`*${metaParts.join(" | ")}*`);
      for (const bullet of entry.bullets) {
        const clean = stripBulletPrefix(bullet);
        if (clean) entryLines.push(`- ${clean}`);
      }
      if (entryLines.length > 0) {
        projBlocks.push(entryLines.join("\n"));
      }
    }
    if (projBlocks.length > 1) {
      blocks.push(projBlocks.join("\n\n"));
    }
  }

  return blocks.join("\n\n") + (blocks.length > 0 ? "\n" : "");
}

// ---------------------------------------------------------------------------
// Deterministic Structured Resume Parser (English & Spanish, Markdown & Raw Text)
// ---------------------------------------------------------------------------

type SectionKind =
  | "header"
  | "summary"
  | "skills"
  | "experience"
  | "education"
  | "projects"
  | "other";

function detectSectionHeader(rawLine: string): SectionKind | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;
  if (BULLET_LINE_RE.test(trimmed)) return null;

  // Reject H3+ headings as top-level section headers (they are entry titles)
  if (/^#{3,6}\s+/.test(trimmed)) return null;

  const isMarkdownH2 = /^#{1,2}\s+/.test(trimmed);
  const cleaned = stripDiacritics(
    trimmed
      .replace(/^#{1,2}\s+/, "")
      .replace(/^\*{1,2}|\*{1,2}$/g, "")
      .replace(/^_{1,2}|_{1,2}$/g, "")
      .replace(/[:\-–—]+$/, "")
      .trim()
  ).toLowerCase();

  // Top-level section headers are short and do not carry dates
  if (!cleaned || cleaned.length > 48 || /\d{4}/.test(cleaned)) return null;

  // Summary / Profile
  if (
    /^(?:professional\s+summary|executive\s+summary|career\s+summary|summary|profile|professional\s+profile|about\s+me|objective|resumen(?:\s+profesional)?|perfil(?:\s+profesional)?|objetivo(?:\s+profesional)?|acerca\s+de\s+mi)$/.test(
      cleaned
    )
  ) {
    return "summary";
  }

  // Experience
  if (
    /^(?:work\s+experience|professional\s+experience|experience|employment(?:\s+history)?|work\s+history|career\s+history|relevant\s+experience|experiencia(?:\s+laboral|\s+profesional)?|historial\s+laboral|trayectoria(?:\s+profesional)?)$/.test(
      cleaned
    )
  ) {
    return "experience";
  }

  // Education
  if (
    /^(?:education|academic(?:\s+background|\s+history)?|university|educacion|formacion(?:\s+academica|\s+profesional)?|estudios(?:\s+academicos)?)$/.test(
      cleaned
    )
  ) {
    return "education";
  }

  // Skills
  if (
    /^(?:skills|technical\s+skills|core\s+skills|core\s+competencies|competencies|technologies|tech\s+stack|habilidades(?:\s+tecnicas)?|competencias(?:\s+tecnicas)?|aptitudes|tecnologias)$/.test(
      cleaned
    )
  ) {
    return "skills";
  }

  // Projects
  if (
    /^(?:projects|key\s+projects|selected\s+projects|personal\s+projects|notable\s+projects|proyectos(?:\s+destacados|\s+personales|\s+clave)?)$/.test(
      cleaned
    )
  ) {
    return "projects";
  }

  // Other trailing sections that end current section
  if (
    /^(?:certifications?|licenses?(?:\s*(?:&|and)\s*certifications?)?|certificaciones|licencias|awards?|honors?|premios|reconocimientos|publications?|publicaciones|languages?|idiomas|volunteer(?:ing)?|voluntariado|references?|referencias|interests?|intereses|additional\s+information|informacion\s+adicional)$/.test(
      cleaned
    )
  ) {
    return "other";
  }

  // If it's a markdown ## heading with prefix match (e.g. "## Work Experience & Leadership")
  if (isMarkdownH2) {
    if (cleaned.startsWith("experience") || cleaned.startsWith("work experience") || cleaned.startsWith("experiencia")) {
      return "experience";
    }
    if (cleaned.startsWith("education") || cleaned.startsWith("educacion") || cleaned.startsWith("formacion")) {
      return "education";
    }
    if (cleaned.startsWith("skills") || cleaned.startsWith("technical skills") || cleaned.startsWith("habilidades")) {
      return "skills";
    }
    if (cleaned.startsWith("projects") || cleaned.startsWith("proyectos")) {
      return "projects";
    }
    if (cleaned.startsWith("summary") || cleaned.startsWith("resumen") || cleaned.startsWith("perfil")) {
      return "summary";
    }
  }

  return null;
}

function extractDateRangeFromText(text: string): {
  startDate: string;
  endDate: string;
  current: boolean;
  remainder: string;
  foundRange: boolean;
} {
  const folded = stripDiacritics(text);
  const rangeMatch = DATE_RANGE_RE.exec(folded);
  if (rangeMatch && rangeMatch.index !== undefined) {
    const rawStart = text.slice(rangeMatch.index, rangeMatch.index + rangeMatch[1].length).trim();
    const rawEndMatchStart = text.indexOf(rangeMatch[2], rangeMatch.index + rangeMatch[1].length);
    const rawEnd =
      rawEndMatchStart >= 0
        ? text.slice(rawEndMatchStart, rawEndMatchStart + rangeMatch[2].length).trim()
        : rangeMatch[2].trim();
    const current = PRESENT_TOKENS_RE.test(stripDiacritics(rawEnd));

    const before = text.slice(0, rangeMatch.index);
    const after = text.slice(rangeMatch.index + rangeMatch[0].length);
    const remainder = `${before} ${after}`
      .replace(/\(\s*\)/g, "")
      .replace(/\[\s*\]/g, "")
      .replace(/^[\s|•·—–,-]+|[\s|•·—–,-]+$/g, "")
      .replace(/\s*\|\s*\|\s*/g, " | ")
      .replace(/\s{2,}/g, " ")
      .trim();

    return {
      startDate: rawStart,
      endDate: rawEnd,
      current,
      remainder,
      foundRange: true,
    };
  }

  return {
    startDate: "",
    endDate: "",
    current: false,
    remainder: text.trim(),
    foundRange: false,
  };
}

function extractSingleDateFromText(text: string): {
  date: string;
  remainder: string;
} {
  const folded = stripDiacritics(text);
  const m = SINGLE_DATE_RE.exec(folded);
  if (m && m.index !== undefined) {
    const rawDate = text.slice(m.index, m.index + m[1].length).trim();
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
    const remainder = `${before} ${after}`
      .replace(/\(\s*\)/g, "")
      .replace(/\[\s*\]/g, "")
      .replace(/^[\s|•·—–,-]+|[\s|•·—–,-]+$/g, "")
      .replace(/\s*\|\s*\|\s*/g, " | ")
      .replace(/\s{2,}/g, " ")
      .trim();
    return { date: rawDate, remainder };
  }
  return { date: "", remainder: text.trim() };
}

function splitTitleAndCompany(raw: string): { title: string; company: string; location: string } {
  const cleaned = stripMarkdownDecorators(raw)
    .replace(/\(\s*\)/g, "")
    .trim();
  if (!cleaned) return { title: "", company: "", location: "" };

  // Pipe-separated: "Title | Company" or "Title | Company | Location"
  if (cleaned.includes("|")) {
    const parts = cleaned
      .split("|")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 3) {
      return { title: parts[0], company: parts[1], location: parts.slice(2).join(", ") };
    }
    if (parts.length === 2) {
      return { title: parts[0], company: parts[1], location: "" };
    }
  }

  // Em-dash / en-dash / spaced-hyphen: "Title — Company" or "Title - Company"
  const dashSplit = cleaned.split(/\s+(?:—|–|-)\s+/);
  if (dashSplit.length >= 2) {
    const title = dashSplit[0].trim();
    const company = dashSplit[1].trim();
    const location = dashSplit.slice(2).join(", ").trim();
    return { title, company, location };
  }

  // "Role at Company" or "Rol en Empresa" (Spanish)
  const atMatch = cleaned.match(/^(.+?)\s+(?:at|@|en)\s+(.+)$/i);
  if (atMatch) {
    return {
      title: atMatch[1].trim(),
      company: atMatch[2].trim(),
      location: "",
    };
  }

  // Comma-separated: "Title, Company" or "Title, Company, City"
  const commaParts = cleaned.split(/\s*,\s*/).filter(Boolean);
  if (commaParts.length >= 2 && commaParts[0].length <= 60) {
    return {
      title: commaParts[0],
      company: commaParts[1],
      location: commaParts.slice(2).join(", "),
    };
  }

  return { title: cleaned, company: "", location: "" };
}

function isLikelyLocationSegment(segment: string): boolean {
  const folded = stripDiacritics(segment).toLowerCase();
  if (/\b(remote|remoto|hybrid|hibrido|cdmx|mexico|mexico city|ciudad de mexico|monterrey|guadalajara|queretaro|puebla|tijuana|cancun|bogota|lima|santiago|buenos aires|madrid|usa|united states|canada|latam)\b/.test(folded)) {
    return true;
  }
  for (const loc of POPULAR_LOCATIONS) {
    if (folded.includes(stripDiacritics(loc.city).toLowerCase())) {
      return true;
    }
  }
  return false;
}

function isMetadataLine(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  const isItalicWrapped =
    (trimmed.startsWith("*") && trimmed.endsWith("*") && !trimmed.startsWith("**")) ||
    (trimmed.startsWith("_") && trimmed.endsWith("_") && !trimmed.startsWith("__"));
  const cleaned = stripMarkdownDecorators(trimmed);
  const dateInfo = extractDateRangeFromText(cleaned);
  if (isItalicWrapped) return true;
  if (dateInfo.foundRange) {
    // Pure date range or "Location | Date Range"
    if (!dateInfo.remainder) return true;
    if (isLikelyLocationSegment(dateInfo.remainder) && !/\b(engineer|analyst|developer|scientist|manager|lead|architect|director|consultant|intern|specialist|analista|ingeniero|desarrollador|gerente)\b/i.test(dateInfo.remainder)) {
      return true;
    }
  }
  return false;
}

function parseExperienceSection(lines: string[]): StructuredExperienceEntry[] {
  const entries: StructuredExperienceEntry[] = [];
  let current: StructuredExperienceEntry | null = null;

  const flush = () => {
    if (!current) return;
    if (current.title || current.company || current.bullets.length > 0) {
      entries.push(current);
    }
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine || HORIZONTAL_RULE_RE.test(rawLine) || PAGE_MARKER_RE.test(rawLine)) {
      continue;
    }

    const isH3 = /^#{3,6}\s+/.test(rawLine);
    const isBullet = BULLET_LINE_RE.test(rawLine);
    const cleaned = stripMarkdownDecorators(rawLine);
    const dateInfo = extractDateRangeFromText(cleaned);

    if (isH3) {
      flush();
      const { title, company, location } = splitTitleAndCompany(dateInfo.remainder);
      current = {
        id: `exp-${entries.length + 1}`,
        title,
        company,
        location,
        startDate: dateInfo.startDate,
        endDate: dateInfo.endDate,
        current: dateInfo.current,
        bullets: [],
      };
      continue;
    }

    if (isBullet) {
      const bulletText = stripBulletPrefix(cleaned);
      if (!bulletText) continue;
      if (!current) {
        current = {
          id: `exp-${entries.length + 1}`,
          title: "",
          company: "",
          location: "",
          startDate: "",
          endDate: "",
          current: false,
          bullets: [bulletText],
        };
      } else {
        current.bullets.push(bulletText);
      }
      continue;
    }

    // Metadata line (dates / location) attaching to current entry when it doesn't have dates or bullets yet
    if (
      current &&
      !current.startDate &&
      current.bullets.length === 0 &&
      isMetadataLine(rawLine)
    ) {
      if (dateInfo.foundRange) {
        current.startDate = dateInfo.startDate;
        current.endDate = dateInfo.endDate;
        current.current = dateInfo.current;
        if (dateInfo.remainder) {
          const metaParts = dateInfo.remainder.split("|").map((p) => p.trim()).filter(Boolean);
          if (!current.company && metaParts.length >= 2) {
            current.company = metaParts[0];
            current.location = current.location || metaParts.slice(1).join(", ");
          } else if (!current.location) {
            current.location = dateInfo.remainder;
          }
        }
      } else if (!current.location) {
        current.location = cleaned;
      }
      continue;
    }

    // Second line of a 2-line header (e.g., Line 1: "Senior Data Analyst", Line 2: "Mercado Libre | Mexico City | Jan 2022 - Present")
    if (
      current &&
      !current.company &&
      !current.startDate &&
      current.bullets.length === 0 &&
      dateInfo.foundRange
    ) {
      current.startDate = dateInfo.startDate;
      current.endDate = dateInfo.endDate;
      current.current = dateInfo.current;
      if (dateInfo.remainder) {
        const parts = dateInfo.remainder.split(/\s*[|—–]\s*/).filter(Boolean);
        if (parts.length >= 2) {
          current.company = parts[0];
          current.location = current.location || parts.slice(1).join(", ");
        } else if (isLikelyLocationSegment(dateInfo.remainder)) {
          current.location = dateInfo.remainder;
        } else {
          current.company = dateInfo.remainder;
        }
      }
      continue;
    }

    // Determine whether this non-bullet line starts a new Experience entry or is a description bullet
    const hasRoleCompanySep =
      cleaned.includes("|") ||
      /\s+(?:—|–|-)\s+/.test(cleaned) ||
      /\s+(?:at|@|en)\s+/i.test(cleaned);
    const nextRaw = lines[i + 1]?.trim() ?? "";
    const nextHasDate = nextRaw ? extractDateRangeFromText(stripMarkdownDecorators(nextRaw)).foundRange : false;
    const looksLikeNewHeader =
      !current ||
      dateInfo.foundRange ||
      (hasRoleCompanySep && current.bullets.length > 0) ||
      (hasRoleCompanySep && Boolean(current.company || current.startDate)) ||
      (current.bullets.length > 0 && cleaned.length <= 95 && !/[.!?]$/.test(cleaned) && (nextHasDate || hasRoleCompanySep));

    if (!current || looksLikeNewHeader) {
      flush();
      const { title, company, location } = splitTitleAndCompany(dateInfo.remainder);
      current = {
        id: `exp-${entries.length + 1}`,
        title,
        company,
        location,
        startDate: dateInfo.startDate,
        endDate: dateInfo.endDate,
        current: dateInfo.current,
        bullets: [],
      };
    } else {
      // Plain-text description line without bullet prefix (common in PDF/DOCX extraction)
      current.bullets.push(cleaned);
    }
  }

  flush();
  return entries;
}

function splitDegreeAndField(rawDegreeChunk: string): { degree: string; field: string } {
  const trimmed = rawDegreeChunk.trim();
  if (!trimmed) return { degree: "", field: "" };

  // "B.S., Computer Science" or "B.S., Data Science" (canonical serialized form)
  const commaMatch = trimmed.match(/^([^,]{2,45}),\s*(.+)$/);
  if (commaMatch && DEGREE_KEYWORDS_RE.test(commaMatch[1])) {
    return {
      degree: commaMatch[1].trim(),
      field: commaMatch[2].trim(),
    };
  }

  // "B.S. in Applied Mathematics" / "Licenciatura en Ciencia de Datos" / "Ingeniería en Sistemas"
  const inMatch = trimmed.match(/^(.+?)\s+(?:in|en|of|de)\s+(.+)$/i);
  if (inMatch && DEGREE_KEYWORDS_RE.test(inMatch[1])) {
    return {
      degree: inMatch[1].trim(),
      field: inMatch[2].trim(),
    };
  }

  // "B.S. Computer Science" / "M.S. Data Science"
  const prefixMatch = trimmed.match(
    /^(B\.?S\.?c?\.?|B\.?A\.?|B\.?Eng\.?|M\.?S\.?c?\.?|M\.?A\.?|MBA|Ph\.?D\.?|Bachelor'?s?|Master'?s?|Licenciatura|Ingenier[ií]a|Maestr[ií]a|Doctorado|Diplomado)\s+(.+)$/i
  );
  if (prefixMatch) {
    return {
      degree: prefixMatch[1].trim(),
      field: prefixMatch[2].trim(),
    };
  }

  return { degree: trimmed, field: "" };
}

function parseEducationChunk(text: string): {
  school: string;
  degree: string;
  field: string;
  startDate: string;
  endDate: string;
  gpa?: string;
} {
  let working = stripBulletPrefix(stripMarkdownDecorators(text));

  let gpa: string | undefined;
  const gpaMatch = working.match(GPA_RE);
  if (gpaMatch) {
    gpa = gpaMatch[1].trim();
    working = working
      .replace(gpaMatch[0], "")
      .replace(/\s*\|\s*$/, "")
      .replace(/^\s*\|\s*/, "")
      .trim();
  }

  const rangeInfo = extractDateRangeFromText(working);
  let startDate = rangeInfo.startDate;
  let endDate = rangeInfo.endDate;
  working = rangeInfo.remainder;

  if (!startDate && !endDate) {
    const singleInfo = extractSingleDateFromText(working);
    if (singleInfo.date) {
      endDate = singleInfo.date;
      working = singleInfo.remainder;
    }
  }

  // Split into segments by | or — / – / spaced -
  let parts: string[] = [];
  if (working.includes("|")) {
    parts = working.split("|").map((p) => p.trim()).filter(Boolean);
  } else if (/\s+(?:—|–|-)\s+/.test(working)) {
    parts = working.split(/\s+(?:—|–|-)\s+/).map((p) => p.trim()).filter(Boolean);
  } else {
    parts = [working];
  }

  let school = "";
  let degreeChunk = "";

  if (parts.length >= 2) {
    // Determine which segment is school vs degree
    const firstIsSchool = SCHOOL_KEYWORDS_RE.test(parts[0]) && !DEGREE_KEYWORDS_RE.test(parts[0]);
    const secondIsSchool = SCHOOL_KEYWORDS_RE.test(parts[1]) && !DEGREE_KEYWORDS_RE.test(parts[1]);

    if (firstIsSchool && !secondIsSchool) {
      school = parts[0];
      degreeChunk = parts.slice(1).join(", ");
    } else {
      degreeChunk = parts[0];
      school = parts[1];
    }
  } else if (parts.length === 1) {
    // Check comma separation: "B.S. Computer Science, Tecnológico de Monterrey"
    const commaParts = parts[0].split(/\s*,\s*/).filter(Boolean);
    if (commaParts.length >= 2) {
      const schoolIdx = commaParts.findIndex((seg) => SCHOOL_KEYWORDS_RE.test(seg));
      if (schoolIdx >= 0) {
        school = commaParts[schoolIdx];
        degreeChunk = commaParts.filter((_, idx) => idx !== schoolIdx).join(", ");
      } else {
        degreeChunk = commaParts[0];
        school = commaParts.slice(1).join(", ");
      }
    } else if (SCHOOL_KEYWORDS_RE.test(parts[0]) && !DEGREE_KEYWORDS_RE.test(parts[0])) {
      school = parts[0];
    } else {
      degreeChunk = parts[0];
    }
  }

  const { degree, field } = splitDegreeAndField(degreeChunk);
  return {
    school: school.trim(),
    degree: degree.trim(),
    field: field.trim(),
    startDate,
    endDate,
    ...(gpa ? { gpa } : {}),
  };
}

function parseEducationSection(lines: string[]): StructuredEducationEntry[] {
  const entries: StructuredEducationEntry[] = [];
  let current: StructuredEducationEntry | null = null;

  const flush = () => {
    if (!current) return;
    if (current.school || current.degree || current.field) {
      entries.push(current);
    }
    current = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || HORIZONTAL_RULE_RE.test(trimmed) || PAGE_MARKER_RE.test(trimmed)) {
      continue;
    }

    const isH3 = /^#{3,6}\s+/.test(trimmed);
    const isItalicMeta =
      (trimmed.startsWith("*") && trimmed.endsWith("*") && !trimmed.startsWith("**")) ||
      (trimmed.startsWith("_") && trimmed.endsWith("_") && !trimmed.startsWith("__"));

    const parsed = parseEducationChunk(trimmed);

    // Attach metadata line (dates / GPA only) to current entry
    if (
      current &&
      (isItalicMeta || (!parsed.school && !parsed.degree && !parsed.field && (parsed.startDate || parsed.endDate || parsed.gpa)))
    ) {
      if (parsed.startDate && !current.startDate) current.startDate = parsed.startDate;
      if (parsed.endDate && !current.endDate) current.endDate = parsed.endDate;
      if (parsed.gpa && !current.gpa) current.gpa = parsed.gpa;
      continue;
    }

    // Two-line education entry: Line 1 is school only, Line 2 is degree/field + dates
    if (
      !isH3 &&
      current &&
      current.school &&
      !current.degree &&
      !current.field &&
      !parsed.school &&
      (parsed.degree || parsed.field)
    ) {
      current.degree = parsed.degree;
      current.field = parsed.field;
      if (parsed.startDate && !current.startDate) current.startDate = parsed.startDate;
      if (parsed.endDate && !current.endDate) current.endDate = parsed.endDate;
      if (parsed.gpa && !current.gpa) current.gpa = parsed.gpa;
      continue;
    }

    // Two-line education entry reversed: Line 1 is degree/field only, Line 2 is school + dates
    if (
      !isH3 &&
      current &&
      !current.school &&
      (current.degree || current.field) &&
      parsed.school &&
      !parsed.degree
    ) {
      current.school = parsed.school;
      if (parsed.startDate && !current.startDate) current.startDate = parsed.startDate;
      if (parsed.endDate && !current.endDate) current.endDate = parsed.endDate;
      if (parsed.gpa && !current.gpa) current.gpa = parsed.gpa;
      continue;
    }

    flush();
    if (parsed.school || parsed.degree || parsed.field) {
      current = {
        id: `edu-${entries.length + 1}`,
        school: parsed.school,
        degree: parsed.degree,
        field: parsed.field,
        startDate: parsed.startDate,
        endDate: parsed.endDate,
        ...(parsed.gpa ? { gpa: parsed.gpa } : {}),
      };
    }
  }

  flush();
  return entries;
}

function parseProjectsSection(lines: string[]): StructuredProjectEntry[] {
  const entries: StructuredProjectEntry[] = [];
  let current: StructuredProjectEntry | null = null;

  const flush = () => {
    if (!current) return;
    if (current.name || current.bullets.length > 0) {
      entries.push(current);
    }
    current = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || HORIZONTAL_RULE_RE.test(trimmed) || PAGE_MARKER_RE.test(trimmed)) {
      continue;
    }

    const isH3 = /^#{3,6}\s+/.test(trimmed);
    const isBullet = BULLET_LINE_RE.test(trimmed);
    const isItalicMeta =
      (trimmed.startsWith("*") && trimmed.endsWith("*") && !trimmed.startsWith("**")) ||
      (trimmed.startsWith("_") && trimmed.endsWith("_") && !trimmed.startsWith("__"));
    const cleaned = stripMarkdownDecorators(trimmed);

    const urlMatch = cleaned.match(URL_RE);
    const url = urlMatch ? urlMatch[1].replace(/[.,;)]+$/, "") : undefined;
    const withoutUrl = url ? cleaned.replace(urlMatch![0], "").trim() : cleaned;
    const dateInfo = extractDateRangeFromText(withoutUrl);

    if (isH3) {
      flush();
      const parts = dateInfo.remainder.split(/\s*[|—–]\s*/).filter(Boolean);
      current = {
        id: `proj-${entries.length + 1}`,
        name: parts[0] || dateInfo.remainder,
        ...(parts[1] ? { role: parts[1] } : {}),
        ...(dateInfo.startDate ? { startDate: dateInfo.startDate } : {}),
        ...(dateInfo.endDate ? { endDate: dateInfo.endDate } : {}),
        ...(url ? { url } : {}),
        bullets: [],
      };
      continue;
    }

    if (isBullet) {
      const bulletText = stripBulletPrefix(cleaned);
      if (!bulletText) continue;
      if (!current) {
        current = {
          id: `proj-${entries.length + 1}`,
          name: "",
          bullets: [bulletText],
        };
      } else {
        current.bullets.push(bulletText);
      }
      continue;
    }

    if (current && isItalicMeta && current.bullets.length === 0) {
      if (dateInfo.startDate && !current.startDate) current.startDate = dateInfo.startDate;
      if (dateInfo.endDate && !current.endDate) current.endDate = dateInfo.endDate;
      if (url && !current.url) current.url = url;
      continue;
    }

    const looksLikeNewProject =
      !current ||
      dateInfo.foundRange ||
      Boolean(url) ||
      (current.bullets.length > 0 && cleaned.length <= 90 && !/[.!?]$/.test(cleaned));

    if (!current || looksLikeNewProject) {
      flush();
      let startDate = dateInfo.startDate;
      let endDate = dateInfo.endDate;
      let remainder = dateInfo.remainder;
      if (!startDate && !endDate) {
        const single = extractSingleDateFromText(remainder);
        if (single.date) {
          endDate = single.date;
          remainder = single.remainder;
        }
      }
      const parts = remainder.split(/\s*[|—–]\s*/).filter(Boolean);
      current = {
        id: `proj-${entries.length + 1}`,
        name: parts[0] || remainder,
        ...(parts[1] ? { role: parts[1] } : {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        ...(url ? { url } : {}),
        bullets: [],
      };
    } else {
      current.bullets.push(cleaned);
    }
  }

  flush();
  return entries;
}

function extractExplicitSkillsFromSection(skillLines: string[]): string[] {
  const extracted: string[] = [];
  for (const rawLine of skillLines) {
    const cleaned = stripBulletPrefix(stripMarkdownDecorators(rawLine));
    if (!cleaned || HORIZONTAL_RULE_RE.test(cleaned)) continue;
    // Strip leading category label like "Core Stack: SQL, Python" or "Languages: C++, C#"
    const withoutCategory = cleaned.replace(/^[^:,]{2,32}:\s+/, "");
    const tokens = withoutCategory
      .split(/[,|•·;]+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0 && t.length <= 45);
    extracted.push(...tokens);
  }
  return extracted;
}

export function extractSkillsFromResumeText(
  text: string,
  skillSectionLines: string[] = []
): string[] {
  const textWithoutEmails = text.replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    " "
  );
  const found: string[] = [];

  for (const skill of CANONICAL_COMMON_SKILLS) {
    const regex = buildSkillRegex(skill);
    if (regex.test(textWithoutEmails)) {
      found.push(skill);
    }
  }

  const explicit = extractExplicitSkillsFromSection(skillSectionLines);
  return dedupeSkills([...found, ...explicit]);
}

export interface ParsedLocationInfo {
  location: string;
  city: string;
  region: string;
  country: string;
}

export function extractContactAndLocationFromText(
  text: string,
  headerLines: string[]
): { contact: StructuredResumeContact; locationInfo: ParsedLocationInfo } {
  const allLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !PAGE_MARKER_RE.test(l) && !HORIZONTAL_RULE_RE.test(l));

  // Email
  const emailMatch = text.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
  const email = emailMatch ? emailMatch[1].toLowerCase() : "";

  // Phone
  const phoneMatch = text.match(
    /(?:\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}/
  );
  const phone = phoneMatch ? phoneMatch[0].trim() : "";

  // LinkedIn & Website
  const linkedinMatch = text.match(
    /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+(?:\/)?/i
  );
  const linkedin = linkedinMatch
    ? linkedinMatch[0].startsWith("http")
      ? linkedinMatch[0]
      : `https://${linkedinMatch[0]}`
    : undefined;

  let website: string | undefined;
  const headerText = headerLines.join("\n");
  const urlMatches = headerText.match(/https?:\/\/[^\s|),]+/gi) ?? [];
  for (const candidate of urlMatches) {
    const cleanCandidate = candidate.replace(/[.,;)]+$/, "");
    if (!/linkedin\.com/i.test(cleanCandidate)) {
      website = cleanCandidate;
      break;
    }
  }

  // Full Name (preserve Unicode/Spanish diacritics)
  const nonNameKeywords = [
    "resume", "curriculum", "vitae", "cv", "page", "phone", "email",
    "address", "contact", "summary", "profile", "objective", "experience", "education",
    "resumen", "perfil", "experiencia", "educacion", "habilidades", "skills",
  ];
  let fullName = "";
  const nameSearchLines = headerLines.length > 0 ? headerLines : allLines.slice(0, 8);
  for (let i = 0; i < Math.min(nameSearchLines.length, 8); i++) {
    const rawLine = nameSearchLines[i].replace(/^#\s+/, "").trim();
    if (
      rawLine.includes("@") ||
      /\d/.test(rawLine) ||
      rawLine.includes("|") ||
      /^https?:\/\//i.test(rawLine)
    ) {
      continue;
    }
    const line = rawLine
      .replace(/[^\p{L}\p{M}\s'-]/gu, "")
      .replace(/\s+/g, " ")
      .trim();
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

  // Location: earliest occurrence in header/full text wins so header beats education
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

  const contact: StructuredResumeContact = {
    fullName,
    email,
    phone,
    location,
    ...(linkedin ? { linkedin } : {}),
    ...(website ? { website } : {}),
  };

  return {
    contact,
    locationInfo: {
      location,
      city,
      region,
      country,
    },
  };
}

/**
 * Parses either canonical serialized Markdown or arbitrary plain text extracted from
 * `.pdf`/`.docx` resumes into a deterministic `StructuredResumeContent` object.
 */
export function parseResumeTextToStructured(text: string): StructuredResumeContent {
  const rawLines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => Boolean(l) && !PAGE_MARKER_RE.test(l) && !HORIZONTAL_RULE_RE.test(l));

  let currentSection: SectionKind = "header";
  const headerLines: string[] = [];
  const summaryLines: string[] = [];
  const skillLines: string[] = [];
  const experienceLines: string[] = [];
  const educationLines: string[] = [];
  const projectLines: string[] = [];

  for (const line of rawLines) {
    const detected = detectSectionHeader(line);
    if (detected) {
      currentSection = detected;
      continue;
    }

    switch (currentSection) {
      case "header":
        headerLines.push(line);
        break;
      case "summary":
        summaryLines.push(stripMarkdownDecorators(line));
        break;
      case "skills":
        skillLines.push(line);
        break;
      case "experience":
        experienceLines.push(line);
        break;
      case "education":
        educationLines.push(line);
        break;
      case "projects":
        projectLines.push(line);
        break;
      case "other":
        break;
    }
  }

  const { contact } = extractContactAndLocationFromText(text, headerLines);
  const summary = summaryLines.join(" ").trim();
  const skills = extractSkillsFromResumeText(text, skillLines);
  const experience = parseExperienceSection(experienceLines);
  const education = parseEducationSection(educationLines);
  const projects = parseProjectsSection(projectLines);

  return {
    contact,
    summary,
    skills,
    experience,
    education,
    projects,
  };
}

/**
 * Resolves a canonical `StructuredResumeContent` from a DB row or ResumeProfile,
 * gracefully upgrading legacy flat-text rows where `structuredContent` is null/missing.
 */
export function resolveStructuredResumeContent(source: {
  content?: string | null;
  structuredContent?: unknown;
  parsedSkills?: string[];
}): StructuredResumeContent {
  const normalized = normalizeStructuredResume(source.structuredContent);
  if (normalized) {
    return normalized;
  }
  const parsed = parseResumeTextToStructured(source.content ?? "");
  if (Array.isArray(source.parsedSkills) && source.parsedSkills.length > 0) {
    parsed.skills = dedupeSkills([...parsed.skills, ...source.parsedSkills]);
  }
  return parsed;
}
