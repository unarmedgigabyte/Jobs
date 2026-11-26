import type { RawJob } from "./types";
import type { JobPosting } from "@/lib/types";
import type { TableInsert } from "@/lib/db-types";
import {
  classifyJobSectorAndHub,
  detectItarRestrictions,
  extractYearsOfExperience,
  normalizeSectorId,
} from "@/lib/sectors";
import { hasSkillToken } from "@/lib/skill-match";
import { sanitizeJobDescription } from "@/lib/job-description";
import { canonicalizeSourceUrl } from "./url";
import { computeFreshnessVerdict } from "./freshness";
import { detectWorkplaceType } from "./location";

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
  méxico: "MX",
  mx: "MX",
  "united states": "US",
  usa: "US",
  us: "US",
  canada: "CA",
  ca: "CA",
  colombia: "CO",
  co: "CO",
  argentina: "AR",
  ar: "AR",
  brazil: "BR",
  br: "BR",
  chile: "CL",
  cl: "CL",
  peru: "PE",
  pe: "PE",
  spain: "ES",
  es: "ES",
};

/**
 * Normalizes a country code or country name to an uppercase ISO-2 code (defaulting to "MX").
 */
export function normalizeCountryCode(raw?: string | null): string {
  if (!raw) return "MX";
  const trimmed = raw.trim();
  if (ISO2_RE.test(trimmed.toUpperCase())) return trimmed.toUpperCase();
  const mapped = COUNTRY_NAME_TO_ISO2[trimmed.toLowerCase()];
  return mapped ?? "MX";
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

export interface NormalizeDbJobOptions {
  source: string;
  now?: Date;
  enabledSectorsOnly?: boolean;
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

  const company = (job.company ?? "").trim() || "Unknown Company";
  const location = (job.location ?? "").trim() || "Mexico";
  const rawContent = job.content ?? "";
  const cleanedDescription = sanitizeJobDescription(rawContent);
  const fullText = `${title} ${location} ${cleanedDescription}`;
  const workplaceType =
    job.workplaceType ?? detectWorkplaceType(location, title, cleanedDescription);

  const requiredSkills = extractJobRequiredSkills(fullText, job.requiredSkills);
  const { sector, hub } = classifyJobSectorAndHub(
    {
      title,
      description: cleanedDescription,
      requiredSkills,
      hintSector: job.sector,
      location,
      workplaceType,
    },
    { enabledOnly: options.enabledSectorsOnly ?? true }
  );

  if (!sector) {
    return null;
  }

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const postedAt = normalizeIsoTimestamp(job.postedAt, nowIso);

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
  const countryCode = normalizeCountryCode(job.country);
  const requiresCitizenship = Array.isArray(job.requiresCitizenship)
    ? job.requiresCitizenship
        .map((c) => c.trim().toUpperCase())
        .filter((c) => ISO2_RE.test(c))
    : itarRestricted
      ? ["US"]
      : [];

  const row: TableInsert<"job_postings"> = {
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
    raw_text: cleanedDescription || rawContent || title,
    status: "active",
    posted_at: postedAt,
    first_seen_at: firstSeenAt,
    last_seen_at: nowIso,
    freshness_verdict: freshnessVerdict,
  };

  if (options.existingId) {
    row.id = options.existingId;
  } else if (job.externalKey) {
    row.id = job.externalKey;
  }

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

  return {
    id: job.externalKey ?? `${source}_${job.id}`,
    title: job.title,
    company: job.company,
    location,
    countryCode: normalizeCountryCode(job.country),
    remote: workplaceType === "remote",
    workplaceType,
    source: job.source ?? source,
    postedAt: job.postedAt ?? "date unknown",
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: requiredSkills,
    requiredSkills,
    description: cleanedDescription || undefined,
    url: canonicalUrl,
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
