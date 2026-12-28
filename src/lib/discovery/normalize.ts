import { createHash } from "node:crypto";
import type { RawJob } from "./types";
import type { JobPosting } from "@/lib/types";
import type { TableInsert } from "@/lib/db-types";
import {
  classifyJobSectorAndHub,
  detectItarRestrictions,
  extractYearsOfExperience,
  normalizeSectorId,
} from "@/lib/sectors";
import { hasSkillToken, stripDiacritics } from "@/lib/skill-match";
import { normalizeCompanyName } from "@/lib/company-logo";
import { sanitizeJobDescription, sanitizeJobDescriptionHtml } from "@/lib/job-description";
import { canonicalizeSourceUrl } from "./url";
import { computeFreshnessVerdict, MS_PER_DAY } from "./freshness";
import { detectWorkplaceType, isMexicoLocation, isMexicoOrLatamEligible } from "./location";

const INGEST_SKILLS_CATALOG = [
  // Data & Analytics (active sector: data)
  "SQL",
  "Python",
  "R",
  "Power BI",
  "Tableau",
  "Looker",
  "Looker Studio",
  "Excel",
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
  "DAX",
  "SQL Server",
  "Metabase",
  "Qlik",
  "Fivetran",
  "Airbyte",
  "Data Warehouse",
  "Data Modeling",
  "Machine Learning",
  "A/B Testing",
  "Statistics",
  "Google Analytics",

  // Software & Tech (active sector: tech)
  "TypeScript",
  "JavaScript",
  "React",
  "Next.js",
  "Vue.js",
  "Angular",
  "Node.js",
  "FastAPI",
  "Django",
  "Flask",
  "Java",
  "Spring Boot",
  "C++",
  "C#",
  ".NET",
  "Go",
  "Rust",
  "Scala",
  "Kotlin",
  "Swift",
  "Ruby",
  "PHP",
  "PostgreSQL",
  "MySQL",
  "MongoDB",
  "Redis",
  "Elasticsearch",
  "GraphQL",
  "REST API",
  "Microservices",
  "Docker",
  "Kubernetes",
  "Terraform",
  "AWS",
  "GCP",
  "Azure",
  "CI/CD",
  "Linux",
  "Git",
];

const ISO2_RE = /^[A-Z]{2}$/;

const COUNTRY_NAME_TO_ISO2: Record<string, string> = {
  mexico: "MX",
  mx: "MX",
  "united states": "US",
  "united states of america": "US",
  usa: "US",
  us: "US",
  canada: "CA",
  ca: "CA",
  colombia: "CO",
  co: "CO",
  argentina: "AR",
  ar: "AR",
  brazil: "BR",
  brasil: "BR",
  br: "BR",
  chile: "CL",
  cl: "CL",
  peru: "PE",
  pe: "PE",
  spain: "ES",
  espana: "ES",
  es: "ES",
  "united kingdom": "GB",
  uk: "GB",
  gb: "GB",
  england: "GB",
  germany: "DE",
  deutschland: "DE",
  de: "DE",
  france: "FR",
  fr: "FR",
  india: "IN",
  in: "IN",
  australia: "AU",
  au: "AU",
  uruguay: "UY",
  uy: "UY",
  "costa rica": "CR",
  cr: "CR",
  netherlands: "NL",
  nl: "NL",
  ireland: "IE",
  ie: "IE",
  singapore: "SG",
  sg: "SG",
  japan: "JP",
  jp: "JP",
  portugal: "PT",
  pt: "PT",
  poland: "PL",
  pl: "PL",
  italy: "IT",
  it: "IT",
  switzerland: "CH",
  ch: "CH",
};

const LOCATION_COUNTRY_PATTERNS: Array<{ code: string; pattern: RegExp }> = [
  // US "New Mexico" must be checked before generic Mexico checks
  { code: "US", pattern: /\bnew\s+mexico\b/i },
  {
    code: "US",
    pattern:
      /\b(?:united\s+states|u\.s\.a?\.?|usa|san\s+francisco|new\s+york|austin|seattle|boston|chicago|los\s+angeles|denver|atlanta|miami|dallas|houston|silicon\s+valley|palo\s+alto|mountain\s+view|menlo\s+park|san\s+jose,\s*ca)\b/i,
  },
  {
    code: "US",
    pattern:
      /(?:,|\(|\/|-)\s*(?:us|usa|al|ak|az|ar|ca|co|ct|de|dc|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy)(?:\b|\))/i,
  },
  { code: "BR", pattern: /\b(?:brazil|brasil|sao\s+paulo|rio\s+de\s+janeiro|belo\s+horizonte|curitiba|florianopolis)\b/i },
  { code: "GB", pattern: /\b(?:united\s+kingdom|england|scotland|wales|london|manchester|edinburgh|bristol)\b|(?:,|\(|\/|-)\s*uk(?:\b|\))/i },
  { code: "CA", pattern: /\b(?:canada|toronto|vancouver|montreal|ottawa|calgary|waterloo)\b/i },
  { code: "DE", pattern: /\b(?:germany|deutschland|berlin|munich|munchen|hamburg|frankfurt)\b/i },
  { code: "FR", pattern: /\b(?:france|paris|lyon|toulouse|marseille)\b/i },
  { code: "ES", pattern: /\b(?:spain|espana|madrid|barcelona|valencia|seville|sevilla)\b/i },
  { code: "CO", pattern: /\b(?:colombia|bogota|medellin|cali|barranquilla)\b/i },
  { code: "AR", pattern: /\b(?:argentina|buenos\s+aires|cordoba|rosario|mendoza)\b/i },
  { code: "CL", pattern: /\b(?:chile|santiago,\s*chile|valparaiso)\b/i },
  { code: "PE", pattern: /\b(?:peru|lima,\s*peru)\b/i },
  { code: "UY", pattern: /\b(?:uruguay|montevideo)\b/i },
  { code: "CR", pattern: /\b(?:costa\s+rica)\b/i },
  { code: "IN", pattern: /\b(?:india|bengaluru|bangalore|hyderabad|mumbai|pune|delhi|gurgaon|noida)\b/i },
  { code: "AU", pattern: /\b(?:australia|sydney|melbourne|brisbane|perth)\b/i },
  { code: "NL", pattern: /\b(?:netherlands|amsterdam|rotterdam|utrecht)\b/i },
  { code: "IE", pattern: /\b(?:ireland|dublin|cork)\b/i },
  { code: "SG", pattern: /\b(?:singapore)\b/i },
  { code: "JP", pattern: /\b(?:japan|tokyo|osaka)\b/i },
  { code: "PT", pattern: /\b(?:portugal|lisbon|lisboa|porto)\b/i },
  { code: "PL", pattern: /\b(?:poland|warsaw|krakow|wroclaw)\b/i },
  { code: "IT", pattern: /\b(?:italy|italia|milan|milano|rome|roma)\b/i },
  { code: "CH", pattern: /\b(?:switzerland|zurich|geneva|basel)\b/i },
];

function inferCountryCodeFromText(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = stripDiacritics(raw).trim();
  if (!cleaned) return null;

  const lower = cleaned.toLowerCase();
  if (lower === "global" || lower === "worldwide" || lower === "anywhere" || lower === "remote") {
    return null;
  }

  const exactMapped = COUNTRY_NAME_TO_ISO2[lower];
  if (exactMapped) return exactMapped;

  if (ISO2_RE.test(cleaned.toUpperCase())) {
    const upper = cleaned.toUpperCase();
    return upper === "UK" ? "GB" : upper;
  }

  // Check New Mexico before Mexico location check
  if (/\bnew\s+mexico\b/i.test(cleaned)) {
    return "US";
  }

  if (isMexicoLocation(cleaned)) {
    return "MX";
  }

  for (const entry of LOCATION_COUNTRY_PATTERNS) {
    if (entry.pattern.test(cleaned)) {
      return entry.code;
    }
  }

  return null;
}

/**
 * Normalizes a country code, country name, or location string to an uppercase
 * ISO-2 code, inferring non-Mexico countries accurately instead of blindly
 * defaulting clearly foreign locations to "MX".
 */
export function normalizeCountryCode(
  raw?: string | null,
  location?: string | null
): string {
  const rawCountry = inferCountryCodeFromText(raw);
  const locationCountry = inferCountryCodeFromText(location);

  if (locationCountry) {
    if (!rawCountry) return locationCountry;
    if (
      rawCountry === "MX" &&
      locationCountry !== "MX" &&
      !isMexicoOrLatamEligible({ location }).eligible
    ) {
      return locationCountry;
    }
  }

  if (rawCountry) return rawCountry;
  return "MX";
}

/**
 * Extracts boundary-safe technical skills from a Job Posting's title, description,
 * and optional upstream skills list.
 */
export function extractJobRequiredSkills(
  text: string,
  upstreamSkills?: string[] | null
): string[] {
  const seen = new Map<string, string>();

  for (const skill of upstreamSkills ?? []) {
    const trimmed = skill.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) seen.set(key, trimmed);
  }

  for (const skill of INGEST_SKILLS_CATALOG) {
    if (hasSkillToken(text, skill)) {
      const key = skill.toLowerCase();
      if (!seen.has(key)) seen.set(key, skill);
    }
  }

  return Array.from(seen.values());
}

const DATE_ONLY_ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const CAPPED_RELATIVE_DATE_RE =
  /(?:\b\d+\s*\+\s*(?:days?|dias?|weeks?|semanas?|months?|meses?)\b|\b(?:more\s+than|over|mas\s+de)\s+\d+)/i;

function toUtcMidnightIso(reference: Date, subtractDays: number): string {
  const utcDayStart = Date.UTC(
    reference.getUTCFullYear(),
    reference.getUTCMonth(),
    reference.getUTCDate()
  );
  return new Date(utcDayStart - subtractDays * MS_PER_DAY).toISOString();
}

/**
 * Parses an upstream employer posted date (ISO 8601, calendar date, or English/Spanish
 * relative date like "Posted 3 Days Ago", "Posted Today", "Posted Yesterday",
 * "Publicado hace 3 días", "hoy", "ayer") into a stable ISO 8601 timestamp.
 *
 * Returns `null` when the date is missing, unparseable, or represents an indeterminate
 * capped window (such as "Posted 30+ Days Ago" / "Publicado hace más de 30 días") so
 * downstream persistence stores NULL rather than fabricating sync time.
 */
export function parsePostedDateToIso(
  value?: string | null,
  now: Date = new Date()
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const folded = stripDiacritics(trimmed).toLowerCase();
  if (folded === "date unknown" || folded === "unknown" || folded === "n/a") {
    return null;
  }

  if (DATE_ONLY_ISO_RE.test(trimmed)) {
    const parsed = Date.parse(`${trimmed}T00:00:00.000Z`);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }

  // Try direct ISO / RFC timestamp parsing first
  const direct = Date.parse(trimmed);
  if (Number.isFinite(direct)) {
    return new Date(direct).toISOString();
  }

  // Indeterminate / capped relative windows (e.g. "Posted 30+ Days Ago", "hace más de 30 días")
  if (CAPPED_RELATIVE_DATE_RE.test(folded)) {
    return null;
  }

  if (
    /\b(?:today|just\s+posted|just\s+now|hoy|recien\s+publicado)\b/.test(folded) ||
    /\b0\s*(?:days?|dias?)\b/.test(folded)
  ) {
    return toUtcMidnightIso(now, 0);
  }

  if (/\b(?:yesterday|ayer)\b/.test(folded)) {
    return toUtcMidnightIso(now, 1);
  }

  const hoursMatch =
    folded.match(/\b(\d+)\s*(?:hours?|hrs?)\s*ago\b/) ??
    folded.match(/\bhace\s+(\d+)\s*horas?\b/);
  if (hoursMatch) {
    const hours = Number.parseInt(hoursMatch[1], 10);
    if (Number.isFinite(hours) && hours >= 0) {
      const shifted = new Date(now.getTime() - hours * 60 * 60 * 1000);
      return toUtcMidnightIso(shifted, 0);
    }
  }

  const daysMatch =
    folded.match(/\b(\d+)\s*days?\s*ago\b/) ??
    folded.match(/\bhace\s+(\d+)\s*dias?\b/);
  if (daysMatch) {
    const days = Number.parseInt(daysMatch[1], 10);
    if (Number.isFinite(days) && days >= 0) {
      return toUtcMidnightIso(now, days);
    }
  }

  const weeksMatch =
    folded.match(/\b(\d+)\s*weeks?\s*ago\b/) ??
    folded.match(/\bhace\s+(\d+)\s*semanas?\b/);
  if (weeksMatch) {
    const weeks = Number.parseInt(weeksMatch[1], 10);
    if (Number.isFinite(weeks) && weeks >= 0) {
      return toUtcMidnightIso(now, weeks * 7);
    }
  }

  const monthsMatch =
    folded.match(/\b(\d+)\s*months?\s*ago\b/) ??
    folded.match(/\bhace\s+(\d+)\s*mes(?:es)?\b/);
  if (monthsMatch) {
    const months = Number.parseInt(monthsMatch[1], 10);
    if (Number.isFinite(months) && months >= 0) {
      return toUtcMidnightIso(now, months * 30);
    }
  }

  return null;
}

export function normalizeIsoTimestamp(
  value?: string | null,
  fallbackIso?: string
): string {
  if (value) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return fallbackIso ?? new Date().toISOString();
}

export function deterministicJobPostingId(canonicalSourceUrl: string): string {
  const digest = createHash("sha256").update(canonicalSourceUrl).digest("hex").slice(0, 32);
  return `job:${digest}`;
}

export interface NormalizeDbJobOptions {
  source: string;
  now?: Date;
  enabledSectorsOnly?: boolean;
  fallbackSector?: string;
  existingFirstSeenAt?: string | null;
  existingPostedAt?: string | null;
  existingId?: string | null;
}

/**
 * Normalizes a RawJob from any Ingest Pipeline layer into a canonical Supabase
 * `job_postings` Insert payload. Returns `null` when URL is missing or when
 * `enabledSectorsOnly` is true and the posting does not match an active Sector.
 */
export function normalizeToDbJobPosting(
  job: RawJob,
  options: NormalizeDbJobOptions
): TableInsert<"job_postings"> | null {
  const sourceUrl = canonicalizeSourceUrl(job.url);
  if (!sourceUrl) return null;

  const title = (job.title ?? "").trim();
  if (!title) return null;

  const company = normalizeCompanyName(job.company, sourceUrl) || "Unknown Company";
  const location = (job.location ?? "").trim() || "Mexico";
  const rawContent = job.content ?? "";
  const safeHtmlDescription = sanitizeJobDescriptionHtml(rawContent);
  const cleanedDescription = sanitizeJobDescription(rawContent);
  const fullText = `${title} ${location} ${cleanedDescription}`;
  const workplaceType =
    job.workplaceType ?? detectWorkplaceType(location, title, cleanedDescription);

  const requiredSkills = extractJobRequiredSkills(fullText, job.requiredSkills);
  const enabledOnly = options.enabledSectorsOnly ?? true;
  const { sector: classifiedSector, hub } = classifyJobSectorAndHub(
    {
      title,
      description: cleanedDescription,
      requiredSkills,
      hintSector: job.sector,
      location,
      workplaceType,
    },
    { enabledOnly }
  );

  const sector =
    classifiedSector ??
    (!enabledOnly
      ? normalizeSectorId(job.sector) ??
        normalizeSectorId(options.fallbackSector) ??
        options.fallbackSector ??
        null
      : null);

  if (!sector) {
    return null;
  }

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  // Preserve genuine employer posted dates (including EN/ES relative dates) and
  // keep NULL when unlisted instead of fabricating sync time. If a previously dated
  // role rolls over to a capped/unlisted window (e.g. "Posted 30+ Days Ago"),
  // retain the previously recorded posted_at so freshness stays accurate.
  const parsedPostedAt = parsePostedDateToIso(job.postedAt, now);
  const postedAt = parsedPostedAt ?? options.existingPostedAt ?? null;

  // Preserve the earliest observed first_seen_at across repeated sightings
  const candidateFirstSeenIso = job.firstSeenAt
    ? normalizeIsoTimestamp(job.firstSeenAt, nowIso)
    : null;
  let firstSeenAt = nowIso;
  if (options.existingFirstSeenAt && candidateFirstSeenIso) {
    firstSeenAt =
      Date.parse(candidateFirstSeenIso) < Date.parse(options.existingFirstSeenAt)
        ? candidateFirstSeenIso
        : options.existingFirstSeenAt;
  } else if (options.existingFirstSeenAt) {
    firstSeenAt = options.existingFirstSeenAt;
  } else if (candidateFirstSeenIso) {
    firstSeenAt = candidateFirstSeenIso;
  }

  const freshnessVerdict = computeFreshnessVerdict({
    firstSeenAt,
    lastSeenAt: nowIso,
    postedAt,
    previousPostedAt: options.existingPostedAt ?? null,
    upstreamVerdict: job.freshnessVerdict ?? null,
    now,
  });

  const itarRestricted = detectItarRestrictions(fullText);
  const experienceYears = extractYearsOfExperience(fullText);
  const countryCode = normalizeCountryCode(job.country, location);
  const requiresCitizenship = Array.isArray(job.requiresCitizenship)
    ? job.requiresCitizenship
        .map((c) => c.trim().toUpperCase())
        .filter((c) => ISO2_RE.test(c))
    : itarRestricted
      ? ["US"]
      : [];

  const applyMethod =
    job.applyMethod === "email" && job.recruiterEmail?.trim() ? "email" : "ats";
  const recruiterEmail =
    applyMethod === "email" ? job.recruiterEmail?.trim() ?? null : null;

  const row: TableInsert<"job_postings"> = {
    id:
      options.existingId?.trim() ||
      job.externalKey?.trim() ||
      deterministicJobPostingId(sourceUrl),
    source: job.source?.trim() || options.source,
    source_url: sourceUrl,
    title,
    company,
    location,
    country_code: countryCode,
    sector,
    hub,
    workplace_type: workplaceType,
    employment_type: job.employmentType ?? null,
    requires_citizenship: requiresCitizenship,
    itar_restricted: itarRestricted,
    required_skills: requiredSkills,
    experience_years: experienceYears,
    raw_text: safeHtmlDescription || cleanedDescription || rawContent || title,
    status: "active",
    posted_at: postedAt,
    first_seen_at: firstSeenAt,
    last_seen_at: nowIso,
    freshness_verdict: freshnessVerdict,
    apply_method: applyMethod,
    recruiter_email: recruiterEmail,
  };

  return row;
}

/**
 * Turns a RawJob into the frontend JobPosting view shape.
 */
export function normalizeToJobPosting(job: RawJob, source: string): JobPosting {
  const location = job.location ?? "Not specified";
  const content = job.content ?? "";
  const cleanedDescription = sanitizeJobDescription(content);
  const fullText = `${job.title} ${location} ${cleanedDescription}`;
  const workplaceType =
    job.workplaceType ?? detectWorkplaceType(location, job.title, cleanedDescription);
  const requiredSkills = extractJobRequiredSkills(fullText, job.requiredSkills);
  const { sector, hub } = classifyJobSectorAndHub(
    {
      title: job.title,
      description: cleanedDescription,
      requiredSkills,
      hintSector: job.sector,
      location,
      workplaceType,
    },
    { enabledOnly: false }
  );

  const canonicalSector = sector ?? normalizeSectorId(job.sector) ?? "tech";
  const itarRestricted = detectItarRestrictions(fullText);
  const experienceYears = extractYearsOfExperience(fullText) ?? undefined;
  const canonicalUrl = canonicalizeSourceUrl(job.url) || job.url;

  const applyMethod =
    job.applyMethod === "email" && job.recruiterEmail?.trim() ? "email" : "ats";
  const recruiterEmail =
    applyMethod === "email" ? job.recruiterEmail?.trim() : undefined;

  return {
    id: job.externalKey ?? `${source}_${job.id}`,
    title: job.title,
    company: normalizeCompanyName(job.company, canonicalUrl) || job.company,
    location,
    countryCode: normalizeCountryCode(job.country, location),
    remote: workplaceType === "remote",
    workplaceType,
    source: job.source ?? source,
    postedAt: parsePostedDateToIso(job.postedAt) ?? null,
    firstSeenAt: job.firstSeenAt ?? undefined,
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: requiredSkills,
    requiredSkills,
    description: cleanedDescription || undefined,
    url: canonicalUrl,
    applyMethod,
    ...(recruiterEmail ? { recruiterEmail } : {}),
    hub,
    cluster: hub,
    sector: canonicalSector,
    itarRestricted,
    status: "active",
    freshnessVerdict:
      job.freshnessVerdict ??
      computeFreshnessVerdict({
        firstSeenAt: job.firstSeenAt,
        postedAt: job.postedAt,
      }),
    experienceYears,
  };
}
