const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  mdash: "—",
  ndash: "–",
  bull: "•",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
};

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower in NAMED_ENTITIES) {
      return NAMED_ENTITIES[lower];
    }
    if (lower.startsWith("#x")) {
      const codePoint = Number.parseInt(lower.slice(2), 16);
      if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return match;
    }
    if (lower.startsWith("#")) {
      const codePoint = Number.parseInt(lower.slice(1), 10);
      if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return match;
    }
    return match;
  });
}

/**
 * Strips raw HTML markup (including script/style blocks) from a Job Posting
 * description and formats paragraphs and list items into clean, readable text.
 */
export function sanitizeJobDescription(raw?: string | null): string {
  if (!raw) return "";

  let text = raw
    .replace(/\r\n?/g, "\n")
    // Remove script, style, and HTML comments including their bodies
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    // Convert list items and line breaks into readable plain text structure
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/(?:p|div|section|article|h[1-6]|ul|ol|tr|blockquote)>/gi, "\n\n")
    .replace(/<(?:p|div|section|article|h[1-6]|ul|ol|tr|blockquote)\b[^>]*>/gi, "\n")
    // Strip remaining HTML tags (only tags beginning with a letter or '/')
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s+[^<>]*)?\/?>/gi, "");

  text = decodeHtmlEntities(text);

  // Normalize horizontal whitespace per line and collapse excessive blank lines
  const lines = text
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());

  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
