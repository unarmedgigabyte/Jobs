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
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
}

/**
 * Sanitizes a raw Job Posting description while preserving safe semantic HTML
 * headings, lists, paragraphs, and emphasis tags for downstream block parsing.
 */
export function sanitizeJobDescriptionHtml(raw?: string | null): string {
  if (!raw) return "";
  const prepared = stripDangerousBlocks(prepareRawDescription(raw));
  return prepared
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s+(?:href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const HEADING_MARKER_OPEN = "\u0002H\u0002";
const HEADING_MARKER_CLOSE = "\u0003H\u0003";
const LIST_ITEM_MARKER = "\u0002LI\u0002";

const PLAIN_BULLET_RE = /^(?:[•●◦▪▸►‣⁃\-*])\s+(.+)$/;
const NUMBERED_BULLET_RE = /^\d{1,2}[.)]\s+(.+)$/;

const KNOWN_SECTION_HEADING_RE =
  /^(?:about\s+(?:the\s+(?:role|job|position|team|company|opportunity)|us)|role\s+overview|job\s+(?:description|summary|overview)|the\s+(?:role|opportunity|team)|key\s+responsibilities|responsibilities|what\s+you(?:'|’)?ll\s+(?:do|bring|need|get)|who\s+you\s+are|requirements|required\s+(?:skills|qualifications)|preferred\s+qualifications|nice\s+to\s+have|qualifications|minimum\s+qualifications|skills\s*(?:&|and)\s*experience|experience|benefits(?:\s*(?:&|and)\s*perks)?|perks|compensation|what\s+we\s+offer|why\s+join\s+us|our\s+(?:mission|culture|values|stack)|tech\s+stack|acerca\s+del?\s+(?:rol|puesto|equipo|empresa|vacante)|descripci[oó]n\s+del\s+(?:puesto|rol)|sobre\s+(?:nosotros|la\s+empresa|el\s+rol|el\s+puesto)|responsabilidades(?:\s+principales)?|funciones(?:\s+principales)?|requisitos(?:\s+m[ií]nimos|\s+indispensables)?|perfil\s+(?:buscado|requerido)|lo\s+que\s+(?:buscamos|har[aá]s|necesitas|ofrecemos)|qu[eé]\s+(?:buscamos|har[aá]s|ofrecemos)|habilidades(?:\s+t[eé]cnicas|\s+requeridas)?|conocimientos(?:\s+t[eé]cnicos|\s+deseables)?|deseables|experiencia\s+requerida|beneficios|ofrecemos|prestaciones)$/i;

export type JobDescriptionBlock =
  | { type: "heading"; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] };

function isLikelyPlainHeading(line: string, nextNonEmptyLine?: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (PLAIN_BULLET_RE.test(trimmed) || NUMBERED_BULLET_RE.test(trimmed)) {
    return false;
  }

  const withoutColon = trimmed.replace(/:+$/, "").trim();
  if (!withoutColon || withoutColon.length < 3) return false;

  if (KNOWN_SECTION_HEADING_RE.test(withoutColon)) {
    return true;
  }

  // Trailing colon on a short header phrase (e.g. "Our Engineering Culture:")
  if (
    trimmed.endsWith(":") &&
    withoutColon.length <= 65 &&
    !/[.!?]/.test(withoutColon) &&
    withoutColon.split(/\s+/).length <= 8
  ) {
    return true;
  }

  // Short title-like line followed immediately by a bullet list
  if (
    nextNonEmptyLine &&
    (PLAIN_BULLET_RE.test(nextNonEmptyLine) || NUMBERED_BULLET_RE.test(nextNonEmptyLine)) &&
    withoutColon.length <= 55 &&
    !/[.!?]$/.test(withoutColon) &&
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

  let prepared = stripDangerousBlocks(prepareRawDescription(raw));

  // Mark explicit semantic headings from HTML before stripping inline tags
  prepared = prepared
    .replace(
      /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/gi,
      (_match, inner: string) =>
        `\n\n${HEADING_MARKER_OPEN}${inner}${HEADING_MARKER_CLOSE}\n\n`
    )
    .replace(
      /<(?:p|div)\b[^>]*>\s*<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>\s*<\/(?:p|div)>/gi,
      (_match, inner: string) => {
        const plain = inner.replace(/<\/?[a-z][a-z0-9-]*(?:\s+[^<>]*)?\/?>/gi, "").trim();
        if (plain.length >= 3 && plain.length <= 80 && !/[.!?]$/.test(plain)) {
          return `\n\n${HEADING_MARKER_OPEN}${plain}${HEADING_MARKER_CLOSE}\n\n`;
        }
        return `\n\n${inner}\n\n`;
      }
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, `\n${LIST_ITEM_MARKER}`)
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/(?:p|div|section|article|ul|ol|tr|blockquote)>/gi, "\n\n")
    .replace(/<(?:p|div|section|article|ul|ol|tr|blockquote)\b[^>]*>/gi, "\n")
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s+[^<>]*)?\/?>/gi, "");

  const rawLines = prepared
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/g, " ").trim());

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
      const itemText = line.slice(LIST_ITEM_MARKER.length).trim();
      if (itemText) {
        pendingListItems.push(itemText);
      }
      continue;
    }

    // Plain-text bullet or numbered item
    const bulletMatch = line.match(PLAIN_BULLET_RE) ?? line.match(NUMBERED_BULLET_RE);
    if (bulletMatch) {
      flushParagraph();
      const itemText = bulletMatch[1].trim();
      if (itemText) {
        pendingListItems.push(itemText);
      }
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

    if (
      pendingParagraphLines.length === 0 &&
      isLikelyPlainHeading(line, nextNonEmpty)
    ) {
      flushList();
      const headingText = line.replace(/:+$/, "").trim();
      if (headingText) {
        blocks.push({ type: "heading", text: headingText });
      }
      continue;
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
  | "compensation";

export interface StructuredJobSection {
  key: StructuredJobSectionKey;
  title:
    | "Overview"
    | "Tasks / Responsibilities"
    | "Requirements"
    | "Nice to Have"
    | "Compensation & Benefits";
  bullets: string[];
}

export interface StructuredJobDescriptionSummary {
  sections: StructuredJobSection[];
  boilerplateCount: number;
  hasStructuredBullets: boolean;
}

const SECTION_TITLES: Record<StructuredJobSectionKey, StructuredJobSection["title"]> = {
  overview: "Overview",
  responsibilities: "Tasks / Responsibilities",
  requirements: "Requirements",
  niceToHave: "Nice to Have",
  compensation: "Compensation & Benefits",
};

const SECTION_ORDER: readonly StructuredJobSectionKey[] = [
  "overview",
  "responsibilities",
  "requirements",
  "niceToHave",
  "compensation",
];

const HEADING_OVERVIEW_RE =
  /^(?:about\s+(?:the|this)\s+(?:role|position|job|opportunity)|(?:role|position|job)\s+(?:summary|overview|description)|(?:the\s+)?opportunity|overview|summary|introduction|about\s+the\s+team|team\s+overview|acerca\s+del\s+(?:rol|puesto)|sobre\s+el\s+(?:rol|puesto)|resumen(?:\s+del\s+(?:rol|puesto))?|descripci[oó]n(?:\s+del\s+(?:rol|puesto))?|introducci[oó]n|acerca\s+del\s+equipo|sobre\s+el\s+equipo)$/i;

const HEADING_NICE_RE =
  /^(?:nice\s+to\s+have|preferred(?:\s+qualifications|\s+skills)?|bonus(?:\s+points)?|good\s+to\s+have|desirable|plus|deseables?|conocimientos\s+deseables|ser[ií]a\s+un\s+plus|valorable|opcionales?)$/i;

const HEADING_COMPENSATION_RE =
  /^(?:compensation(?:\s*(?:&|and)\s*benefits)?|benefits(?:\s*(?:&|and)\s*perks)?|perks(?:\s*(?:&|and)\s*benefits)?|what\s+we\s+offer|salary(?:\s*(?:&|and)\s*benefits)?|rewards|beneficios|ofrecemos|prestaciones|compensaci[oó]n|sueldo|lo\s+que\s+ofrecemos|qu[eé]\s+ofrecemos)$/i;

const HEADING_REQUIREMENTS_RE =
  /^(?:requirements|required(?:\s+(?:skills|qualifications|experience))?|minimum\s+qualifications|qualifications|who\s+you\s+are|what\s+you(?:'|’)?ll\s+(?:bring|need)|must\s+have|skills(?:\s*(?:&|and)\s*experience)?|tech\s+stack|requisitos(?:\s+(?:m[ií]nimos|indispensables|b[aá]sicos|deseados))?|perfil(?:\s+(?:buscado|requerido))?|lo\s+que\s+(?:buscamos|necesitas)|qu[eé]\s+buscamos|habilidades(?:\s+(?:t[eé]cnicas|requeridas))?|conocimientos(?:\s+(?:t[eé]cnicos|requeridos))?|experiencia\s+requerida)$/i;

const HEADING_RESPONSIBILITIES_RE =
  /^(?:key\s+responsibilities|responsibilities|what\s+you(?:'|’)?ll\s+(?:do|be\s+doing)|the\s+role|role\s+overview|your\s+(?:impact|mission|role)|duties|responsabilidades(?:\s+principales)?|funciones(?:\s+principales)?|lo\s+que\s+har[aá]s|qu[eé]\s+har[aá]s|actividades(?:\s+principales)?|objetivo\s+del\s+puesto)$/i;

const HEADING_BOILERPLATE_RE =
  /^(?:about\s+(?:us|the\s+company|our\s+company)|our\s+(?:company|mission|culture|values|story)|why\s+join\s+us|equal\s+opportunity|eeo|diversity(?:\s*(?:&|and)\s*inclusion)?|privacy|legal|acerca\s+de\s+(?:nosotros|la\s+empresa)|sobre\s+(?:nosotros|la\s+empresa)|nuestra\s+(?:cultura|misi[oó]n|historia)|igualdad\s+de\s+oportunidades)$/i;

const BOILERPLATE_SENTENCE_RE =
  /(?:equal\s+opportunity\s+employer|without\s+regard\s+to\s+race|protected\s+veteran|disability\s+status|e-verify|aviso\s+de\s+privacidad|igualdad\s+de\s+oportunidades|sin\s+discriminaci[oó]n|we\s+are\s+a\s+(?:global\s+)?leader\b|somos\s+una\s+empresa\s+l[ií]der\b)/i;

const SENTENCE_NICE_RE =
  /\b(?:nice\s+to\s+have|preferred|bonus\s+if|a\s+plus|desirable|deseable|valorable|idealmente|ser[ií]a\s+un\s+plus)\b/i;

const SENTENCE_COMPENSATION_RE =
  /\b(?:salary|compensation|benefits|perks|pto|vacation|health\s+insurance|medical\s+insurance|401k|equity|stock\s+options|prestaciones|aguinaldo|vales\s+de\s+despensa|seguro\s+de\s+gastos\s+m[eé]dicos|fondo\s+de\s+ahorro|vacaciones|sueldo|salario|bono|esquema\s+h[ií]brido)\b/i;

const SENTENCE_REQUIREMENTS_RE =
  /\b(?:years?\s+(?:of\s+)?experience|bachelor|master|degree|proficien(?:t|cy)|fluent\s+in|strong\s+knowledge|experience\s+(?:with|in)|must\s+have|required|hands-on|a[ñn]os\s+de\s+experiencia|licenciatura|ingenier[ií]a|dominio\s+de|experiencia\s+(?:en|con)|indispensable|ingl[eé]s\s+(?:avanzado|intermedio|fluido)|conocimientos\s+(?:en|de))\b/i;

const SENTENCE_RESPONSIBILITIES_RE =
  /\b(?:design|build|develop|maintain|lead|manage|collaborate|analyze|create|implement|own|drive|monitor|optimize|partner\s+with|dise[ñn]ar|construir|desarrollar|mantener|liderar|gestionar|colaborar|analizar|crear|implementar|optimizar|responsable\s+de)\b/i;

function classifyHeadingSection(
  heading: string
): StructuredJobSectionKey | "boilerplate" | null {
  const clean = heading.replace(/[:\-–—]+$/, "").trim();
  if (!clean) return null;
  if (HEADING_BOILERPLATE_RE.test(clean)) return "boilerplate";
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
  if (BOILERPLATE_SENTENCE_RE.test(text)) return "boilerplate";
  if (activeSection && activeSection !== "boilerplate") {
    return activeSection;
  }
  if (SENTENCE_NICE_RE.test(text)) return "niceToHave";
  if (SENTENCE_COMPENSATION_RE.test(text)) return "compensation";
  if (SENTENCE_REQUIREMENTS_RE.test(text)) return "requirements";
  if (SENTENCE_RESPONSIBILITIES_RE.test(text)) return "responsibilities";
  return activeSection;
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

  const buckets: Record<StructuredJobSectionKey, string[]> = {
    overview: [],
    responsibilities: [],
    requirements: [],
    niceToHave: [],
    compensation: [],
  };
  const seenPerBucket: Record<StructuredJobSectionKey, Set<string>> = {
    overview: new Set(),
    responsibilities: new Set(),
    requirements: new Set(),
    niceToHave: new Set(),
    compensation: new Set(),
  };

  let activeSection: StructuredJobSectionKey | "boilerplate" | null = null;
  let boilerplateCount = 0;
  let nonBoilerplateChars = 0;
  let preservedChars = 0;

  const pushBullet = (key: StructuredJobSectionKey, text: string) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean.length < 4) return;
    const dedupeKey = clean.toLowerCase();
    if (seenPerBucket[key].has(dedupeKey)) return;
    seenPerBucket[key].add(dedupeKey);
    buckets[key].push(clean);
    preservedChars += clean.length;
  };

  for (const block of blocks) {
    if (block.type === "heading") {
      activeSection = classifyHeadingSection(block.text);
      if (activeSection === "boilerplate") {
        boilerplateCount += 1;
      }
      continue;
    }

    const candidates =
      block.type === "list"
        ? block.items
        : splitParagraphIntoItems(block.text);

    for (const item of candidates) {
      const cleanItem = item.replace(/\s+/g, " ").trim();
      const target = classifySentenceSection(cleanItem, activeSection);
      if (target === "boilerplate") {
        boilerplateCount += 1;
      } else {
        if (cleanItem.length >= 4) {
          nonBoilerplateChars += cleanItem.length;
        }
        if (target) {
          pushBullet(target, cleanItem);
        }
      }
    }
  }

  const sections: StructuredJobSection[] = SECTION_ORDER
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({
      key,
      title: SECTION_TITLES[key],
      bullets: buckets[key],
    }));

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
