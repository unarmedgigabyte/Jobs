import sectorsData from "../../config/sectors.json";
import { hasSkillToken, stripDiacritics } from "./skill-match";

export interface HubDefinition {
  id: string;
  name: string;
  countryCode: string;
  keywords: string[];
  aliases?: string[];
}

/** Backward-compatible alias for HubDefinition (prefer HubDefinition per GLOSSARY.md). */
export type ClusterDefinition = HubDefinition;

interface RawSectorConfig {
  id: string;
  name: string;
  enabled: boolean;
  description: string;
  defaultCountry: string;
  hubIds: string[];
  defaultKeywords: string[];
}

export interface SectorDefinition {
  id: string;
  name: string;
  enabled: boolean;
  description: string;
  defaultCountry: string;
  hubIds: string[];
  hubs: HubDefinition[];
  /** Legacy alias for hubs. */
  clusters: HubDefinition[];
  defaultKeywords: string[];
}

export interface SectorConfigRoot {
  hubs: HubDefinition[];
  sectors: RawSectorConfig[];
}

export type CanonicalMexicoHubId =
  | "remote_mx_latam"
  | "cdmx"
  | "monterrey"
  | "guadalajara"
  | "queretaro"
  | "other_mx";

export type CanonicalSectorId = "data" | "tech" | "aerospace" | "automotive";

const RAW_CONFIG = sectorsData as SectorConfigRoot;

const HUBS_BY_ID = new Map<string, HubDefinition>(
  RAW_CONFIG.hubs.map((hub) => [hub.id, hub])
);

const RESOLVED_SECTORS: SectorDefinition[] = RAW_CONFIG.sectors.map((sector) => {
  const hubs = sector.hubIds
    .map((hubId) => HUBS_BY_ID.get(hubId))
    .filter((hub): hub is HubDefinition => Boolean(hub));
  return {
    ...sector,
    hubs,
    clusters: hubs,
  };
});

const SECTOR_ALIASES: Record<string, CanonicalSectorId> = {
  data: "data",
  "data & analytics": "data",
  "data and analytics": "data",
  analytics: "data",
  bi: "data",
  tech: "tech",
  software: "tech",
  "software & tech": "tech",
  "software and tech": "tech",
  engineering: "tech",
  aerospace: "aerospace",
  "aerospace & defense": "aerospace",
  automotive: "automotive",
  "automotive & ev": "automotive",
};

/** Returns all configured Sectors (including dormant sectors with enabled: false). */
export function getAllSectors(): SectorDefinition[] {
  return RESOLVED_SECTORS;
}

/** Returns only active/enabled Sectors (currently Data & Analytics and Software & Tech). */
export function getEnabledSectors(): SectorDefinition[] {
  return RESOLVED_SECTORS.filter((sector) => sector.enabled);
}

/**
 * Returns Sectors for dashboard/filter use. Defaults to enabled Sectors only
 * (pass `{ includeDisabled: true }` to include dormant Sectors).
 */
export function getSectors(options?: { includeDisabled?: boolean }): SectorDefinition[] {
  return options?.includeDisabled ? getAllSectors() : getEnabledSectors();
}

/** Normalizes a raw sector slug or label (including legacy "software" -> "tech"). */
export function normalizeSectorId(raw?: string | null): CanonicalSectorId | null {
  if (!raw) return null;
  const cleaned = stripDiacritics(raw).trim().toLowerCase();
  if (!cleaned || cleaned === "all") return null;
  return SECTOR_ALIASES[cleaned] ?? null;
}

/** Looks up a Sector by ID or alias (supports dormant sectors and legacy "software"). */
export function getSectorById(sectorId: string): SectorDefinition | undefined {
  const canonical = normalizeSectorId(sectorId);
  if (!canonical) return undefined;
  return RESOLVED_SECTORS.find((s) => s.id === canonical);
}

/** Returns the unified Mexico Hubs in canonical display order. */
export function getMexicoHubs(): HubDefinition[] {
  return RAW_CONFIG.hubs;
}

/** Looks up a unified Hub by ID or alias. */
export function getHubById(hubId?: string | null): HubDefinition | undefined {
  const canonical = normalizeHubId(hubId);
  if (!canonical) return undefined;
  return HUBS_BY_ID.get(canonical);
}

/** Returns the human-readable Hub display name for a Hub ID or alias. */
export function getHubName(hubIdOrName?: string | null): string {
  if (!hubIdOrName) return "";
  const hub = getHubById(hubIdOrName);
  return hub ? hub.name : hubIdOrName;
}

/** Normalizes any Hub ID, legacy cluster slug, or Hub display label to a canonical Hub ID. */
export function normalizeHubId(raw?: string | null): CanonicalMexicoHubId | null {
  if (!raw) return null;
  const cleaned = stripDiacritics(raw).trim().toLowerCase();
  if (!cleaned || cleaned === "all") return null;

  for (const hub of RAW_CONFIG.hubs) {
    if (stripDiacritics(hub.id).toLowerCase() === cleaned) {
      return hub.id as CanonicalMexicoHubId;
    }
    if (stripDiacritics(hub.name).toLowerCase() === cleaned) {
      return hub.id as CanonicalMexicoHubId;
    }
    if (hub.aliases?.some((alias) => stripDiacritics(alias).toLowerCase() === cleaned)) {
      return hub.id as CanonicalMexicoHubId;
    }
  }

  return null;
}

const REMOTE_PATTERNS = [
  "remote",
  "remoto",
  "teletrabajo",
  "work from home",
  "wfh",
  "anywhere",
];

const SPECIFIC_CITY_HUB_IDS: CanonicalMexicoHubId[] = [
  "cdmx",
  "monterrey",
  "guadalajara",
  "queretaro",
];

/**
 * Classifies a Job Posting's location & workplace type into a unified Mexico Hub ID.
 * Reusable across dashboard filtering and Ingest Pipeline adapters (#31–#33).
 */
export function classifyJobHub(
  locationStr: string,
  workplaceType?: string | null
): CanonicalMexicoHubId {
  const normalizedWorkplace = (workplaceType ?? "").trim().toLowerCase();
  const rawLocation = locationStr || "";

  if (
    normalizedWorkplace === "remote" ||
    REMOTE_PATTERNS.some((kw) => hasSkillToken(rawLocation, kw))
  ) {
    return "remote_mx_latam";
  }

  for (const hubId of SPECIFIC_CITY_HUB_IDS) {
    const hub = HUBS_BY_ID.get(hubId);
    if (!hub) continue;
    if (hub.keywords.some((kw) => hasSkillToken(rawLocation, kw))) {
      return hubId;
    }
  }

  return "other_mx";
}

/**
 * Legacy helper retained for backward compatibility; returns canonical Hub display name.
 */
export function detectCluster(locationStr: string, _sectorId?: string): string {
  const hubId = classifyJobHub(locationStr);
  return getHubName(hubId);
}

const DATA_TITLE_SIGNALS = [
  "data analyst",
  "data engineer",
  "data scientist",
  "analytics engineer",
  "business intelligence",
  "bi analyst",
  "bi developer",
  "bi engineer",
  "analista de datos",
  "ingeniero de datos",
  "ingeniera de datos",
  "cientifico de datos",
  "científico de datos",
  "cientifica de datos",
  "analista bi",
  "analista de inteligencia de negocios",
  "inteligencia de negocios",
  "analista de negocios",
  "analista de negocio",
  "analista de producto",
  "analista de marketing",
  "analista cuantitativo",
  "analista financiero de datos",
  "analista de reportes",
  "analista de informacion",
  "analista sql",
  "especialista de datos",
  "especialista en datos",
  "especialista bi",
  "arquitecto de datos",
  "desarrollador bi",
  "ingeniero de analitica",
  "ingeniero de machine learning",
  "ingeniero de inteligencia artificial",
  "ciencia de datos",
  "analitica de datos",
  "reporting analyst",
  "sql analyst",
  "data visualization",
  "data architect",
  "machine learning",
  "ml engineer",
  "mlops",
  "etl developer",
  "etl engineer",
  "product analyst",
  "marketing analyst",
  "financial data analyst",
  "quantitative analyst",
];

const DATA_KEYWORD_SIGNALS = [
  "sql",
  "power bi",
  "tableau",
  "looker",
  "looker studio",
  "dbt",
  "etl",
  "elt",
  "bigquery",
  "snowflake",
  "airflow",
  "spark",
  "pyspark",
  "databricks",
  "redshift",
  "dax",
  "pandas",
  "numpy",
  "data warehouse",
  "data modeling",
  "almacen de datos",
  "modelado de datos",
  "visualizacion de datos",
  "ciencia de datos",
  "inteligencia de negocios",
  "analitica",
  "estadistica",
  "aprendizaje automatico",
  "mineria de datos",
  "base de datos",
  "bases de datos",
  "tableros",
  "kpis",
  "excel",
  "metabase",
  "qlik",
  "fivetran",
  "airbyte",
  "analytics",
];

const TECH_TITLE_SIGNALS = [
  "software engineer",
  "software developer",
  "full stack",
  "fullstack",
  "full-stack",
  "frontend",
  "front-end",
  "front end",
  "backend",
  "back-end",
  "back end",
  "devops",
  "site reliability",
  "sre",
  "cloud engineer",
  "platform engineer",
  "mobile engineer",
  "mobile developer",
  "ios developer",
  "android developer",
  "qa engineer",
  "sdet",
  "web developer",
  "desarrollador",
  "desarrolladora",
  "programador",
  "programadora",
  "ingeniero de software",
  "ingeniera de software",
  "ingeniero de sistemas",
  "ingeniero de nube",
  "ingeniero devops",
  "ingeniero backend",
  "ingeniero frontend",
  "ingeniero fullstack",
  "ingeniero full stack",
  "ingeniero movil",
  "ingeniero mobile",
  "ingeniero qa",
  "ingeniero de calidad de software",
  "ingeniero de seguridad",
  "especialista en ciberseguridad",
  "arquitecto de software",
  "arquitecto de soluciones",
  "arquitecto cloud",
  "arquitecto de nube",
  "lider tecnico",
  "tech lead",
  "analista programador",
  "solutions architect",
  "security engineer",
  "systems engineer",
  "application developer",
];

const TECH_KEYWORD_SIGNALS = [
  "typescript",
  "javascript",
  "react",
  "next.js",
  "vue.js",
  "angular",
  "node.js",
  "fastapi",
  "django",
  "spring boot",
  "java",
  "golang",
  "go",
  "rust",
  "c#",
  "c++",
  ".net",
  "kotlin",
  "swift",
  "graphql",
  "rest api",
  "api rest",
  "microservices",
  "microservicios",
  "desarrollo de software",
  "desarrollo web",
  "desarrollo movil",
  "pruebas automatizadas",
  "computacion en la nube",
  "arquitectura de software",
  "ciberseguridad",
  "docker",
  "kubernetes",
  "terraform",
  "ci/cd",
  "aws",
  "gcp",
  "azure",
];

const AEROSPACE_SIGNALS = [
  "aerospace",
  "aeronautical",
  "propulsion",
  "aerostructures",
  "avionics",
  "as9100",
  "as9102",
  "nadcap",
  "catia",
  "turbine",
  "airframe",
  "faa",
  "easa",
];

const AUTOMOTIVE_SIGNALS = [
  "automotive",
  "iatf 16949",
  "apqp",
  "ppap",
  "powertrain",
  "tier-1",
  "stamping",
  "chassis",
  "oem assembly",
];

export interface JobSectorClassificationInput {
  title: string;
  description?: string | null;
  requiredSkills?: string[] | null;
  hintSector?: string | null;
}

/**
 * Classifies a Job Posting into a canonical Sector ID (`data`, `tech`, or dormant
 * `aerospace` / `automotive`). When `enabledOnly` is true (default), dormant or
 * unrelated roles return `null` so ingestion pipelines stay cleanly scoped.
 */
export function classifyJobSector(
  input: JobSectorClassificationInput,
  options?: { enabledOnly?: boolean }
): CanonicalSectorId | null {
  const enabledOnly = options?.enabledOnly ?? true;
  const title = input.title || "";
  const desc = input.description || "";
  const skillsText = (input.requiredSkills ?? []).join(" ");
  const body = `${title} ${skillsText} ${desc}`;

  const scores: Record<CanonicalSectorId, number> = {
    data: 0,
    tech: 0,
    aerospace: 0,
    automotive: 0,
  };

  for (const sig of DATA_TITLE_SIGNALS) {
    if (hasSkillToken(title, sig)) scores.data += 5;
  }
  for (const kw of DATA_KEYWORD_SIGNALS) {
    if (hasSkillToken(body, kw)) scores.data += 1;
  }

  for (const sig of TECH_TITLE_SIGNALS) {
    if (hasSkillToken(title, sig)) scores.tech += 5;
  }
  for (const kw of TECH_KEYWORD_SIGNALS) {
    if (hasSkillToken(body, kw)) scores.tech += 1;
  }

  for (const sig of AEROSPACE_SIGNALS) {
    if (hasSkillToken(title, sig)) scores.aerospace += 5;
    else if (hasSkillToken(body, sig)) scores.aerospace += 2;
  }

  for (const sig of AUTOMOTIVE_SIGNALS) {
    if (hasSkillToken(title, sig)) scores.automotive += 5;
    else if (hasSkillToken(body, sig)) scores.automotive += 2;
  }

  // Respect explicit hint only as a gentle tie-breaker if signals exist or no conflicting sector dominates
  const normalizedHint = normalizeSectorId(input.hintSector);
  if (normalizedHint) {
    scores[normalizedHint] += 1;
  }

  const ordered = (Object.entries(scores) as [CanonicalSectorId, number][]).sort(
    (a, b) => b[1] - a[1]
  );
  const [bestSector, bestScore] = ordered[0];

  if (bestScore < 2) {
    return null;
  }

  const sectorDef = getSectorById(bestSector);
  if (enabledOnly && !sectorDef?.enabled) {
    return null;
  }

  return bestSector;
}

export interface JobSectorAndHubInput extends JobSectorClassificationInput {
  location: string;
  workplaceType?: string | null;
}

/**
 * Classifies both canonical Sector and unified Mexico Hub for a Job Posting.
 * Intended as the shared classification seam for Ingest Pipeline layers (#31–#33).
 */
export function classifyJobSectorAndHub(
  input: JobSectorAndHubInput,
  options?: { enabledOnly?: boolean }
): { sector: CanonicalSectorId | null; hub: CanonicalMexicoHubId } {
  return {
    sector: classifyJobSector(input, options),
    hub: classifyJobHub(input.location, input.workplaceType),
  };
}

/**
 * Detects whether a job description contains ITAR / US Person / export control restrictions.
 */
export function detectItarRestrictions(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  const itarPatterns = [
    /\bitar\b/,
    /u\.?s\.?\s*person/,
    /export\s*control/,
    /defense\s*trade/,
    /security\s*clearance/,
    /restricted\s*citizenship/,
    /ear\s*compliance/,
    /us\s*citizenship\s*required/,
  ];

  return itarPatterns.some((pattern) => pattern.test(lower));
}

const ZERO_EXPERIENCE_SIGNAL_RE =
  /\b(?:sin\s+experiencia(?:\s+previa)?|no\s+(?:prior\s+)?experience\s+(?:required|needed)|0\s*(?:to|a|-|–|—)?\s*0?\s*(?:years?|yrs?|anos?)\s+(?:of\s+|de\s+)?(?:experience|experiencia)|recien\s+egresad[oa]s?|recien\s+graduad[oa]s?|primer\s+empleo|becari[oa]s?|practicantes?|pasantes?|practicas\s+profesionales|estadias\s+profesionales|new\s+grad(?:uate)?s?)\b/i;

const YEARS_CANDIDATE_RE =
  /\b(\d{1,2})\+?\s*(?:(?:to|a|-|–|—)\s*(\d{1,2})\+?\s*)?(?:years?|yrs?|anos?)\b/gi;

const COMPANY_AGE_PREFIX_RE =
  /\b(?:founded|established|celebrating|for\s+over|for\s+more\s+than|for\s+nearly|over\s+the\s+past|in\s+the\s+last|company\s+with|firm\s+with|organization\s+with|empresa(?:\s+[a-z]+){0,2}\s+(?:con|tiene)|compania(?:\s+[a-z]+){0,2}\s+(?:con|tiene)|grupo(?:\s+[a-z]+){0,2}\s+con|lider\s+con|durante\s+mas\s+de|desde\s+hace|hace\s+mas\s+de|mayor\s+de|edad(?:\s+de)?|minimo\s+de\s+edad)\s*(?:over\s+|more\s+than\s+|nearly\s+|mas\s+de\s+|casi\s+)?$/i;

const COMPANY_AGE_SUFFIX_RE =
  /^\s*(?:ago|old|of\s+(?:history|heritage|excellence|innovation|leadership|growth|success|service|market|operations|legacy|serving|helping|building|delivering)|in\s+(?:business|operation|the\s+market|the\s+industry|mexico|latam)|serving|de\s+(?:historia|trayectoria|liderazgo|presencia|existencia|mercado|operaciones|innovacion|excelencia|antiguedad|servicio|edad)|en\s+el\s+mercado|en\s+la\s+industria|en\s+mexico|en\s+latinoamerica|transformando|impulsando|creando|construyendo|ayudando|ofreciendo|brindando)\b/i;

const EXPERIENCE_ANCHOR_PREFIX_RE =
  /\b(?:experience|experiencia|minimum|minimo|min\.?|al\s+menos|at\s+least|requisitos|requirements|requiere|requires|required|con|with|de|from|over|more\s+than|mas\s+de)\s*(?:of\s+|de\s+|minima\s+de\s+|laboral\s+de\s+|comprobable\s+de\s+|al\s+menos\s+|at\s+least\s+|mas\s+de\s+|more\s+than\s+|over\s+|:)?\s*$/i;

const EXPERIENCE_ANCHOR_SUFFIX_RE =
  /^\s*(?:of\s+|de\s+|en\s+)?(?:(?:relevant|work|professional|hands[\s-]on|proven|demonstrated|practical|commercial|industry|laboral|profesional|comprobable|previa)\s+){0,2}(?:experience|exp\.?|experiencia)\b/i;

/**
 * Extracts required years of experience from English or Spanish job text (bounded 0–25 years),
 * recognizing zero-experience signals (`sin experiencia`, `recién egresado`, `becario`,
 * `practicante`) and ignoring company age (`25 años en el mercado`, `Founded 15 years ago`,
 * `18 años de trayectoria`) or candidate age (`mayor de 18 años`).
 */
export function extractYearsOfExperience(text: string): number | null {
  if (!text) return null;
  const folded = stripDiacritics(text).toLowerCase();

  let bestAnchored: number | null = null;
  let bestUnanchored: number | null = null;

  YEARS_CANDIDATE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = YEARS_CANDIDATE_RE.exec(folded)) !== null) {
    const parsed = Number.parseInt(match[1], 10);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 25) {
      continue;
    }

    const start = match.index;
    const end = start + match[0].length;
    const before = folded.slice(Math.max(0, start - 65), start);
    const after = folded.slice(end, Math.min(folded.length, end + 55));

    // Reject company-age or candidate-age statements (e.g. "25 años en el mercado", "Founded 15 years ago", "mayor de 18 años")
    if (COMPANY_AGE_SUFFIX_RE.test(after) || COMPANY_AGE_PREFIX_RE.test(before)) {
      continue;
    }

    const hasExperienceAnchor =
      EXPERIENCE_ANCHOR_SUFFIX_RE.test(after) ||
      EXPERIENCE_ANCHOR_PREFIX_RE.test(before);

    if (hasExperienceAnchor) {
      if (bestAnchored === null) {
        bestAnchored = parsed;
      }
    } else if (bestUnanchored === null) {
      bestUnanchored = parsed;
    }
  }

  if (bestAnchored !== null) {
    return bestAnchored;
  }
  if (bestUnanchored !== null) {
    return bestUnanchored;
  }

  if (ZERO_EXPERIENCE_SIGNAL_RE.test(folded)) {
    return 0;
  }

  return null;
}
