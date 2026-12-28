import { getWatchlistCompanyDomain } from "@/lib/discovery/company-watchlist";
import { classifyApplyUrl } from "@/lib/discovery/source-classification";
import { stripDiacritics } from "@/lib/skill-match";

const EXTRA_NON_EMPLOYER_HOSTS = [
  "freehire.me",
  "ycombinator.com",
  "workatastartup.com",
  "wellfound.com",
  "remote.co",
  "weworkremotely.com",
  "job-boards.greenhouse.io",
  "boards.greenhouse.io",
  "boards.eu.greenhouse.io",
  "job-boards.eu.greenhouse.io",
  "jobs.lever.co",
  "jobs.eu.lever.co",
  "jobs.ashbyhq.com",
  "apply.workable.com",
  "jobs.smartrecruiters.com",
] as const;

const CAREER_SUBDOMAIN_PREFIX_RE =
  /^(?:www\.|careers?\.|jobs?\.|empleo\.|empleos\.|talento?\.|work\.|join\.|hiring\.|apply\.|recruit(?:ing)?\.)+/i;

const TRAILING_COMPANY_SUFFIX_RE =
  /(?:,?\s+(?:mexico|m[eé]xico|mx|latam|inc\.?|llc|ltd\.?|corp\.?|corporation|s\.?a\.?(?:\s+de\s+c\.?v\.?)?|s\.?a\.?p\.?i\.?(?:\s+de\s+c\.?v\.?)?|de\s+c\.?v\.?|group|grupo))+$/i;

/**
 * Corporate legal suffixes across Mexico, LATAM, US, UK, and Europe (including
 * compacted Workday forms like `S.DeR.L.DeC.V.` or `S.A.deC.V.`).
 */
const LEGAL_ENTITY_SUFFIX_RE =
  /(?:(?:,\s*corp\.?|\s+corp\.|\s+corporation)|[\s,–—-]+(?:\([^)]*\)\s*)?(?:s\.?\s*de\s*r\.?\s*l\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*r\.?\s*l\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*a\.?\s*p\.?\s*i\.?\s*b?\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*a\.?\s*b\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*a\.?\s*s\.?(?:\s*de\s*c\.?\s*v\.?)?|s\.?\s*a\.?(?:\s*de\s*c\.?\s*v\.?)?|de\s+c\.?\s*v\.?|instituci[oó]n\s+de\s+banca\s+m[uú]ltiple|sofom(?:\s+e\.?\s*n\.?\s*r\.?)?|s\.?\s*f\.?\s*p\.?|s\.?\s*c\.?|a\.?\s*c\.?|ltda\.?|s\.?\s*p\.?\s*a\.?|s\.?\s*l\.?\s*u?\.?|incorporated|inc\.?|l\.?\s*l\.?\s*c\.?|l\.?\s*l\.?\s*p\.?|limited|ltd\.?|p\.?\s*l\.?\s*c\.?|gmbh|a\.?\s*g\.?|b\.?\s*v\.?|n\.?\s*v\.?|s\.?\s*a\.?\s*r\.?\s*l\.?|pty\.?\s*ltd\.?|pte\.?\s*ltd\.?|k\.?\s*k\.?))+[\s.,–—-]*$/i;

/** Leading entity/country prefix codes like `FTMEX `, `MX01 `, `US-04 `, `LATAM-MX `. */
const LEADING_ENTITY_CODE_NUMERIC_RE = /^[A-Z]{1,5}[-_]?\d{1,4}[\s\-_]+(?=[A-ZÁÉÍÓÚÑ])/;
const LEADING_ENTITY_CODE_REGION_RE =
  /^([A-Z]{2,5}(?:MEX|MX|USA|US|BRA|BR|COL|CO|ARG|AR|CHL|CL|PER|PE|LATAM|EMEA|APAC|NAM|NAMER|EU|UK|CAN|CA|CORP)|(?:MX|US|BR|CO|AR|CL|LATAM|EMEA|APAC)[A-Z]{2,4})[\s\-_]+(?=[A-ZÁÉÍÓÚÑ][a-zA-ZáéíóúñÁÉÍÓÚÑ]{2,})/;

const TRAILING_REGION_TAIL_RE =
  /(?:[\s,–—-]+(?:de\s+)?(?:m[eé]xico|mexico|mx|latam|latin\s+america|americas|north\s+america|south\s+america|usa|u\.s\.a?\.|united\s+states|us|global|international|intl\.?|colombia|argentina|brazil|brasil|chile|peru|canada|europe|emea|apac))+[\s.,–—-]*$/i;

const TRAILING_SUBSIDIARY_TAIL_RE =
  /(?:[\s,–—-]+(?:clinical\s+development|clinical\s+research|clinical\s+services|clinical\s+trials|business\s+services|shared\s+services|financial\s+services|digital\s+services|consulting\s+services|management\s+services|medical\s+devices|pharmaceuticals?|biosciences?|biotechnology|healthcare|technologies|technology|solutions|operations|development|services|rds|holdings?|group|grupo|enterprises?|industries|commercial|distribution|logistics|manufacturing|trading))+[\s.,–—-]*$/i;

const RESERVED_ATS_SLUGS = new Set([
  "embed",
  "api",
  "assets",
  "static",
  "login",
  "signin",
  "signup",
  "external",
  "careers",
  "career",
  "jobs",
  "job",
  "apply",
  "hiring",
  "talent",
  "wd1",
  "wd2",
  "wd3",
  "wd4",
  "wd5",
  "wd12",
  "myworkdayjobs",
  "greenhouse",
  "lever",
  "ashby",
  "workable",
  "smartrecruiters",
]);

const PLACEHOLDER_COMPANY_NAMES = new Set([
  "unknown",
  "unknown company",
  "confidential",
  "confidential company",
  "stealth",
  "stealth startup",
  "anonymous",
  "n/a",
  "na",
  "none",
  "tbd",
  "company",
  "employer",
  "hiring company",
  "direct employer",
]);

function hostMatches(hostname: string, target: string): boolean {
  const host = hostname.toLowerCase();
  const domain = target.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * Extracts a clean employer tenant/board slug from supported ATS URLs
 * (Workday, Greenhouse, Lever, Ashby, Workable, SmartRecruiters, BambooHR, iCIMS).
 */
export function extractAtsTenantSlug(sourceUrl?: string | null): string | null {
  const trimmed = (sourceUrl ?? "").trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const segments = parsed.pathname.split("/").filter(Boolean);

  let rawSlug = "";

  const wdMatch = host.match(/^([a-z0-9-]+?)(?:\.wd\d+)?\.myworkdayjobs\.com$/i);
  if (wdMatch?.[1]) {
    rawSlug = wdMatch[1];
  } else if (
    host === "boards.greenhouse.io" ||
    host === "job-boards.greenhouse.io" ||
    host === "boards.eu.greenhouse.io" ||
    host === "job-boards.eu.greenhouse.io"
  ) {
    rawSlug =
      segments[0] === "embed"
        ? parsed.searchParams.get("for")?.trim() ?? ""
        : segments[0] ?? "";
  } else if (
    host === "jobs.lever.co" ||
    host === "jobs.eu.lever.co" ||
    host === "jobs.ashbyhq.com" ||
    host === "apply.workable.com" ||
    host === "jobs.smartrecruiters.com"
  ) {
    rawSlug = segments[0] ?? "";
  } else {
    const workableSub = host.match(/^([a-z0-9-]+)\.workable\.com$/i);
    const bambooSub = host.match(/^([a-z0-9-]+)\.bamboohr\.com$/i);
    const icimsSub = host.match(/^careers-([a-z0-9-]+)\.icims\.com$/i);
    if (workableSub?.[1] && workableSub[1] !== "apply") {
      rawSlug = workableSub[1];
    } else if (bambooSub?.[1]) {
      rawSlug = bambooSub[1];
    } else if (icimsSub?.[1]) {
      rawSlug = icimsSub[1];
    }
  }

  const cleaned = rawSlug
    .trim()
    .toLowerCase()
    .replace(/(?:[-_](?:careers?|jobs?|hiring|talent|external|global|latam|mx|us))+$/i, "");

  if (
    !cleaned ||
    cleaned.length < 2 ||
    /^\d+$/.test(cleaned) ||
    RESERVED_ATS_SLUGS.has(cleaned)
  ) {
    return null;
  }

  return cleaned;
}

function humanizeBrandSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => (part.length <= 2 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1)))
    .join(" ");
}

function compactBrandKey(value: string): string {
  return stripDiacritics(value).toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findBrandTokenMatchingSlug(text: string, slug: string): string | null {
  const slugKey = compactBrandKey(slug);
  if (!slugKey || slugKey.length < 2) return null;

  const words = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i += 1) {
    const singleKey = compactBrandKey(words[i]);
    if (singleKey === slugKey) {
      return words[i];
    }
    if (i + 1 < words.length) {
      const pairKey = compactBrandKey(`${words[i]} ${words[i + 1]}`);
      if (pairKey === slugKey) {
        return `${words[i]} ${words[i + 1]}`;
      }
    }
  }

  return null;
}

/**
 * Normalizes raw employer legal-entity names (e.g.
 * `FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.`) into clean,
 * recognizable brand names (`Fortrea`), cross-checking ATS tenant slugs when
 * legal entity strings are noisy while keeping clean names intact.
 */
export function normalizeCompanyName(
  rawName?: string | null,
  sourceUrl?: string | null
): string {
  const original = (rawName ?? "").replace(/\s+/g, " ").trim();
  const atsSlug = extractAtsTenantSlug(sourceUrl);

  if (!original) {
    return atsSlug ? humanizeBrandSlug(atsSlug) : "";
  }

  let current = original;
  let hadLegalNoise = false;

  // 1. Strip formal corporate legal suffixes iteratively (Mexican, LATAM, US, EU)
  for (let pass = 0; pass < 3; pass += 1) {
    const stripped = current.replace(LEGAL_ENTITY_SUFFIX_RE, "").trim();
    if (!stripped || stripped === current) break;
    current = stripped;
    hadLegalNoise = true;
  }

  // 2. Strip leading internal region/entity codes (e.g. `FTMEX `, `MX01 `)
  let hadEntityCode = false;
  const withoutNumericCode = current.replace(LEADING_ENTITY_CODE_NUMERIC_RE, "").trim();
  if (withoutNumericCode && withoutNumericCode !== current) {
    current = withoutNumericCode;
    hadEntityCode = true;
  } else {
    const firstWord = current.split(/\s+/)[0] ?? "";
    const isKnownWatchlistPrefix = Boolean(getWatchlistCompanyDomain(firstWord));
    if (!isKnownWatchlistPrefix) {
      const withoutRegionCode = current.replace(LEADING_ENTITY_CODE_REGION_RE, "").trim();
      if (withoutRegionCode && withoutRegionCode !== current) {
        current = withoutRegionCode;
        hadEntityCode = true;
      }
    }
  }

  // 3. If ATS tenant slug matches a brand token inside a noisy or 3+ word legal name,
  //    collapse directly to that properly cased brand token (e.g. `Fortrea`, `IQVIA`)
  if (atsSlug) {
    const matchedBrand = findBrandTokenMatchingSlug(current, atsSlug);
    if (matchedBrand) {
      const words = current.split(/\s+/).filter(Boolean);
      const isNoisyOrExpanded = hadLegalNoise || hadEntityCode || words.length >= 3;
      if (isNoisyOrExpanded) {
        return matchedBrand;
      }
    }
  }

  // 4. When legal-entity noise or an entity prefix code was stripped, also trim
  //    trailing geographic and subsidiary operating-unit descriptors
  if (hadLegalNoise || hadEntityCode) {
    for (let pass = 0; pass < 4; pass += 1) {
      let next = current.replace(TRAILING_REGION_TAIL_RE, "").trim();
      if (next && next.length >= 2) {
        current = next;
      }
      next = current.replace(TRAILING_SUBSIDIARY_TAIL_RE, "").trim();
      if (next && next.length >= 2) {
        current = next;
      } else {
        break;
      }
      if (next === current) {
        // Re-check region tail once more in case subsidiary removal exposed a country tail
        const afterRegion = current.replace(TRAILING_REGION_TAIL_RE, "").trim();
        if (afterRegion && afterRegion.length >= 2 && afterRegion !== current) {
          current = afterRegion;
          continue;
        }
        break;
      }
    }
  }

  current = current.replace(/^[\s,–—-]+|[\s,–—-]+$/g, "").replace(/\s+/g, " ").trim();
  return current || original;
}

function lookupWatchlistDomain(
  companyName?: string | null,
  sourceUrl?: string | null
): string | null {
  const trimmed = (companyName ?? "").trim();
  if (trimmed) {
    const exact = getWatchlistCompanyDomain(trimmed);
    if (exact) return exact;

    const normalized = normalizeCompanyName(trimmed, sourceUrl);
    if (normalized && normalized !== trimmed) {
      const byNormalized = getWatchlistCompanyDomain(normalized);
      if (byNormalized) return byNormalized;
    }

    const stripped = trimmed.replace(TRAILING_COMPANY_SUFFIX_RE, "").trim();
    if (stripped && stripped !== trimmed) {
      const byStripped = getWatchlistCompanyDomain(stripped);
      if (byStripped) return byStripped;
    }
  }

  const atsSlug = extractAtsTenantSlug(sourceUrl);
  if (atsSlug) {
    const bySlug =
      getWatchlistCompanyDomain(atsSlug) ??
      getWatchlistCompanyDomain(humanizeBrandSlug(atsSlug));
    if (bySlug) return bySlug;
  }

  return null;
}

function extractCorporateRootDomain(sourceUrl?: string | null): string | null {
  const trimmed = (sourceUrl ?? "").trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes(".")) return null;

  // Skip ATS hosts and middleman aggregators — those belong to vendors/boards, not the employer
  const classification = classifyApplyUrl(trimmed);
  if (
    classification.tier === "direct_ats" ||
    classification.tier === "aggregator" ||
    classification.tier === "invalid"
  ) {
    return null;
  }

  if (EXTRA_NON_EMPLOYER_HOSTS.some((blocked) => hostMatches(host, blocked))) {
    return null;
  }

  const root = host.replace(CAREER_SUBDOMAIN_PREFIX_RE, "");
  return root && root.includes(".") ? root : host;
}

function deriveDomainFromAtsSlug(sourceUrl?: string | null): string | null {
  const slug = extractAtsTenantSlug(sourceUrl);
  if (!slug) return null;
  const label = slug.replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "");
  if (!label || label.length < 2 || label.length > 48) return null;
  return `${label}.com`;
}

function deriveDomainFromNormalizedBrand(
  companyName?: string | null,
  sourceUrl?: string | null
): string | null {
  const normalized = normalizeCompanyName(companyName, sourceUrl);
  if (!normalized) return null;

  const lower = stripDiacritics(normalized).toLowerCase().trim();
  if (PLACEHOLDER_COMPANY_NAMES.has(lower)) return null;

  // If the company name itself is already a clean domain (e.g. "Monday.com", "Remote.com")
  if (/^[a-z0-9-]+\.[a-z]{2,10}$/i.test(lower)) {
    return lower;
  }

  // Strip trailing region word if still present before deriving `.com` domain
  const brandCore = normalized.replace(TRAILING_REGION_TAIL_RE, "").trim() || normalized;
  const slug = stripDiacritics(brandCore)
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "")
    .trim();

  if (!slug || slug.length < 2 || slug.length > 40) return null;
  if (PLACEHOLDER_COMPANY_NAMES.has(slug)) return null;
  return `${slug}.com`;
}

/**
 * Resolves an employer domain for company logo display:
 * 1. Explicit Company Watchlist verified domain (raw, normalized brand, or ATS slug).
 * 2. Non-aggregator, non-ATS direct corporate `source_url` root domain.
 * 3. Employer domain derived from ATS tenant/board slugs (e.g. Workday tenant `fortrea` -> `fortrea.com`).
 * 4. Employer domain derived from the normalized company brand name before falling back to initials.
 */
export function resolveCompanyDomain(
  companyName?: string | null,
  sourceUrl?: string | null
): string | null {
  const watchlistDomain = lookupWatchlistDomain(companyName, sourceUrl);
  if (watchlistDomain) return watchlistDomain;

  const corporateDomain = extractCorporateRootDomain(sourceUrl);
  if (corporateDomain) return corporateDomain;

  const atsSlugDomain = deriveDomainFromAtsSlug(sourceUrl);
  if (atsSlugDomain) return atsSlugDomain;

  return deriveDomainFromNormalizedBrand(companyName, sourceUrl);
}

/**
 * Builds a zero-key Google Favicons URL (128px) for a verified corporate domain,
 * replacing the sunset Clearbit logo endpoint.
 */
export function buildCompanyLogoUrl(domain?: string | null): string | null {
  const trimmed = (domain ?? "").trim().toLowerCase();
  if (!trimmed || !trimmed.includes(".")) return null;
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(trimmed)}&sz=128`;
}
