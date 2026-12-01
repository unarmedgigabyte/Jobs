import type { ResumeProfile, JobPosting, MultidimensionalScoreBreakdown } from "@/lib/types";
import { serializeStructuredResumeToMarkdown } from "@/lib/structured-resume";
import {
  createSkillMatcher,
  hasSkillToken,
  stripDiacritics,
  type SkillTextMatcher,
} from "@/lib/skill-match";
import { extractYearsOfExperience } from "@/lib/sectors";

export { hasSkillToken } from "@/lib/skill-match";

/**
 * Literal skill overlap between the CV's parsed skill list and a
 * posting's required-skills list (case-insensitive, exact match).
 */
export function skillOverlapScore(cvSkills: string[], requiredSkills: string[]): number {
  if (requiredSkills.length === 0) return 100;
  const cvSet = new Set(cvSkills.map((s) => s.toLowerCase().trim()));
  const matched = requiredSkills.filter((skill) => cvSet.has(skill.toLowerCase().trim()));
  return Math.round((matched.length / requiredSkills.length) * 100);
}

/** Which of the posting's required skills the CV does and doesn't cover. */
export function splitSkills(cvSkills: string[], requiredSkills: string[]) {
  const cvSet = new Set(cvSkills.map((s) => s.toLowerCase().trim()));
  const matched: string[] = [];
  const missing: string[] = [];
  for (const skill of requiredSkills) {
    (cvSet.has(skill.toLowerCase().trim()) ? matched : missing).push(skill);
  }
  return { matched, missing };
}

// ---------------------------------------------------------------------------
// FOUR-AXIS DYNAMIC MATCH SCORE & SCORE BREAKDOWN ENGINE
// Canonical weights (per GLOSSARY.md & Spec #36):
// 1. Title & Seniority: 25%
// 2. Technical Skills: 35%
// 3. Experience Timeline: 25%
// 4. Education & Certifications: 15%
// ---------------------------------------------------------------------------

const SENIORITY_LEVELS: Record<string, number> = {
  intern: 1,
  internship: 1,
  trainee: 1,
  becario: 1,
  becaria: 1,
  practicante: 1,
  pasante: 1,
  egresado: 1,
  egresada: 1,
  junior: 2,
  jr: 2,
  entry: 2,
  associate: 2,
  auxiliar: 2,
  asistente: 2,
  analyst: 3,
  analista: 3,
  developer: 3,
  desarrollador: 3,
  desarrolladora: 3,
  programador: 3,
  programadora: 3,
  engineer: 3,
  ingeniero: 3,
  ingeniera: 3,
  scientist: 3,
  cientifico: 3,
  cientifica: 3,
  specialist: 3,
  especialista: 3,
  consultant: 3,
  consultor: 3,
  consultora: 3,
  mid: 3,
  intermedio: 3,
  semisenior: 3,
  ssr: 3,
  senior: 4,
  sr: 4,
  lead: 5,
  lider: 5,
  principal: 5,
  staff: 5,
  architect: 5,
  arquitecto: 5,
  arquitecta: 5,
  manager: 6,
  gerente: 6,
  subgerente: 6,
  coordinador: 6,
  coordinadora: 6,
  jefe: 6,
  director: 7,
  directora: 7,
  head: 7,
  vp: 8,
  chief: 8,
};

const TITLE_STOP_WORDS = new Set([
  "and",
  "the",
  "for",
  "with",
  "from",
  "into",
  "our",
  "your",
  "team",
  "role",
  "position",
  "de",
  "del",
  "en",
  "el",
  "la",
  "los",
  "las",
  "para",
  "con",
  "sin",
  "por",
  "una",
  "uno",
  "al",
  "y",
  "o",
  "remote",
  "remoto",
  "hybrid",
  "hibrido",
  "onsite",
  "presencial",
  "mexico",
  "latam",
]);

/** Bidirectional EN <-> ES role title token equivalents (diacritic-folded). */
const BILINGUAL_TITLE_SYNONYMS: Record<string, readonly string[]> = {
  datos: ["data"],
  data: ["datos"],
  analista: ["analyst"],
  analyst: ["analista"],
  analitica: ["analytics"],
  analytics: ["analitica"],
  ingeniero: ["engineer", "developer"],
  ingeniera: ["engineer", "developer"],
  ingenieria: ["engineering"],
  engineer: ["ingeniero", "ingeniera", "desarrollador"],
  engineering: ["ingenieria"],
  desarrollador: ["developer", "engineer"],
  desarrolladora: ["developer", "engineer"],
  programador: ["developer", "engineer"],
  programadora: ["developer", "engineer"],
  developer: ["desarrollador", "desarrolladora", "programador"],
  cientifico: ["scientist"],
  cientifica: ["scientist"],
  ciencia: ["science"],
  scientist: ["cientifico", "cientifica"],
  science: ["ciencia"],
  arquitecto: ["architect"],
  arquitecta: ["architect"],
  architect: ["arquitecto", "arquitecta"],
  gerente: ["manager"],
  jefe: ["manager", "lead"],
  manager: ["gerente", "jefe"],
  lider: ["lead"],
  lead: ["lider"],
  negocios: ["business"],
  negocio: ["business"],
  business: ["negocios", "negocio"],
  inteligencia: ["intelligence"],
  intelligence: ["inteligencia"],
  producto: ["product"],
  product: ["producto"],
  sistemas: ["systems"],
  systems: ["sistemas"],
  nube: ["cloud"],
  cloud: ["nube"],
  seguridad: ["security"],
  ciberseguridad: ["security", "cybersecurity"],
  security: ["seguridad", "ciberseguridad"],
  movil: ["mobile"],
  mobile: ["movil"],
  calidad: ["quality", "qa"],
  quality: ["calidad"],
  becario: ["intern", "internship", "trainee"],
  becaria: ["intern", "internship", "trainee"],
  practicante: ["intern", "internship", "trainee"],
  pasante: ["intern", "internship", "trainee"],
  intern: ["becario", "becaria", "practicante", "pasante"],
  especialista: ["specialist"],
  specialist: ["especialista"],
  consultor: ["consultant"],
  consultora: ["consultant"],
  consultant: ["consultor", "consultora"],
  financiero: ["financial", "finance"],
  financiera: ["financial", "finance"],
  financial: ["financiero", "financiera"],
  cuantitativo: ["quantitative"],
  cuantitativa: ["quantitative"],
  quantitative: ["cuantitativo", "cuantitativa"],
  estadistica: ["statistics"],
  statistics: ["estadistica"],
  reportes: ["reporting"],
  reporteria: ["reporting"],
  reporting: ["reportes", "reporteria"],
  visualizacion: ["visualization"],
  visualization: ["visualizacion"],
  automatizacion: ["automation"],
  automation: ["automatizacion"],
  pruebas: ["testing", "qa"],
  testing: ["pruebas"],
  operaciones: ["operations"],
  operations: ["operaciones"],
  proyectos: ["project", "projects"],
  project: ["proyectos", "proyecto"],
};

/** Spanish aliases mapped to canonical English skill / standard display labels. */
const BILINGUAL_SKILL_ALIASES: Record<string, readonly string[]> = {
  "Data Warehouse": ["almacen de datos", "bodega de datos"],
  "Data Modeling": ["modelado de datos"],
  "Machine Learning": ["aprendizaje automatico"],
  Statistics: ["estadistica", "estadistico"],
  "A/B Testing": ["pruebas a/b"],
  "REST API": ["api rest", "apis rest"],
  Microservices: ["microservicios"],
  "System Design": ["diseno de sistemas"],
  "Data Governance": ["gobierno de datos", "gobernanza de datos"],
  Agile: ["metodologias agiles", "agil"],
};

const BILINGUAL_DEGREE_GROUPS: readonly (readonly string[])[] = [
  ["data science", "ciencia de datos", "analytics", "analitica", "business intelligence", "inteligencia de negocios"],
  ["statistics", "estadistica", "mathematics", "applied mathematics", "matematicas", "actuarial", "actuaria"],
  ["computer science", "ciencias de la computacion", "software engineering", "ingenieria de software", "information systems", "sistemas computacionales", "computer engineering", "ingenieria en sistemas"],
  ["economics", "economia", "finance", "finanzas"],
  ["physics", "fisica"],
  ["aerospace", "aeronautical"],
  ["mechanical", "mechatronics", "industrial", "manufacturing"],
  ["electrical", "electronics"],
  ["materials", "metallurgical"],
];

const SHORT_TITLE_TOKENS = new Set([
  "bi",
  "ml",
  "ai",
  "qa",
  "ui",
  "ux",
  "sql",
  "etl",
  "dbt",
  "sre",
  "ios",
  "web",
  "ops",
  "erp",
  "sap",
  "cad",
  "mro",
]);

export const TECHNICAL_SKILLS_CATALOG = [
  // Data & Analytics (active sector: data)
  "SQL",
  "Python",
  "R",
  "Power BI",
  "Tableau",
  "Looker",
  "Looker Studio",
  "Excel",
  "Google Sheets",
  "dbt",
  "ETL",
  "ELT",
  "BigQuery",
  "Snowflake",
  "Redshift",
  "Databricks",
  "Airflow",
  "Spark",
  "PySpark",
  "Kafka",
  "Pandas",
  "NumPy",
  "Scikit-learn",
  "DAX",
  "Power Query",
  "T-SQL",
  "PL/SQL",
  "SQL Server",
  "Metabase",
  "Qlik",
  "Alteryx",
  "Fivetran",
  "Airbyte",
  "Data Warehouse",
  "Data Modeling",
  "A/B Testing",
  "Statistics",
  "Machine Learning",
  "TensorFlow",
  "PyTorch",
  "Google Analytics",
  "GA4",
  "Amplitude",
  "Mixpanel",

  // Software & Tech (active sector: tech)
  "TypeScript",
  "JavaScript",
  "React",
  "Next.js",
  "Vue.js",
  "Angular",
  "Node.js",
  "Express",
  "FastAPI",
  "Django",
  "Flask",
  "Java",
  "Spring Boot",
  "C++",
  "C#",
  ".NET",
  "ASP.NET",
  "Go",
  "Rust",
  "Scala",
  "Kotlin",
  "Swift",
  "Ruby",
  "Rails",
  "PHP",
  "PostgreSQL",
  "MySQL",
  "MongoDB",
  "Redis",
  "Elasticsearch",
  "GraphQL",
  "REST API",
  "gRPC",
  "Microservices",
  "Docker",
  "Kubernetes",
  "Terraform",
  "AWS",
  "GCP",
  "Azure",
  "CI/CD",
  "GitHub Actions",
  "Linux",
  "Git",
  "Nginx",
  "HTML",
  "CSS",
  "Tailwind CSS",
  "Playwright",
  "Jest",
  "Cypress",
  "System Design",

  // Dormant Aerospace & Automotive tools (retained per ADR-0004)
  "CATIA",
  "SolidWorks",
  "NX",
  "Creo",
  "AutoCAD",
  "ANSYS",
  "Abaqus",
  "Nastran",
  "Patran",
  "MATLAB",
  "Simulink",
  "SAP",
  "MRP",
  "CMM",
  "PDM",
  "PLM",
  "Teamcenter",
  "Windchill",
];

export const DOMAIN_STANDARDS = [
  // Data & Tech governance / engineering practices
  "GDPR",
  "SOC 2",
  "ISO 27001",
  "HIPAA",
  "PCI-DSS",
  "OWASP",
  "WCAG",
  "Kimball",
  "Star Schema",
  "Data Governance",
  "Agile",
  "Scrum",
  "DevOps",
  "TDD",

  // Aerospace & Automotive standards (retained per ADR-0004)
  "AS9100",
  "AS9102",
  "ISO 9001",
  "ISO 14001",
  "IATF 16949",
  "NADCAP",
  "GD&T",
  "GDT",
  "APQP",
  "PPAP",
  "FMEA",
  "DFM",
  "DFA",
  "Six Sigma",
  "Lean",
  "Kaizen",
  "5S",
  "8D",
  "DMAIC",
  "FAA",
  "EASA",
];

const CERTIFICATIONS = [
  // Data & BI certifications
  "PL-300",
  "Microsoft Certified: Power BI Data Analyst",
  "DP-203",
  "DP-600",
  "Google Data Analytics",
  "Google Cloud Professional Data Engineer",
  "AWS Certified Data Engineer",
  "AWS Certified Data Analytics",
  "Tableau Desktop Specialist",
  "Tableau Certified Data Analyst",
  "SnowPro Core",
  "Databricks Certified",
  "dbt Analytics Engineering",

  // Cloud & Tech certifications
  "AWS Certified Solutions Architect",
  "AWS Certified Developer",
  "AWS Certified SysOps",
  "Azure Solutions Architect",
  "AZ-900",
  "AZ-204",
  "GCP Professional Cloud Architect",
  "CKA",
  "CKAD",
  "Terraform Associate",
  "CompTIA Security+",
  "CISSP",
  "Scrum Master",
  "CSM",
  "PSM",
  "PMP",

  // Quality & Manufacturing certifications (dormant sectors)
  "Six Sigma Green Belt",
  "Six Sigma Black Belt",
  "Green Belt",
  "Black Belt",
  "CQE",
  "CQA",
  "ASQ",
  "Lean Bronze",
  "Lean Silver",
];

const DEGREE_FIELDS = [
  // Data, Analytics & Tech fields (English + Spanish)
  "data science",
  "ciencia de datos",
  "analytics",
  "analitica",
  "statistics",
  "estadistica",
  "mathematics",
  "applied mathematics",
  "matematicas",
  "actuarial",
  "actuaria",
  "computer science",
  "ciencias de la computacion",
  "software engineering",
  "ingenieria de software",
  "information systems",
  "sistemas computacionales",
  "computer engineering",
  "economics",
  "economia",
  "finance",
  "finanzas",
  "business intelligence",
  "physics",
  "fisica",

  // Engineering & Dormant Sector fields
  "aerospace",
  "aeronautical",
  "mechanical",
  "mechatronics",
  "industrial",
  "manufacturing",
  "electrical",
  "electronics",
  "materials",
  "metallurgical",
];

const DEGREE_LEVEL_PATTERNS = [
  /\b(b\.?s\.?c?|b\.?a\.?|b\.?eng\.?|bachelor'?s?|licenciatura|ingenier[ií]a)\b/i,
  /\b(m\.?s\.?c?|m\.?a\.?|mba|master'?s?|maestr[ií]a)\b/i,
  /\b(ph\.?d\.?|doctorate|doctorado)\b/i,
];

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  ene: 1,
  enero: 1,
  feb: 2,
  february: 2,
  febrero: 2,
  mar: 3,
  march: 3,
  marzo: 3,
  apr: 4,
  april: 4,
  abr: 4,
  abril: 4,
  may: 5,
  mayo: 5,
  jun: 6,
  june: 6,
  junio: 6,
  jul: 7,
  july: 7,
  julio: 7,
  aug: 8,
  august: 8,
  ago: 8,
  agosto: 8,
  sep: 9,
  sept: 9,
  september: 9,
  septiembre: 9,
  oct: 10,
  october: 10,
  octubre: 10,
  nov: 11,
  november: 11,
  noviembre: 11,
  dec: 12,
  december: 12,
  dic: 12,
  diciembre: 12,
};

const MONTH_NAMES_ALT = Object.keys(MONTH_MAP)
  .sort((a, b) => b.length - a.length)
  .join("|");

const PRESENT_ALT = "present|presente|current|now|actual|actualidad|hoy|date|ongoing";
const PRESENT_RE = new RegExp(`^(?:${PRESENT_ALT})$`, "i");

const EXPLICIT_JUNIOR_OR_INTERN_PATTERNS = [
  "intern",
  "internship",
  "trainee",
  "becario",
  "becaria",
  "practicante",
  "pasante",
  "egresado",
  "egresada",
  "junior",
  "jr",
  "entry",
  "associate",
  "auxiliar",
  "asistente",
].map((key) => ({
  level: SENIORITY_LEVELS[key],
  label: key.charAt(0).toUpperCase() + key.slice(1),
  regex: new RegExp(`(?<![a-z0-9])${key}(?![a-z0-9])`, "i"),
}));

const SORTED_SENIORITY_PATTERNS = Object.entries(SENIORITY_LEVELS)
  .sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return b[0].length - a[0].length;
  })
  .map(([key, level]) => ({
    level,
    label: key.charAt(0).toUpperCase() + key.slice(1),
    regex: new RegExp(`(?<![a-z0-9])${key}(?![a-z0-9])`, "i"),
  }));

const DATE_ENDPOINT = `(?:(?:${MONTH_NAMES_ALT})\\.?\\s+(?:19|20)\\d{2}|(?:0?[1-9]|1[0-2])\\/(?:19|20)\\d{2}|(?:19|20)\\d{2}-(?:0?[1-9]|1[0-2])|(?:19|20)\\d{2})`;
const END_ENDPOINT = `(?:${DATE_ENDPOINT}|${PRESENT_ALT})`;
const WORK_DATE_RANGE_RE = new RegExp(
  `(?<![a-z0-9:])(${DATE_ENDPOINT})\\s*(?:[-–—]|\\b(?:to|a|al|hasta)\\b)\\s*(${END_ENDPOINT})(?![a-z0-9])`,
  "gi"
);

const WORK_SECTION_HEADER_RE =
  /^(?:work\s+experience|professional\s+experience|experience|employment(?:\s+history)?|work\s+history|career\s+history|experiencia(?:\s+laboral|\s+profesional)?|historial\s+laboral)\b/i;

const NON_WORK_SECTION_HEADER_RE =
  /^(?:education|academic(?:\s+(?:background|projects?))?|educacion|formacion(?:\s+academica)?|certifications?|certificaciones|licenses?|licencias|skills|technical\s+(?:skills|projects?)|engineering\s+projects?|research\s+projects?|relevant\s+projects?|project\s+experience|habilidades|competencias|projects?|proyectos(?:\s+(?:academicos|tecnicos|destacados|personales))?|awards?|honors?|publications?|languages?|idiomas|volunteer|voluntariado|references?|referencias|summary|profile|resumen|perfil|objective|about\s+me)\b/i;

const NON_WORK_LINE_RE =
  /\b(university|universidad|college|instituto|tecnol[oó]gico|unam|itam|ipn|b\.?s\.?c?|b\.?a\.?|bachelor|master|m\.?s\.?c?|mba|ph\.?d|licenciatura|graduated|graduation|diploma|gpa|coursework|iso\s+\d+|iatf\s+\d+|as910\d|iec\s+\d+|ieee\s+\d+|ansi\s+\d+)\b/i;

function parseDateEndpoint(
  token: string,
  refYear: number,
  refMonth: number
): number | null {
  const cleaned = stripDiacritics(token).trim().toLowerCase();
  if (PRESENT_RE.test(cleaned)) {
    return refYear * 12 + (refMonth - 1);
  }

  // Month Year (e.g. "Jan 2021", "Enero 2020")
  const monthYear = cleaned.match(/^([a-z]+)\.?\s+((?:19|20)\d{2})$/);
  if (monthYear) {
    const month = MONTH_MAP[monthYear[1]];
    const year = parseInt(monthYear[2], 10);
    if (month && year >= 1970 && year <= refYear + 1) {
      return year * 12 + (month - 1);
    }
    return null;
  }

  // MM/YYYY
  const slashMonthYear = cleaned.match(/^(0?[1-9]|1[0-2])\/((?:19|20)\d{2})$/);
  if (slashMonthYear) {
    const month = parseInt(slashMonthYear[1], 10);
    const year = parseInt(slashMonthYear[2], 10);
    if (year >= 1970 && year <= refYear + 1) {
      return year * 12 + (month - 1);
    }
    return null;
  }

  // YYYY-MM
  const isoMonthYear = cleaned.match(/^((?:19|20)\d{2})-(0?[1-9]|1[0-2])$/);
  if (isoMonthYear) {
    const year = parseInt(isoMonthYear[1], 10);
    const month = parseInt(isoMonthYear[2], 10);
    if (year >= 1970 && year <= refYear + 1) {
      return year * 12 + (month - 1);
    }
    return null;
  }

  // Bare YYYY
  const yearOnly = cleaned.match(/^((?:19|20)\d{2})$/);
  if (yearOnly) {
    const year = parseInt(yearOnly[1], 10);
    if (year >= 1970 && year <= refYear + 1) {
      return year * 12;
    }
  }

  return null;
}

function normalizeSectionHeaderLine(line: string): string {
  return stripDiacritics(
    line
      .replace(/^#+\s*/, "")
      .replace(/^\*\*|\*\*$/g, "")
      .replace(/^__|__$/g, "")
      .replace(/:$/, "")
      .trim()
  );
}

/**
 * Extracts documented work experience duration (in years) strictly from work-history
 * date ranges. Ignores industry standards (e.g., ISO 9001:2015), education dates,
 * and isolated years. Merges overlapping ranges and returns `null` when no work-history
 * date ranges are present instead of guessing.
 */
export function extractCandidateYearsOfExperience(
  resumeContent: string,
  referenceDate: Date = new Date()
): number | null {
  if (!resumeContent || !resumeContent.trim()) return null;

  const refYear = referenceDate.getUTCFullYear();
  const refMonth = referenceDate.getUTCMonth() + 1;

  const lines = resumeContent.split(/\r?\n/);
  const workLines: string[] = [];
  let hasExplicitWorkSection = false;
  let currentSection: "unknown" | "work" | "other" = "unknown";

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const headerCandidate = normalizeSectionHeaderLine(trimmed);
    const isShortHeadingLike = headerCandidate.length <= 48 && !/\d{4}/.test(headerCandidate);

    if (isShortHeadingLike && WORK_SECTION_HEADER_RE.test(headerCandidate)) {
      hasExplicitWorkSection = true;
      currentSection = "work";
      continue;
    }

    if (isShortHeadingLike && NON_WORK_SECTION_HEADER_RE.test(headerCandidate)) {
      currentSection = "other";
      continue;
    }

    if (currentSection === "work") {
      workLines.push(trimmed);
    }
  }

  // If no explicit work-history header exists, scan non-education/non-standard lines ONLY for date ranges
  const candidateLines = hasExplicitWorkSection
    ? workLines
    : lines
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !NON_WORK_LINE_RE.test(l));

  const intervals: Array<{ start: number; end: number }> = [];

  for (const line of candidateLines) {
    // Even inside a flat/mixed snippet, skip lines that are clearly standards or degrees
    if (!hasExplicitWorkSection && NON_WORK_LINE_RE.test(line)) continue;

    const foldedLine = stripDiacritics(line);
    WORK_DATE_RANGE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = WORK_DATE_RANGE_RE.exec(foldedLine)) !== null) {
      const startMonthIdx = parseDateEndpoint(match[1], refYear, refMonth);
      let endMonthIdx = parseDateEndpoint(match[2], refYear, refMonth);
      if (startMonthIdx === null || endMonthIdx === null) continue;

      // Inclusive month count for Month-Year to Month-Year where end is Dec of year before next Jan
      // e.g. Jan 2020 - Dec 2021 => 24 months (2 years)
      const isEndExplicitMonth =
        /^[a-z]+\.?\s+\d{4}$/i.test(match[2].trim()) ||
        /^\d{1,2}\/\d{4}$/.test(match[2].trim()) ||
        /^\d{4}-\d{1,2}$/.test(match[2].trim());
      if (isEndExplicitMonth && endMonthIdx >= startMonthIdx) {
        // Only add +1 month when start != end to represent inclusive end-of-month,
        // except when exact anniversary month matches cleanly (e.g. Mar 2020 - Mar 2022 = 24m)
        const startMonthOfYear = startMonthIdx % 12;
        const endMonthOfYear = endMonthIdx % 12;
        if (endMonthOfYear === 11 && startMonthOfYear === 0) {
          endMonthIdx += 1;
        }
      }

      if (endMonthIdx < startMonthIdx) continue;
      const spanMonths = endMonthIdx - startMonthIdx;
      if (spanMonths === 0) {
        intervals.push({ start: startMonthIdx, end: startMonthIdx + 1 });
      } else if (spanMonths <= 45 * 12) {
        intervals.push({ start: startMonthIdx, end: endMonthIdx });
      }
    }
  }

  if (intervals.length === 0) return null;

  // Merge overlapping work intervals so concurrent jobs are never double-counted
  intervals.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const current = merged[merged.length - 1];
    const next = intervals[i];
    if (next.start <= current.end) {
      current.end = Math.max(current.end, next.end);
    } else {
      merged.push({ ...next });
    }
  }

  const totalMonths = merged.reduce((sum, interval) => sum + (interval.end - interval.start), 0);
  const years = Math.round((totalMonths / 12) * 10) / 10;
  return Math.min(35, Math.max(0.1, years));
}

export function extractSeniorityLevel(text: string): { level: number; label: string } {
  const folded = stripDiacritics(text || "").toLowerCase();

  // Check explicit junior/intern modifiers first if combined with generic role words
  // (e.g., "Engineering Intern" -> Intern (1), "Junior BI Analyst" -> Junior (2))
  for (const entry of EXPLICIT_JUNIOR_OR_INTERN_PATTERNS) {
    if (entry.regex.test(folded)) {
      return { level: entry.level, label: entry.label };
    }
  }

  for (const entry of SORTED_SENIORITY_PATTERNS) {
    if (entry.regex.test(folded)) {
      return { level: entry.level, label: entry.label };
    }
  }

  return { level: 3, label: "Mid/Professional" };
}

export function extractRequiredYearsFromJob(job: Partial<JobPosting>): number {
  if (typeof job.experienceYears === "number" && Number.isFinite(job.experienceYears)) {
    return Math.max(0, Math.min(25, job.experienceYears));
  }
  const text = `${job.title || ""} ${job.description || ""}`;
  const extracted = extractYearsOfExperience(text);
  if (extracted !== null) {
    return extracted;
  }
  const seniority = extractSeniorityLevel(job.title || "");
  if (seniority.level <= 2) return 1;
  if (seniority.level === 3) return 3;
  if (seniority.level === 4) return 5;
  if (seniority.level >= 5) return 7;
  return 3;
}

export interface ScoringOptions {
  candidateCitizenship?: string | null;
  secondaryCitizenship?: string | null;
  referenceDate?: Date;
}

export interface CandidateEligibilityResult {
  eligible: boolean;
  itarCleared: boolean;
  details?: string;
}

function normalizeCountryCode(code?: string | null): string | null {
  if (!code) return null;
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) return null;
  if (trimmed === "USA" || trimmed === "UNITED STATES") return "US";
  if (trimmed === "MEX" || trimmed === "MEXICO" || trimmed === "MÉXICO") return "MX";
  return trimmed;
}

/**
 * Evaluates Citizenship and ITAR eligibility for a Job Posting against a candidate's
 * primary + optional secondary Citizenship (plus optional resume text statements).
 */
export function evaluateCandidateJobEligibility(
  job: Pick<Partial<JobPosting>, "itarRestricted" | "requiresCitizenship">,
  options?: ScoringOptions,
  resumeContent?: string
): CandidateEligibilityResult {
  const citizenships = new Set<string>();
  const primary = normalizeCountryCode(options?.candidateCitizenship);
  const secondary = normalizeCountryCode(options?.secondaryCitizenship);
  if (primary) citizenships.add(primary);
  if (secondary) citizenships.add(secondary);

  const resumeLower = (resumeContent || "").toLowerCase();
  const resumeDeclaresUsPerson =
    resumeLower.includes("us citizen") ||
    resumeLower.includes("u.s. citizen") ||
    resumeLower.includes("permanent resident") ||
    resumeLower.includes("green card");

  if (job.itarRestricted) {
    const isUsPerson = citizenships.has("US") || resumeDeclaresUsPerson;
    if (!isUsPerson) {
      return {
        eligible: false,
        itarCleared: false,
        details: "Requires US Person / ITAR Clearance (US Citizen or Green Card)",
      };
    }
    return {
      eligible: true,
      itarCleared: true,
      details: "Candidate meets US Person / ITAR requirement",
    };
  }

  const requiredCitizenships = (job.requiresCitizenship ?? [])
    .map((c) => normalizeCountryCode(c))
    .filter((c): c is string => Boolean(c));

  if (requiredCitizenships.length > 0) {
    const meetsRequirement =
      citizenships.size === 0
        ? false
        : requiredCitizenships.some((req) => citizenships.has(req));
    if (!meetsRequirement) {
      return {
        eligible: false,
        itarCleared: false,
        details: `Requires citizenship: ${requiredCitizenships.join(" / ")}`,
      };
    }
    return {
      eligible: true,
      itarCleared: true,
      details: `Candidate meets citizenship requirement (${requiredCitizenships.join(" / ")})`,
    };
  }

  return {
    eligible: true,
    itarCleared: true,
  };
}

function matcherHasSkillOrAlias(matcher: SkillTextMatcher, skill: string): boolean {
  if (matcher.has(skill)) return true;
  const aliases = BILINGUAL_SKILL_ALIASES[skill];
  if (!aliases) return false;
  return aliases.some((alias) => matcher.has(alias));
}

function candidateHasSkill(
  skill: string,
  resumeMatcher: SkillTextMatcher,
  parsedSkillsSet: Set<string>,
  parsedSkillsMatcher: SkillTextMatcher
): boolean {
  const lower = skill.trim().toLowerCase();
  if (parsedSkillsSet.has(lower)) return true;
  if (matcherHasSkillOrAlias(parsedSkillsMatcher, skill)) return true;
  return matcherHasSkillOrAlias(resumeMatcher, skill);
}

/**
 * Computes the dynamic 4-axis Match Score and Score Breakdown purely from
 * `(Active Resume, Job Posting, Candidate Citizenship/ITAR)`.
 */
export function computeMultidimensionalMatchScore(
  profile: ResumeProfile,
  job: Partial<JobPosting>,
  options?: ScoringOptions
): MultidimensionalScoreBreakdown {
  const resumeContent =
    profile.content?.trim()
      ? profile.content
      : profile.structuredContent
        ? serializeStructuredResumeToMarkdown(profile.structuredContent)
        : "";
  const targetRole = profile.targetRole || "";
  const structuredSkills = Array.isArray(profile.structuredContent?.skills)
    ? profile.structuredContent.skills
    : [];
  const parsedSkillsList = Array.from(
    new Set([
      ...(Array.isArray(profile.parsedSkills) ? profile.parsedSkills : []),
      ...structuredSkills,
    ])
  );
  const parsedSkillsSet = new Set(parsedSkillsList.map((s) => s.trim().toLowerCase()));

  const jobTitle = job.title || "";
  const jobDesc = job.description || "";
  const jobFullText = `${jobTitle}\n${jobDesc}`;

  // Pre-fold diacritics once per document for fast catalog/keyword scanning
  const jobMatcher = createSkillMatcher(jobFullText);
  const resumeMatcher = createSkillMatcher(resumeContent);
  const parsedSkillsMatcher = createSkillMatcher(parsedSkillsList.join("\n"));

  // -------------------------------------------------------------------------
  // 1. TITLE & SENIORITY (25% weight)
  // -------------------------------------------------------------------------
  const jobSeniority = extractSeniorityLevel(jobTitle);
  const candidateSeniority = extractSeniorityLevel(
    `${targetRole} ${resumeContent.slice(0, 400)}`
  );

  const rawTitleWords = stripDiacritics(jobTitle)
    .toLowerCase()
    .split(/[\s,/()\-–—]+/)
    .map((w) => w.trim())
    .filter(
      (w) =>
        w.length > 0 &&
        !TITLE_STOP_WORDS.has(w) &&
        (w.length > 3 || SHORT_TITLE_TOKENS.has(w))
    );
  const titleWords = Array.from(new Set(rawTitleWords));

  const titleSearchMatcher = createSkillMatcher(
    `${targetRole}\n${resumeContent.slice(0, 1200)}`
  );
  const matchedTitleWords = titleWords.filter((w) => {
    if (titleSearchMatcher.has(w)) return true;
    const synonyms = BILINGUAL_TITLE_SYNONYMS[w];
    return synonyms ? synonyms.some((syn) => titleSearchMatcher.has(syn)) : false;
  });
  const wordOverlapRatio =
    titleWords.length > 0 ? matchedTitleWords.length / titleWords.length : 0.7;

  const seniorityDiff = Math.abs(jobSeniority.level - candidateSeniority.level);
  const seniorityPenalty =
    seniorityDiff === 0 ? 0 : seniorityDiff === 1 ? 10 : seniorityDiff === 2 ? 22 : 35;

  const titleScore = Math.round(
    Math.max(15, Math.min(100, wordOverlapRatio * 75 + 25 - seniorityPenalty))
  );
  const titleDetails = `${candidateSeniority.label} profile vs. ${jobSeniority.label} role (${Math.round(wordOverlapRatio * 100)}% title alignment)`;

  // -------------------------------------------------------------------------
  // 2. TECHNICAL SKILLS (35% weight) — boundary-safe across Data, Tech, & dormant sectors
  // -------------------------------------------------------------------------
  const requiredSkillMap = new Map<string, string>();
  const explicitJobSkills = [
    ...(job.requiredSkills ?? []),
    ...(job.keySkillsMatched ?? []),
    ...(job.keySkillsMissing ?? []),
  ];
  for (const rawSkill of explicitJobSkills) {
    const trimmed = rawSkill.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!requiredSkillMap.has(key)) {
      requiredSkillMap.set(key, trimmed);
    }
  }

  for (const catalogSkill of TECHNICAL_SKILLS_CATALOG) {
    if (matcherHasSkillOrAlias(jobMatcher, catalogSkill)) {
      const key = catalogSkill.toLowerCase();
      if (!requiredSkillMap.has(key)) {
        requiredSkillMap.set(key, catalogSkill);
      }
    }
  }

  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];
  for (const displaySkill of requiredSkillMap.values()) {
    if (candidateHasSkill(displaySkill, resumeMatcher, parsedSkillsSet, parsedSkillsMatcher)) {
      matchedSkills.push(displaySkill);
    } else {
      missingSkills.push(displaySkill);
    }
  }

  const coveredStandards: string[] = [];
  let requestedStandardsCount = 0;
  for (const std of DOMAIN_STANDARDS) {
    if (matcherHasSkillOrAlias(jobMatcher, std)) {
      requestedStandardsCount += 1;
      if (candidateHasSkill(std, resumeMatcher, parsedSkillsSet, parsedSkillsMatcher)) {
        coveredStandards.push(std.toUpperCase());
      }
    }
  }

  const totalSkills = matchedSkills.length + missingSkills.length;
  let skillsScore: number;
  if (totalSkills === 0) {
    skillsScore = requestedStandardsCount > 0
      ? Math.round((coveredStandards.length / requestedStandardsCount) * 100)
      : 70;
  } else {
    const baseRatio = (matchedSkills.length / totalSkills) * 100;
    const standardsBonus = Math.min(10, coveredStandards.length * 5);
    skillsScore = Math.round(Math.min(100, baseRatio + standardsBonus));
  }

  // -------------------------------------------------------------------------
  // 3. EXPERIENCE TIMELINE (25% weight) — work-history date ranges ONLY
  // -------------------------------------------------------------------------
  const requiredYears = extractRequiredYearsFromJob(job);
  const candidateYears = extractCandidateYearsOfExperience(
    resumeContent,
    options?.referenceDate
  );

  let expScore: number;
  let expDetails: string;
  if (candidateYears === null) {
    expScore = 70;
    expDetails = `Work history dates not detected vs. ${requiredYears}+ years requested`;
  } else if (candidateYears >= requiredYears) {
    expScore = 100;
    expDetails = `${candidateYears} yrs work history vs. ${requiredYears}+ yrs requested`;
  } else {
    const gap = requiredYears - candidateYears;
    expScore = Math.round(Math.max(25, 100 - gap * 20));
    expDetails = `${candidateYears} yrs work history vs. ${requiredYears}+ yrs requested`;
  }

  // -------------------------------------------------------------------------
  // 4. EDUCATION & CERTIFICATIONS (15% weight)
  // -------------------------------------------------------------------------
  const structuredCertifications = Array.isArray(profile.structuredContent?.certifications)
    ? profile.structuredContent.certifications
    : [];
  const structuredCertCorpus = structuredCertifications
    .map((c) => [c.name, c.issuer, c.credentialId].filter(Boolean).join(" "))
    .join("\n");
  const structuredCertMatcher = structuredCertCorpus
    ? createSkillMatcher(structuredCertCorpus)
    : null;

  const matchedCerts: string[] = [];
  const matchedCertKeys = new Set<string>();
  for (const cert of CERTIFICATIONS) {
    if (resumeMatcher.has(cert) || (structuredCertMatcher !== null && structuredCertMatcher.has(cert))) {
      const upper = cert.toUpperCase();
      if (!matchedCertKeys.has(upper)) {
        matchedCertKeys.add(upper);
        matchedCerts.push(upper);
      }
    }
  }

  // Credit structured Resume Profile certifications not already represented by a catalog match
  for (const entry of structuredCertifications) {
    const cleanName = entry.name?.trim();
    if (!cleanName) continue;
    const upperName = cleanName.toUpperCase();
    const alreadyCovered = matchedCerts.some(
      (existing) =>
        existing === upperName ||
        upperName.includes(existing) ||
        existing.includes(upperName)
    );
    if (!alreadyCovered) {
      matchedCertKeys.add(upperName);
      matchedCerts.push(upperName);
    }
  }

  let hasAlignedDegreeField = false;
  let hasAnyDegreeFieldInResume = false;
  for (const group of BILINGUAL_DEGREE_GROUPS) {
    const inResume = group.some((field) => resumeMatcher.has(field));
    if (inResume) {
      hasAnyDegreeFieldInResume = true;
      if (group.some((field) => jobMatcher.has(field))) {
        hasAlignedDegreeField = true;
      }
    }
  }
  if (!hasAnyDegreeFieldInResume) {
    for (const field of DEGREE_FIELDS) {
      if (resumeMatcher.has(field)) {
        hasAnyDegreeFieldInResume = true;
        if (jobMatcher.has(field)) {
          hasAlignedDegreeField = true;
        }
      }
    }
  }

  const hasDegreeLevel = DEGREE_LEVEL_PATTERNS.some((re) => re.test(resumeContent));

  let degreeBase = 50;
  let degreeLabel = "General academic background";
  if (hasAlignedDegreeField) {
    degreeBase = 80;
    degreeLabel = "Aligned degree field";
  } else if (hasAnyDegreeFieldInResume || hasDegreeLevel) {
    degreeBase = 65;
    degreeLabel = "Relevant degree listed";
  }

  const certBonus = Math.min(25, matchedCerts.length * 15);
  const eduScore = Math.min(100, degreeBase + certBonus);
  const eduDetails = `${degreeLabel}${matchedCerts.length > 0 ? ` + ${matchedCerts.join(", ")}` : ""}`;

  // -------------------------------------------------------------------------
  // CITIZENSHIP & ITAR ELIGIBILITY
  // -------------------------------------------------------------------------
  const eligibility = evaluateCandidateJobEligibility(job, options, resumeContent);
  const itarCleared = eligibility.itarCleared;
  const itarDetails = eligibility.details;

  // -------------------------------------------------------------------------
  // COMPOSITE WEIGHTED SCORE (25% / 35% / 25% / 15%)
  // -------------------------------------------------------------------------
  const weightedScore =
    titleScore * 0.25 +
    skillsScore * 0.35 +
    expScore * 0.25 +
    eduScore * 0.15;
  const eligibilityPenalty = !eligibility.eligible ? 20 : 0;
  const compositeScore = Math.round(weightedScore - eligibilityPenalty);

  return {
    overall: Math.max(0, Math.min(100, compositeScore)),
    titleSeniority: {
      score: titleScore,
      details: titleDetails,
    },
    technicalSkills: {
      score: skillsScore,
      matched: matchedSkills,
      missing: missingSkills,
      standardsCovered: coveredStandards,
    },
    experienceTimeline: {
      score: expScore,
      requiredYears,
      candidateYears,
      details: expDetails,
    },
    educationCertifications: {
      score: eduScore,
      matchedCredentials: matchedCerts,
      details: eduDetails,
    },
    itarCleared,
    itarDetails,
  };
}
