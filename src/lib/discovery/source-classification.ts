// Canonical source tagging and direct employer URL classification for the
// FlowFRU Ingest Pipeline (ADR-0002). Used by ingestion adapters, feed queries,
// and downstream Job Feed filtering to prefer direct employer ATS/career URLs
// and keep global middleman remote boards out of default Mexico/CDMX feeds
// unless the candidate explicitly selects Worldwide.

export const GLOBAL_MIDDLEMAN_REMOTE_PREFIX = "global-remote:";

export const GLOBAL_MIDDLEMAN_BOARD_IDS = [
  "himalayas",
  "remoteok",
  "remotive",
  "jobicy",
  "weworkremotely",
] as const;

export type GlobalMiddlemanBoardId = (typeof GLOBAL_MIDDLEMAN_BOARD_IDS)[number];

const GLOBAL_MIDDLEMAN_ID_SET = new Set<string>(GLOBAL_MIDDLEMAN_BOARD_IDS);

const GLOBAL_MIDDLEMAN_BOARD_DOMAINS = [
  "himalayas.app",
  "remoteok.com",
  "remoteok.io",
  "remotive.com",
  "remotive.io",
  "jobicy.com",
  "weworkremotely.com",
] as const;

const DIRECT_ATS_DOMAINS = [
  "myworkdayjobs.com",
  "myworkdaysite.com",
  "workday.com",
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "successfactors.com",
  "successfactors.eu",
  "sapsf.com",
  "sapsf.eu",
  "smartrecruiters.com",
  "icims.com",
  "taleo.net",
  "bamboohr.com",
  "breezy.hr",
  "recruitee.com",
  "workable.com",
  "jobvite.com",
  "ultipro.com",
  "ukg.net",
  "oraclecloud.com",
  "eightfold.ai",
  "phenompeople.com",
  "avature.net",
  "brassring.com",
  "dayforcehcm.com",
  "pinpointhq.com",
  "rippling.com",
] as const;

const MIDDLEMAN_AGGREGATOR_DOMAINS = [
  ...GLOBAL_MIDDLEMAN_BOARD_DOMAINS,
  "linkedin.com",
  "indeed.com",
  "glassdoor.com",
  "glassdoor.com.mx",
  "occ.com.mx",
  "computrabajo.com",
  "computrabajo.com.mx",
  "bumeran.com.mx",
  "bumeran.com",
  "jooble.org",
  "adzuna.com",
  "adzuna.com.mx",
  "talent.com",
  "neuvoo.com",
  "ziprecruiter.com",
  "monster.com",
  "bebee.com",
  "simplyhired.com",
  "simplyhired.mx",
  "trabajo.org",
  "trabajosdiarios.com",
  "acciontrabajo.com.mx",
  "opcionempleo.com.mx",
  "jora.com",
  "whatjobs.com",
  "lensa.com",
  "jobrapido.com",
  "tiptopjob.com",
  "learn4good.com",
  "dice.com",
  "wellfound.com",
  "angel.co",
  "getonbrd.com",
  "torre.ai",
  "google.com",
  "turing.com",
  "bairesdev.com",
] as const;

const CORPORATE_CAREER_SUBDOMAIN_RE =
  /^(?:careers?|jobs?|empleo|empleos|talento?|work|join|hiring|apply|recruit(?:ing)?)\./i;

const CORPORATE_CAREER_PATH_RE =
  /\/(?:careers?|jobs?|empleo|empleos|vacantes?|openings?|positions?|opportunities|work-with-us|join-us)(?:\/|$)/i;

function parseHttpUrl(raw?: string | null): URL | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch {
    return null;
  }
}

function hostMatchesDomain(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  const target = domain.toLowerCase();
  return host === target || host.endsWith(`.${target}`);
}

function normalizeCompanyTokens(companyName?: string | null): string[] {
  if (!companyName) return [];
  return companyName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(mexico|mx|latam|group|grupo|inc|corp|corporation|llc|ltd|sa|cv|sab|de|the|financial|bank|banco|technologies|technology|tech|global|services|consulting)\b/g, " ")
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
}

export type ApplyUrlTier =
  | "direct_ats"
  | "corporate_career"
  | "other_direct"
  | "aggregator"
  | "invalid";

export interface ApplyUrlClassification {
  tier: ApplyUrlTier;
  score: number;
  isDirect: boolean;
}

export interface ApplyOptionInput {
  title?: string | null;
  link?: string | null;
}

/**
 * Classifies an application URL into a preference tier:
 * - direct_ats (100): Workday, Greenhouse, Lever, Ashby, SuccessFactors, etc.
 * - corporate_career (80): Employer career subdomain/path or employer-owned domain
 * - other_direct (50): Non-aggregator URL
 * - aggregator (10): Middleman job boards (Indeed, LinkedIn, OCC, Himalayas, etc.)
 */
export function classifyApplyUrl(
  url: string | null | undefined,
  options: { companyName?: string | null; optionTitle?: string | null } = {}
): ApplyUrlClassification {
  const parsed = parseHttpUrl(url);
  if (!parsed) {
    return { tier: "invalid", score: 0, isDirect: false };
  }

  const host = parsed.hostname.toLowerCase();

  if (DIRECT_ATS_DOMAINS.some((domain) => hostMatchesDomain(host, domain))) {
    return { tier: "direct_ats", score: 100, isDirect: true };
  }

  if (MIDDLEMAN_AGGREGATOR_DOMAINS.some((domain) => hostMatchesDomain(host, domain))) {
    return { tier: "aggregator", score: 10, isDirect: false };
  }

  const companyTokens = normalizeCompanyTokens(options.companyName);
  const hostCompact = host.replace(/[^a-z0-9]/g, "");
  const matchesCompanyHost = companyTokens.some((tok) => hostCompact.includes(tok));
  const titleHint = (options.optionTitle ?? "").toLowerCase();
  const titleIndicatesDirect =
    titleHint.includes("apply directly") ||
    titleHint.includes("careers") ||
    (companyTokens.length > 0 && companyTokens.some((tok) => titleHint.includes(tok)));

  if (
    CORPORATE_CAREER_SUBDOMAIN_RE.test(host) ||
    CORPORATE_CAREER_PATH_RE.test(parsed.pathname) ||
    matchesCompanyHost ||
    titleIndicatesDirect
  ) {
    return { tier: "corporate_career", score: 80, isDirect: true };
  }

  return { tier: "other_direct", score: 50, isDirect: true };
}

/** Returns true when the URL points to a direct employer ATS or corporate career site. */
export function isDirectEmployerUrl(
  url: string | null | undefined,
  companyName?: string | null
): boolean {
  return classifyApplyUrl(url, { companyName }).isDirect;
}

/**
 * Inspects all Google Jobs / aggregator `apply_options` and selects the highest-priority
 * direct employer/ATS link when available, falling back to the first valid option or
 * `fallbackUrl`. Preserves original option order on equal scores.
 */
export function selectPreferredApplyUrl(
  applyOptions: readonly ApplyOptionInput[],
  options: { companyName?: string | null; fallbackUrl?: string | null } = {}
): string {
  let bestUrl = "";
  let bestScore = -1;

  for (const option of applyOptions) {
    const link = (option?.link ?? "").trim();
    if (!link) continue;
    const { score } = classifyApplyUrl(link, {
      companyName: options.companyName,
      optionTitle: option?.title,
    });
    if (score > bestScore) {
      bestScore = score;
      bestUrl = link;
    }
  }

  if (bestUrl) return bestUrl;
  return (options.fallbackUrl ?? "").trim();
}

/**
 * Returns true if a Job Posting originates from a global middleman remote board
 * (Himalayas, RemoteOK, Remotive, Jobicy, We Work Remotely) — matching both
 * tagged `global-remote:<board>` sources, legacy untagged source IDs, and board URLs.
 */
export function isGlobalMiddlemanRemoteJob(job: {
  source?: string | null;
  url?: string | null;
  source_url?: string | null;
}): boolean {
  const source = (job.source ?? "").trim().toLowerCase();
  if (source) {
    if (source.startsWith(GLOBAL_MIDDLEMAN_REMOTE_PREFIX)) {
      return true;
    }
    const baseSource = source.split(":")[0];
    if (GLOBAL_MIDDLEMAN_ID_SET.has(source) || GLOBAL_MIDDLEMAN_ID_SET.has(baseSource)) {
      return true;
    }
  }

  const candidateUrl = job.url ?? job.source_url;
  const parsed = parseHttpUrl(candidateUrl);
  if (parsed) {
    if (
      GLOBAL_MIDDLEMAN_BOARD_DOMAINS.some((domain) =>
        hostMatchesDomain(parsed.hostname, domain)
      )
    ) {
      return true;
    }
  }

  return false;
}
