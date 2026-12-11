const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_RE = /\bhttps?:\/\/[^\s)<>]+/gi;
const NON_ASCII_RE = /[^\x00-\x7F]/;
const R_TOKEN_RE =
  /(?<![\p{L}\p{N}_+#.-])r(?![\p{L}\p{N}_+#]|\.[\p{L}\p{N}]|\s*&\s*d\b)/iu;
const GO_LANG_RE = /(?<![\p{L}\p{N}_+#.])golang(?![\p{L}\p{N}_+#]|\.[a-z0-9])/iu;
const GO_UPPER_RE =
  /(?<![\p{L}\p{N}_+#.])Go(?![\p{L}\p{N}_+#]|\.[a-z0-9])(?!\s+(?:to|live|beyond|through|into|back|with|from|on|in|for|up|down|out|about|around)\b)/u;

const MAX_REGEX_CACHE_SIZE = 4096;
const SKILL_REGEX_CACHE = new Map<string, RegExp>();
const FOLDED_SKILL_CACHE = new Map<string, string>();
const NORMALIZED_SKILL_NEEDLE_CACHE = new Map<string, string>();

export function stripDiacritics(value: string): string {
  if (!NON_ASCII_RE.test(value)) return value;
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripEmailsAndUrls(text: string): string {
  return text.replace(EMAIL_RE, " ").replace(URL_RE, " ");
}

function normalizeSkillCacheKey(skill: string): string {
  return skill.trim().replace(/\s+/g, " ").toLowerCase();
}

function getFoldedSkill(trimmedSkill: string): string {
  const cached = FOLDED_SKILL_CACHE.get(trimmedSkill);
  if (cached !== undefined) return cached;
  const folded = stripDiacritics(trimmedSkill);
  if (FOLDED_SKILL_CACHE.size >= MAX_REGEX_CACHE_SIZE) {
    FOLDED_SKILL_CACHE.clear();
  }
  FOLDED_SKILL_CACHE.set(trimmedSkill, folded);
  return folded;
}

function getNormalizedSkillNeedle(foldedSkill: string): string {
  const cached = NORMALIZED_SKILL_NEEDLE_CACHE.get(foldedSkill);
  if (cached !== undefined) return cached;
  const needle = foldedSkill.toLowerCase().replace(/\s+/g, " ");
  if (NORMALIZED_SKILL_NEEDLE_CACHE.size >= MAX_REGEX_CACHE_SIZE) {
    NORMALIZED_SKILL_NEEDLE_CACHE.clear();
  }
  NORMALIZED_SKILL_NEEDLE_CACHE.set(foldedSkill, needle);
  return needle;
}

/**
 * Builds (and caches) a Unicode-aware, token-boundary-safe regular expression for
 * a skill or keyword token (handles punctuation skills like C++, C#, .NET, Node.js,
 * Power BI, SQL, R without false substring matches like nx->nginx, lean->clean, sap->asap).
 */
export function buildSkillTokenRegex(skill: string): RegExp {
  const cacheKey = normalizeSkillCacheKey(skill);
  const cached = SKILL_REGEX_CACHE.get(cacheKey);
  if (cached) return cached;

  // Special case: single-letter "R" must not match "R&D"
  if (cacheKey === "r") {
    SKILL_REGEX_CACHE.set(cacheKey, R_TOKEN_RE);
    return R_TOKEN_RE;
  }

  const escaped = cacheKey
    .split(" ")
    .map((part) => escapeRegex(part))
    .join("\\s+");

  // Leading boundary: disallow alphanumeric, underscore, +, #, or dot before token
  // For leading-dot skills like ".NET", also forbid '@' and '-' before the dot
  const leading = cacheKey.startsWith(".")
    ? "(?<![\\p{L}\\p{N}_@.-])"
    : "(?<![\\p{L}\\p{N}_+#.])";

  // Trailing boundary: disallow alphanumeric, underscore, +, #, or dot-followed-by-alnum
  // (so "SQL." or "C++." at sentence end still matches, while "file.net" / "node.js" won't leak)
  const trailing = "(?![\\p{L}\\p{N}_+#]|\\.[\\p{L}\\p{N}])";

  const regex = new RegExp(`${leading}${escaped}${trailing}`, "iu");
  if (SKILL_REGEX_CACHE.size >= MAX_REGEX_CACHE_SIZE) {
    SKILL_REGEX_CACHE.clear();
  }
  SKILL_REGEX_CACHE.set(cacheKey, regex);
  return regex;
}

export interface SkillTextMatcher {
  has: (skill: string) => boolean;
}

/**
 * Pre-folds diacritics once per document and lazily strips emails/URLs at most once
 * for leading-dot skills (e.g. `.NET`), making repeated catalog checks orders of
 * magnitude faster with 100% parity against `hasSkillToken`.
 */
export function createSkillMatcher(text: string): SkillTextMatcher {
  if (!text) {
    return { has: () => false };
  }

  const raw = text;
  const foldedRaw = stripDiacritics(raw);
  const rawHasDiacritics = foldedRaw !== raw;
  const foldedCompactLower = foldedRaw.toLowerCase().replace(/\s+/g, " ");

  let cleanedRaw: string | null = null;
  let foldedCleaned: string | null = null;

  const getCleaned = () => {
    if (cleanedRaw === null) {
      cleanedRaw = stripEmailsAndUrls(raw);
    }
    return cleanedRaw;
  };

  const getFoldedCleaned = () => {
    if (foldedCleaned === null) {
      const cleaned = getCleaned();
      foldedCleaned = rawHasDiacritics ? stripDiacritics(cleaned) : cleaned;
    }
    return foldedCleaned;
  };

  return {
    has(skill: string): boolean {
      const trimmed = skill.trim();
      if (!trimmed) return false;

      // Special handling for "Go" in free text so English verbs like "go to market" or
      // "go live" do not trigger false positives; match "Golang" or standalone uppercase "Go".
      if (trimmed.length === 2 && trimmed.toLowerCase() === "go") {
        if (!foldedCompactLower.includes("go")) return false;
        if (GO_LANG_RE.test(raw)) return true;
        return GO_UPPER_RE.test(raw);
      }

      const foldedSkill = getFoldedSkill(trimmed);
      const needle = getNormalizedSkillNeedle(foldedSkill);
      if (!foldedCompactLower.includes(needle)) {
        return false;
      }

      const isLeadingDot = trimmed.startsWith(".");
      const foldedTarget = isLeadingDot ? getFoldedCleaned() : foldedRaw;
      return buildSkillTokenRegex(foldedSkill).test(foldedTarget);
    },
  };
}

/**
 * Checks whether a text contains a skill or keyword token with safe token boundaries.
 */
export function hasSkillToken(text: string, skill: string): boolean {
  const trimmed = skill.trim();
  if (!text || !trimmed) return false;

  const cleanedText = trimmed.startsWith(".") ? stripEmailsAndUrls(text) : text;

  // Special handling for "Go" in free text so English verbs like "go to market" or
  // "go live" do not trigger false positives; match "Golang" or standalone uppercase "Go".
  if (trimmed.length === 2 && trimmed.toLowerCase() === "go") {
    if (GO_LANG_RE.test(cleanedText)) {
      return true;
    }
    return GO_UPPER_RE.test(cleanedText);
  }

  const regex = buildSkillTokenRegex(trimmed);
  if (regex.test(cleanedText)) return true;

  // Fallback diacritic-insensitive check (e.g., "analítica" vs "analitica")
  const foldedSkill = getFoldedSkill(trimmed);
  const foldedText = stripDiacritics(cleanedText);
  if (foldedSkill !== trimmed || foldedText !== cleanedText) {
    return buildSkillTokenRegex(foldedSkill).test(foldedText);
  }

  return false;
}
