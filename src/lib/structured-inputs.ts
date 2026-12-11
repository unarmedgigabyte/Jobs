import { stripDiacritics } from "./skill-match";
import {
  createLanguageProficiencyFromGeneral,
  normalizeLanguageProficiencies,
  normalizeLanguageProficiencyLevel,
  updateLanguageProficiencyGeneral,
  type LanguageProficiencyEntry,
  type LanguageProficiencyLevel,
  type ResumeLanguageEntry,
} from "./structured-resume";

export const MONTH_OPTIONS = [
  { value: "Jan", label: "Jan", esLabel: "Ene", number: 1 },
  { value: "Feb", label: "Feb", esLabel: "Feb", number: 2 },
  { value: "Mar", label: "Mar", esLabel: "Mar", number: 3 },
  { value: "Apr", label: "Apr", esLabel: "Abr", number: 4 },
  { value: "May", label: "May", esLabel: "May", number: 5 },
  { value: "Jun", label: "Jun", esLabel: "Jun", number: 6 },
  { value: "Jul", label: "Jul", esLabel: "Jul", number: 7 },
  { value: "Aug", label: "Aug", esLabel: "Ago", number: 8 },
  { value: "Sep", label: "Sep", esLabel: "Sep", number: 9 },
  { value: "Oct", label: "Oct", esLabel: "Oct", number: 10 },
  { value: "Nov", label: "Nov", esLabel: "Nov", number: 11 },
  { value: "Dec", label: "Dec", esLabel: "Dic", number: 12 },
] as const;

export type MonthAbbreviation = (typeof MONTH_OPTIONS)[number]["value"];
export type MonthYearStatus = "none" | "present" | "expected";

export interface ParsedMonthYear {
  month: MonthAbbreviation | "";
  year: string;
  status: MonthYearStatus;
  rawFallback?: string;
}

const MONTH_TOKEN_MAP: Record<string, MonthAbbreviation> = {
  jan: "Jan",
  january: "Jan",
  ene: "Jan",
  enero: "Jan",
  feb: "Feb",
  february: "Feb",
  febrero: "Feb",
  mar: "Mar",
  march: "Mar",
  marzo: "Mar",
  apr: "Apr",
  april: "Apr",
  abr: "Apr",
  abril: "Apr",
  may: "May",
  mayo: "May",
  jun: "Jun",
  june: "Jun",
  junio: "Jun",
  jul: "Jul",
  july: "Jul",
  julio: "Jul",
  aug: "Aug",
  august: "Aug",
  ago: "Aug",
  agosto: "Aug",
  sep: "Sep",
  sept: "Sep",
  september: "Sep",
  septiembre: "Sep",
  oct: "Oct",
  october: "Oct",
  octubre: "Oct",
  nov: "Nov",
  november: "Nov",
  noviembre: "Nov",
  dec: "Dec",
  december: "Dec",
  dic: "Dec",
  diciembre: "Dec",
};

const MONTH_NUMBER_TO_ABBR: Record<number, MonthAbbreviation> = {
  1: "Jan",
  2: "Feb",
  3: "Mar",
  4: "Apr",
  5: "May",
  6: "Jun",
  7: "Jul",
  8: "Aug",
  9: "Sep",
  10: "Oct",
  11: "Nov",
  12: "Dec",
};

const PRESENT_STATUS_RE =
  /^(?:present|presente|current|now|actual|actualidad|hoy|ongoing)$/i;
const EXPECTED_PREFIX_RE =
  /^(?:expected|esperad[oa]|en\s+curso|in\s+progress)(?:[\s:,-]+(.*))?$/i;

function expandTwoDigitYear(twoDigits: string): string {
  const num = Number(twoDigits);
  return num >= 50 ? `19${twoDigits}` : `20${twoDigits}`;
}

function parseCoreMonthYear(input: string): { month: MonthAbbreviation | ""; year: string } | null {
  const cleaned = input.trim().replace(/[()]/g, "").trim();
  if (!cleaned) return { month: "", year: "" };

  // Year only: 19xx, 20xx, or '22 / ’22
  if (/^(?:19|20)\d{2}$/.test(cleaned)) {
    return { month: "", year: cleaned };
  }
  const shortYearOnlyMatch = cleaned.match(/^['’](\d{2})$/);
  if (shortYearOnlyMatch) {
    return { month: "", year: expandTwoDigitYear(shortYearOnlyMatch[1]) };
  }

  // DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY (or MM/DD/YYYY when second field > 12)
  const dmyMatch = cleaned.match(/^(\d{1,2})[./-](\d{1,2})[./-]((?:19|20)\d{2})$/);
  if (dmyMatch) {
    const first = Number(dmyMatch[1]);
    const second = Number(dmyMatch[2]);
    const monthNum = second >= 1 && second <= 12 ? second : first >= 1 && first <= 12 ? first : 0;
    const month = MONTH_NUMBER_TO_ABBR[monthNum];
    if (month) return { month, year: dmyMatch[3] };
  }

  // ISO YYYY-MM-DD
  const ymdMatch = cleaned.match(/^((?:19|20)\d{2})[./-](0?[1-9]|1[0-2])[./-](?:0?[1-9]|[12]\d|3[01])$/);
  if (ymdMatch) {
    const month = MONTH_NUMBER_TO_ABBR[Number(ymdMatch[2])];
    if (month) return { month, year: ymdMatch[1] };
  }

  // Numeric MM/YYYY, MM.YYYY, MM-YYYY, or MM/'YY
  const slashMatch = cleaned.match(/^(0?[1-9]|1[0-2])[./-]((?:19|20)\d{2}|['’]\d{2})$/);
  if (slashMatch) {
    const month = MONTH_NUMBER_TO_ABBR[Number(slashMatch[1])];
    const year = /^['’]/.test(slashMatch[2])
      ? expandTwoDigitYear(slashMatch[2].slice(1))
      : slashMatch[2];
    if (month) return { month, year };
  }

  // ISO YYYY-MM, YYYY/MM, or YYYY.MM
  const isoMatch = cleaned.match(/^((?:19|20)\d{2})[./-](0?[1-9]|1[0-2])$/);
  if (isoMatch) {
    const month = MONTH_NUMBER_TO_ABBR[Number(isoMatch[2])];
    if (month) return { month, year: isoMatch[1] };
  }

  // Month name + Year (English or Spanish, optional period/comma, 4-digit or 'YY)
  const folded = stripDiacritics(cleaned).toLowerCase();
  const wordYearMatch = folded.match(/^([a-z]+)\.?(?:\s*,\s*|\s+de\s+|\s*)((?:19|20)\d{2}|['’]\d{2})$/);
  if (wordYearMatch) {
    const month = MONTH_TOKEN_MAP[wordYearMatch[1]];
    const year = /^['’]/.test(wordYearMatch[2])
      ? expandTwoDigitYear(wordYearMatch[2].slice(1))
      : wordYearMatch[2];
    if (month) return { month, year };
  }

  // Year + Month name
  const yearWordMatch = folded.match(/^((?:19|20)\d{2})(?:\s*,\s*|\s+)([a-z]+)\.?$/);
  if (yearWordMatch) {
    const month = MONTH_TOKEN_MAP[yearWordMatch[2]];
    if (month) return { month, year: yearWordMatch[1] };
  }

  return null;
}

export function parseMonthYearString(raw: string | null | undefined): ParsedMonthYear {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { month: "", year: "", status: "none" };
  }

  const folded = stripDiacritics(trimmed);

  if (PRESENT_STATUS_RE.test(folded)) {
    return { month: "", year: "", status: "present" };
  }

  const expectedMatch = folded.match(EXPECTED_PREFIX_RE);
  if (expectedMatch) {
    const remainder = (expectedMatch[1] ?? "").trim();
    if (!remainder) {
      return { month: "", year: "", status: "expected" };
    }
    const core = parseCoreMonthYear(remainder);
    if (core) {
      return { month: core.month, year: core.year, status: "expected" };
    }
    return { month: "", year: "", status: "expected", rawFallback: trimmed };
  }

  const core = parseCoreMonthYear(trimmed);
  if (core) {
    return { month: core.month, year: core.year, status: "none" };
  }

  return {
    month: "",
    year: "",
    status: "none",
    rawFallback: trimmed,
  };
}

export function formatMonthYearValue(parts: ParsedMonthYear): string {
  if (parts.status === "present") {
    return "Present";
  }

  const year = parts.year.trim();
  const month = parts.month;

  if (parts.status === "expected") {
    if (month && year) return `Expected ${month} ${year}`;
    if (year) return `Expected ${year}`;
    return "Expected";
  }

  if (month && year) return `${month} ${year}`;
  if (year) return year;
  if (parts.rawFallback) return parts.rawFallback;
  return "";
}

export function applyMonthYearUpdate(
  currentRaw: string | null | undefined,
  patch: Partial<Pick<ParsedMonthYear, "month" | "year" | "status">>
): string {
  const parsed = parseMonthYearString(currentRaw);
  const nextStatus = patch.status ?? parsed.status;
  const nextMonth = patch.month !== undefined ? patch.month : parsed.month;
  const nextYear = patch.year !== undefined ? patch.year : parsed.year;

  const isClearingFallback =
    patch.month !== undefined || patch.year !== undefined || patch.status !== undefined;

  return formatMonthYearValue({
    month: nextMonth,
    year: nextYear,
    status: nextStatus,
    ...(isClearingFallback ? {} : parsed.rawFallback ? { rawFallback: parsed.rawFallback } : {}),
  });
}

export interface PresentToggleState {
  current: boolean;
  endDate: string;
  previousEndDate: string;
}

/**
 * Transitions a work experience entry's `Present` toggle while remembering
 * its previous non-Present end date so unchecking `Present` restores that exact value.
 */
export function togglePresentEndDateState(
  state: { current: boolean; endDate: string },
  rememberedEndDate: string | undefined,
  nextPresent: boolean
): PresentToggleState {
  const isPresentText = (val: string) =>
    PRESENT_STATUS_RE.test(stripDiacritics(val.trim()));

  const trimmedCurrent = state.endDate.trim();
  const trimmedRemembered = (rememberedEndDate ?? "").trim();

  if (nextPresent) {
    const saved =
      trimmedCurrent && !isPresentText(trimmedCurrent)
        ? trimmedCurrent
        : trimmedRemembered && !isPresentText(trimmedRemembered)
          ? trimmedRemembered
          : "";
    return {
      current: true,
      endDate: "Present",
      previousEndDate: saved,
    };
  }

  const restored =
    trimmedRemembered && !isPresentText(trimmedRemembered)
      ? trimmedRemembered
      : trimmedCurrent && !isPresentText(trimmedCurrent)
        ? trimmedCurrent
        : "";

  return {
    current: false,
    endDate: restored,
    previousEndDate: restored,
  };
}

export function getSelectableYears(
  currentYear: number = new Date().getFullYear(),
  parsedYear?: number | string
): number[] {
  const maxYear = currentYear + 10;
  const minYear = 1960;
  const years: number[] = [];
  for (let y = maxYear; y >= minYear; y--) {
    years.push(y);
  }
  const numericParsed =
    typeof parsedYear === "string" ? Number.parseInt(parsedYear, 10) : parsedYear;
  if (
    typeof numericParsed === "number" &&
    Number.isFinite(numericParsed) &&
    numericParsed >= 1900 &&
    numericParsed <= 2100 &&
    !years.includes(numericParsed)
  ) {
    years.push(numericParsed);
    years.sort((a, b) => b - a);
  }
  return years;
}

export interface BilingualCatalogOption {
  value: string;
  subtitle?: string;
  aliases: readonly string[];
}

export const DEGREE_OPTIONS: readonly BilingualCatalogOption[] = [
  {
    value: "Bachelor of Science (B.S.)",
    subtitle: "Licenciatura / Ingeniería en Ciencias",
    aliases: ["bs", "b.s.", "bsc", "b.sc.", "bachelor", "bachelors", "licenciatura en ciencias"],
  },
  {
    value: "Bachelor of Engineering (B.Eng.)",
    subtitle: "Ingeniería",
    aliases: ["beng", "b.eng.", "be", "bachelor of engineering", "ingenieria", "ingeniero"],
  },
  {
    value: "Bachelor of Arts (B.A.)",
    subtitle: "Licenciatura en Artes / Humanidades",
    aliases: ["ba", "b.a.", "bachelor of arts", "licenciatura"],
  },
  {
    value: "Bachelor of Business Administration (B.B.A.)",
    subtitle: "Licenciatura en Administración",
    aliases: ["bba", "b.b.a.", "administracion", "business"],
  },
  {
    value: "Ingeniería",
    subtitle: "B.Eng. / B.S. Engineering",
    aliases: ["ing", "ing.", "ingeniero", "ingeniera", "bachelor of engineering", "engineering"],
  },
  {
    value: "Licenciatura",
    subtitle: "Bachelor's Degree (B.S. / B.A.)",
    aliases: ["lic", "lic.", "licenciado", "licenciada", "bachelor", "grado"],
  },
  {
    value: "Master of Science (M.S.)",
    subtitle: "Maestría en Ciencias",
    aliases: ["ms", "m.s.", "msc", "m.sc.", "master", "masters", "maestria en ciencias"],
  },
  {
    value: "Master of Engineering (M.Eng.)",
    subtitle: "Maestría en Ingeniería",
    aliases: ["meng", "m.eng.", "master of engineering", "maestria en ingenieria"],
  },
  {
    value: "Master of Business Administration (MBA)",
    subtitle: "Maestría en Administración de Negocios",
    aliases: ["mba", "m.b.a.", "maestria en administracion"],
  },
  {
    value: "Master of Arts (M.A.)",
    subtitle: "Maestría en Artes",
    aliases: ["ma", "m.a.", "master of arts", "maestria"],
  },
  {
    value: "Maestría",
    subtitle: "Master's Degree (M.S. / M.A.)",
    aliases: ["maestro", "maestra", "master", "posgrado", "postgrado", "msc"],
  },
  {
    value: "Doctor of Philosophy (Ph.D.)",
    subtitle: "Doctorado",
    aliases: ["phd", "ph.d.", "doctorate", "doctorado", "dphil"],
  },
  {
    value: "Doctorado",
    subtitle: "Doctorate / Ph.D.",
    aliases: ["doctor", "doctora", "phd", "doctorate"],
  },
  {
    value: "Associate Degree",
    subtitle: "Técnico Superior Universitario (TSU)",
    aliases: ["aa", "as", "aas", "associate", "tsu", "tecnico superior"],
  },
  {
    value: "Técnico Superior Universitario (TSU)",
    subtitle: "Associate / Technical Degree",
    aliases: ["tsu", "tecnico", "associate", "carrera tecnica"],
  },
  {
    value: "Especialidad",
    subtitle: "Graduate Specialization / Postgraduate",
    aliases: ["especializacion", "specialization", "postgraduate", "posgrado"],
  },
  {
    value: "Diplomado",
    subtitle: "Diploma / Executive Certificate",
    aliases: ["diploma", "certificate", "certificado"],
  },
  {
    value: "Bootcamp / Professional Certificate",
    subtitle: "Certificación Profesional / Bootcamp",
    aliases: ["bootcamp", "certificate", "certificado profesional", "programa intensivo"],
  },
  {
    value: "High School Diploma",
    subtitle: "Bachillerato / Preparatoria",
    aliases: ["high school", "bachillerato", "preparatoria", "prepa", "ged"],
  },
];

export const FIELD_OF_STUDY_OPTIONS: readonly BilingualCatalogOption[] = [
  {
    value: "Computer Science",
    subtitle: "Ciencias de la Computación",
    aliases: ["cs", "ciencias de la computacion", "computacion", "informatica", "sistemas"],
  },
  {
    value: "Ciencias de la Computación",
    subtitle: "Computer Science",
    aliases: ["computacion", "computer science", "cs", "informatica"],
  },
  {
    value: "Data Science",
    subtitle: "Ciencia de Datos",
    aliases: ["ds", "ciencia de datos", "datos", "analytics", "analitica de datos"],
  },
  {
    value: "Ciencia de Datos",
    subtitle: "Data Science",
    aliases: ["data science", "datos", "analitica", "ciencia de datos"],
  },
  {
    value: "Data Analytics & Business Intelligence",
    subtitle: "Analítica de Datos e Inteligencia de Negocios",
    aliases: ["analytics", "bi", "business intelligence", "analitica de datos", "inteligencia de negocios"],
  },
  {
    value: "Software Engineering",
    subtitle: "Ingeniería de Software",
    aliases: ["swe", "ingenieria de software", "ingenieria en software", "desarrollo de software"],
  },
  {
    value: "Ingeniería en Sistemas Computacionales",
    subtitle: "Computer Systems Engineering",
    aliases: ["isc", "sistemas", "sistemas computacionales", "computer systems", "computer engineering"],
  },
  {
    value: "Computer Engineering",
    subtitle: "Ingeniería en Computación",
    aliases: ["ce", "ingenieria en computacion", "computacion", "hardware"],
  },
  {
    value: "Information Technology",
    subtitle: "Tecnologías de la Información (TI)",
    aliases: ["it", "ti", "tecnologias de la informacion", "information systems", "sistemas de informacion"],
  },
  {
    value: "Artificial Intelligence & Machine Learning",
    subtitle: "Inteligencia Artificial y Aprendizaje Automático",
    aliases: ["ai", "ml", "ia", "inteligencia artificial", "machine learning", "aprendizaje automatico"],
  },
  {
    value: "Mathematics",
    subtitle: "Matemáticas",
    aliases: ["math", "matematicas", "applied math"],
  },
  {
    value: "Applied Mathematics",
    subtitle: "Matemáticas Aplicadas",
    aliases: ["matematicas aplicadas", "applied math", "matematicas"],
  },
  {
    value: "Statistics",
    subtitle: "Estadística",
    aliases: ["stats", "estadistica", "probabilidad", "probability"],
  },
  {
    value: "Actuarial Science",
    subtitle: "Actuaría",
    aliases: ["actuaria", "actuary", "actuarial", "riesgos"],
  },
  {
    value: "Industrial Engineering",
    subtitle: "Ingeniería Industrial",
    aliases: ["ingenieria industrial", "industrial", "operations research", "investigacion de operaciones"],
  },
  {
    value: "Electrical Engineering",
    subtitle: "Ingeniería Eléctrica",
    aliases: ["ee", "ingenieria electrica", "electrica"],
  },
  {
    value: "Electronics Engineering",
    subtitle: "Ingeniería Electrónica",
    aliases: ["ingenieria electronica", "electronica", "embedded", "sistemas embebidos"],
  },
  {
    value: "Mechatronics Engineering",
    subtitle: "Ingeniería Mecatrónica",
    aliases: ["mecatronica", "ingenieria mecatronica", "robotics", "robotica"],
  },
  {
    value: "Mechanical Engineering",
    subtitle: "Ingeniería Mecánica",
    aliases: ["me", "ingenieria mecanica", "mecanica"],
  },
  {
    value: "Aerospace Engineering",
    subtitle: "Ingeniería Aeroespacial / Aeronáutica",
    aliases: ["aeroespacial", "aeronautica", "aeronautical", "ingenieria aeroespacial"],
  },
  {
    value: "Economics",
    subtitle: "Economía",
    aliases: ["econ", "economia", "econometria", "econometrics"],
  },
  {
    value: "Finance",
    subtitle: "Finanzas",
    aliases: ["finanzas", "financial engineering", "ingenieria financiera", "banca"],
  },
  {
    value: "Business Administration",
    subtitle: "Administración de Empresas",
    aliases: ["administracion", "administracion de empresas", "negocios", "management"],
  },
  {
    value: "Accounting",
    subtitle: "Contaduría Pública",
    aliases: ["contaduria", "contabilidad", "cpa", "auditoria"],
  },
  {
    value: "Marketing",
    subtitle: "Mercadotecnia",
    aliases: ["mercadotecnia", "digital marketing", "growth", "publicidad"],
  },
  {
    value: "Physics",
    subtitle: "Física",
    aliases: ["fisica", "ingenieria fisica", "engineering physics"],
  },
  {
    value: "Biomedical Engineering",
    subtitle: "Ingeniería Biomédica",
    aliases: ["biomedica", "ingenieria biomedica", "biotecnologia"],
  },
  {
    value: "Chemical Engineering",
    subtitle: "Ingeniería Química",
    aliases: ["quimica", "ingenieria quimica", "chemistry"],
  },
  {
    value: "Civil Engineering",
    subtitle: "Ingeniería Civil",
    aliases: ["civil", "ingenieria civil", "arquitectura"],
  },
  {
    value: "UX / UI & Digital Product Design",
    subtitle: "Diseño Digital / UX / UI",
    aliases: ["ux", "ui", "diseno", "diseno grafico", "diseno industrial", "product design"],
  },
  {
    value: "Psychology",
    subtitle: "Psicología",
    aliases: ["psicologia", "organizational psychology", "psicologia organizacional"],
  },
  {
    value: "Law",
    subtitle: "Derecho",
    aliases: ["derecho", "abogacia", "legal"],
  },
];

export const COMMON_LANGUAGE_OPTIONS: readonly BilingualCatalogOption[] = [
  { value: "Spanish", subtitle: "Español", aliases: ["espanol", "castellano", "es"] },
  { value: "English", subtitle: "Inglés", aliases: ["ingles", "en"] },
  { value: "French", subtitle: "Francés", aliases: ["frances", "francais", "fr"] },
  { value: "German", subtitle: "Alemán", aliases: ["aleman", "deutsch", "de"] },
  { value: "Portuguese", subtitle: "Portugués", aliases: ["portugues", "pt"] },
  { value: "Italian", subtitle: "Italiano", aliases: ["italiano", "it"] },
  { value: "Mandarin Chinese", subtitle: "Chino Mandarín", aliases: ["chino", "mandarin", "chinese", "zh"] },
  { value: "Japanese", subtitle: "Japonés", aliases: ["japones", "nihongo", "ja"] },
  { value: "Korean", subtitle: "Coreano", aliases: ["coreano", "hangul", "ko"] },
  { value: "Dutch", subtitle: "Neerlandés / Holandés", aliases: ["holandes", "neerlandes", "nl"] },
  { value: "Russian", subtitle: "Ruso", aliases: ["ruso", "ru"] },
  { value: "Arabic", subtitle: "Árabe", aliases: ["arabe", "ar"] },
  { value: "Hindi", subtitle: "Hindi", aliases: ["hi"] },
];

export const TARGET_ROLE_OPTIONS: readonly BilingualCatalogOption[] = [
  // Data & Analytics
  { value: "Data Analyst", subtitle: "Analista de Datos", aliases: ["analista de datos", "data analytics", "da"] },
  { value: "Senior Data Analyst", subtitle: "Analista de Datos Senior", aliases: ["sr data analyst", "analista de datos senior"] },
  { value: "Business Intelligence Analyst", subtitle: "Analista de Inteligencia de Negocios", aliases: ["bi analyst", "analista bi", "inteligencia de negocios"] },
  { value: "Analytics Engineer", subtitle: "Ingeniero de Analítica", aliases: ["ingeniero de analitica", "dbt engineer"] },
  { value: "Data Engineer", subtitle: "Ingeniero de Datos", aliases: ["ingeniero de datos", "etl engineer", "de"] },
  { value: "Senior Data Engineer", subtitle: "Ingeniero de Datos Senior", aliases: ["sr data engineer", "ingeniero de datos senior"] },
  { value: "Data Scientist", subtitle: "Científico de Datos", aliases: ["cientifico de datos", "ds"] },
  { value: "Senior Data Scientist", subtitle: "Científico de Datos Senior", aliases: ["sr data scientist", "cientifico de datos senior"] },
  { value: "Machine Learning Engineer", subtitle: "Ingeniero de Machine Learning", aliases: ["ml engineer", "mle", "ingeniero ml", "aprendizaje automatico"] },
  { value: "AI Engineer", subtitle: "Ingeniero de Inteligencia Artificial", aliases: ["ingeniero ia", "llm engineer", "genai engineer"] },
  { value: "Research Scientist", subtitle: "Científico de Investigación", aliases: ["cientifico de investigacion", "ai researcher"] },
  { value: "Quantitative Analyst", subtitle: "Analista Cuantitativo", aliases: ["quant", "analista cuantitativo"] },
  { value: "Product Analyst", subtitle: "Analista de Producto", aliases: ["analista de producto"] },
  { value: "Marketing Analyst", subtitle: "Analista de Marketing", aliases: ["analista de marketing", "growth analyst"] },
  { value: "Financial Analyst", subtitle: "Analista Financiero", aliases: ["analista financiero", "fp&a"] },
  { value: "Operations Analyst", subtitle: "Analista de Operaciones", aliases: ["analista de operaciones", "ops analyst"] },

  // Software & Engineering
  { value: "Software Engineer", subtitle: "Ingeniero de Software", aliases: ["swe", "desarrollador de software", "programador", "ingeniero de software"] },
  { value: "Senior Software Engineer", subtitle: "Ingeniero de Software Senior", aliases: ["sr software engineer", "senior swe", "desarrollador senior"] },
  { value: "Staff Software Engineer", subtitle: "Ingeniero de Software Staff", aliases: ["staff swe", "ingeniero staff"] },
  { value: "Principal Software Engineer", subtitle: "Ingeniero de Software Principal", aliases: ["principal swe", "arquitecto principal"] },
  { value: "Frontend Engineer", subtitle: "Ingeniero Frontend", aliases: ["frontend developer", "desarrollador frontend", "react developer"] },
  { value: "Backend Engineer", subtitle: "Ingeniero Backend", aliases: ["backend developer", "desarrollador backend"] },
  { value: "Full Stack Engineer", subtitle: "Ingeniero Full Stack", aliases: ["full stack developer", "fullstack", "desarrollador full stack"] },
  { value: "Mobile Engineer", subtitle: "Ingeniero Mobile", aliases: ["mobile developer", "desarrollador movil"] },
  { value: "iOS Engineer", subtitle: "Ingeniero iOS", aliases: ["ios developer", "swift developer"] },
  { value: "Android Engineer", subtitle: "Ingeniero Android", aliases: ["android developer", "kotlin developer"] },
  { value: "DevOps Engineer", subtitle: "Ingeniero DevOps", aliases: ["devops", "ingeniero devops"] },
  { value: "Site Reliability Engineer", subtitle: "Ingeniero de Confiabilidad (SRE)", aliases: ["sre", "reliability engineer"] },
  { value: "Platform Engineer", subtitle: "Ingeniero de Plataforma", aliases: ["platform", "ingeniero de plataforma"] },
  { value: "Cloud Architect", subtitle: "Arquitecto Cloud", aliases: ["arquitecto en la nube", "aws architect"] },
  { value: "Solutions Architect", subtitle: "Arquitecto de Soluciones", aliases: ["arquitecto de soluciones", "sa"] },
  { value: "Security Engineer", subtitle: "Ingeniero de Seguridad", aliases: ["cybersecurity engineer", "infosec", "ciberseguridad"] },
  { value: "QA Engineer", subtitle: "Ingeniero de Calidad (QA)", aliases: ["quality assurance", "tester", "qa"] },
  { value: "SDET", subtitle: "Ingeniero de Automatización de Pruebas", aliases: ["test automation engineer", "qa automation"] },
  { value: "Embedded Software Engineer", subtitle: "Ingeniero de Software Embebido", aliases: ["embedded engineer", "sistemas embebidos"] },
  { value: "Firmware Engineer", subtitle: "Ingeniero de Firmware", aliases: ["firmware"] },

  // Product, Design & Leadership
  { value: "Product Manager", subtitle: "Gerente de Producto", aliases: ["pm", "gerente de producto"] },
  { value: "Senior Product Manager", subtitle: "Gerente de Producto Senior", aliases: ["sr pm", "senior pm"] },
  { value: "Technical Product Manager", subtitle: "Gerente de Producto Técnico", aliases: ["tpm", "product manager tecnico"] },
  { value: "Product Owner", subtitle: "Product Owner", aliases: ["po", "dueno de producto"] },
  { value: "Program Manager", subtitle: "Gerente de Programa", aliases: ["gerente de programa"] },
  { value: "Technical Program Manager", subtitle: "Gerente Técnico de Programas", aliases: ["tpm"] },
  { value: "Engineering Manager", subtitle: "Gerente de Ingeniería", aliases: ["em", "gerente de ingenieria"] },
  { value: "VP of Engineering", subtitle: "VP de Ingeniería", aliases: ["vp engineering", "director de ingenieria"] },
  { value: "UX Designer", subtitle: "Diseñador UX", aliases: ["disenador ux", "user experience"] },
  { value: "UI/UX Designer", subtitle: "Diseñador UI/UX", aliases: ["disenador ui ux"] },
  { value: "Product Designer", subtitle: "Diseñador de Producto", aliases: ["disenador de producto"] },
  { value: "UX Researcher", subtitle: "Investigador UX", aliases: ["investigador ux"] },

  // Engineering, Hardware & Operations
  { value: "Aerospace Engineer", subtitle: "Ingeniero Aeroespacial", aliases: ["ingeniero aeroespacial", "avionics"] },
  { value: "Mechanical Engineer", subtitle: "Ingeniero Mecánico", aliases: ["ingeniero mecanico"] },
  { value: "Electrical Engineer", subtitle: "Ingeniero Eléctrico", aliases: ["ingeniero electrico"] },
  { value: "Systems Engineer", subtitle: "Ingeniero de Sistemas", aliases: ["ingeniero de sistemas"] },
  { value: "Controls Engineer", subtitle: "Ingeniero de Control", aliases: ["ingeniero de control", "automation"] },
  { value: "Robotics Engineer", subtitle: "Ingeniero en Robótica", aliases: ["ingeniero robotica"] },
  { value: "Mechatronics Engineer", subtitle: "Ingeniero Mecatrónico", aliases: ["ingeniero mecatronico"] },
  { value: "Industrial Engineer", subtitle: "Ingeniero Industrial", aliases: ["ingeniero industrial"] },
  { value: "Supply Chain Analyst", subtitle: "Analista de Cadena de Suministro", aliases: ["cadena de suministro", "logistics analyst"] },

  // Business & Go-to-Market
  { value: "Business Analyst", subtitle: "Analista de Negocios", aliases: ["ba", "analista de negocios"] },
  { value: "Project Manager", subtitle: "Gerente de Proyectos", aliases: ["gerente de proyectos", "pmo"] },
  { value: "Scrum Master", subtitle: "Scrum Master", aliases: ["agile coach", "scrum"] },
  { value: "Operations Manager", subtitle: "Gerente de Operaciones", aliases: ["gerente de operaciones"] },
  { value: "Sales Engineer", subtitle: "Ingeniero de Ventas", aliases: ["solutions engineer", "presales"] },
  { value: "Customer Success Manager", subtitle: "Gerente de Éxito del Cliente", aliases: ["csm", "customer success"] },
];

function normalizeSearchToken(value: string): string {
  return stripDiacritics(value).toLowerCase().replace(/\s+/g, " ").trim();
}

export function searchBilingualOptions(
  options: readonly BilingualCatalogOption[],
  query: string,
  limit = 16
): BilingualCatalogOption[] {
  const normQuery = normalizeSearchToken(query);
  if (!normQuery) {
    return options.slice(0, limit);
  }

  const tokens = normQuery.split(" ").filter(Boolean);
  const scored: Array<{ option: BilingualCatalogOption; score: number }> = [];

  for (const option of options) {
    const normValue = normalizeSearchToken(option.value);
    const normSubtitle = option.subtitle ? normalizeSearchToken(option.subtitle) : "";
    const normAliases = option.aliases.map(normalizeSearchToken);
    const searchable = [normValue, normSubtitle, ...normAliases].filter(Boolean);

    const allTokensMatch = tokens.every((tok) =>
      searchable.some((field) => field.includes(tok))
    );
    if (!allTokensMatch) continue;

    let score = 10;
    if (normValue === normQuery) score = 100;
    else if (normAliases.includes(normQuery) || normSubtitle === normQuery) score = 90;
    else if (normValue.startsWith(normQuery)) score = 75;
    else if (normSubtitle.startsWith(normQuery) || normAliases.some((a) => a.startsWith(normQuery))) {
      score = 60;
    } else if (normValue.includes(normQuery)) {
      score = 40;
    }

    scored.push({ option, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((item) => item.option);
}

export function shouldOfferCustomOption(
  options: readonly BilingualCatalogOption[],
  query: string
): boolean {
  const normQuery = normalizeSearchToken(query);
  if (!normQuery) return false;
  return !options.some((opt) => normalizeSearchToken(opt.value) === normQuery);
}

export type LanguageProficiencySubSkill = "reading" | "speaking" | "writing";

export const CEFR_LEVEL_OPTIONS: ReadonlyArray<{
  value: LanguageProficiencyLevel;
  label: string;
  shortLabel: string;
}> = [
  { value: "A1", label: "A1 · Beginner", shortLabel: "A1" },
  { value: "A2", label: "A2 · Elementary", shortLabel: "A2" },
  { value: "B1", label: "B1 · Intermediate", shortLabel: "B1" },
  { value: "B2", label: "B2 · Upper-Intermediate", shortLabel: "B2" },
  { value: "C1", label: "C1 · Advanced", shortLabel: "C1" },
  { value: "C2", label: "C2 · Mastery", shortLabel: "C2" },
  { value: "Native", label: "Native / Bilingual", shortLabel: "Native" },
];

export function addLanguageProficiencyRow(
  entries: readonly LanguageProficiencyEntry[],
  language: string,
  general: LanguageProficiencyLevel = "B2"
): LanguageProficiencyEntry[] {
  const cleanName = language.trim();
  if (!cleanName) return [...entries];

  const targetKey = normalizeSearchToken(cleanName);
  if (entries.some((entry) => normalizeSearchToken(entry.language) === targetKey)) {
    return [...entries];
  }

  const baseId = `lang-${targetKey.replace(/[^a-z0-9]+/g, "-") || entries.length + 1}`;
  let uniqueId = baseId;
  let suffix = 2;
  while (entries.some((entry) => entry.id === uniqueId)) {
    uniqueId = `${baseId}-${suffix}`;
    suffix += 1;
  }

  return [
    ...entries,
    createLanguageProficiencyFromGeneral(cleanName, general, uniqueId),
  ];
}

export function updateLanguageProficiencyRowGeneral(
  entries: readonly LanguageProficiencyEntry[],
  id: string,
  nextGeneral: LanguageProficiencyLevel
): LanguageProficiencyEntry[] {
  return entries.map((entry) =>
    entry.id === id ? updateLanguageProficiencyGeneral(entry, nextGeneral) : entry
  );
}

export function updateLanguageProficiencyRowSkill(
  entries: readonly LanguageProficiencyEntry[],
  id: string,
  skill: LanguageProficiencySubSkill,
  nextLevel: LanguageProficiencyLevel
): LanguageProficiencyEntry[] {
  return entries.map((entry) =>
    entry.id === id
      ? {
          ...entry,
          [skill]: normalizeLanguageProficiencyLevel(nextLevel, entry[skill]),
        }
      : entry
  );
}

export function removeLanguageProficiencyRow(
  entries: readonly LanguageProficiencyEntry[],
  id: string
): LanguageProficiencyEntry[] {
  return entries.filter((entry) => entry.id !== id);
}

export function hasCustomLanguageSkillOverrides(entry: LanguageProficiencyEntry): boolean {
  return (
    entry.reading !== entry.general ||
    entry.speaking !== entry.general ||
    entry.writing !== entry.general
  );
}

/**
 * Merges newly parsed CV Language Proficiency entries into a candidate's existing list.
 * Existing languages (matched case- and diacritic-insensitively) are preserved verbatim
 * so user-customized Reading/Speaking/Writing sub-skills are never overwritten.
 */
export function mergeParsedLanguageProficiencies(
  existing: readonly LanguageProficiencyEntry[],
  parsed: unknown
): LanguageProficiencyEntry[] {
  const incoming = normalizeLanguageProficiencies(parsed);
  if (incoming.length === 0) return [...existing];

  const merged: LanguageProficiencyEntry[] = [...existing];
  const seenKeys = new Set(
    merged.map((entry) => normalizeSearchToken(entry.language)).filter(Boolean)
  );
  const usedIds = new Set(merged.map((entry) => entry.id));

  for (const entry of incoming) {
    const cleanName = entry.language.trim();
    if (!cleanName) continue;
    const key = normalizeSearchToken(cleanName);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);

    const baseId = `lang-${key.replace(/[^a-z0-9]+/g, "-") || merged.length + 1}`;
    let uniqueId = baseId;
    let suffix = 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(uniqueId);

    merged.push({
      ...entry,
      id: uniqueId,
      language: cleanName,
    });
  }

  return merged;
}

const MARKDOWN_LANGUAGES_HEADING_RE = /^##\s+(?:languages?|idiomas?)\s*$/im;

export function shouldShowProjectedLanguagesFooter(
  markdown: string,
  projectedLanguages: readonly ResumeLanguageEntry[] | undefined
): boolean {
  if (!projectedLanguages || projectedLanguages.length === 0) return false;
  return !MARKDOWN_LANGUAGES_HEADING_RE.test(markdown);
}
