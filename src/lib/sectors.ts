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
  "cientifico de datos",
  "científico de datos",
  "analista bi",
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
  "ingeniero de software",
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
  "microservices",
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

/**
 * Extracts required years of experience from job text (bounded 0–25 years).
 */
export function extractYearsOfExperience(text: string): number | null {
  if (!text) return null;
  const match =
    text.match(/\b(\d{1,2})\+?\s*(?:to|-|–|—)\s*(\d{1,2})\+?\s*(?:years?|yrs?|años?)\b/i) ||
    text.match(/\b(\d{1,2})\+?\s*(?:years?|yrs?|años?)\b/i);
  if (match) {
    const parsed = parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 25) {
      return parsed;
    }
  }
  return null;
}
