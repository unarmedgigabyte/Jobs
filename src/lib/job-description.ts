import { stripDiacritics } from "@/lib/skill-match";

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
  middot: "·",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  laquo: "«",
  raquo: "»",
  iquest: "¿",
  iexcl: "¡",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  ntilde: "ñ",
  uuml: "ü",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  Ntilde: "Ñ",
  Uuml: "Ü",
  ccedil: "ç",
  Ccedil: "Ç",
};

/**
 * Windows-1252 characters in 0x80–0x9F mapped back to their single-byte values
 * so UTF-8 text accidentally decoded as Windows-1252 / Latin-1 can be recovered.
 */
const WIN1252_REVERSE: Record<number, number> = {
  0x20ac: 0x80,
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85,
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x017d: 0x8e,
  0x2018: 0x91,
  0x2019: 0x92,
  0x201c: 0x93,
  0x201d: 0x94,
  0x2022: 0x95,
  0x2013: 0x96,
  0x2014: 0x97,
  0x02dc: 0x98,
  0x2122: 0x99,
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x017e: 0x9e,
  0x0178: 0x9f,
};

const MOJIBAKE_CANDIDATE_RE =
  /(?:Ã[\u0080-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013-\u203a\u20ac\u2122]|Â[\u0080-\u00bf]|â[\u0080-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013-\u203a\u20ac\u2122]{1,2}|ð[\u0080-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013-\u203a\u20ac\u2122]{2,3})+/g;

const STRAY_NBSP_MOJIBAKE_RE = /(?<![\p{L}])Â(?= )/gu;
const UTF8_FATAL_DECODER = new TextDecoder("utf-8", { fatal: true });

function charToWin1252Byte(codePoint: number): number | null {
  if (codePoint <= 0xff) return codePoint;
  return WIN1252_REVERSE[codePoint] ?? null;
}

/**
 * Repairs common UTF-8-decoded-as-Windows-1252/Latin-1 mojibake sequences
 * (e.g. `MÃ©xico` -> `México`, `aÃ±os` -> `años`, `â€”` -> `—`, `Â¿` -> `¿`)
 * while leaving valid UTF-8 text untouched.
 */
export function repairMojibake(input: string): string {
  if (!input) return "";
  if (!/[ÃÂâð]/.test(input)) return input;

  const decoded = input.replace(MOJIBAKE_CANDIDATE_RE, (chunk) => {
    const bytes: number[] = [];
    for (let i = 0; i < chunk.length; i++) {
      const byte = charToWin1252Byte(chunk.charCodeAt(i));
      if (byte === null) return chunk;
      bytes.push(byte);
    }
    try {
      const recovered = UTF8_FATAL_DECODER.decode(new Uint8Array(bytes));
      if (!recovered || recovered.includes("\uFFFD")) return chunk;
      return recovered;
    } catch {
      return chunk;
    }
  });

  return decoded.replace(STRAY_NBSP_MOJIBAKE_RE, "");
}

function decodeHtmlEntitiesOnce(input: string): string {
  return input.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity: string) => {
      if (entity in NAMED_ENTITIES) {
        return NAMED_ENTITIES[entity];
      }
      const lower = entity.toLowerCase();
      if (lower in NAMED_ENTITIES) {
        return NAMED_ENTITIES[lower];
      }
      if (lower.startsWith("#x")) {
        const codePoint = Number.parseInt(lower.slice(2), 16);
        if (
          Number.isFinite(codePoint) &&
          codePoint > 0 &&
          codePoint <= 0x10ffff
        ) {
          return String.fromCodePoint(codePoint);
        }
        return match;
      }
      if (lower.startsWith("#")) {
        const codePoint = Number.parseInt(lower.slice(1), 10);
        if (
          Number.isFinite(codePoint) &&
          codePoint > 0 &&
          codePoint <= 0x10ffff
        ) {
          return String.fromCodePoint(codePoint);
        }
        return match;
      }
      return match;
    }
  );
}

/**
 * Decodes HTML entities up to two passes so double-encoded ATS payloads
 * (e.g. `&amp;lt;p&amp;gt;`) are normalized before tag sanitization.
 */
export function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes("&")) return input;
  const firstPass = decodeHtmlEntitiesOnce(input);
  if (firstPass === input || !firstPass.includes("&")) {
    return firstPass;
  }
  return decodeHtmlEntitiesOnce(firstPass);
}

function prepareRawDescription(raw: string): string {
  // Decode HTML entities BEFORE tag sanitization so encoded HTML (e.g. Greenhouse &lt;p&gt;)
  // and encoded script blocks are parsed & stripped cleanly, then repair mojibake.
  const entityDecoded = decodeHtmlEntities(raw.replace(/\r\n?/g, "\n"));
  return repairMojibake(entityDecoded).replace(/\u00a0/g, " ");
}

function stripDangerousBlocks(input: string): string {
  return input
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, " ")
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, " ")
    .replace(/<embed\b[^>]*>[\s\S]*?<\/embed>/gi, " ")
    .replace(/<embed\b[^>]*\/?>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
}

const ALLOWED_SEMANTIC_HTML_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "ul",
  "ol",
  "li",
  "strong",
  "b",
  "em",
  "i",
  "br",
]);

const CONTAINER_WRAPPER_TAGS = new Set(["div", "section", "article", "blockquote"]);
const BLOCK_CHILD_TAG_RE = /<(?:h[1-6]|p|ul|ol|li|div|section|article|blockquote)\b/i;

/**
 * Sanitizes a raw Job Posting description while preserving safe semantic HTML
 * headings, lists, paragraphs, and emphasis tags (h1-h6, p, ul, ol, li, strong,
 * b, em, i, br) stripped of unsafe or noisy attributes for downstream block parsing.
 */
export function sanitizeJobDescriptionHtml(raw?: string | null): string {
  if (!raw) return "";
  const prepared = stripDangerousBlocks(prepareRawDescription(raw));

  // Plain-text descriptions pass through with normalized whitespace
  if (!/<[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>/i.test(prepared)) {
    return prepared
      .replace(/[ \t\f\v]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  // Convert leaf <div>/<section>/<article> elements (containing no nested block tags) to <p>
  let normalized = prepared;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = normalized.replace(
      /<(div|section|article)\b[^>]*>([\s\S]*?)<\/\1>/gi,
      (_match, _tag: string, inner: string) => {
        if (BLOCK_CHILD_TAG_RE.test(inner)) {
          return `\n${inner}\n`;
        }
        const trimmedInner = inner.trim();
        return trimmedInner ? `<p>${trimmedInner}</p>` : "";
      }
    );
    if (next === normalized) break;
    normalized = next;
  }

  // Strip attributes on allowed semantic tags and drop all non-semantic tags
  const cleaned = normalized
    .replace(/<\/?\s*([a-z][a-z0-9-]*)(?:\s+[^<>]*)?\s*\/?>/gi, (match, rawTag: string) => {
      const tag = rawTag.toLowerCase();
      const isClose = match.startsWith("</");
      if (tag === "br") return isClose ? "" : "<br>";
      if (ALLOWED_SEMANTIC_HTML_TAGS.has(tag)) {
        return isClose ? `</${tag}>` : `<${tag}>`;
      }
      if (CONTAINER_WRAPPER_TAGS.has(tag) || tag === "tr" || tag === "dt" || tag === "dd") {
        return isClose ? "\n" : "\n";
      }
      return "";
    })
    .replace(/<p>\s*<\/p>/gi, "")
    .replace(/<li>\s*<\/li>/gi, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return cleaned;
}

const HEADING_MARKER_OPEN = "\u0002H\u0002";
const HEADING_MARKER_CLOSE = "\u0003H\u0003";
const LIST_ITEM_MARKER = "\u0002LI\u0002";

const UNICODE_BULLET_GLYPHS = "•●◦▪▸►‣⁃·○■□❖➢➤✓✔";
const PLAIN_BULLET_RE = new RegExp(
  `^(?:[${UNICODE_BULLET_GLYPHS}]\\s*(.+)|(?:[\\-*–—]|o)\\s+(.+))$`
);
const NUMBERED_BULLET_RE = /^\d{1,2}[.)]\s+(.+)$/;
const INLINE_MULTI_BULLET_GLYPH_RE = /[•●▪◦]/;
const INLINE_MULTI_BULLET_SPLIT_RE = /\s*[•●▪◦]\s*/;

const INLINE_WRAPPER_TAG = "(?:span|em|i|u|font|mark|small|big)";
const NESTED_BOLD_BLOCK_RE = new RegExp(
  `<(?:p|div)\\b[^>]*>\\s*(?:<${INLINE_WRAPPER_TAG}\\b[^>]*>\\s*)*<(?:strong|b)\\b[^>]*>([\\s\\S]*?)<\\/(?:strong|b)>(?:\\s*:?\\s*<\\/${INLINE_WRAPPER_TAG}>)*\\s*:?\\s*<\\/(?:p|div)>`,
  "gi"
);
const INLINE_LEADING_BOLD_BR_RE = new RegExp(
  `(<(?:p|div)\\b[^>]*>\\s*)(?:<${INLINE_WRAPPER_TAG}\\b[^>]*>\\s*)*<(?:strong|b)\\b[^>]*>([\\s\\S]*?)<\\/(?:strong|b)>(?:\\s*:?\\s*<\\/${INLINE_WRAPPER_TAG}>)*\\s*:?\\s*<br\\s*\\/?>`,
  "gi"
);
const INLINE_LEADING_BOLD_COLON_RE = new RegExp(
  `<(?:p|div)\\b[^>]*>\\s*(?:<${INLINE_WRAPPER_TAG}\\b[^>]*>\\s*)*<(?:strong|b)\\b[^>]*>([^<]{3,75}:)<\\/(?:strong|b)>(?:\\s*<\\/${INLINE_WRAPPER_TAG}>)*\\s+([\\s\\S]*?)<\\/(?:p|div)>`,
  "gi"
);
const STANDALONE_BOLD_BEFORE_LIST_RE =
  /<(?:strong|b)\b[^>]*>([^<]{3,85})<\/(?:strong|b)>\s*(?=<(?:ul|ol)\b)/gi;

function matchPlainBullet(line: string): string | null {
  const match = line.match(PLAIN_BULLET_RE);
  if (!match) return null;
  const text = (match[1] ?? match[2] ?? "").trim();
  return text || null;
}

function expandInlineMultiBullets(line: string): string[] {
  if (!INLINE_MULTI_BULLET_GLYPH_RE.test(line)) return [line];
  if (line.includes(HEADING_MARKER_OPEN)) return [line];

  const isMarkedLi = line.startsWith(LIST_ITEM_MARKER);
  const content = isMarkedLi ? line.slice(LIST_ITEM_MARKER.length).trim() : line;
  const glyphMatches = content.match(/[•●▪◦]/g);
  if (!glyphMatches || glyphMatches.length < 2) {
    return [line];
  }

  const parts = content
    .split(INLINE_MULTI_BULLET_SPLIT_RE)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length < 2) return [line];

  return parts.map((part) => `• ${part}`);
}

function unwrapNestedBlocksInsideListItems(html: string): string {
  // Unwrap <p>/<div> wrappers inside <li>...</li> so <li><p>Item</p></li> keeps its list marker
  let result = html
    .replace(/(<li\b[^>]*>)(?:\s*<(?:p|div)\b[^>]*>)+/gi, "$1")
    .replace(/(?:<\/(?:p|div)>\s*)+(<\/li>)/gi, "$1");

  // Join inner </p><p> or </div><div> inside leaf <li>...</li> blocks cleanly
  result = result.replace(
    /<li\b[^>]*>((?:(?!<\/?li\b|<\/?(?:ul|ol)\b)[\s\S])*?)<\/li>/gi,
    (_match, inner: string) => {
      const normalizedInner = inner
        .replace(/<\/(?:p|div)>\s*<(?:p|div)\b[^>]*>/gi, " ")
        .replace(/<\/?(?:p|div)\b[^>]*>/gi, " ");
      return `<li>${normalizedInner}</li>`;
    }
  );

  return result;
}

function extractInlineBoldHeadingText(inner: string): string | null {
  const plain = inner
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s+[^<>]*)?\/?>/gi, "")
    .replace(/\s+/g, " ")
    .replace(/:+$/, "")
    .trim();
  if (plain.length < 3 || plain.length > 90) return null;
  if (/[.!]$/.test(plain)) return null;
  return plain;
}

export type JobDescriptionBlock =
  | { type: "heading"; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] };

function isLikelyPlainHeading(line: string, nextNonEmptyLine?: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 90) return false;
  if (PLAIN_BULLET_RE.test(trimmed) || NUMBERED_BULLET_RE.test(trimmed)) {
    return false;
  }

  const withoutColon = trimmed.replace(/:+$/, "").trim();
  if (!withoutColon || withoutColon.length < 3) return false;

  if (classifyJobHeadingSection(withoutColon) !== null) {
    return true;
  }

  // Trailing colon on a short header phrase (e.g. "Our Engineering Culture:")
  if (
    trimmed.endsWith(":") &&
    withoutColon.length <= 65 &&
    !/[.!]/.test(withoutColon) &&
    withoutColon.split(/\s+/).length <= 8
  ) {
    return true;
  }

  // Short title-like line followed immediately by a bullet list
  if (
    nextNonEmptyLine &&
    (PLAIN_BULLET_RE.test(nextNonEmptyLine) || NUMBERED_BULLET_RE.test(nextNonEmptyLine)) &&
    withoutColon.length <= 55 &&
    !/[.!]$/.test(withoutColon) &&
    withoutColon.split(/\s+/).length <= 7
  ) {
    return true;
  }

  return false;
}

/**
 * Strips raw HTML markup (including entity-encoded HTML, script/style blocks, and
 * mojibake) from a Job Posting description and formats paragraphs and list items
 * into clean, readable plain text.
 */
export function sanitizeJobDescription(raw?: string | null): string {
  if (!raw) return "";

  const text = stripDangerousBlocks(prepareRawDescription(raw))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/(?:p|div|section|article|h[1-6]|ul|ol|tr|blockquote)>/gi, "\n\n")
    .replace(/<(?:p|div|section|article|h[1-6]|ul|ol|tr|blockquote)\b[^>]*>/gi, "\n")
    // Strip remaining HTML tags (only tags beginning with a letter or '/')
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s+[^<>]*)?\/?>/gi, "");

  // Normalize horizontal whitespace per line and collapse excessive blank lines
  const lines = text
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());

  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Parses a raw HTML or sanitized plain-text Job Posting description into safe,
 * structured semantic blocks (headings, paragraphs, and bullet lists) for clean
 * rich-text rendering without newline flattening or unsafe HTML injection.
 */
export function parseJobDescriptionBlocks(
  raw?: string | null
): JobDescriptionBlock[] {
  if (!raw) return [];

  let prepared = unwrapNestedBlocksInsideListItems(
    stripDangerousBlocks(prepareRawDescription(raw))
  );

  // Mark explicit semantic headings from HTML before stripping inline tags
  prepared = prepared
    .replace(
      /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi,
      (_match, inner: string) =>
        `\n\n${HEADING_MARKER_OPEN}${inner}${HEADING_MARKER_CLOSE}\n\n`
    )
    .replace(NESTED_BOLD_BLOCK_RE, (_match, inner: string) => {
      const plain = extractInlineBoldHeadingText(inner);
      if (plain) {
        return `\n\n${HEADING_MARKER_OPEN}${plain}${HEADING_MARKER_CLOSE}\n\n`;
      }
      return `\n\n${inner}\n\n`;
    })
    .replace(INLINE_LEADING_BOLD_BR_RE, (match, openTag: string, inner: string) => {
      const plain = extractInlineBoldHeadingText(inner);
      if (plain && plain.split(/\s+/).length <= 10) {
        return `\n\n${HEADING_MARKER_OPEN}${plain}${HEADING_MARKER_CLOSE}\n\n${openTag}`;
      }
      return match;
    })
    .replace(INLINE_LEADING_BOLD_COLON_RE, (match, headingRaw: string, rest: string) => {
      const plain = extractInlineBoldHeadingText(headingRaw);
      if (plain && plain.split(/\s+/).length <= 8) {
        return `\n\n${HEADING_MARKER_OPEN}${plain}${HEADING_MARKER_CLOSE}\n\n<p>${rest}</p>`;
      }
      return match;
    })
    .replace(STANDALONE_BOLD_BEFORE_LIST_RE, (match, inner: string) => {
      const plain = extractInlineBoldHeadingText(inner);
      if (plain && plain.split(/\s+/).length <= 10) {
        return `\n\n${HEADING_MARKER_OPEN}${plain}${HEADING_MARKER_CLOSE}\n\n`;
      }
      return match;
    })
    .replace(/<br\s*\/?>\s*<br\s*\/?>/gi, "\n\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, `\n${LIST_ITEM_MARKER}`)
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/(?:p|div|section|article|ul|ol|tr|blockquote)>/gi, "\n\n")
    .replace(/<(?:p|div|section|article|ul|ol|tr|blockquote)\b[^>]*>/gi, "\n")
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s+[^<>]*)?\/?>/gi, "");

  const rawLines = prepared
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim())
    .flatMap((line) => (line ? expandInlineMultiBullets(line) : [""]));

  const blocks: JobDescriptionBlock[] = [];
  let pendingParagraphLines: string[] = [];
  let pendingListItems: string[] = [];

  const flushParagraph = () => {
    if (pendingParagraphLines.length === 0) return;
    const text = pendingParagraphLines.join(" ").replace(/\s+/g, " ").trim();
    if (text) {
      blocks.push({ type: "paragraph", text });
    }
    pendingParagraphLines = [];
  };

  const flushList = () => {
    if (pendingListItems.length === 0) return;
    blocks.push({ type: "list", items: pendingListItems });
    pendingListItems = [];
  };

  const isListLine = (candidate?: string): boolean => {
    if (!candidate) return false;
    return (
      candidate.startsWith(LIST_ITEM_MARKER) ||
      PLAIN_BULLET_RE.test(candidate) ||
      NUMBERED_BULLET_RE.test(candidate)
    );
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!line) {
      flushParagraph();
      // Keep consecutive bullet items in one list even when separated by blank lines
      let nextNonEmpty: string | undefined;
      for (let j = i + 1; j < rawLines.length; j++) {
        if (rawLines[j]) {
          nextNonEmpty = rawLines[j];
          break;
        }
      }
      if (!isListLine(nextNonEmpty)) {
        flushList();
      }
      continue;
    }

    // Explicit HTML heading marker
    if (line.includes(HEADING_MARKER_OPEN)) {
      flushParagraph();
      flushList();
      const headingText = line
        .replaceAll(HEADING_MARKER_OPEN, "")
        .replaceAll(HEADING_MARKER_CLOSE, "")
        .replace(/:+$/, "")
        .trim();
      if (headingText) {
        blocks.push({ type: "heading", text: headingText });
      }
      continue;
    }

    // Explicit HTML <li> marker
    if (line.startsWith(LIST_ITEM_MARKER)) {
      flushParagraph();
      const rawItem = line.slice(LIST_ITEM_MARKER.length).trim();
      const strippedBullet = matchPlainBullet(rawItem) ?? rawItem;
      if (strippedBullet) {
        pendingListItems.push(strippedBullet);
      }
      continue;
    }

    // Plain-text bullet or numbered item
    const plainBullet = matchPlainBullet(line);
    const numberedMatch = plainBullet ? null : line.match(NUMBERED_BULLET_RE);
    const itemText = plainBullet ?? numberedMatch?.[1]?.trim() ?? null;
    if (itemText) {
      flushParagraph();
      pendingListItems.push(itemText);
      continue;
    }

    // Find next non-empty line for plain-text heading heuristic
    let nextNonEmpty: string | undefined;
    for (let j = i + 1; j < rawLines.length; j++) {
      if (rawLines[j]) {
        nextNonEmpty = rawLines[j];
        break;
      }
    }

    if (isLikelyPlainHeading(line, nextNonEmpty)) {
      const isRecognizedHeading =
        classifyJobHeadingSection(line.replace(/:+$/, "").trim()) !== null;
      const followedByBullet = Boolean(
        nextNonEmpty &&
          (nextNonEmpty.startsWith(LIST_ITEM_MARKER) ||
            Boolean(matchPlainBullet(nextNonEmpty)) ||
            NUMBERED_BULLET_RE.test(nextNonEmpty))
      );
      if (
        pendingParagraphLines.length === 0 ||
        isRecognizedHeading ||
        (line.endsWith(":") && followedByBullet)
      ) {
        flushParagraph();
        flushList();
        const headingText = line.replace(/:+$/, "").trim();
        if (headingText) {
          blocks.push({ type: "heading", text: headingText });
        }
        continue;
      }
    }

    flushList();
    pendingParagraphLines.push(line);
  }

  flushParagraph();
  flushList();

  return blocks;
}

export type StructuredJobSectionKey =
  | "overview"
  | "responsibilities"
  | "requirements"
  | "niceToHave"
  | "compensation"
  | "other";

export interface StructuredJobSection {
  key: StructuredJobSectionKey;
  id?: string;
  title: string;
  bullets: string[];
}

export interface StructuredJobDescriptionSummary {
  sections: StructuredJobSection[];
  boilerplateCount: number;
  hasStructuredBullets: boolean;
}

const SECTION_TITLES: Record<Exclude<StructuredJobSectionKey, "other">, string> = {
  overview: "Overview",
  responsibilities: "Tasks / Responsibilities",
  requirements: "Requirements",
  niceToHave: "Nice to Have",
  compensation: "Compensation & Benefits",
};

const SECTION_ORDER: readonly Exclude<StructuredJobSectionKey, "other">[] = [
  "overview",
  "responsibilities",
  "requirements",
  "niceToHave",
  "compensation",
];

const HEADING_OVERVIEW_RE =
  /\b(?:about\s+(?:the|this)\s+(?:role|position|job|opportunity|team)|(?:role|position|job|team)\s+(?:summary|overview|description)|(?:the\s+)?opportunity|overview|summary|introduction|acerca\s+de(?:l|\s+la)\s+(?:rol|puesto|posicion|vacante|equipo)|sobre\s+(?:el|la)\s+(?:rol|puesto|posicion|vacante|equipo)|resumen(?:\s+del\s+(?:rol|puesto))?|descripcion(?:\s+del\s+(?:rol|puesto|cargo))?|introduccion)\b/i;

const HEADING_NICE_RE =
  /\b(?:nice[\s-]+to[\s-]+haves?|preferred(?:\s+(?:qualifications?|skills?|experience|background))?|bonus(?:\s+(?:points?|skills?|qualifications?))?|good[\s-]+to[\s-]+have|desirable|extra\s+credit|it(?:'|’)?s\s+a\s+plus|a\s+plus|plus\s+skills?|deseables?|conocimientos\s+deseables|requisitos\s+deseables|habilidades\s+deseables|seria\s+un\s+plus|valorable|opcionales?|plus)\b/i;

const HEADING_COMPENSATION_RE =
  /\b(?:compensation(?:\s*(?:&|and)\s*benefits)?|benefits(?:\s*(?:&|and)\s*(?:perks|compensation))?|perks(?:\s*(?:&|and)\s*benefits)?|what\s+we\s+offer|salary(?:\s*(?:&|and)\s*benefits)?|total\s+rewards|rewards|why\s+you(?:'|’)?ll\s+love\s+working\s+here|our\s+benefits|beneficios|ofrecemos|prestaciones|compensacion|sueldo|salario|lo\s+que\s+ofrecemos|que\s+ofrecemos|paquete\s+de\s+compensacion)\b/i;

const HEADING_REQUIREMENTS_RE =
  /\b(?:requirements?|required(?:\s+(?:skills?|qualifications?|experience))?|(?:minimum|basic|essential|core|technical)\s+(?:qualifications?|requirements?|skills?)|qualifications?|who\s+you\s+are|who\s+we(?:'|’)?re\s+looking\s+for|who\s+we\s+are\s+looking\s+for|what\s+we(?:'|’)?re\s+looking\s+for|what\s+we\s+are\s+looking\s+for|what\s+you(?:'|’)?(?:ll|\s+will)?\s+(?:bring|need)|about\s+you|your\s+(?:background|profile|skills|qualifications?|experience)|must[\s-]+haves?|skills?(?:\s*(?:&|and)\s*experience)?|experience\s*(?:&|and)\s*skills?|tech(?:nical)?\s+stack|requisitos(?:\s+(?:minimos|indispensables|basicos|deseados|del\s+puesto|tecnicos))?|perfil(?:\s+(?:buscado|requerido|ideal|del\s+candidato))?|lo\s+que\s+(?:buscamos|necesitas|requerimos)|que\s+(?:buscamos|necesitas|requerimos)|quien\s+eres|habilidades(?:\s+(?:tecnicas|requeridas))?|conocimientos(?:\s+(?:tecnicos|requeridos))?|experiencia\s+(?:requerida|necesaria|minima)|tu\s+perfil)\b/i;

const HEADING_RESPONSIBILITIES_RE =
  /\b(?:(?:key|core|main|primary|job|role|your)?\s*responsibilities|what\s+you(?:'|’)?(?:ll|\s+will)\s+(?:do|be\s+doing|work\s+on|own)|in\s+this\s+role\s+you\s+will|day[\s-]+to[\s-]+day|the\s+role|role\s+overview|your\s+(?:role|impact|mission|duties)|how\s+you(?:'|’)?(?:ll|\s+will)\s+make\s+an\s+impact|duties|responsabilidades(?:\s+(?:principales|del\s+puesto|clave))?|tus\s+(?:responsabilidades|funciones)|funciones(?:\s+(?:principales|del\s+puesto))?|lo\s+que\s+haras|que\s+haras|en\s+tu\s+dia\s+a\s+dia|actividades(?:\s+(?:principales|del\s+puesto))?|objetivo\s+del\s+puesto|tu\s+rol)\b/i;

const HEADING_BOILERPLATE_RE =
  /\b(?:about\s+(?:us|the\s+company|our\s+company|the\s+organization)|company\s+(?:overview|profile|background)|who\s+we\s+are|our\s+(?:company|mission|culture|values|story|vision)|why\s+(?:join\s+us|work\s+(?:with|for)\s+us|work\s+here)|equal\s+(?:employment\s+)?opportunity|eeo(?:\s+statement)?|affirmative\s+action|diversity(?:\s*(?:&|and|e)\s*(?:inclusion|equity|belonging))?|inclusion\s*(?:&|and)\s*diversity|notice\s+to\s+applicants|privacy(?:\s+(?:notice|policy))?|legal(?:\s+notice)?|acerca\s+de\s+(?:nosotros|la\s+empresa|la\s+compania)|sobre\s+(?:nosotros|la\s+empresa|la\s+compania)|quienes\s+somos|nuestra\s+(?:empresa|compania|cultura|mision|vision|historia)|por\s+que\s+(?:unirte|trabajar\s+con\s+nosotros)|igualdad\s+de\s+oportunidades|diversidad\s+e\s+inclusion|aviso\s+de\s+privacidad|politica\s+de\s+privacidad)\b/i;

const HEADING_ABOUT_COMPANY_PREFIX_RE = /^(?:about|acerca\s+de|sobre)\s+\S+/i;
const HEADING_ABOUT_CANDIDATE_RE = /\b(?:you|tu|ti|the\s+candidate|el\s+candidato)\b/i;

export const BOILERPLATE_SENTENCE_RE =
  /(?:equal\s+(?:employment\s+)?opportunity(?:\s+employer)?|affirmative\s+action|without\s+regard\s+to\s+(?:race|color|religion|sex|gender|age|national\s+origin|sexual\s+orientation|disability)|protected\s+veteran|disability\s+status|reasonable\s+accommodations?|all\s+qualified\s+applicants\s+will\s+receive\s+consideration|e-verify|aviso\s+de\s+privacidad|igualdad\s+de\s+oportunidades|sin\s+discriminaci[oó]n|no\s+discriminamos|we\s+are\s+an?\s+(?:global\s+|leading\s+)?(?:leader|equal\s+(?:employment\s+)?opportunity)\b|somos\s+una\s+empresa\s+l[ií]der\b)/i;

const SENTENCE_NICE_RE =
  /\b(?:nice[\s-]+to[\s-]+have|preferred|bonus\s+if|a\s+plus|desirable|deseable|valorable|idealmente|ser[ií]a\s+un\s+plus)\b/i;

const SENTENCE_COMPENSATION_RE =
  /\b(?:salary|compensation|benefits|perks|pto|vacation|health\s+insurance|medical\s+insurance|401k|equity|stock\s+options|prestaciones|aguinaldo|vales\s+de\s+despensa|seguro\s+de\s+gastos\s+m[eé]dicos|fondo\s+de\s+ahorro|vacaciones|sueldo|salario|bono|esquema\s+h[ií]brido)\b/i;

const SENTENCE_REQUIREMENTS_RE =
  /\b(?:years?\s+(?:of\s+)?experience|bachelor|master|degree|proficien(?:t|cy)|fluent\s+in|strong\s+knowledge|experience\s+(?:with|in)|must\s+have|required|hands-on|a[ñn]os\s+de\s+experiencia|licenciatura|ingenier[ií]a|dominio\s+de|experiencia\s+(?:en|con)|indispensable|ingl[eé]s\s+(?:avanzado|intermedio|fluido)|conocimientos\s+(?:en|de))\b/i;

const SENTENCE_RESPONSIBILITIES_RE =
  /\b(?:design|build|develop|maintain|lead|manage|collaborate|analyze|create|implement|own|drive|monitor|optimize|partner\s+with|dise[ñn]ar|construir|desarrollar|mantener|liderar|gestionar|colaborar|analizar|crear|implementar|optimizar|responsable\s+de)\b/i;

/**
 * Classifies an English or Spanish Job Posting heading into a canonical
 * section key or `"boilerplate"` (company intro, EEO, diversity, privacy).
 */
export function classifyJobHeadingSection(
  heading: string
): StructuredJobSectionKey | "boilerplate" | null {
  const clean = stripDiacritics(heading)
    .replace(/^[¿¡•\-*\s]+/, "")
    .replace(/[:\-–—?!\s]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean || clean.length > 95) return null;

  if (HEADING_BOILERPLATE_RE.test(clean)) return "boilerplate";
  if (
    HEADING_ABOUT_COMPANY_PREFIX_RE.test(clean) &&
    !HEADING_OVERVIEW_RE.test(clean) &&
    !HEADING_ABOUT_CANDIDATE_RE.test(clean)
  ) {
    return "boilerplate";
  }
  if (HEADING_OVERVIEW_RE.test(clean)) return "overview";
  if (HEADING_NICE_RE.test(clean)) return "niceToHave";
  if (HEADING_COMPENSATION_RE.test(clean)) return "compensation";
  if (HEADING_REQUIREMENTS_RE.test(clean)) return "requirements";
  if (HEADING_RESPONSIBILITIES_RE.test(clean)) return "responsibilities";
  return null;
}

function classifySentenceSection(
  text: string,
  activeSection: StructuredJobSectionKey | "boilerplate" | null
): StructuredJobSectionKey | "boilerplate" | null {
  // Strict boilerplate isolation: never allow About Us / EEO paragraphs to fall through
  if (activeSection === "boilerplate") return "boilerplate";
  if (BOILERPLATE_SENTENCE_RE.test(text)) return "boilerplate";
  if (activeSection) {
    return activeSection;
  }
  if (SENTENCE_NICE_RE.test(text)) return "niceToHave";
  if (SENTENCE_COMPENSATION_RE.test(text)) return "compensation";
  if (SENTENCE_REQUIREMENTS_RE.test(text)) return "requirements";
  if (SENTENCE_RESPONSIBILITIES_RE.test(text)) return "responsibilities";
  return null;
}

function splitParagraphIntoItems(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const sentences = trimmed
    .split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
  return sentences.length > 0 ? sentences : [trimmed];
}

/**
 * Classifies a Job Posting description (HTML or plain text) into scannable
 * zero-AI EN/ES bullet blocks: Tasks / Responsibilities, Requirements,
 * Nice to Have, and Compensation & Benefits, while counting collapsed boilerplate.
 */
export function extractStructuredJobSections(
  raw?: string | null
): StructuredJobDescriptionSummary {
  const blocks = parseJobDescriptionBlocks(raw);
  if (blocks.length === 0) {
    return { sections: [], boilerplateCount: 0, hasStructuredBullets: false };
  }

  const buckets: Record<Exclude<StructuredJobSectionKey, "other">, string[]> = {
    overview: [],
    responsibilities: [],
    requirements: [],
    niceToHave: [],
    compensation: [],
  };
  const seenPerBucket: Record<Exclude<StructuredJobSectionKey, "other">, Set<string>> = {
    overview: new Set(),
    responsibilities: new Set(),
    requirements: new Set(),
    niceToHave: new Set(),
    compensation: new Set(),
  };

  interface CustomSectionBucket {
    id: string;
    title: string;
    bullets: string[];
    seen: Set<string>;
  }
  const customSections: CustomSectionBucket[] = [];
  const customSectionByTitle = new Map<string, CustomSectionBucket>();

  let activeSection: StructuredJobSectionKey | "boilerplate" | null = null;
  let activeCustomTitle: string | null = null;
  let boilerplateCount = 0;
  let nonBoilerplateChars = 0;
  let preservedChars = 0;

  const pushBullet = (key: Exclude<StructuredJobSectionKey, "other">, text: string) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean.length < 4) return;
    const dedupeKey = clean.toLowerCase();
    if (seenPerBucket[key].has(dedupeKey)) return;
    seenPerBucket[key].add(dedupeKey);
    buckets[key].push(clean);
    preservedChars += clean.length;
  };

  const pushCustomBullet = (headingTitle: string, text: string) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean.length < 4) return;
    const normTitle = headingTitle.trim() || "Additional Details";
    const mapKey = normTitle.toLowerCase();
    let bucket = customSectionByTitle.get(mapKey);
    if (!bucket) {
      bucket = {
        id: `other-${customSections.length + 1}`,
        title: normTitle,
        bullets: [],
        seen: new Set(),
      };
      customSectionByTitle.set(mapKey, bucket);
      customSections.push(bucket);
    }
    const dedupeKey = clean.toLowerCase();
    if (bucket.seen.has(dedupeKey)) return;
    bucket.seen.add(dedupeKey);
    bucket.bullets.push(clean);
    preservedChars += clean.length;
  };

  for (const block of blocks) {
    if (block.type === "heading") {
      const classified = classifyJobHeadingSection(block.text);
      if (classified === "boilerplate") {
        activeSection = "boilerplate";
        activeCustomTitle = null;
        boilerplateCount += 1;
      } else if (classified !== null) {
        activeSection = classified;
        activeCustomTitle = null;
      } else {
        // Retain content under unrecognized non-boilerplate headings instead of dropping it
        activeSection = "other";
        activeCustomTitle = block.text.trim();
      }
      continue;
    }

    const candidates =
      block.type === "list"
        ? block.items
        : splitParagraphIntoItems(block.text);

    for (const item of candidates) {
      const cleanItem = item.replace(/\s+/g, " ").trim();
      if (activeSection === "other") {
        if (BOILERPLATE_SENTENCE_RE.test(cleanItem)) {
          boilerplateCount += 1;
        } else {
          if (cleanItem.length >= 4) {
            nonBoilerplateChars += cleanItem.length;
          }
          pushCustomBullet(activeCustomTitle || "Additional Details", cleanItem);
        }
        continue;
      }

      const target = classifySentenceSection(cleanItem, activeSection);
      if (target === "boilerplate") {
        boilerplateCount += 1;
      } else {
        if (cleanItem.length >= 4) {
          nonBoilerplateChars += cleanItem.length;
        }
        if (target && target !== "other") {
          pushBullet(target, cleanItem);
        } else if (cleanItem.length >= 4) {
          pushCustomBullet("Additional Details", cleanItem);
        }
      }
    }
  }

  const sections: StructuredJobSection[] = [
    ...SECTION_ORDER.filter((key) => buckets[key].length > 0).map((key) => ({
      key,
      title: SECTION_TITLES[key],
      bullets: buckets[key],
    })),
    ...customSections
      .filter((section) => section.bullets.length > 0)
      .map((section) => ({
        key: "other" as const,
        id: section.id,
        title: section.title,
        bullets: section.bullets,
      })),
  ];

  const totalItems = sections.reduce((sum, section) => sum + section.bullets.length, 0);
  const coverageRatio =
    nonBoilerplateChars > 0 ? preservedChars / nonBoilerplateChars : 0;

  return {
    sections,
    boilerplateCount,
    hasStructuredBullets:
      sections.length > 0 && totalItems >= 3 && coverageRatio >= 0.6,
  };
}
