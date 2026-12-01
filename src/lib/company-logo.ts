import { getWatchlistCompanyDomain } from "@/lib/discovery/company-watchlist";
import { classifyApplyUrl } from "@/lib/discovery/source-classification";

const EXTRA_NON_EMPLOYER_HOSTS = [
  "freehire.me",
  "ycombinator.com",
  "workatastartup.com",
  "wellfound.com",
  "remote.co",
  "weworkremotely.com",
  "job-boards.greenhouse.io",
  "boards.greenhouse.io",
  "jobs.lever.co",
  "jobs.ashbyhq.com",
  "apply.workable.com",
  "jobs.smartrecruiters.com",
] as const;

const CAREER_SUBDOMAIN_PREFIX_RE =
  /^(?:www\.|careers?\.|jobs?\.|empleo\.|empleos\.|talento?\.|work\.|join\.|hiring\.|apply\.|recruit(?:ing)?\.)+/i;

const TRAILING_COMPANY_SUFFIX_RE =
  /(?:,?\s+(?:mexico|m[eé]xico|mx|latam|inc\.?|llc|ltd\.?|corp\.?|corporation|s\.?a\.?(?:\s+de\s+c\.?v\.?)?|s\.?a\.?p\.?i\.?(?:\s+de\s+c\.?v\.?)?|de\s+c\.?v\.?|group|grupo))+$/i;

function hostMatches(hostname: string, target: string): boolean {
  const host = hostname.toLowerCase();
  const domain = target.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

function lookupWatchlistDomain(companyName?: string | null): string | null {
  const trimmed = (companyName ?? "").trim();
  if (!trimmed) return null;

  const exact = getWatchlistCompanyDomain(trimmed);
  if (exact) return exact;

  const stripped = trimmed.replace(TRAILING_COMPANY_SUFFIX_RE, "").trim();
  if (stripped && stripped !== trimmed) {
    return getWatchlistCompanyDomain(stripped);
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

/**
 * Resolves a verified employer domain for company logo display:
 * 1. Explicit Company Watchlist verified domain (exact or suffix-stripped).
 * 2. Non-aggregator, non-ATS direct corporate `source_url` root domain.
 * 3. Returns `null` when no verified domain exists so badges fall back to clean initials.
 */
export function resolveCompanyDomain(
  companyName?: string | null,
  sourceUrl?: string | null
): string | null {
  const watchlistDomain = lookupWatchlistDomain(companyName);
  if (watchlistDomain) return watchlistDomain;

  return extractCorporateRootDomain(sourceUrl);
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
