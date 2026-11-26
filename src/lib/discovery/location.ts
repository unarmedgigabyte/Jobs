import type { WorkplaceType } from "@/lib/db-types";
import { stripDiacritics } from "@/lib/skill-match";

const REMOTE_RE =
  /\b(remote|remoto|teletrabajo|work\s+from\s+home|wfh|anywhere|distributed)\b/i;
const HYBRID_RE = /\b(hybrid|hibrido|semipresencial|semi[\s-]?presencial)\b/i;

const MEXICO_LOCATION_PATTERNS: RegExp[] = [
  /\bmexico\b/i,
  /\bcdmx\b/i,
  /\bciudad\s+de\s+mexico\b/i,
  /\bmexico\s+city\b/i,
  /\bmonterrey\b/i,
  /\bnuevo\s+leon\b/i,
  /\bsan\s+pedro\s+garza\s+garcia\b/i,
  /\bapodaca\b/i,
  /\bsanta\s+catarina\b/i,
  /\bguadalajara\b/i,
  /\bjalisco\b/i,
  /\bzapopan\b/i,
  /\bqueretaro\b/i,
  /\btijuana\b/i,
  /\bbaja\s+california\b/i,
  /\bmexicali\b/i,
  /\bpuebla\b/i,
  /\bmerida\b/i,
  /\byucatan\b/i,
  /\bcancun\b/i,
  /\bquintana\s+roo\b/i,
  /\bchihuahua\b/i,
  /\bciudad\s+juarez\b/i,
  /\bhermosillo\b/i,
  /\bsonora\b/i,
  /\bsan\s+luis\s+potosi\b/i,
  /\baguascalientes\b/i,
  /\bguanajuato\b/i,
  /\bsaltillo\b/i,
  /\bcoahuila\b/i,
  /\btoluca\b/i,
  /\bestado\s+de\s+mexico\b/i,
  /\bedomex\b/i,
  /\bculiacan\b/i,
  /\bsinaloa\b/i,
  /\bveracruz\b/i,
  /\boaxaca\b/i,
  /\bmorelia\b/i,
  /(?:,|\(|\/|-)\s*mx(?:\b|\))/i,
  /^mx$/i,
];

const LATAM_OR_WORLDWIDE_REMOTE_PATTERNS: RegExp[] = [
  /\blatam\b/i,
  /\blatin\s+america\b/i,
  /\blatinoamerica\b/i,
  /\bamerica\s+latina\b/i,
  /\bworldwide\b/i,
  /\bglobal\b/i,
  /\banywhere\b/i,
  /\binternational\b/i,
  /\bamericas\b/i,
  /\bnorth\s+america\b/i,
];

const NON_MEXICO_EXCLUSIVE_PATTERNS: RegExp[] = [
  /\b(?:us|u\.s\.|usa|united\s+states)\s+only\b/i,
  /\b(?:us|u\.s\.|usa|united\s+states)\s+remote\b/i,
  /\bremote\s*[-–—:(]\s*(?:us|u\.s\.|usa|united\s+states|canada|uk|united\s+kingdom|europe|eu|emea|apac|india|germany|france|spain|australia|brazil|argentina|colombia)\b/i,
  /\b(?:canada|uk|eu|europe|emea|apac|india|australia|brazil|argentina|colombia)\s+only\b/i,
  /\bmust\s+(?:be\s+located|reside|live)\s+in\s+(?:the\s+)?(?:us|u\.s\.|usa|united\s+states|canada|uk|europe)\b/i,
];

function normalizeText(value?: string | null): string {
  return stripDiacritics(value ?? "").trim();
}

/**
 * Classifies workplace arrangement ("remote" | "hybrid" | "onsite") from
 * location (highest priority), title, and optional description.
 */
export function detectWorkplaceType(
  location?: string | null,
  title?: string | null,
  description?: string | null
): WorkplaceType {
  const loc = normalizeText(location);
  const tit = normalizeText(title);

  if (HYBRID_RE.test(loc) || HYBRID_RE.test(tit)) return "hybrid";
  if (REMOTE_RE.test(loc) || REMOTE_RE.test(tit)) return "remote";

  // Check brief prefix of description only if location is ambiguous
  if (!loc && description) {
    const snippet = normalizeText(description.slice(0, 400));
    if (HYBRID_RE.test(snippet)) return "hybrid";
    if (REMOTE_RE.test(snippet)) return "remote";
  }

  return "onsite";
}

/**
 * Returns true if the location string explicitly references Mexico or a Mexican
 * city/state, while explicitly excluding US "New Mexico".
 */
export function isMexicoLocation(location?: string | null): boolean {
  const normalized = normalizeText(location);
  if (!normalized) return false;
  // Exclude US state "New Mexico" before checking for "Mexico"
  const withoutNewMexico = normalized.replace(/\bnew\s+mexico\b/gi, " ");
  return MEXICO_LOCATION_PATTERNS.some((pattern) => pattern.test(withoutNewMexico));
}

export interface GeoEligibilityInput {
  location?: string | null;
  title?: string | null;
  description?: string | null;
  workplaceType?: WorkplaceType | null;
}

export interface GeoEligibilityResult {
  eligible: boolean;
  countryCode: string;
  workplaceType: WorkplaceType;
  reason: string;
}

/**
 * Shared Mexico & Mexico/LatAm/Worldwide-remote eligibility filter for
 * Ingest Pipeline Layers 1–4.
 */
export function isMexicoOrLatamEligible(
  input: GeoEligibilityInput
): GeoEligibilityResult {
  const workplaceType =
    input.workplaceType ??
    detectWorkplaceType(input.location, input.title, input.description);
  const location = normalizeText(input.location);
  const title = normalizeText(input.title);

  if (isMexicoLocation(location) || isMexicoLocation(title)) {
    return {
      eligible: true,
      countryCode: "MX",
      workplaceType,
      reason: "mexico_location",
    };
  }

  if (workplaceType === "remote") {
    const combinedLocation = `${location} ${title}`.trim();
    const restrictedElsewhere = NON_MEXICO_EXCLUSIVE_PATTERNS.some((re) =>
      re.test(combinedLocation)
    );
    if (restrictedElsewhere) {
      return {
        eligible: false,
        countryCode: "MX",
        workplaceType,
        reason: "remote_restricted_non_mexico",
      };
    }

    const matchesLatamOrWorldwide = LATAM_OR_WORLDWIDE_REMOTE_PATTERNS.some((re) =>
      re.test(combinedLocation)
    );
    if (matchesLatamOrWorldwide) {
      return {
        eligible: true,
        countryCode: "MX",
        workplaceType: "remote",
        reason: "remote_latam_or_worldwide",
      };
    }
  }

  return {
    eligible: false,
    countryCode: "MX",
    workplaceType,
    reason: "non_mexico_location",
  };
}
