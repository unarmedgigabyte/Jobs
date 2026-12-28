import type { Json } from "./db-types";
import { ISO_COUNTRIES, POPULAR_LOCATIONS } from "./countries";
import {
  classifyCertificationPair,
  hasCertificationTitleCues,
  inferCertificationIssuerFromName,
  isKnownCertificationIssuer,
} from "./certification-issuers";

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

export interface StructuredCertificationEntry {
  id: string;
  name: string;
  issuer: string;
  issueDate?: string;
  expirationDate?: string;
  credentialId?: string;
  url?: string;
}

export const CEFR_PROFICIENCY_LEVELS = [
  "A1",
  "A2",
  "B1",
  "B2",
  "C1",
  "C2",
  "Native",
] as const;

export type LanguageProficiencyLevel = (typeof CEFR_PROFICIENCY_LEVELS)[number];

/**
 * Full 4-dimension CEFR Language Proficiency stored on Candidate Profile (`profiles.languages_json`)
 * and Onboarding Draft for application autofill (ADR-0005).
 */
export interface LanguageProficiencyEntry {
  id: string;
  language: string;
  general: LanguageProficiencyLevel;
  reading: LanguageProficiencyLevel;
  speaking: LanguageProficiencyLevel;
  writing: LanguageProficiencyLevel;
}

/**
 * Concise projected language summary stored on Resume Profiles and rendered on
 * Markdown / ATS Vector PDFs as `Language (General)` (ADR-0005).
 */
export interface ResumeLanguageEntry {
  language: string;
  general: LanguageProficiencyLevel;
}

export interface StructuredResumeContent {
  contact: StructuredResumeContact;
  summary: string;
  skills: string[];
  experience: StructuredExperienceEntry[];
  education: StructuredEducationEntry[];
  projects: StructuredProjectEntry[];
  certifications?: StructuredCertificationEntry[];
  languages?: ResumeLanguageEntry[];
}

/**
 * Career-only snapshot persisted in `profiles.synced_career_json` for future
 * browser-extension autofill. Explicitly excludes contact PII (phone/address/email),
 * Citizenship, Apply Scope, Language Proficiency, and EEO Responses (ADR-0005).
 */
export interface SyncedCareerSnapshot {
  headline: string;
  summary: string;
  skills: string[];
  experience: StructuredExperienceEntry[];
  education: StructuredEducationEntry[];
  projects: StructuredProjectEntry[];
  certifications?: StructuredCertificationEntry[];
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
    ...(snapshot.certifications !== undefined
      ? { certifications: snapshot.certifications.map((entry) => ({ ...entry })) }
      : {}),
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

const UNICODE_BULLET_GLYPHS =
  "[•‣⁃◦∙·▪▫■□◾◽◆◇❖♦●○◉⦿▸▹►▻➤➢➣➔→»✓✔\\uF0B7\\uF0A7\\uF076\\uF0D8\\uF0FC\\uF02D]";
const BULLET_LINE_RE = new RegExp(
  `^\\s*(?:(?:[-*+–—]|\\d+[.)])\\s+|${UNICODE_BULLET_GLYPHS}\\s*)`,
  "u"
);
const LONE_BULLET_GLYPH_RE = new RegExp(
  `^\\s*(?:[-*+–—]|${UNICODE_BULLET_GLYPHS})\\s*$`,
  "u"
);

function stripBulletPrefix(line: string): string {
  return line.replace(BULLET_LINE_RE, "").trim();
}

function mergeLoneBulletLines(lines: string[]): string[] {
  const merged: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (LONE_BULLET_GLYPH_RE.test(trimmed) && i + 1 < lines.length) {
      const nextTrimmed = lines[i + 1].trim();
      if (nextTrimmed && !LONE_BULLET_GLYPH_RE.test(nextTrimmed)) {
        merged.push(`- ${nextTrimmed}`);
        i += 1;
        continue;
      }
    }
    merged.push(lines[i]);
  }
  return merged;
}

function appendBulletContinuation(bullets: string[], continuation: string): void {
  const clean = continuation.trim();
  if (!clean) return;
  if (bullets.length === 0) {
    bullets.push(clean);
    return;
  }
  const prev = bullets[bullets.length - 1];
  if (/\p{L}-$/u.test(prev) && /^\p{Ll}/u.test(clean)) {
    bullets[bullets.length - 1] = `${prev}${clean}`;
  } else {
    bullets[bullets.length - 1] = `${prev} ${clean}`;
  }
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

const SEASON_NAMES_ALT =
  "spring|summer|autumn|fall|winter|primavera|verano|otono|invierno";

const PRESENT_ALT = "present|presente|current|now|actual|actualidad|hoy|ongoing";

const DATE_TOKEN = [
  `(?:${MONTH_NAMES_ALT}|${SEASON_NAMES_ALT})\\.?(?:\\s+de)?\\s*(?:(?:19|20)\\d{2}|['’]\\d{2})`,
  `(?:0?[1-9]|[12]\\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-](?:19|20)\\d{2}`,
  `(?:0?[1-9]|1[0-2])[./-](?:0?[1-9]|[12]\\d|3[01])[./-](?:19|20)\\d{2}`,
  `(?:19|20)\\d{2}-(?:0?[1-9]|1[0-2])-(?:0?[1-9]|[12]\\d|3[01])`,
  `(?:0?[1-9]|1[0-2])[./-](?:(?:19|20)\\d{2}|['’]\\d{2})`,
  `(?:19|20)\\d{2}[./-](?:0?[1-9]|1[0-2])`,
  `(?:19|20)\\d{2}`,
  `['’]\\d{2}`,
].join("|");
const EXPECTED_DATE_TOKEN = `(?:(?:expected|esperad[oa])(?:\\s+${DATE_TOKEN})?)`;
const END_DATE_TOKEN = `(?:${EXPECTED_DATE_TOKEN}|${DATE_TOKEN}|${PRESENT_ALT})`;

const DATE_RANGE_RE = new RegExp(
  `(?<![a-z0-9:])(${DATE_TOKEN})\\s*(?:[-–—/]|\\b(?:to|a|al|hasta)\\b)\\s*(${END_DATE_TOKEN})(?![a-z0-9])`,
  "i"
);

const SINGLE_DATE_RE = new RegExp(
  `(?<![a-z0-9:])(${EXPECTED_DATE_TOKEN}|${DATE_TOKEN})(?![a-z0-9])`,
  "i"
);

const PAGE_MARKER_RE = /^(?:--\s*\d+\s+of\s+\d+\s*--|page\s+\d+(?:\s+of\s+\d+)?|p[aá]gina\s+\d+(?:\s+de\s+\d+)?)$/i;
const HORIZONTAL_RULE_RE = /^(?:[-*_]\s*){3,}$/;

const DEGREE_KEYWORDS_RE =
  /\b(b\.?s\.?c?\.?|b\.?a\.?|b\.?eng\.?|b\.?tech\.?|b\.?b\.?a\.?|b\.?f\.?a\.?|b\.?com\.?|bachelor(?:'?s)?|m\.?s\.?c?\.?|m\.?a\.?|m\.?eng\.?|m\.?tech\.?|m\.?f\.?a\.?|m\.?p\.?a\.?|m\.?p\.?p\.?|mba|master(?:'?s)?|ph\.?d\.?|d\.?sc\.?|j\.?d\.?|m\.?d\.?|ll\.?[bm]\.?|doctor(?:ate|ado|a)?|maestr[ií]a|maestr[oa]|licenciatura|licenciad[oa]|ingenier[ií]a|ingenier[oa]|ing\.|lic\.|diplomado|associate(?:'?s)?|t[eé]cnico(?:\s+superior\s+universitario)?|tsu|especialidad|especializaci[oó]n|postgrado|posgrado|grado|bootcamp)\b/i;

const MULTI_WORD_DEGREE_PREFIX_RE =
  /^((?:bachelor|master|associate)\s+of\s+(?:applied\s+science|science|arts|engineering|technology|business\s+administration|fine\s+arts|laws|architecture|commerce|education|mathematics|public\s+administration|public\s+policy|finance)|doctor\s+of\s+(?:philosophy|science|engineering|medicine|education)|juris\s+doctor|t[eé]cnico\s+superior\s+universitario|ingenier[oa]\s+t[eé]cnic[oa])(?:\s*\((?:hons?\.?|honors?|b\.?s\.?c?\.?|b\.?a\.?|m\.?s\.?c?\.?|m\.?a\.?|m\.?eng\.?|ph\.?d\.?)\))?(?:(?:\s*,\s*|\s+(?:in|en|of|de)\s+|\s+)(.+))?$/i;

const SINGLE_TOKEN_DEGREE_PREFIX_RE =
  /^((?:b\.?s\.?c?\.?|b\.?a\.?|b\.?eng\.?|b\.?tech\.?|b\.?b\.?a\.?|b\.?f\.?a\.?|b\.?com\.?|m\.?s\.?c?\.?|m\.?a\.?|m\.?eng\.?|m\.?tech\.?|mba|ph\.?d\.?|j\.?d\.?|m\.?d\.?|ll\.?[bm]\.?|bachelor(?:'?s)?|master(?:'?s)?|associate(?:'?s)?|doctor(?:ate|ado|a)?|licenciatura|licenciad[oa]|ingenier[ií]a|ingenier[oa]|maestr[ií]a|maestr[oa]|ing\.|lic\.|diplomado|especialidad|especializaci[oó]n|posgrado|postgrado|grado|tsu)(?:\s*\((?:hons?\.?|honors?)\))?)(?:\s+(?:in|en|de)\s+|\s*,\s*|\s+)(.+)$/i;

const EDU_DETAIL_NOISE_RE =
  /^(?:relevant\s+coursework|coursework|materias(?:\s+relevantes)?|honors?|awards?|distinctions?|thesis|tesis|activities|actividades|societies|clubs)\s*:/i;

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

const CEFR_LEVEL_SET = new Set<string>(CEFR_PROFICIENCY_LEVELS);

export function normalizeLanguageProficiencyLevel(
  raw: unknown,
  fallback: LanguageProficiencyLevel = "B2"
): LanguageProficiencyLevel {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  // 1. Exact canonical match
  if (CEFR_LEVEL_SET.has(trimmed)) {
    return trimmed as LanguageProficiencyLevel;
  }

  const folded = stripDiacritics(trimmed).toLowerCase();

  // 2. Explicit CEFR code token anywhere in string (e.g. "C1 - Advanced", "B2 (Intermedio Alto)")
  const cefrMatch = folded.match(/(?<![a-z0-9])(a1|a2|b1|b2|c1|c2)(?![a-z0-9])/i);
  if (cefrMatch) {
    return cefrMatch[1].toUpperCase() as LanguageProficiencyLevel;
  }

  // 3. Native / Bilingual markers (English & Spanish)
  if (
    /\b(native|nativ[oa]|matern[oa]|lengua\s+materna|mother\s+tongue|first\s+language|bilingual|bilingue)\b/i.test(
      folded
    )
  ) {
    return "Native";
  }

  // 4. Qualitative bilingual mappings
  if (/\b(mastery|proficient|dominio|maestria|near[\s-]native)\b/i.test(folded)) {
    return "C2";
  }
  if (
    /\b(advanced|avanzad[oa]|fluent|fluid[oa]|full\s+professional|profesional\s+completo|business(?:\s+fluent)?|experto|superior)\b/i.test(
      folded
    )
  ) {
    return "C1";
  }
  if (
    /\b(upper[\s-]intermediate|intermedio[\s-]alto|professional(?:\s+working)?|profesional|working|conversational|conversacional|high[\s-]intermediate)\b/i.test(
      folded
    )
  ) {
    return "B2";
  }
  if (/\b(intermediate|intermedi[oa]|limited\s+working|medio)\b/i.test(folded)) {
    return "B1";
  }
  if (/\b(elementary|pre[\s-]intermediate|pre[\s-]intermedio|basico\s+alto|elemental)\b/i.test(folded)) {
    return "A2";
  }
  if (/\b(beginner|basic|basico|basica|principiante|novice|inicial|introductory)\b/i.test(folded)) {
    return "A1";
  }

  return fallback;
}

export function createLanguageProficiencyFromGeneral(
  language: string,
  general: LanguageProficiencyLevel = "B2",
  id?: string
): LanguageProficiencyEntry {
  const level = normalizeLanguageProficiencyLevel(general);
  return {
    id: id?.trim() || `lang-${stripDiacritics(language).toLowerCase().replace(/[^a-z0-9]+/g, "-") || "1"}`,
    language: language.trim(),
    general: level,
    reading: level,
    speaking: level,
    writing: level,
  };
}

/**
 * Updates the General CEFR level on a Language Proficiency entry and defaults
 * Reading, Speaking, and Writing to match (allowing subsequent per-skill overrides).
 */
export function updateLanguageProficiencyGeneral(
  entry: LanguageProficiencyEntry,
  nextGeneral: LanguageProficiencyLevel
): LanguageProficiencyEntry {
  const level = normalizeLanguageProficiencyLevel(nextGeneral, entry.general);
  return {
    ...entry,
    general: level,
    reading: level,
    speaking: level,
    writing: level,
  };
}

export function normalizeLanguageProficiencies(input: unknown): LanguageProficiencyEntry[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: LanguageProficiencyEntry[] = [];

  for (let idx = 0; idx < input.length; idx++) {
    const raw = input[idx];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const language = typeof item.language === "string" ? item.language.trim() : "";
    if (!language || language.length > 50) continue;
    const key = stripDiacritics(language).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const general = normalizeLanguageProficiencyLevel(item.general, "B2");
    const reading = normalizeLanguageProficiencyLevel(item.reading, general);
    const speaking = normalizeLanguageProficiencyLevel(item.speaking, general);
    const writing = normalizeLanguageProficiencyLevel(item.writing, general);
    const id =
      typeof item.id === "string" && item.id.trim() ? item.id.trim() : `lang-${out.length + 1}`;

    out.push({
      id,
      language,
      general,
      reading,
      speaking,
      writing,
    });
  }

  return out;
}

export function serializeLanguageProficiencies(
  entries: readonly LanguageProficiencyEntry[]
): Json {
  return normalizeLanguageProficiencies(entries).map((entry) => ({
    id: entry.id,
    language: entry.language,
    general: entry.general,
    reading: entry.reading,
    speaking: entry.speaking,
    writing: entry.writing,
  }));
}

export function normalizeResumeLanguages(input: unknown): ResumeLanguageEntry[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: ResumeLanguageEntry[] = [];

  for (const raw of input) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const language = typeof item.language === "string" ? item.language.trim() : "";
    if (!language || language.length > 50) continue;
    const key = stripDiacritics(language).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      language,
      general: normalizeLanguageProficiencyLevel(item.general, "B2"),
    });
  }

  return out;
}

/**
 * Projects 4-dimension Candidate Profile Language Proficiency entries into concise
 * Resume Profile entries (`{ language, general }`), discarding Reading/Speaking/Writing sub-levels.
 */
export function projectLanguagesForResume(
  entries: readonly (LanguageProficiencyEntry | ResumeLanguageEntry)[]
): ResumeLanguageEntry[] {
  return normalizeResumeLanguages(entries);
}

export function formatResumeLanguageLine(
  entry: Pick<ResumeLanguageEntry, "language" | "general">
): string {
  return `${entry.language.trim()} (${normalizeLanguageProficiencyLevel(entry.general)})`;
}

export function formatResumeLanguagesSummary(
  entries: readonly (LanguageProficiencyEntry | ResumeLanguageEntry)[]
): string {
  return projectLanguagesForResume(entries).map(formatResumeLanguageLine).join(", ");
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
    certifications: overrides.certifications ?? [],
    ...(overrides.languages ? { languages: normalizeResumeLanguages(overrides.languages) } : {}),
  };
}

function asTrimmedString(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

function asOptionalTrimmedString(val: unknown): string | undefined {
  const trimmed = asTrimmedString(val);
  return trimmed ? trimmed : undefined;
}

export interface NormalizeStructuredResumeOptions {
  /**
   * When true, preserves in-progress live editor drafts: trailing/leading spaces,
   * empty newly added entries, and empty bullets are NOT stripped mid-typing.
   */
  preserveDrafts?: boolean;
}

function asLiveString(val: unknown): string {
  return typeof val === "string" ? val : "";
}

function asOptionalLiveString(val: unknown): string | undefined {
  return typeof val === "string" && val.length > 0 ? val : undefined;
}

function cleanBullets(raw: unknown, preserveDrafts = false): string[] {
  if (!Array.isArray(raw)) return [];
  if (preserveDrafts) {
    return raw.map((item) => (typeof item === "string" ? item : ""));
  }
  return raw
    .map((item) => (typeof item === "string" ? stripBulletPrefix(item) : ""))
    .filter(Boolean);
}

/**
 * Validates and normalizes an unknown JSONB or API payload into a canonical
 * `StructuredResumeContent` object, returning `null` if the input is not an object.
 */
export function normalizeStructuredResume(
  input: unknown,
  options: NormalizeStructuredResumeOptions = {}
): StructuredResumeContent | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }
  const preserveDrafts = Boolean(options.preserveDrafts);
  const str = preserveDrafts ? asLiveString : asTrimmedString;
  const optStr = preserveDrafts ? asOptionalLiveString : asOptionalTrimmedString;

  const obj = input as Record<string, unknown>;
  const hasAnyKnownKey =
    "contact" in obj ||
    "summary" in obj ||
    "skills" in obj ||
    "experience" in obj ||
    "education" in obj ||
    "projects" in obj ||
    "certifications" in obj ||
    "languages" in obj;
  if (!hasAnyKnownKey) return null;

  const rawContact =
    obj.contact && typeof obj.contact === "object" && !Array.isArray(obj.contact)
      ? (obj.contact as Record<string, unknown>)
      : {};

  const contact: StructuredResumeContact = {
    fullName: str(rawContact.fullName),
    email: str(rawContact.email),
    phone: str(rawContact.phone),
    location: str(rawContact.location),
  };
  const linkedin = optStr(rawContact.linkedin);
  if (linkedin !== undefined) contact.linkedin = linkedin;
  const website = optStr(rawContact.website);
  if (website !== undefined) contact.website = website;

  const summary = str(obj.summary);
  const skills = Array.isArray(obj.skills)
    ? preserveDrafts
      ? obj.skills.filter((s): s is string => typeof s === "string")
      : dedupeSkills(obj.skills.filter((s): s is string => typeof s === "string"))
    : [];

  const experienceRaw: StructuredExperienceEntry[] = Array.isArray(obj.experience)
    ? obj.experience
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item, idx) => {
          const startDate = str(item.startDate);
          const endDate = str(item.endDate);
          const explicitCurrent = typeof item.current === "boolean" ? item.current : undefined;
          const inferredCurrent = PRESENT_TOKENS_RE.test(endDate.trim());
          const current = explicitCurrent ?? inferredCurrent;
          const normalizedEndDate = current && !endDate.trim() ? "Present" : endDate;
          return {
            id: asTrimmedString(item.id) || `exp-${idx + 1}`,
            title: str(item.title),
            company: str(item.company),
            location: str(item.location),
            startDate,
            endDate: normalizedEndDate,
            current,
            bullets: cleanBullets(item.bullets, preserveDrafts),
          };
        })
    : [];
  const experience = preserveDrafts
    ? experienceRaw
    : experienceRaw.filter((entry) => Boolean(entry.title || entry.company || entry.bullets.length > 0));

  const educationRaw: StructuredEducationEntry[] = Array.isArray(obj.education)
    ? obj.education
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item, idx) => {
          const entry: StructuredEducationEntry = {
            id: asTrimmedString(item.id) || `edu-${idx + 1}`,
            school: str(item.school),
            degree: str(item.degree),
            field: str(item.field),
            startDate: str(item.startDate),
            endDate: str(item.endDate),
          };
          const gpa = optStr(item.gpa);
          if (gpa !== undefined) entry.gpa = gpa;
          return entry;
        })
    : [];
  const education = preserveDrafts
    ? educationRaw
    : educationRaw.filter((entry) => Boolean(entry.school || entry.degree || entry.field));

  const projectsRaw: StructuredProjectEntry[] = Array.isArray(obj.projects)
    ? obj.projects
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item, idx) => {
          const entry: StructuredProjectEntry = {
            id: asTrimmedString(item.id) || `proj-${idx + 1}`,
            name: str(item.name),
            bullets: cleanBullets(item.bullets, preserveDrafts),
          };
          const role = optStr(item.role);
          if (role !== undefined) entry.role = role;
          const startDate = optStr(item.startDate);
          if (startDate !== undefined) entry.startDate = startDate;
          const endDate = optStr(item.endDate);
          if (endDate !== undefined) entry.endDate = endDate;
          const url = optStr(item.url);
          if (url !== undefined) entry.url = url;
          return entry;
        })
    : [];
  const projects = preserveDrafts
    ? projectsRaw
    : projectsRaw.filter((entry) => Boolean(entry.name || entry.bullets.length > 0));

  const certificationsRaw: StructuredCertificationEntry[] = Array.isArray(obj.certifications)
    ? obj.certifications
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
        .map((item, idx) => {
          const entry: StructuredCertificationEntry = {
            id: asTrimmedString(item.id) || `cert-${idx + 1}`,
            name: str(item.name),
            issuer: str(item.issuer),
          };
          const issueDate = optStr(item.issueDate);
          if (issueDate !== undefined) entry.issueDate = issueDate;
          const expirationDate = optStr(item.expirationDate);
          if (expirationDate !== undefined) entry.expirationDate = expirationDate;
          const credentialId = optStr(item.credentialId);
          if (credentialId !== undefined) entry.credentialId = credentialId;
          const url = optStr(item.url);
          if (url !== undefined) entry.url = url;
          return entry;
        })
    : [];
  const certifications = preserveDrafts
    ? certificationsRaw
    : certificationsRaw.filter((entry) => Boolean(entry.name || entry.issuer));

  const languages = normalizeResumeLanguages(obj.languages);

  return {
    contact,
    summary,
    skills,
    experience,
    education,
    projects,
    certifications,
    ...(languages.length > 0 ? { languages } : {}),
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
    certifications: obj.certifications,
  });
  if (!normalized) return null;

  const snapshot: SyncedCareerSnapshot = {
    headline: asTrimmedString(obj.headline),
    summary: normalized.summary,
    skills: normalized.skills,
    experience: normalized.experience,
    education: normalized.education,
    projects: normalized.projects,
    certifications: normalized.certifications ?? [],
  };
  const syncedAt = asOptionalTrimmedString(obj.syncedAt);
  if (syncedAt) snapshot.syncedAt = syncedAt;
  return snapshot;
}

/**
 * Extracts only career fields from a structured Resume Profile for syncing into
 * `profiles.synced_career_json` (never including contact PII, Citizenship, Apply Scope,
 * Language Proficiency, or EEO).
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
    certifications: (structured.certifications ?? []).map((c, idx) => ({
      id: c.id || `cert-${idx + 1}`,
      name: c.name,
      issuer: c.issuer,
      ...(c.issueDate ? { issueDate: c.issueDate } : {}),
      ...(c.expirationDate ? { expirationDate: c.expirationDate } : {}),
      ...(c.credentialId ? { credentialId: c.credentialId } : {}),
      ...(c.url ? { url: c.url } : {}),
    })),
    syncedAt: new Date().toISOString(),
  };
}

export interface SerializeResumeMarkdownOptions {
  candidateLanguages?: readonly (LanguageProficiencyEntry | ResumeLanguageEntry)[];
}

/**
 * Deterministically renders `StructuredResumeContent` into clean canonical Markdown.
 * Output is compatible with Match Score extraction, PaperResumeCanvas, and round-trip parsing.
 */
export function serializeStructuredResumeToMarkdown(
  structured: StructuredResumeContent,
  options: SerializeResumeMarkdownOptions = {}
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

  const certifications = structured.certifications ?? [];
  if (certifications.length > 0) {
    const certBlocks: string[] = ["## Certifications"];
    for (const entry of certifications) {
      const heading = [entry.name.trim(), entry.issuer.trim()]
        .filter(Boolean)
        .join(" | ");
      const dateRange =
        entry.issueDate?.trim() && entry.expirationDate?.trim()
          ? `${entry.issueDate.trim()} - ${entry.expirationDate.trim()}`
          : entry.issueDate?.trim() || entry.expirationDate?.trim() || "";
      const metaParts = [
        dateRange,
        entry.credentialId?.trim() ? `Credential ID: ${entry.credentialId.trim()}` : "",
        entry.url?.trim() || "",
      ].filter(Boolean);

      const entryLines: string[] = [];
      if (heading) entryLines.push(`### ${heading}`);
      if (metaParts.length > 0) entryLines.push(`*${metaParts.join(" | ")}*`);
      if (entryLines.length > 0) {
        certBlocks.push(entryLines.join("\n"));
      }
    }
    if (certBlocks.length > 1) {
      blocks.push(certBlocks.join("\n\n"));
    }
  }

  const projectedLanguages =
    options.candidateLanguages && options.candidateLanguages.length > 0
      ? projectLanguagesForResume(options.candidateLanguages)
      : projectLanguagesForResume(structured.languages ?? []);
  if (projectedLanguages.length > 0) {
    blocks.push(`## Languages\n- ${formatResumeLanguagesSummary(projectedLanguages)}`);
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
  | "certifications"
  | "languages"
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

  // Projects (English & Spanish plain-text and markdown variants)
  if (
    /^(?:(?:key|selected|personal|notable|academic|technical|engineering|research|relevant|side|software|data|independent|capstone|portfolio|university|school|major|featured)\s+)?projects?(?:\s+(?:experience|portfolio|highlights|(?:&|and)\s*(?:research|portfolio|publications)))?$|^project\s+experience$|^academic\s*(?:&|and)\s*(?:technical|personal|research)\s+projects?$|^proyectos(?:\s+(?:destacados|personales|clave|academicos|tecnicos|relevantes|escolares|profesionales|universitarios|de\s+(?:ingenieria|investigacion|software|datos)))?$|^experiencia\s+en\s+proyectos$/.test(
      cleaned
    )
  ) {
    return "projects";
  }

  // Certifications & Licenses (English & Spanish)
  if (
    /^(?:(?:professional|technical)\s+)?certifications?$|^(?:professional\s+)?certificates?$|^licenses?\s*(?:&|and)\s*certifications?$|^certifications?\s*(?:&|and)\s*(?:licenses?|training|courses|credentials|awards)$|^courses\s*(?:&|and)\s*certifications?$|^credentials(?:\s*(?:&|and)\s*certifications?)?$|^certificaciones(?:\s+(?:profesionales|tecnicas))?$|^certificacion$|^certificados$|^licencias(?:\s+y\s+certificaciones)?$|^certificaciones\s+y\s+(?:licencias|cursos|diplomados)$|^cursos\s+y\s+certificaciones$|^diplomados\s+y\s+certificaciones$|^credenciales$/.test(
      cleaned
    )
  ) {
    return "certifications";
  }

  // Languages (English & Spanish standalone section headers)
  if (
    /^(?:languages?|language\s+(?:proficiency|skills)|spoken\s+languages?|languages?\s*(?:&|and)\s*proficiency|idiomas(?:\s+y\s+niveles)?|lenguas|dominio\s+de\s+idiomas|competencia\s+linguistica)$/.test(
      cleaned
    )
  ) {
    return "languages";
  }

  // Other trailing sections that end current section
  if (
    /^(?:awards?|honors?|premios|reconocimientos|publications?|publicaciones|volunteer(?:ing)?|voluntariado|references?|referencias|interests?|intereses|additional\s+information|informacion\s+adicional)$/.test(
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
    if (cleaned.startsWith("certif") || cleaned.startsWith("licens") || cleaned.startsWith("licenc")) {
      return "certifications";
    }
    if (cleaned.startsWith("language") || cleaned.startsWith("idioma")) {
      return "languages";
    }
    if (cleaned.startsWith("summary") || cleaned.startsWith("resumen") || cleaned.startsWith("perfil")) {
      return "summary";
    }
  }

  return null;
}

function spliceDateFromText(text: string, startIndex: number, matchLength: number): string {
  const rawBefore = text.slice(0, startIndex);
  const rawAfter = text.slice(startIndex + matchLength);
  const hadColumnDelimiter =
    /(?:[|•·—–,\t(\[]\s*|\s+-\s*|\s{2,})$/.test(rawBefore) ||
    /^(?:\s*[|•·—–,\t)\]]|\s*-\s+|\s{2,})/.test(rawAfter);

  const before = rawBefore
    .replace(/\(\s*$/, "")
    .replace(/\[\s*$/, "")
    .replace(/[\s|•·—–,-]+$/, "");
  const after = rawAfter
    .replace(/^\s*\)/, "")
    .replace(/^\s*\]/, "")
    .replace(/^[\s|•·—–,-]+/, "");

  const afterStartsWithPreposition = /^(?:at|@|en|by|por|from|de)\s+/i.test(after);
  const joiner =
    before && after
      ? hadColumnDelimiter && !afterStartsWithPreposition
        ? " | "
        : " "
      : "";

  return (before && after ? `${before}${joiner}${after}` : before || after)
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/^[\s|•·—–,-]+|[\s|•·—–,-]+$/g, "")
    .replace(/\s*\|\s*\|\s*/g, " | ")
    .trim();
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
    const rawEndStart = rangeMatch.index + rangeMatch[0].length - rangeMatch[2].length;
    const rawEnd = text.slice(rawEndStart, rawEndStart + rangeMatch[2].length).trim();
    const current = PRESENT_TOKENS_RE.test(stripDiacritics(rawEnd));
    const remainder = spliceDateFromText(text, rangeMatch.index, rangeMatch[0].length);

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
    const remainder = spliceDateFromText(text, m.index, m[0].length);
    return { date: rawDate, remainder };
  }
  return { date: "", remainder: text.trim() };
}

const HEADER_COLUMN_SPLIT_RE = /\s*(?:\||•|·|—|–|\t)\s*|\s+-\s*|\s*-\s+|\s{2,}/;

const BILINGUAL_ROLE_NOUN_RE =
  /\b(?:engineer|developer|scientist|analyst|architect|manager|director|lead|leader|head|vp|vice\s+president|evp|svp|avp|chief|officer|founder|co-?founder|cofounder|ceo|cto|cfo|coo|cio|ciso|cpo|cmo|cdo|cro|president|presidente|partner|principal|consultant|specialist|coordinator|administrator|admin|designer|researcher|intern|trainee|fellow|associate|assistant|technician|operator|supervisor|superintendent|planner|strategist|owner|scrum\s+master|product\s+owner|devops|devsecops|mlops|sre|qa|sdet|tester|programmer|sysadmin|dba|recruiter|sourcer|auditor|accountant|controller|treasurer|actuary|broker|underwriter|trader|banker|attorney|lawyer|counsel|paralegal|buyer|estimator|inspector|instructor|professor|teacher|lecturer|tutor|mentor|coach|trainer|editor|writer|copywriter|translator|marketer|evangelist|advocate|representative|executive|agent|advisor|sdr|bdr|csm|tpm|ingenier[oa]|desarrollador(?:a)?|cientific[oa]|analista|arquitect[oa]|gerente|director(?:a)?|jef[ea]|lider|fundador(?:a)?|cofundador(?:a)?|socio|especialista|consultor(?:a)?|coordinador(?:a)?|administrador(?:a)?|disenador(?:a)?|investigador(?:a)?|becari[oa]|practicante|pasante|tecnic[oa]|supervisor(?:a)?|programador(?:a)?|reclutador(?:a)?|auditor(?:a)?|contador(?:a)?|contralor(?:a)?|actuari[oa]|abogad[oa]|comprador(?:a)?|inspector(?:a)?|instructor(?:a)?|profesor(?:a)?|capacitador(?:a)?|redactor(?:a)?|traductor(?:a)?|representante|ejecutiv[oa]|agente|asesor(?:a)?)\b/i;

const BILINGUAL_ROLE_MODIFIER_RE =
  /\b(?:senior|sr\.?|junior|jr\.?|staff|principal|lead|chief|full\s*stack|fullstack|front\s*-?\s*end|back\s*-?\s*end|devops|mlops|data|datos|software|systems|sistemas|cloud|nube|business\s+intelligence|product|producto|project|proyecto|qa|quality|calidad|security|seguridad|machine\s+learning|analytics|analitica)\b/i;

const COMPANY_SUFFIX_RE =
  /\b(?:inc\.?|llc|ltd\.?|corp\.?|corporation|gmbh|plc|s\.?a\.?(?:\s+de\s+c\.?v\.?)?|s\.?\s*de\s+r\.?l\.?|s\.?a\.?p\.?i\.?|group|grupo|holdings|technologies|solutions|soluciones|services|servicios|consulting|consultoria|partners|labs|studios|ventures|banco|financial|capital|systems|networks)\b/i;

const CURATED_EMPLOYER_RE =
  /\b(?:google|microsoft|amazon|aws|meta|facebook|apple|netflix|uber|airbnb|stripe|shopify|snowflake|databricks|salesforce|oracle|ibm|accenture|deloitte|pwc|ey|kpmg|mckinsey|bcg|bain|globant|epam|wizeline|softtek|neoris|encora|bairesdev|mercado\s*libre|nubank|kavak|clip|bitso|konfio|clara|rappi|stori|plata|bbva|santander|banorte|citibanamex|banamex|hsbc|scotiabank|walmart|femsa|oxxo|bimbo|cemex|america\s+movil|telcel|televisa|tv\s+azteca|liverpool|elektra|safran|honeywell|bosch|continental|siemens|ford|general\s+motors|nissan|toyota|volkswagen|kia|tesla|spacex|intel|amd|nvidia|qualcomm|cisco|sap|adobe|atlassian|twilio|datadog|cloudflare|palantir|anduril|datamx)\b/i;

const SPANISH_TITLE_EN_COMPLEMENT_RE =
  /^(?:datos|ciencia\s+de\s+datos|inteligencia\s+artificial|analitica(?:\s+de\s+datos)?|sistemas|software|desarrollo(?:\s+web|\s+de\s+software)?|redes|seguridad(?:\s+informatica)?|ciberseguridad|calidad|operaciones|finanzas|marketing|ventas|recursos\s+humanos|nube|cloud|bases?\s+de\s+datos|ingenieria|tecnologia|negocios|proyectos|producto|bi|ia|ml|machine\s+learning|devops|arquitectura|infraestructura|soporte|automatizacion|procesos|riesgos|cumplimiento)$/i;

function scoreRoleTitle(segment: string): number {
  const folded = stripDiacritics(segment).trim();
  if (!folded) return 0;
  let score = 0;
  if (BILINGUAL_ROLE_NOUN_RE.test(folded)) score += 3;
  if (BILINGUAL_ROLE_MODIFIER_RE.test(folded)) score += 1;
  return score;
}

function scoreCompanyName(segment: string): number {
  const folded = stripDiacritics(segment).trim();
  if (!folded) return 0;
  let score = 0;
  if (CURATED_EMPLOYER_RE.test(folded)) score += 4;
  if (COMPANY_SUFFIX_RE.test(folded)) score += 3;
  return score;
}

function classifyRoleAndCompanyPair(first: string, second: string): { title: string; company: string } {
  const firstRole = scoreRoleTitle(first);
  const secondRole = scoreRoleTitle(second);
  const firstCompany = scoreCompanyName(first);
  const secondCompany = scoreCompanyName(second);

  const forwardScore = firstRole + secondCompany;
  const swappedScore = secondRole + firstCompany;

  if (
    swappedScore > forwardScore &&
    secondRole >= 3 &&
    (firstCompany > 0 || firstRole === 0)
  ) {
    return { title: second, company: first };
  }
  return { title: first, company: second };
}

function splitAtOrEnClause(cleaned: string): { title: string; company: string } | null {
  const match = cleaned.match(/^(.+?)\s+(at|@|en)\s+(.+)$/i);
  if (!match) return null;
  const left = match[1].trim();
  const prep = match[2].toLowerCase();
  const right = match[3].trim();
  if (!left || !right) return null;

  if (prep === "en") {
    const rightFolded = stripDiacritics(right).toLowerCase();
    if (SPANISH_TITLE_EN_COMPLEMENT_RE.test(rightFolded)) {
      return null;
    }
    if (scoreRoleTitle(left) >= 3 && scoreCompanyName(right) === 0 && /^[a-záéíóúñ\s]+$/i.test(right)) {
      const rightWords = right.split(/\s+/).filter(Boolean);
      if (rightWords.length <= 2 && rightWords.every((w) => /^(?:de|la|el|los|las|y)$/i.test(w) || SPANISH_TITLE_EN_COMPLEMENT_RE.test(stripDiacritics(w).toLowerCase()))) {
        return null;
      }
    }
  }

  return { title: left, company: right };
}

function splitTitleAndCompany(raw: string): { title: string; company: string; location: string } {
  const cleaned = stripMarkdownDecorators(raw)
    .replace(/\(\s*\)/g, "")
    .trim();
  if (!cleaned) return { title: "", company: "", location: "" };

  // Pipes, bullets (•, ·), em/en-dashes (spaced/unspaced), spaced hyphens, tabs, and 2+ space column gaps
  const parts = cleaned
    .split(HEADER_COLUMN_SPLIT_RE)
    .map((p) => p.trim())
    .filter((p) => Boolean(p) && !/^(?:(?:19|20)\d{2}|['’]\d{2})$/.test(p));
  if (parts.length >= 3) {
    const last = parts[parts.length - 1];
    const hasTrailingLocation = isLikelyLocationSegment(last);
    if (hasTrailingLocation && parts.length === 3) {
      const classified = classifyRoleAndCompanyPair(parts[0], parts[1]);
      return { title: classified.title, company: classified.company, location: last };
    }
    const classified = classifyRoleAndCompanyPair(parts[0], parts[1]);
    return { title: classified.title, company: classified.company, location: parts.slice(2).join(", ") };
  }
  if (parts.length === 2) {
    if (isPureLocationSegment(parts[1]) && !isPureLocationSegment(parts[0])) {
      return { title: parts[0], company: "", location: parts[1] };
    }
    if (isPureLocationSegment(parts[0]) && !isPureLocationSegment(parts[1])) {
      return { title: parts[1], company: "", location: parts[0] };
    }
    const classified = classifyRoleAndCompanyPair(parts[0], parts[1]);
    return { title: classified.title, company: classified.company, location: "" };
  }

  // "Role at Company" or "Rol en Empresa" (Spanish) — guarding against "Especialista en Datos"
  const atClause = splitAtOrEnClause(cleaned);
  if (atClause) {
    return {
      title: atClause.title,
      company: atClause.company,
      location: "",
    };
  }

  // Comma-separated: "Title, Company" or "Title, Company, City"
  const commaParts = cleaned
    .split(/\s*,\s*/)
    .map((p) => p.trim())
    .filter((p) => Boolean(p) && !/^(?:(?:19|20)\d{2}|['’]\d{2})$/.test(p));
  if (commaParts.length >= 2 && commaParts[0].length <= 60) {
    if (
      commaParts.length === 2 &&
      isPureLocationSegment(commaParts[1]) &&
      !isPureLocationSegment(commaParts[0])
    ) {
      return { title: commaParts[0], company: "", location: commaParts[1] };
    }
    const classified = classifyRoleAndCompanyPair(commaParts[0], commaParts[1]);
    return {
      title: classified.title,
      company: classified.company,
      location: commaParts.slice(2).join(", "),
    };
  }

  return { title: cleaned, company: "", location: "" };
}

const KNOWN_PURE_LOCATION_TERMS = new Set<string>([
  "remote",
  "remoto",
  "hybrid",
  "hibrido",
  "cdmx",
  "mexico",
  "mexico city",
  "ciudad de mexico",
  "monterrey",
  "guadalajara",
  "queretaro",
  "puebla",
  "tijuana",
  "cancun",
  "nuevo leon",
  "jalisco",
  "estado de mexico",
  "bogota",
  "lima",
  "santiago",
  "buenos aires",
  "madrid",
  "barcelona",
  "usa",
  "us",
  "uk",
  "united states",
  "united kingdom",
  "canada",
  "latam",
  "mx",
  "nl",
  "ca",
  "ny",
  "tx",
  "wa",
  "ma",
  "il",
  "fl",
  "co",
  ...POPULAR_LOCATIONS.flatMap((loc) => [
    stripDiacritics(loc.city).toLowerCase(),
    stripDiacritics(loc.region).toLowerCase(),
    stripDiacritics(loc.countryName).toLowerCase(),
  ]),
  ...ISO_COUNTRIES.map((c) => stripDiacritics(c.name).toLowerCase()),
]);

function isPureLocationSegment(segment: string): boolean {
  const trimmed = segment.trim();
  if (!trimmed || scoreRoleTitle(trimmed) > 0 || scoreCompanyName(trimmed) > 0) {
    return false;
  }
  const subParts = trimmed
    .split(/\s*,\s*/)
    .map((p) => stripDiacritics(p).toLowerCase().trim())
    .filter(Boolean);
  if (subParts.length === 0) return false;
  return subParts.every((part) => KNOWN_PURE_LOCATION_TERMS.has(part));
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

function extractDateRangeOrSingleYear(text: string): {
  startDate: string;
  endDate: string;
  current: boolean;
  remainder: string;
  foundRange: boolean;
  foundSingle: boolean;
} {
  const rangeInfo = extractDateRangeFromText(text);
  if (rangeInfo.foundRange) {
    return { ...rangeInfo, foundSingle: false };
  }
  const singleInfo = extractSingleDateFromText(text);
  if (singleInfo.date) {
    return {
      startDate: singleInfo.date,
      endDate: singleInfo.date,
      current: false,
      remainder: singleInfo.remainder,
      foundRange: false,
      foundSingle: true,
    };
  }
  return {
    startDate: "",
    endDate: "",
    current: false,
    remainder: text.trim(),
    foundRange: false,
    foundSingle: false,
  };
}

function isMetadataLine(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  const isItalicWrapped =
    (trimmed.startsWith("*") && trimmed.endsWith("*") && !trimmed.startsWith("**")) ||
    (trimmed.startsWith("_") && trimmed.endsWith("_") && !trimmed.startsWith("__"));
  const cleaned = stripMarkdownDecorators(trimmed);
  const dateInfo = extractDateRangeOrSingleYear(cleaned);
  if (isItalicWrapped) return true;
  if (dateInfo.foundRange || dateInfo.foundSingle) {
    // Pure date range / single year or "Location | Date"
    if (!dateInfo.remainder) return true;
    if (
      isLikelyLocationSegment(dateInfo.remainder) &&
      !BILINGUAL_ROLE_NOUN_RE.test(stripDiacritics(dateInfo.remainder))
    ) {
      return true;
    }
  }
  return false;
}

const PROSE_CONTINUATION_START_RE =
  /^(?:and|or|but|with|for|to|at|in|on|by|of|from|via|using|through|across|into|while|where|that|which|who|reducing|improving|achieving|delivering|enabling|saving|cutting|increasing|processing|serving|supporting|building|creating|leading|managing|working|automating|migrating|optimizing|y|o|pero|con|para|en|por|de|del|desde|mediante|usando|reduciendo|mejorando|logrando|ahorrando|procesando)\b/i;

function looksLikeHeaderNounSegment(segment: string): boolean {
  const trimmed = segment.trim();
  if (!trimmed || trimmed.length > 55) return false;
  if (/[.!?%$]/.test(trimmed)) return false;
  if (/^\p{Ll}/u.test(trimmed)) return false;
  if (PROSE_CONTINUATION_START_RE.test(trimmed)) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 7) return false;
  return true;
}

function hasCleanDatelessRoleCompanyHeader(cleaned: string): boolean {
  if (!cleaned || cleaned.length > 85) return false;
  if (/^\p{Ll}/u.test(cleaned)) return false;
  if (/[.!?%$,;]$/.test(cleaned)) return false;
  if (PROSE_CONTINUATION_START_RE.test(cleaned)) return false;

  const sepParts = cleaned.split(HEADER_COLUMN_SPLIT_RE).map((p) => p.trim()).filter(Boolean);
  if (sepParts.length >= 2 && sepParts.length <= 3) {
    return sepParts.every(looksLikeHeaderNounSegment);
  }

  const atMatch = cleaned.match(/^(.+?)\s+(?:at|@|en)\s+(.+)$/i);
  if (atMatch) {
    return looksLikeHeaderNounSegment(atMatch[1]) && looksLikeHeaderNounSegment(atMatch[2]);
  }

  return false;
}

function parseExperienceSection(rawLines: string[]): StructuredExperienceEntry[] {
  const lines = mergeLoneBulletLines(rawLines);
  const entries: StructuredExperienceEntry[] = [];
  let current: StructuredExperienceEntry | null = null;
  let lastLineWasBullet = false;

  const flush = () => {
    if (!current) return;
    if (current.title || current.company || current.bullets.length > 0) {
      entries.push(current);
    }
    current = null;
    lastLineWasBullet = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine || HORIZONTAL_RULE_RE.test(rawLine) || PAGE_MARKER_RE.test(rawLine)) {
      continue;
    }

    const isH3 = /^#{3,6}\s+/.test(rawLine);
    const isBoldLine = /^\*\*[^*]+\*\*$/.test(rawLine);
    const isBullet = BULLET_LINE_RE.test(rawLine);
    const cleaned = stripMarkdownDecorators(rawLine);
    const dateInfo = extractDateRangeOrSingleYear(cleaned);
    const hasValidDate =
      dateInfo.foundRange ||
      (dateInfo.foundSingle && !/[%$]/.test(cleaned) && !PROSE_CONTINUATION_START_RE.test(dateInfo.remainder));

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
      lastLineWasBullet = false;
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
      lastLineWasBullet = true;
      continue;
    }

    // Metadata line (dates / location) attaching to current entry when it doesn't have dates or bullets yet
    if (
      current &&
      !current.startDate &&
      current.bullets.length === 0 &&
      isMetadataLine(rawLine)
    ) {
      if (hasValidDate) {
        current.startDate = dateInfo.startDate;
        current.endDate = dateInfo.endDate;
        current.current = dateInfo.current;
        if (dateInfo.remainder) {
          const metaParts = dateInfo.remainder.split(HEADER_COLUMN_SPLIT_RE).map((p) => p.trim()).filter(Boolean);
          if (!current.company && metaParts.length >= 2) {
            const firstPartIsLoc = isPureLocationSegment(metaParts[0]) && !isPureLocationSegment(metaParts[1]);
            const secondCandidate = firstPartIsLoc ? metaParts[1] : metaParts[0];
            const locPart = firstPartIsLoc ? metaParts[0] : metaParts.slice(1).join(", ");
            const classified = classifyRoleAndCompanyPair(current.title, secondCandidate);
            current.title = classified.title;
            current.company = classified.company;
            current.location = current.location || locPart;
          } else if (!current.company && !isPureLocationSegment(dateInfo.remainder) && scoreRoleTitle(dateInfo.remainder) >= 3) {
            const classified = classifyRoleAndCompanyPair(current.title, dateInfo.remainder);
            current.title = classified.title;
            current.company = classified.company;
          } else if (!current.location) {
            current.location = dateInfo.remainder;
          }
        }
      } else if (!current.location) {
        current.location = cleaned;
      }
      continue;
    }

    // Second line of a 2-line or 3-line header:
    // e.g., Line 1: "Senior Data Analyst", Line 2: "Mercado Libre | Mexico City | Jan 2022 - Present"
    // or Line 1: "Staff Data Scientist", Line 2: "Nubank • Mexico City", Line 3: "Jan 2020 - Feb 2021"
    const nextRawForMeta = lines[i + 1]?.trim() ?? "";
    const nextCleanedForMeta = nextRawForMeta ? stripMarkdownDecorators(nextRawForMeta) : "";
    const nextDateForMeta = nextCleanedForMeta ? extractDateRangeOrSingleYear(nextCleanedForMeta) : null;
    const nextHasDateForMeta = Boolean(
      nextDateForMeta &&
        (nextDateForMeta.foundRange ||
          (nextDateForMeta.foundSingle && !/[%$]/.test(nextCleanedForMeta)))
    );
    const nextIsBulletForMeta = nextRawForMeta ? BULLET_LINE_RE.test(nextRawForMeta) : false;

    if (
      current &&
      !current.company &&
      current.bullets.length === 0 &&
      (hasValidDate ||
        (!/^\p{Ll}/u.test(cleaned) &&
          !/[.!?]$/.test(cleaned) &&
          !PROSE_CONTINUATION_START_RE.test(cleaned) &&
          cleaned.length <= 90 &&
          (nextHasDateForMeta || nextIsBulletForMeta || isLikelyLocationSegment(cleaned))))
    ) {
      if (hasValidDate) {
        current.startDate = dateInfo.startDate;
        current.endDate = dateInfo.endDate;
        current.current = dateInfo.current;
      }
      const secondLineText = hasValidDate ? dateInfo.remainder : cleaned;
      if (secondLineText) {
        const parts = secondLineText.split(HEADER_COLUMN_SPLIT_RE).map((p) => p.trim()).filter(Boolean);
        let secondCandidate = "";
        let extraLocation = "";
        if (parts.length >= 2) {
          if (isPureLocationSegment(parts[0]) && !isPureLocationSegment(parts[1])) {
            extraLocation = parts[0];
            secondCandidate = parts.slice(1).join(", ");
          } else {
            secondCandidate = parts[0];
            extraLocation = parts.slice(1).join(", ");
          }
        } else if (
          isPureLocationSegment(secondLineText) ||
          (isLikelyLocationSegment(secondLineText) &&
            scoreRoleTitle(secondLineText) === 0 &&
            scoreCompanyName(secondLineText) === 0)
        ) {
          extraLocation = secondLineText;
        } else {
          secondCandidate = secondLineText;
        }

        if (secondCandidate) {
          const classified = classifyRoleAndCompanyPair(current.title, secondCandidate);
          current.title = classified.title;
          current.company = classified.company;
        }
        if (extraLocation && !current.location) {
          current.location = extraLocation;
        }
      }
      continue;
    }

    // Determine whether this non-bullet line starts a new Experience entry or is a wrapped bullet continuation
    const nextRaw = lines[i + 1]?.trim() ?? "";
    const nextCleaned = nextRaw ? stripMarkdownDecorators(nextRaw) : "";
    const nextDateInfo = nextCleaned ? extractDateRangeOrSingleYear(nextCleaned) : null;
    const nextHasDate = Boolean(
      nextDateInfo &&
        (nextDateInfo.foundRange ||
          (nextDateInfo.foundSingle && !/[%$]/.test(nextCleaned)))
    );
    const nextIsBullet = nextRaw ? BULLET_LINE_RE.test(nextRaw) : false;
    const next2Raw = lines[i + 2]?.trim() ?? "";
    const next2Cleaned = next2Raw ? stripMarkdownDecorators(next2Raw) : "";
    const next2DateInfo = next2Cleaned ? extractDateRangeOrSingleYear(next2Cleaned) : null;
    const next2HasDate = Boolean(
      next2DateInfo &&
        (next2DateInfo.foundRange ||
          (next2DateInfo.foundSingle && !/[%$]/.test(next2Cleaned)))
    );
    const nextIsCompanyLine =
      Boolean(nextCleaned) &&
      !nextIsBullet &&
      !/^\p{Ll}/u.test(nextCleaned) &&
      !/[.!?]$/.test(nextCleaned) &&
      nextCleaned.length <= 90 &&
      !PROSE_CONTINUATION_START_RE.test(nextCleaned);
    const startsLowercase = /^\p{Ll}/u.test(cleaned);
    const endsSentence = /[.!?]$/.test(cleaned);
    const cleanRoleCompanyHeader = hasCleanDatelessRoleCompanyHeader(cleaned);

    const dateHeaderLooksValid =
      hasValidDate &&
      !startsLowercase &&
      !endsSentence &&
      cleaned.length <= 120 &&
      !PROSE_CONTINUATION_START_RE.test(cleaned) &&
      (dateInfo.foundRange ||
        !current ||
        HEADER_COLUMN_SPLIT_RE.test(dateInfo.remainder) ||
        hasCleanDatelessRoleCompanyHeader(dateInfo.remainder) ||
        dateInfo.remainder === "");

    const nextDateHeaderLooksValid =
      (nextHasDate || (nextIsCompanyLine && next2HasDate)) &&
      !startsLowercase &&
      !endsSentence &&
      cleaned.length <= 95 &&
      !PROSE_CONTINUATION_START_RE.test(cleaned);

    const datelessHeaderLooksValid =
      cleanRoleCompanyHeader &&
      (isBoldLine || nextIsBullet || nextHasDate || Boolean(current && (current.company || current.startDate) && current.bullets.length === 0));

    const looksLikeNewHeader =
      !current ||
      dateHeaderLooksValid ||
      nextDateHeaderLooksValid ||
      datelessHeaderLooksValid;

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
      lastLineWasBullet = false;
    } else if (lastLineWasBullet && current.bullets.length > 0) {
      // Merge wrapped visual line onto preceding bullet point
      appendBulletContinuation(current.bullets, cleaned);
    } else if (
      current.bullets.length > 0 &&
      (startsLowercase || !/[.!?]$/.test(current.bullets[current.bullets.length - 1]))
    ) {
      appendBulletContinuation(current.bullets, cleaned);
    } else {
      // Plain-text description line without bullet prefix
      current.bullets.push(cleaned);
    }
  }

  flush();
  return entries;
}

function splitDegreeAndField(rawDegreeChunk: string): { degree: string; field: string } {
  const trimmed = rawDegreeChunk.trim();
  if (!trimmed) return { degree: "", field: "" };

  // 1. Multi-word English/Spanish degrees (e.g., "Bachelor of Science in Computer Science",
  //    "Master of Engineering in Aerospace Engineering", "Técnico Superior Universitario en ...")
  const multiWordMatch = trimmed.match(MULTI_WORD_DEGREE_PREFIX_RE);
  if (multiWordMatch) {
    const degreeEndIdx = multiWordMatch[2]
      ? trimmed.lastIndexOf(multiWordMatch[2])
      : trimmed.length;
    const rawDegreePart = trimmed
      .slice(0, degreeEndIdx)
      .replace(/(?:\s*,\s*|\s+(?:in|en|of|de)\s*)$/i, "")
      .trim();
    const field = (multiWordMatch[2] ?? "").trim();
    return {
      degree: rawDegreePart || multiWordMatch[1].trim(),
      field,
    };
  }

  // 2. Canonical comma-separated form: "B.S., Computer Science" or "Bachelor of Science, Data Science"
  const commaMatch = trimmed.match(/^([^,]{2,55}),\s*(.+)$/);
  if (commaMatch && DEGREE_KEYWORDS_RE.test(commaMatch[1])) {
    return {
      degree: commaMatch[1].trim(),
      field: commaMatch[2].trim(),
    };
  }

  // 3. Explicit "in" / "en" separator (prioritized over "of"/"de" so multi-word degrees stay intact)
  const inEnMatch = trimmed.match(/^(.+?)\s+(?:in|en)\s+(.+)$/i);
  if (inEnMatch && DEGREE_KEYWORDS_RE.test(inEnMatch[1])) {
    return {
      degree: inEnMatch[1].trim(),
      field: inEnMatch[2].trim(),
    };
  }

  // 4. Explicit "of" / "de" separator (e.g., "Ingeniero de Software", "Bachelor of Computer Science")
  const ofDeMatch = trimmed.match(/^(.+?)\s+(?:of|de)\s+(.+)$/i);
  if (ofDeMatch && DEGREE_KEYWORDS_RE.test(ofDeMatch[1])) {
    return {
      degree: ofDeMatch[1].trim(),
      field: ofDeMatch[2].trim(),
    };
  }

  // 5. Abbreviated or single-word degree prefix (e.g., "B.Sc. (Hons) Computer Science",
  //    "B.S. Computer Science", "Ingeniera Industrial", "Maestro Finanzas")
  const prefixMatch = trimmed.match(SINGLE_TOKEN_DEGREE_PREFIX_RE);
  if (prefixMatch) {
    return {
      degree: prefixMatch[1].trim(),
      field: prefixMatch[2].trim(),
    };
  }

  // 6. Pure degree title with no field (e.g., "MBA", "B.S.", "Bachelor of Arts")
  if (DEGREE_KEYWORDS_RE.test(trimmed)) {
    return { degree: trimmed, field: "" };
  }

  // 7. No degree keyword detected -> Field of Study must NEVER default into Degree
  return { degree: "", field: trimmed };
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
  if (!working || EDU_DETAIL_NOISE_RE.test(working)) {
    return { school: "", degree: "", field: "", startDate: "", endDate: "" };
  }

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
  } else if (working) {
    parts = [working];
  }

  let school = "";
  let degree = "";
  let field = "";

  if (parts.length >= 2) {
    // Discard standalone location segments (e.g., "Tecnológico de Monterrey | Monterrey, Mexico")
    const meaningful = parts.filter(
      (part) =>
        !(
          isLikelyLocationSegment(part) &&
          !SCHOOL_KEYWORDS_RE.test(part) &&
          !DEGREE_KEYWORDS_RE.test(part)
        )
    );
    const activeParts = meaningful.length > 0 ? meaningful : parts;

    if (activeParts.length === 1) {
      const only = activeParts[0];
      if (SCHOOL_KEYWORDS_RE.test(only) && !DEGREE_KEYWORDS_RE.test(only)) {
        school = only;
      } else {
        const split = splitDegreeAndField(only);
        degree = split.degree;
        field = split.field;
      }
    } else {
      // Locate school segment first
      let schoolIdx = activeParts.findIndex(
        (p) => SCHOOL_KEYWORDS_RE.test(p) && !DEGREE_KEYWORDS_RE.test(p)
      );
      if (schoolIdx < 0) {
        schoolIdx = activeParts.findIndex((p) => SCHOOL_KEYWORDS_RE.test(p));
      }

      // Locate degree segment (distinct from schoolIdx)
      const degreeIdx = activeParts.findIndex(
        (p, idx) => idx !== schoolIdx && DEGREE_KEYWORDS_RE.test(p)
      );

      if (schoolIdx >= 0) {
        school = activeParts[schoolIdx];
        if (degreeIdx >= 0) {
          const split = splitDegreeAndField(activeParts[degreeIdx]);
          degree = split.degree;
          field = split.field;
          const remainingFieldParts = activeParts.filter(
            (_, idx) => idx !== schoolIdx && idx !== degreeIdx
          );
          if (remainingFieldParts.length > 0) {
            field = [field, ...remainingFieldParts].filter(Boolean).join(", ");
          }
        } else {
          // School + non-degree segment(s) -> field of study
          const otherParts = activeParts.filter((_, idx) => idx !== schoolIdx);
          const split = splitDegreeAndField(otherParts.join(", "));
          degree = split.degree;
          field = split.field;
        }
      } else if (degreeIdx >= 0) {
        const split = splitDegreeAndField(activeParts[degreeIdx]);
        degree = split.degree;
        field = split.field;
        const otherParts = activeParts.filter((_, idx) => idx !== degreeIdx);
        // If degree already had inline field, remaining part is likely school; otherwise last part is school
        if (otherParts.length === 1) {
          school = otherParts[0];
        } else if (otherParts.length >= 2) {
          if (!field) {
            field = otherParts[0];
            school = otherParts.slice(1).join(", ");
          } else {
            school = otherParts.join(", ");
          }
        }
      } else {
        // Neither explicit school nor degree keyword: treat first as field/degree and second as school
        const split = splitDegreeAndField(activeParts[0]);
        degree = split.degree;
        field = split.field;
        school = activeParts.slice(1).join(", ");
      }
    }
  } else if (parts.length === 1) {
    // Check comma separation: "B.S. Computer Science, Tecnológico de Monterrey"
    const commaParts = parts[0].split(/\s*,\s*/).filter(Boolean);
    if (commaParts.length >= 2) {
      const schoolIdx = commaParts.findIndex(
        (seg) => SCHOOL_KEYWORDS_RE.test(seg) && !DEGREE_KEYWORDS_RE.test(seg)
      );
      if (schoolIdx >= 0) {
        school = commaParts[schoolIdx];
        const remaining = commaParts.filter(
          (seg, idx) =>
            idx !== schoolIdx &&
            !(isLikelyLocationSegment(seg) && !DEGREE_KEYWORDS_RE.test(seg))
        );
        const split = splitDegreeAndField(remaining.join(", "));
        degree = split.degree;
        field = split.field;
      } else if (DEGREE_KEYWORDS_RE.test(commaParts[0])) {
        const split = splitDegreeAndField(parts[0]);
        degree = split.degree;
        field = split.field;
      } else if (isLikelyLocationSegment(parts[0])) {
        // Standalone location line -> leave empty so it does not pollute degree/field
      } else {
        const split = splitDegreeAndField(commaParts[0]);
        degree = split.degree;
        field = split.field;
        school = commaParts.slice(1).join(", ");
      }
    } else if (SCHOOL_KEYWORDS_RE.test(parts[0]) && !DEGREE_KEYWORDS_RE.test(parts[0])) {
      school = parts[0];
    } else if (!isLikelyLocationSegment(parts[0])) {
      const split = splitDegreeAndField(parts[0]);
      degree = split.degree;
      field = split.field;
    }
  }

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

    // Two-line education entry: Line 1 is school only, Line 2 is degree/field + optional dates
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

    // Three-line education entry: Line 1 School, Line 2 Degree only, Line 3 Field of Study only
    if (
      !isH3 &&
      current &&
      current.school &&
      current.degree &&
      !current.field &&
      !parsed.school &&
      !parsed.degree &&
      parsed.field
    ) {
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
      if (!current.field && parsed.field) current.field = parsed.field;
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

function parseProjectsSection(rawLines: string[]): StructuredProjectEntry[] {
  const lines = mergeLoneBulletLines(rawLines);
  const entries: StructuredProjectEntry[] = [];
  let current: StructuredProjectEntry | null = null;
  let lastLineWasBullet = false;

  const flush = () => {
    if (!current) return;
    if (current.name || current.bullets.length > 0) {
      entries.push(current);
    }
    current = null;
    lastLineWasBullet = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || HORIZONTAL_RULE_RE.test(trimmed) || PAGE_MARKER_RE.test(trimmed)) {
      continue;
    }

    const isH3 = /^#{3,6}\s+/.test(trimmed);
    const isBoldLine = /^\*\*[^*]+\*\*$/.test(trimmed);
    const isBullet = BULLET_LINE_RE.test(trimmed);
    const isItalicMeta =
      (trimmed.startsWith("*") && trimmed.endsWith("*") && !trimmed.startsWith("**")) ||
      (trimmed.startsWith("_") && trimmed.endsWith("_") && !trimmed.startsWith("__"));
    const cleaned = stripMarkdownDecorators(trimmed);

    const urlMatch = cleaned.match(URL_RE);
    const url = urlMatch ? urlMatch[1].replace(/[.,;)]+$/, "") : undefined;
    const withoutUrl = url ? cleaned.replace(urlMatch![0], "").trim() : cleaned;
    const dateInfo = extractDateRangeOrSingleYear(withoutUrl);
    const hasValidDate =
      dateInfo.foundRange ||
      (dateInfo.foundSingle && !/[%$]/.test(withoutUrl) && !PROSE_CONTINUATION_START_RE.test(dateInfo.remainder));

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
      lastLineWasBullet = false;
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
      lastLineWasBullet = true;
      continue;
    }

    if (current && (isItalicMeta || (hasValidDate && !dateInfo.remainder)) && current.bullets.length === 0) {
      if (dateInfo.startDate && !current.startDate) current.startDate = dateInfo.startDate;
      if (dateInfo.endDate && !current.endDate) current.endDate = dateInfo.endDate;
      if (url && !current.url) current.url = url;
      continue;
    }

    const nextRaw = lines[i + 1]?.trim() ?? "";
    const nextCleaned = nextRaw ? stripMarkdownDecorators(nextRaw) : "";
    const nextDateInfo = nextCleaned ? extractDateRangeOrSingleYear(nextCleaned) : null;
    const nextHasDate = Boolean(
      nextDateInfo &&
        (nextDateInfo.foundRange ||
          (nextDateInfo.foundSingle && !/[%$]/.test(nextCleaned)))
    );
    const nextIsBullet = nextRaw ? BULLET_LINE_RE.test(nextRaw) : false;
    const startsLowercase = /^\p{Ll}/u.test(cleaned);
    const endsSentence = /[.!?]$/.test(cleaned);
    const prevBulletUnclosed =
      current !== null &&
      current.bullets.length > 0 &&
      !/[.!?]$/.test(current.bullets[current.bullets.length - 1]);

    const looksLikeProjectHeaderWithDateOrUrl =
      (hasValidDate || Boolean(url)) &&
      !startsLowercase &&
      !endsSentence &&
      !PROSE_CONTINUATION_START_RE.test(cleaned) &&
      cleaned.length <= 120;

    const looksLikeDatelessProjectHeader =
      !startsLowercase &&
      !endsSentence &&
      !PROSE_CONTINUATION_START_RE.test(cleaned) &&
      cleaned.length <= 80 &&
      (isBoldLine ||
        nextHasDate ||
        (!prevBulletUnclosed && nextIsBullet && !/[%$]/.test(cleaned)));

    const looksLikeNewProject =
      !current ||
      looksLikeProjectHeaderWithDateOrUrl ||
      looksLikeDatelessProjectHeader;

    if (!current || looksLikeNewProject) {
      flush();
      const startDate = dateInfo.startDate;
      const endDate = dateInfo.endDate;
      const remainder = dateInfo.remainder;
      const parts = remainder.split(HEADER_COLUMN_SPLIT_RE).filter(Boolean);
      current = {
        id: `proj-${entries.length + 1}`,
        name: parts[0] || remainder,
        ...(parts[1] ? { role: parts[1] } : {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        ...(url ? { url } : {}),
        bullets: [],
      };
      lastLineWasBullet = false;
    } else if (lastLineWasBullet && current.bullets.length > 0) {
      appendBulletContinuation(current.bullets, cleaned);
    } else if (
      current.bullets.length > 0 &&
      (startsLowercase || !/[.!?]$/.test(current.bullets[current.bullets.length - 1]))
    ) {
      appendBulletContinuation(current.bullets, cleaned);
    } else {
      current.bullets.push(cleaned);
    }
  }

  flush();
  return entries;
}

const CREDENTIAL_ID_RE =
  /\b(?:credential\s*id|id\s+de\s+credencial|certificate\s*id|cert\s*id|license\s*(?:id|no\.?|number|#)|folio)\s*[:#-]?\s*([A-Z0-9][A-Z0-9._-]{1,})/i;

const KNOWN_CERT_ISSUER_RE =
  /\b(amazon\s+web\s+services|aws|microsoft|google(?:\s+cloud)?|gcp|azure|coursera|databricks|snowflake|udemy|platzi|pmi|scrum\.org|scrum\s+alliance|cisco|oracle|meta|ibm|comptia|linux\s+foundation|cncf|hashicorp|tableau|salesforce|dbt\s+labs|asq|tecnol[oó]gico\s+de\s+monterrey|unam|itam|ipn|mit|stanford|harvard)\b/i;

function isCertificationExamCode(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 24) return false;
  if (isKnownCertificationIssuer(trimmed)) return false;
  return (
    /^(?:exam\s+)?[A-Z]{1,6}[-_]\d{2,4}(?:[-_]?[A-Z0-9]{1,5})?$/i.test(trimmed) ||
    /^(?:exam\s+)?\d{2,4}[-_]\d{2,4}$/i.test(trimmed) ||
    /^(?:exam\s+)?[A-Z]{1,4}\d{2,4}[A-Z0-9-]*$/i.test(trimmed) ||
    /^(?:exam\s+)?\d[A-Z]\d[-_]\d{2,4}$/i.test(trimmed) ||
    /^(?:exam\s+)?[A-Z]{2,5}[-_][A-Z]\d{2,3}$/i.test(trimmed) ||
    /^(?:exam\s+)?[A-Z0-9]{2,5}[-_][A-Z0-9]{2,5}$/i.test(trimmed)
  );
}

function parseCertificationLine(rawLine: string): {
  name: string;
  issuer: string;
  issueDate?: string;
  expirationDate?: string;
  credentialId?: string;
  url?: string;
} {
  let working = stripBulletPrefix(stripMarkdownDecorators(rawLine));

  const urlMatch = working.match(URL_RE);
  const url = urlMatch ? urlMatch[1].replace(/[.,;)]+$/, "") : undefined;
  if (urlMatch) {
    working = working.replace(urlMatch[0], " ");
  }

  const credMatch = working.match(CREDENTIAL_ID_RE);
  const credentialId = credMatch ? credMatch[1].replace(/[.,;)|]+$/, "").trim() : undefined;
  if (credMatch) {
    working = working.replace(credMatch[0], " ");
  }

  let issueDate: string | undefined;
  let expirationDate: string | undefined;

  const rangeInfo = extractDateRangeFromText(working);
  if (rangeInfo.foundRange) {
    issueDate = rangeInfo.startDate || undefined;
    expirationDate = rangeInfo.endDate || undefined;
    working = rangeInfo.remainder;
  } else {
    const singleInfo = extractSingleDateFromText(working);
    if (singleInfo.date) {
      issueDate = singleInfo.date;
      working = singleInfo.remainder;
    }
  }

  working = working
    .replace(/\b(?:issued|expedido|expires|vence|exp\.?|valid\s+through)\s*:?\s*/gi, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\[\s*\]/g, "")
    .replace(/^[\s|•·—–,-]+|[\s|•·—–,-]+$/g, "")
    .replace(/\s*\|\s*\|\s*/g, " | ")
    .trim();

  let name = "";
  let issuer = "";

  if (working) {
    // Primary column delimiters (pipes, bullets, tabs, 2+ space column gaps) take precedence over dashes
    // so titles like "AWS Certified Data Engineer – Associate | Amazon Web Services" stay intact.
    // Split BEFORE collapsing multi-space gaps so space-aligned columns stay separated.
    let parts = working
      .split(/\s*(?:\||•|·|\t)\s*|\s{2,}/)
      .map((p) => p.replace(/\s{2,}/g, " ").trim())
      .filter(Boolean);

    if (parts.length < 2) {
      const normalizedWorking = working.replace(/\s{2,}/g, " ").trim();
      const dashParts = normalizedWorking
        .split(/\s*(?:—|–)\s*|\s+-\s*|\s*-\s+/)
        .map((p) => p.trim())
        .filter(Boolean);
      const lastDashPart = dashParts[dashParts.length - 1] ?? "";
      const isCertTierOnly =
        /^(?:associate|professional|fundamentals|foundations|expert|specialty|specialist|practitioner|level\s+\d+|nivel\s+\d+)(?:\s*\([^)]+\))?$/i.test(
          lastDashPart
        );
      if (dashParts.length >= 2 && !isCertTierOnly) {
        parts = dashParts;
      } else {
        parts = normalizedWorking ? [normalizedWorking] : [];
      }
    }

    if (parts.length >= 2) {
      const classified = classifyCertificationPair(
        parts[0],
        parts.slice(1).join(", "),
        "name-first"
      );
      name = classified.name;
      issuer = classified.issuer;
    } else {
      const single = (parts[0] ?? working).replace(/\s{2,}/g, " ").trim();

      // 1. Prepositions: "Cert by Issuer", "Cert por Issuer", "Cert from Issuer", "Cert de Issuer"
      const prepMatch = single.match(
        /^(.+?)\s+(?:issued\s+by|expedido\s+por|otorgado\s+por|offered\s+by|impartido\s+por|by|por|from)\s+(.+)$/i
      );
      const deMatch = !prepMatch
        ? single.match(
            /^(.+)(?<!Tecnol[oó]gico|Instituto|Universidad|Colegio|Escuela|Centro|Facultad)\s+de\s+([A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚáéíóúÑñ0-9.&'\s-]{1,55})$/
          )
        : null;

      if (prepMatch && prepMatch[1].trim().length >= 3 && prepMatch[2].trim().length >= 2) {
        name = prepMatch[1].trim();
        issuer = prepMatch[2].trim();
      } else if (deMatch && deMatch[1].trim().length >= 3 && deMatch[2].trim().length >= 2) {
        name = deMatch[1].trim();
        issuer = deMatch[2].trim();
      } else if (single.includes(":")) {
        // 2. Colon: "Issuer: Certification Name" or "Certification Name: Issuer"
        // Preserve official prefixes like "Microsoft Certified: Power BI Data Analyst Associate (PL-300)"
        const colonIdx = single.indexOf(":");
        const left = single.slice(0, colonIdx).trim();
        const right = single.slice(colonIdx + 1).trim();
        const leftIsSectionLabel =
          /^(?:certifications?|certificaciones?|certificates?|licenses?|licencias?|diplomado)$/i.test(left);
        const leftIsCertifiedPrefix =
          /\b(?:certified|certificad[oa]|certificate|certification)\b/i.test(stripDiacritics(left)) &&
          !isKnownCertificationIssuer(right);
        const rightIsTierOnly =
          /^(?:associate|professional|fundamentals|foundations|expert|specialty|specialist)$/i.test(right);
        if (
          left.length >= 2 &&
          right.length >= 3 &&
          !leftIsSectionLabel &&
          !leftIsCertifiedPrefix &&
          !rightIsTierOnly
        ) {
          const classified = classifyCertificationPair(left, right, "issuer-first");
          name = classified.name;
          issuer = classified.issuer;
        }
      }

      // 3. Parentheses: "Certification Name (Issuer)" or "Issuer (Certification Name)"
      // Never treat parenthesized exam codes like "(PL-300)" or "(SAA-C03)" as issuing organizations.
      if (!name) {
        const parenMatch = single.match(/^(.+?)\s*\(([^()]{2,80})\)\s*$/);
        if (parenMatch) {
          const prefix = parenMatch[1].trim();
          const parenContent = parenMatch[2].trim();
          const initials = prefix
            .split(/\s+/)
            .filter(Boolean)
            .map((w) => w[0]?.toUpperCase() ?? "")
            .join("");
          const isAcronymOfPrefix =
            parenContent.length <= 6 &&
            /^[A-Z0-9]+$/.test(parenContent) &&
            initials.includes(parenContent);
          if (
            isKnownCertificationIssuer(prefix) &&
            (!isKnownCertificationIssuer(parenContent) || hasCertificationTitleCues(parenContent))
          ) {
            issuer = prefix;
            name = parenContent;
          } else if (
            !isCertificationExamCode(parenContent) &&
            (isKnownCertificationIssuer(parenContent) || KNOWN_CERT_ISSUER_RE.test(parenContent) || !isAcronymOfPrefix)
          ) {
            name = prefix;
            issuer = parenContent;
          }
        }
      }

      // 4. Comma-separated: "Certification Name, Issuer" or "Issuer, Certification Name"
      if (!name) {
        const commaParts = single.split(/\s*,\s*/).filter(Boolean);
        if (commaParts.length === 2 && !/^\d+$/.test(commaParts[1])) {
          const classified = classifyCertificationPair(commaParts[0], commaParts[1], "name-first");
          name = classified.name;
          issuer = classified.issuer;
        } else if (commaParts.length >= 3) {
          const last = commaParts[commaParts.length - 1];
          if (last.length >= 2 && last.length <= 55 && !/^\d+$/.test(last)) {
            issuer = last;
            name = commaParts.slice(0, -1).join(", ");
          } else {
            name = single;
          }
        } else {
          name = single;
        }
      }
    }
  }

  return {
    name: name.trim(),
    issuer: issuer.trim(),
    ...(issueDate ? { issueDate } : {}),
    ...(expirationDate ? { expirationDate } : {}),
    ...(credentialId ? { credentialId } : {}),
    ...(url ? { url } : {}),
  };
}

function parseCertificationsSection(rawLines: string[]): StructuredCertificationEntry[] {
  const lines = mergeLoneBulletLines(rawLines);
  const entries: StructuredCertificationEntry[] = [];
  let current: StructuredCertificationEntry | null = null;

  const flush = () => {
    if (!current) return;
    if (current.name && !current.issuer) {
      const inferred = inferCertificationIssuerFromName(current.name);
      if (inferred) {
        current.issuer = inferred;
      }
    }
    if (current.name || current.issuer) {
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

    const parsed = parseCertificationLine(trimmed);

    // Attach metadata-only line (italic or date/credentialId/url only) to current certification
    if (
      current &&
      !isH3 &&
      (isItalicMeta ||
        (!parsed.name &&
          !parsed.issuer &&
          Boolean(parsed.issueDate || parsed.expirationDate || parsed.credentialId || parsed.url)))
    ) {
      if (parsed.issueDate && !current.issueDate) current.issueDate = parsed.issueDate;
      if (parsed.expirationDate && !current.expirationDate) current.expirationDate = parsed.expirationDate;
      if (parsed.credentialId && !current.credentialId) current.credentialId = parsed.credentialId;
      if (parsed.url && !current.url) current.url = parsed.url;
      if (!current.issuer && parsed.issuer) current.issuer = parsed.issuer;
      continue;
    }

    const looksLikeCertTitleLine =
      /\b(?:certified|certificate|certification|certificado|certificacion|diploma|diplomado|specialization|especializacion|nanodegree|bootcamp|course|curso)\b/i.test(
        stripDiacritics(parsed.name)
      ) || hasCertificationTitleCues(parsed.name);

    // Reversed 2-line block: Line 1 was a known issuer (+ optional date), Line 2 is the certification title
    if (
      current &&
      !isH3 &&
      !BULLET_LINE_RE.test(trimmed) &&
      !current.issuer &&
      parsed.name &&
      !parsed.issuer &&
      !(current.issueDate && parsed.issueDate) &&
      isKnownCertificationIssuer(current.name) &&
      !hasCertificationTitleCues(current.name) &&
      looksLikeCertTitleLine
    ) {
      current.issuer = current.name;
      current.name = parsed.name;
      if (parsed.issueDate && !current.issueDate) current.issueDate = parsed.issueDate;
      if (parsed.expirationDate && !current.expirationDate) current.expirationDate = parsed.expirationDate;
      if (parsed.credentialId && !current.credentialId) current.credentialId = parsed.credentialId;
      if (parsed.url && !current.url) current.url = parsed.url;
      continue;
    }

    // Second line with issuer (+ optional date/credential metadata) for 2-line dated or dateless cert blocks
    const secondLineIsIssuerCandidate =
      isKnownCertificationIssuer(parsed.name) ||
      (KNOWN_CERT_ISSUER_RE.test(parsed.name) && !looksLikeCertTitleLine) ||
      (!looksLikeCertTitleLine &&
        (Boolean(!current?.issueDate && (parsed.issueDate || parsed.credentialId)) ||
          parsed.name.length <= 60));

    if (
      current &&
      !isH3 &&
      !BULLET_LINE_RE.test(trimmed) &&
      !current.issuer &&
      parsed.name &&
      !parsed.issuer &&
      !(current.issueDate && parsed.issueDate) &&
      secondLineIsIssuerCandidate
    ) {
      current.issuer = parsed.name;
      if (parsed.issueDate && !current.issueDate) current.issueDate = parsed.issueDate;
      if (parsed.expirationDate && !current.expirationDate) current.expirationDate = parsed.expirationDate;
      if (parsed.credentialId && !current.credentialId) current.credentialId = parsed.credentialId;
      if (parsed.url && !current.url) current.url = parsed.url;
      continue;
    }

    flush();
    if (parsed.name || parsed.issuer) {
      current = {
        id: `cert-${entries.length + 1}`,
        name: parsed.name,
        issuer: parsed.issuer,
        ...(parsed.issueDate ? { issueDate: parsed.issueDate } : {}),
        ...(parsed.expirationDate ? { expirationDate: parsed.expirationDate } : {}),
        ...(parsed.credentialId ? { credentialId: parsed.credentialId } : {}),
        ...(parsed.url ? { url: parsed.url } : {}),
      };
    }
  }

  flush();
  return entries;
}

const PROGRAMMING_LANGUAGE_EXCLUSIONS = new Set([
  "python",
  "sql",
  "javascript",
  "typescript",
  "java",
  "c",
  "c++",
  "c#",
  ".net",
  "go",
  "golang",
  "rust",
  "scala",
  "kotlin",
  "swift",
  "ruby",
  "php",
  "r",
  "matlab",
  "bash",
  "shell",
  "html",
  "css",
  "sas",
  "vba",
  "dax",
  "spark",
  "pyspark",
]);

const KNOWN_SPOKEN_LANGUAGES = new Set([
  "english",
  "ingles",
  "spanish",
  "espanol",
  "castellano",
  "french",
  "frances",
  "german",
  "aleman",
  "portuguese",
  "portugues",
  "italian",
  "italiano",
  "mandarin",
  "mandarin chinese",
  "cantonese",
  "chinese",
  "chino",
  "japanese",
  "japones",
  "korean",
  "coreano",
  "russian",
  "ruso",
  "arabic",
  "arabe",
  "dutch",
  "holandes",
  "neerlandes",
  "hindi",
  "urdu",
  "bengali",
  "punjabi",
  "polish",
  "polaco",
  "swedish",
  "sueco",
  "norwegian",
  "noruego",
  "danish",
  "danes",
  "finnish",
  "finlandes",
  "czech",
  "checo",
  "romanian",
  "rumano",
  "hungarian",
  "hungaro",
  "ukrainian",
  "ucraniano",
  "catalan",
  "basque",
  "euskera",
  "galician",
  "gallego",
  "hebrew",
  "hebreo",
  "turkish",
  "turco",
  "persian",
  "farsi",
  "vietnamese",
  "vietnamita",
  "thai",
  "tailandes",
  "indonesian",
  "indonesio",
  "malay",
  "malayo",
  "tagalog",
  "filipino",
  "swahili",
  "greek",
  "griego",
  "latin",
  "nahuatl",
  "maya",
  "quechua",
  "guarani",
  "asl",
  "lsm",
  "sign language",
  "lengua de senas",
]);

export function isKnownSpokenLanguage(language: string): boolean {
  const folded = stripDiacritics(language).trim().toLowerCase();
  if (!folded || PROGRAMMING_LANGUAGE_EXCLUSIONS.has(folded)) return false;
  return KNOWN_SPOKEN_LANGUAGES.has(folded);
}

const INLINE_LANGUAGES_PREFIX_RE =
  /^(?:spoken\s+languages?|languages?|idiomas(?:\s+y\s+niveles)?|lenguas)\s*:\s*(.+)$/i;

function parseSingleLanguageToken(token: string): ResumeLanguageEntry | null {
  const cleaned = stripBulletPrefix(stripMarkdownDecorators(token)).trim();
  if (!cleaned || cleaned.length > 80) return null;

  let language = "";
  let rawLevel = "";

  // Format 1: "Spanish (Native)" or "Inglés (B2 - Intermedio Alto)"
  const parenMatch = cleaned.match(/^([^():–—-]+?)\s*\(([^)]+)\)\s*$/);
  if (parenMatch) {
    language = parenMatch[1].trim();
    rawLevel = parenMatch[2].trim();
  } else {
    // Format 2: "Spanish: Native" / "English — C1 (Advanced)" / "Alemán - Básico"
    const sepMatch = cleaned.match(/^([^:–—-]+?)\s*(?::|—|–|-)\s*(.+)$/);
    if (sepMatch) {
      language = sepMatch[1].trim();
      rawLevel = sepMatch[2].trim();
    } else {
      // Format 2b: Space-separated "<KnownSpokenLanguage> <Level>" (e.g. "French B1", "Spanish Native")
      const spaceMatch = cleaned.match(/^(\S+)\s+(.+)$/);
      const spaceLangFolded = spaceMatch ? stripDiacritics(spaceMatch[1]).toLowerCase() : "";
      if (spaceMatch && KNOWN_SPOKEN_LANGUAGES.has(spaceLangFolded)) {
        language = spaceMatch[1].trim();
        rawLevel = spaceMatch[2].trim();
      } else {
        // Format 3: Bare language name (only accept if recognized spoken language)
        const folded = stripDiacritics(cleaned).toLowerCase();
        if (KNOWN_SPOKEN_LANGUAGES.has(folded)) {
          language = cleaned;
          rawLevel = "";
        } else {
          return null;
        }
      }
    }
  }

  language = language.replace(/^[\s•·,;|()-]+|[\s•·,;|()-]+$/g, "").trim();
  if (!language || language.length > 40) return null;

  const foldedLang = stripDiacritics(language).toLowerCase();
  if (PROGRAMMING_LANGUAGE_EXCLUSIONS.has(foldedLang)) return null;

  // Strict spoken/written language allowlist: never accept soft skills like "Communication: Advanced"
  if (!KNOWN_SPOKEN_LANGUAGES.has(foldedLang)) {
    return null;
  }

  return {
    language,
    general: rawLevel ? normalizeLanguageProficiencyLevel(rawLevel, "B2") : "B2",
  };
}

function parseLanguagesSection(rawLines: string[]): ResumeLanguageEntry[] {
  const lines = mergeLoneBulletLines(rawLines);
  const parsed: ResumeLanguageEntry[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || HORIZONTAL_RULE_RE.test(trimmed) || PAGE_MARKER_RE.test(trimmed)) {
      continue;
    }

    const cleanedRaw = stripBulletPrefix(stripMarkdownDecorators(trimmed));
    const prefixMatch = cleanedRaw.match(INLINE_LANGUAGES_PREFIX_RE);
    const cleaned = prefixMatch ? prefixMatch[1].trim() : cleanedRaw;
    // Split inline lists separated by |, •, ·, ;, or commas outside parentheses
    const segments = cleaned
      .split(/\s*[|•·;]\s*|,(?![^(]*\))/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const segment of segments) {
      const entry = parseSingleLanguageToken(segment);
      if (entry) {
        parsed.push(entry);
      }
    }
  }

  return normalizeResumeLanguages(parsed);
}

function extractLanguagesAcrossResume(params: {
  rawLines: string[];
  headerLines: string[];
  skillLines: string[];
  languageLines: string[];
  otherLines: string[];
}): ResumeLanguageEntry[] {
  const inlineLines = params.rawLines.filter((line) =>
    INLINE_LANGUAGES_PREFIX_RE.test(stripBulletPrefix(stripMarkdownDecorators(line)))
  );
  const candidateLines = [
    ...params.headerLines,
    ...inlineLines,
    ...params.skillLines,
    ...params.languageLines,
    ...params.otherLines,
  ];
  return parseLanguagesSection(candidateLines);
}

const SKILL_PROSE_STARTER_RE =
  /^(?:experience(?:d)?\s+(?:in|with)|proficient\s+(?:in|with)|strong\s+(?:knowledge|background|experience|skills)|knowledge\s+of|familiar\s+with|working\s+knowledge|ability\s+to|responsible\s+for|focused\s+on|specializing\s+in|hands-on|expertise\s+in|proven\s+track|excellent|good|basic|advanced|fluent|native|experiencia\s+(?:en|con)|conocimientos?(?:\s+avanzados?)?\s+(?:en|de)|dominio\s+de|manejo\s+de|capacidad\s+(?:de|para)|enfoque\s+en)\b/i;

const SKILL_PROSE_CONNECTOR_RE =
  /\b(?:that|which|where|when|while|because|although|however|therefore|in\s+order\s+to|such\s+as\s+the|used\s+for|resulting\s+in|for\s+enterprise|para\s+el|para\s+la|con\s+el\s+fin\s+de|mediante\s+el)\b/i;

const SKILL_CATEGORY_LINE_RE = /^[^:,;|•·]{2,52}:\s+/;
const LEADING_SKILL_CONNECTOR_RE = /^(?:and\/or|and|or|y|e|&)\s+/i;
const TRAILING_SKILL_CONNECTOR_RE = /\s+(?:and\/or|and|or|y|e|&)$/i;
const MID_SKILL_CONNECTOR_RE = /^\s+(?:and\/or|and|or|y|e|&)\s+/i;
const PROTECTED_COMPOUND_SKILL_RE =
  /^(?:r\s*&\s*d|p\s*&\s*l(?:\s+management)?|m\s*&\s*a|q\s*&\s*a|s\s*&\s*op|fp\s*&\s*a|at\s*&\s*t|weights\s*&\s*biases|a\/b\s+testing|ci\/cd)$/i;

function getBracketDepth(text: string): { paren: number; bracket: number } {
  let paren = 0;
  let bracket = 0;
  for (const ch of text) {
    if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket = Math.max(0, bracket - 1);
  }
  return { paren, bracket };
}

function joinWrappedSkillLines(skillLines: string[]): string[] {
  const mergedBullets = mergeLoneBulletLines(skillLines);
  const joined: string[] = [];

  for (const rawLine of mergedBullets) {
    const trimmed = rawLine.trim();
    if (!trimmed || HORIZONTAL_RULE_RE.test(trimmed) || PAGE_MARKER_RE.test(trimmed)) {
      continue;
    }

    const isBullet = BULLET_LINE_RE.test(trimmed);
    const cleaned = stripBulletPrefix(stripMarkdownDecorators(trimmed));
    if (!cleaned) continue;

    if (joined.length === 0) {
      joined.push(cleaned);
      continue;
    }

    const prev = joined[joined.length - 1];
    const { paren, bracket } = getBracketDepth(prev);
    const hasUnclosedGroup = paren > 0 || bracket > 0;
    const isCategoryLine = SKILL_CATEGORY_LINE_RE.test(cleaned);
    const prevEndsWithColon = /:\s*$/.test(prev);
    const prevEndsWithDelimiterOrConnector =
      /[,;|•·&/]\s*$/.test(prev) || /\b(?:and\/or|and|or|y|e)\s*$/i.test(prev);
    const prevEndsWithHyphenBreak = /\p{L}-$/u.test(prev) && /^\p{Ll}/u.test(cleaned);
    const nextStartsWithConnectorOrGroup =
      LEADING_SKILL_CONNECTOR_RE.test(cleaned) || /^[([)\]]/.test(cleaned);
    const prevEndsSentence = /[.!?]$/.test(prev);

    const shouldJoin =
      hasUnclosedGroup ||
      prevEndsWithHyphenBreak ||
      (!isBullet &&
        !isCategoryLine &&
        (prevEndsWithColon ||
          prevEndsWithDelimiterOrConnector ||
          (!prevEndsSentence && nextStartsWithConnectorOrGroup)));

    if (shouldJoin) {
      joined[joined.length - 1] = prevEndsWithHyphenBreak
        ? `${prev}${cleaned}`
        : `${prev} ${cleaned}`;
    } else {
      joined.push(cleaned);
    }
  }

  return joined;
}

function splitSkillTokenOnConnectors(rawToken: string): string[] {
  const initial = rawToken.trim();
  if (!initial) return [];

  // Keep prose sentences intact so isProseSkillFragment rejects them whole
  const foldedInitial = stripDiacritics(initial);
  if (
    SKILL_PROSE_STARTER_RE.test(foldedInitial) ||
    SKILL_PROSE_CONNECTOR_RE.test(foldedInitial)
  ) {
    return [initial];
  }

  const trimmed = initial
    .replace(LEADING_SKILL_CONNECTOR_RE, "")
    .replace(TRAILING_SKILL_CONNECTOR_RE, "")
    .trim();
  if (!trimmed) return [];

  if (PROTECTED_COMPOUND_SKILL_RE.test(trimmed)) {
    return [trimmed];
  }

  const parts: string[] = [];
  let current = "";
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "(") {
      parenDepth += 1;
      current += ch;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
      continue;
    }
    if (ch === "[") {
      bracketDepth += 1;
      current += ch;
      continue;
    }
    if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
      continue;
    }

    if (parenDepth === 0 && bracketDepth === 0 && /\s/.test(ch)) {
      const rest = trimmed.slice(i);
      const connMatch = rest.match(MID_SKILL_CONNECTOR_RE);
      if (connMatch) {
        const candidateLeft = current.trim();
        const candidateRight = rest.slice(connMatch[0].length).trim();
        const combined = `${candidateLeft}${connMatch[0]}${candidateRight.split(/\s+/)[0] ?? ""}`;
        if (!PROTECTED_COMPOUND_SKILL_RE.test(combined.trim())) {
          if (candidateLeft) parts.push(candidateLeft);
          current = "";
          i += connMatch[0].length - 1;
          continue;
        }
      }
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) parts.push(tail);

  return parts
    .map((p) =>
      p
        .replace(LEADING_SKILL_CONNECTOR_RE, "")
        .replace(TRAILING_SKILL_CONNECTOR_RE, "")
        .trim()
    )
    .filter(Boolean);
}

function splitSkillTokensRespectingParens(text: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") {
      parenDepth += 1;
      current += ch;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
    } else if (ch === "[") {
      bracketDepth += 1;
      current += ch;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
    } else if (parenDepth === 0 && bracketDepth === 0 && /[,|•·;]/.test(ch)) {
      const trimmed = current.trim();
      if (trimmed) tokens.push(trimmed);
      current = "";
    } else {
      current += ch;
    }
  }

  const tail = current.trim();
  if (tail) tokens.push(tail);
  return tokens;
}

function isProseSkillFragment(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 55) return true;

  // Reject unbalanced parentheses
  let depth = 0;
  for (const ch of trimmed) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    if (depth < 0) return true;
  }
  if (depth !== 0) return true;

  // Reject sentence-ending punctuation
  if (/[!?]$/.test(trimmed)) return true;
  if (/\.$/.test(trimmed) && !/\.(?:js|ts|net|io|py|sql)$/i.test(trimmed)) {
    return true;
  }

  const folded = stripDiacritics(trimmed);
  if (SKILL_PROSE_STARTER_RE.test(folded) || SKILL_PROSE_CONNECTOR_RE.test(folded)) {
    return true;
  }

  // Check word count outside parentheses
  const outerText = trimmed.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const outerWords = outerText ? outerText.split(" ").filter(Boolean) : [];
  if (outerWords.length === 0 || outerWords.length > 4) {
    return true;
  }

  return false;
}

function extractExplicitSkillsFromSection(skillLines: string[]): string[] {
  const extracted: string[] = [];
  for (const cleaned of joinWrappedSkillLines(skillLines)) {
    // Strip leading category label like "Programming Languages & Data Frameworks: Python (Pandas, NumPy), SQL"
    const withoutCategory = cleaned.replace(/^[^:,;|•·]{2,52}:\s+/, "");
    const tokens = splitSkillTokensRespectingParens(withoutCategory)
      .flatMap((t) => splitSkillTokenOnConnectors(t))
      .map((t) => t.trim())
      .filter((t) => !isProseSkillFragment(t) && !parseSingleLanguageToken(t));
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
  const certificationLines: string[] = [];
  const languageLines: string[] = [];
  const otherLines: string[] = [];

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
      case "certifications":
        certificationLines.push(line);
        break;
      case "languages":
        languageLines.push(line);
        break;
      case "other":
        otherLines.push(line);
        break;
    }
  }

  const { contact } = extractContactAndLocationFromText(text, headerLines);
  const summary = summaryLines.join(" ").trim();
  const skills = extractSkillsFromResumeText(text, skillLines);
  const experience = parseExperienceSection(experienceLines);
  const education = parseEducationSection(educationLines);
  const projects = parseProjectsSection(projectLines);
  const certifications = parseCertificationsSection(certificationLines);
  const languages = extractLanguagesAcrossResume({
    rawLines,
    headerLines,
    skillLines,
    languageLines,
    otherLines,
  });

  return {
    contact,
    summary,
    skills,
    experience,
    education,
    projects,
    certifications,
    ...(languages.length > 0 ? { languages } : {}),
  };
}

/**
 * Resolves a canonical `StructuredResumeContent` from a DB row or ResumeProfile,
 * gracefully upgrading legacy flat-text rows where `structuredContent` is null/missing.
 */
export function resolveStructuredResumeContent(
  source: {
    content?: string | null;
    structuredContent?: unknown;
    parsedSkills?: string[];
  },
  options: NormalizeStructuredResumeOptions = {}
): StructuredResumeContent {
  const normalized = normalizeStructuredResume(source.structuredContent, options);
  if (normalized) {
    return normalized;
  }
  const parsed = parseResumeTextToStructured(source.content ?? "");
  if (Array.isArray(source.parsedSkills) && source.parsedSkills.length > 0) {
    parsed.skills = dedupeSkills([...parsed.skills, ...source.parsedSkills]);
  }
  return parsed;
}
