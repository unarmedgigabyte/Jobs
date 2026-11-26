const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const URL_RE = /\bhttps?:\/\/[^\s)<>]+/gi;

export function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripEmailsAndUrls(text: string): string {
  return text.replace(EMAIL_RE, " ").replace(URL_RE, " ");
}

/**
 * Builds a Unicode-aware, token-boundary-safe regular expression for a skill or
 * keyword token (handles punctuation skills like C++, C#, .NET, Node.js, Power BI,
 * SQL, R without false substring matches like nx->nginx, lean->clean, sap->asap).
 */
export function buildSkillTokenRegex(skill: string): RegExp {
  const trimmed = skill.trim();
  const escaped = trimmed
    .split(/\s+/)
    .map((part) => escapeRegex(part))
    .join("\\s+");

  // Special case: single-letter "R" must not match "R&D"
  if (trimmed.toLowerCase() === "r") {
    return new RegExp(
      "(?<![\\p{L}\\p{N}_+#.-])r(?![\\p{L}\\p{N}_+#]|\\.[\\p{L}\\p{N}]|\\s*&\\s*d\\b)",
      "iu"
    );
  }

  // Leading boundary: disallow alphanumeric, underscore, +, #, or dot before token
  // For leading-dot skills like ".NET", also forbid '@' and '-' before the dot
  const leading = trimmed.startsWith(".")
    ? "(?<![\\p{L}\\p{N}_@.-])"
    : "(?<![\\p{L}\\p{N}_+#.])";

  // Trailing boundary: disallow alphanumeric, underscore, +, #, or dot-followed-by-alnum
  // (so "SQL." or "C++." at sentence end still matches, while "file.net" / "node.js" won't leak)
  const trailing = "(?![\\p{L}\\p{N}_+#]|\\.[\\p{L}\\p{N}])";

  return new RegExp(`${leading}${escaped}${trailing}`, "iu");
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
  if (trimmed.toLowerCase() === "go") {
    if (/(?<![\p{L}\p{N}_+#.])golang(?![\p{L}\p{N}_+#]|\.[a-z0-9])/iu.test(cleanedText)) {
      return true;
    }
    return /(?<![\p{L}\p{N}_+#.])Go(?![\p{L}\p{N}_+#]|\.[a-z0-9])(?!\s+(?:to|live|beyond|through|into|back|with|from|on|in|for|up|down|out|about|around)\b)/u.test(
      cleanedText
    );
  }

  const regex = buildSkillTokenRegex(trimmed);
  if (regex.test(cleanedText)) return true;

  // Fallback diacritic-insensitive check (e.g., "analítica" vs "analitica")
  const foldedText = stripDiacritics(cleanedText);
  const foldedSkill = stripDiacritics(trimmed);
  if (foldedSkill !== trimmed || foldedText !== cleanedText) {
    return buildSkillTokenRegex(foldedSkill).test(foldedText);
  }

  return false;
}
