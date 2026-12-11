import { deflateRawSync, inflateRawSync } from "node:zlib";
import { jsPDF } from "jspdf";
import {
  DEFAULT_PDF_STYLE_PROFILE,
  hexToRgb,
  type PdfFontFamilyClass,
  type PdfHeadingStyle,
  type PdfLayoutMode,
  type PdfPageSize,
  type PdfStyleProfile,
} from "./style-profile";
import {
  parseResumeTextToStructured,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import { stripInlineMarkdown, type PdfExportOptions } from "./vector-pdf";

// --- Zero-dependency PKZIP reader / writer for OOXML (.docx) archives ---

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface RawZipEntry {
  name: string;
  compressionMethod: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  modTime: number;
  modDate: number;
  compressedData: Buffer;
  uncompressedData: Buffer | null;
}

function parseZipArchive(buffer: Buffer): RawZipEntry[] {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error("Invalid DOCX archive: buffer is too small.");
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 scanning backward
  const minPos = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let pos = buffer.length - 22; pos >= minPos; pos--) {
    if (buffer.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid DOCX archive: End of Central Directory not found.");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  const entries: RawZipEntry[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Invalid DOCX archive: corrupt Central Directory entry.");
    }

    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const modTime = buffer.readUInt16LE(cursor + 12);
    const modDate = buffer.readUInt16LE(cursor + 14);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const name = buffer.subarray(cursor + 46, cursor + 46 + fileNameLength).toString("utf8");
    cursor += 46 + fileNameLength + extraLength + commentLength;

    if (
      localHeaderOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error(`Invalid DOCX archive: corrupt Local File Header for ${name}.`);
    }

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedData = Buffer.from(buffer.subarray(dataStart, dataStart + compressedSize));

    entries.push({
      name,
      compressionMethod,
      crc,
      compressedSize,
      uncompressedSize,
      modTime,
      modDate,
      compressedData,
      uncompressedData: null,
    });
  }

  return entries;
}

function inflateZipEntry(entry: RawZipEntry): Buffer {
  if (entry.uncompressedData) return entry.uncompressedData;
  if (entry.compressionMethod === 0) {
    entry.uncompressedData = Buffer.from(entry.compressedData);
  } else if (entry.compressionMethod === 8) {
    entry.uncompressedData = inflateRawSync(entry.compressedData);
  } else {
    throw new Error(`Unsupported ZIP compression method ${entry.compressionMethod} for ${entry.name}.`);
  }
  return entry.uncompressedData;
}

export function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  const rawEntries = parseZipArchive(buffer);
  const map = new Map<string, Buffer>();
  for (const entry of rawEntries) {
    map.set(entry.name, inflateZipEntry(entry));
  }
  return map;
}

function rebuildZipArchive(
  originalEntries: RawZipEntry[],
  replacements: Map<string, Buffer>
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of originalEntries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const replacedRaw = replacements.get(entry.name);

    let method = entry.compressionMethod;
    let crc = entry.crc;
    let compressedData = entry.compressedData;
    let uncompressedSize = entry.uncompressedSize;

    if (replacedRaw !== undefined) {
      uncompressedSize = replacedRaw.length;
      crc = crc32(replacedRaw);
      if (method === 0) {
        compressedData = replacedRaw;
      } else {
        method = 8;
        compressedData = deflateRawSync(replacedRaw);
      }
    }

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(entry.modTime, 10);
    local.writeUInt16LE(entry.modDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressedData.length, 18);
    local.writeUInt32LE(uncompressedSize, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localParts.push(local, compressedData);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(entry.modTime, 12);
    central.writeUInt16LE(entry.modDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressedData.length, 20);
    central.writeUInt32LE(uncompressedSize, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralParts.push(central);
    offset += local.length + compressedData.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(originalEntries.length, 8);
  eocd.writeUInt16LE(originalEntries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

// --- XML Utilities ---

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXmlText(xml: string): string {
  return xml
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

function extractParagraphPlainText(paragraphXml: string): string {
  const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br(?:\s[^>]*)?\/>/g;
  let out = "";
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(paragraphXml)) !== null) {
    if (m[1] !== undefined) {
      out += unescapeXmlText(m[1]);
    } else if (m[0].startsWith("<w:tab")) {
      out += "    ";
    } else if (m[0].startsWith("<w:br")) {
      out += "\n";
    }
  }
  return out;
}

function extractDocumentPlainText(documentXml: string): string {
  const lines: string[] = [];
  const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let m: RegExpExecArray | null;
  while ((m = pRe.exec(documentXml)) !== null) {
    const text = extractParagraphPlainText(m[0]).trim();
    if (text) lines.push(text);
  }
  return lines.join("\n");
}

// --- DOCX Style DNA Extraction ---

function classifyDocxFontName(name: string): PdfFontFamilyClass | null {
  const lower = name.toLowerCase();
  if (/courier|consolas|monaco|menlo|mono|fira\s*code|jetbrains|inconsolata/.test(lower)) {
    return "mono";
  }
  if (/times|georgia|garamond|palatino|cambria|serif|baskerville|book|century|didot|merriweather|lora/.test(lower)) {
    return "serif";
  }
  if (/helvetica|arial|calibri|inter|roboto|lato|open\s*sans|sans|segoe|verdana|tahoma|trebuchet|montserrat|aptos/.test(lower)) {
    return "sans";
  }
  return null;
}

function normalizeDocxHexColor(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return `#${cleaned.toLowerCase()}`;
}

function isChromaticAccent(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return chroma >= 0.16 && lum < 0.88;
}

function isDarkTextColor(hex: string): boolean {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return chroma < 0.16 && lum >= 0.04 && lum <= 0.45;
}

export function extractDocxStyleProfile(docxBuffer: Buffer): PdfStyleProfile {
  try {
    const entries = readZipEntries(docxBuffer);
    const docXml = entries.get("word/document.xml")?.toString("utf8") ?? "";
    const stylesXml = entries.get("word/styles.xml")?.toString("utf8") ?? "";
    const themeXml = entries.get("word/theme/theme1.xml")?.toString("utf8") ?? "";
    const combinedXml = `${docXml}\n${stylesXml}`;

    // 1. Font detection
    const fontCounts = new Map<string, number>();
    const rFontsRe = /<w:rFonts\b[^>]*w:(?:ascii|hAnsi|cs)="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = rFontsRe.exec(combinedXml)) !== null) {
      const fontName = m[1].trim();
      if (fontName) {
        fontCounts.set(fontName, (fontCounts.get(fontName) ?? 0) + 1);
      }
    }
    if (fontCounts.size === 0 && themeXml) {
      const latinMatch = themeXml.match(/<a:latin\b[^>]*typeface="([^"]+)"/);
      if (latinMatch?.[1]) {
        fontCounts.set(latinMatch[1].trim(), 1);
      }
    }

    let primaryFontName: string | undefined;
    let bestFontCount = 0;
    for (const [fontName, count] of fontCounts.entries()) {
      if (count > bestFontCount) {
        bestFontCount = count;
        primaryFontName = fontName;
      }
    }
    const fontFamily: PdfFontFamilyClass =
      (primaryFontName ? classifyDocxFontName(primaryFontName) : null) ?? "sans";

    // 2. Colors (accent & text)
    const accentCounts = new Map<string, number>();
    const darkCounts = new Map<string, number>();
    const colorRe = /w:(?:color|fill|val)="([0-9a-fA-F]{6})"/g;
    while ((m = colorRe.exec(combinedXml)) !== null) {
      const hex = normalizeDocxHexColor(m[1]);
      if (!hex) continue;
      if (isChromaticAccent(hex)) {
        accentCounts.set(hex, (accentCounts.get(hex) ?? 0) + 1);
      } else if (isDarkTextColor(hex)) {
        darkCounts.set(hex, (darkCounts.get(hex) ?? 0) + 1);
      }
    }

    let accentColor = DEFAULT_PDF_STYLE_PROFILE.accentColor;
    let bestAccentCount = 0;
    for (const [hex, count] of accentCounts.entries()) {
      if (count > bestAccentCount) {
        bestAccentCount = count;
        accentColor = hex;
      }
    }

    let textColor = DEFAULT_PDF_STYLE_PROFILE.textColor;
    let bestTextCount = 0;
    for (const [hex, count] of darkCounts.entries()) {
      if (count > bestTextCount) {
        bestTextCount = count;
        textColor = hex;
      }
    }

    // 3. Page size (<w:pgSz w:w="..." w:h="..."/> in twips: 1 pt = 20 twips)
    let pageSize: PdfPageSize = "letter";
    const pgSzMatch = docXml.match(/<w:pgSz\b[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"/);
    if (pgSzMatch) {
      const wPt = Number(pgSzMatch[1]) / 20;
      const hPt = Number(pgSzMatch[2]) / 20;
      if (hPt >= 820 && hPt <= 865 && wPt >= 575 && wPt <= 610) {
        pageSize = "a4";
      }
    }

    // 4. Margins (<w:pgMar w:left="..." .../> in twips)
    let marginPt: number | undefined;
    const pgMarMatch = docXml.match(/<w:pgMar\b[^>]*w:left="(\d+)"/);
    if (pgMarMatch) {
      marginPt = Math.max(18, Math.min(90, Math.round(Number(pgMarMatch[1]) / 20)));
    }

    // 5. Base font size (<w:sz w:val="..."/> in half-points)
    let baseFontSizePt: number | undefined;
    const szCounts = new Map<number, number>();
    const szRe = /<w:sz\b[^>]*w:val="(\d+)"/g;
    while ((m = szRe.exec(combinedXml)) !== null) {
      const pt = Number(m[1]) / 2;
      if (pt >= 8 && pt <= 13) {
        szCounts.set(pt, (szCounts.get(pt) ?? 0) + 1);
      }
    }
    let bestSzCount = 0;
    for (const [pt, count] of szCounts.entries()) {
      if (count > bestSzCount) {
        bestSzCount = count;
        baseFontSizePt = pt;
      }
    }

    // 6. Layout (single-column vs two-column)
    const hasTwoColSection = /<w:cols\b[^>]*w:num="[2-9]"/.test(docXml);
    const gridCols = docXml.match(/<w:gridCol\b/g) ?? [];
    const layout: PdfLayoutMode =
      hasTwoColSection || gridCols.length === 2 ? "two-column" : "single-column";

    // 7. Heading style
    let headingStyle: PdfHeadingStyle = "clean-bold";
    if (/<w:pBdr>[\s\S]*?<w:left\b/.test(docXml) || /<w:shd\b[^>]*w:fill="[0-9a-fA-F]{6}"/.test(docXml)) {
      headingStyle = "accent-bar";
    } else if (/<w:pBdr>[\s\S]*?<w:bottom\b/.test(docXml)) {
      headingStyle = "uppercase-rule";
    } else if (/<w:jc\b[^>]*w:val="center"/.test(docXml)) {
      headingStyle = "centered";
    }

    return {
      accentColor,
      textColor,
      mutedColor: DEFAULT_PDF_STYLE_PROFILE.mutedColor,
      fontFamily,
      layout,
      headingStyle,
      pageSize,
      ...(primaryFontName ? { primaryFontName } : {}),
      ...(marginPt !== undefined ? { marginPt } : {}),
      ...(baseFontSizePt !== undefined ? { baseFontSizePt } : {}),
    };
  } catch {
    return { ...DEFAULT_PDF_STYLE_PROFILE };
  }
}

// --- In-Place OOXML Paragraph / Run Patcher ---

interface TextNodeSpan {
  openTag: string;
  innerXml: string;
  text: string;
  xmlStart: number;
  xmlEnd: number;
  textStart: number;
  textEnd: number;
}

function formatTextTag(openTag: string, nextText: string): string {
  const escaped = escapeXmlText(nextText);
  const needsPreserve = /^\s|\s$/.test(nextText);
  let tag = openTag;
  if (needsPreserve && !/xml:space="preserve"/.test(tag)) {
    tag = tag.replace(/<w:t\b/, '<w:t xml:space="preserve"');
  }
  return `${tag}${escaped}</w:t>`;
}

function replaceTextInParagraphXml(
  paragraphXml: string,
  oldText: string,
  newText: string
): { xml: string; replaced: boolean } {
  const target = oldText.trim();
  if (!target || oldText === newText) {
    return { xml: paragraphXml, replaced: false };
  }

  const spans: TextNodeSpan[] = [];
  const tRe = /(<w:t(?:\s[^>]*)?>)([\s\S]*?)<\/w:t>/g;
  let combined = "";
  let m: RegExpExecArray | null;
  while ((m = tRe.exec(paragraphXml)) !== null) {
    const text = unescapeXmlText(m[2]);
    const textStart = combined.length;
    combined += text;
    spans.push({
      openTag: m[1],
      innerXml: m[2],
      text,
      xmlStart: m.index,
      xmlEnd: m.index + m[0].length,
      textStart,
      textEnd: combined.length,
    });
  }

  if (spans.length === 0) return { xml: paragraphXml, replaced: false };

  let matchStart = combined.indexOf(oldText);
  let matchLen = oldText.length;
  if (matchStart < 0) {
    matchStart = combined.indexOf(target);
    matchLen = target.length;
  }
  if (matchStart < 0) {
    // Case-insensitive fallback
    const lowerCombined = combined.toLowerCase();
    const lowerTarget = target.toLowerCase();
    matchStart = lowerCombined.indexOf(lowerTarget);
    matchLen = target.length;
  }
  if (matchStart < 0) {
    return { xml: paragraphXml, replaced: false };
  }

  const matchEnd = matchStart + matchLen;
  const overlapping = spans.filter((s) => s.textEnd > matchStart && s.textStart < matchEnd);
  if (overlapping.length === 0) return { xml: paragraphXml, replaced: false };

  // Build replacements right-to-left so XML offsets stay valid
  let patched = paragraphXml;
  for (let i = overlapping.length - 1; i >= 0; i--) {
    const span = overlapping[i];
    const isFirst = i === 0;
    const isLast = i === overlapping.length - 1;

    const prefixLen = Math.max(0, matchStart - span.textStart);
    const suffixOffset = Math.max(0, matchEnd - span.textStart);
    const prefix = span.text.slice(0, prefixLen);
    const suffix = isLast ? span.text.slice(suffixOffset) : "";

    const nextSpanText = isFirst ? `${prefix}${newText}${suffix}` : suffix;
    const replacementTag = formatTextTag(span.openTag, nextSpanText);
    patched = patched.slice(0, span.xmlStart) + replacementTag + patched.slice(span.xmlEnd);
  }

  return { xml: patched, replaced: true };
}

function replaceEntireParagraphText(paragraphXml: string, nextFullText: string): string {
  const spans: Array<{ openTag: string; xmlStart: number; xmlEnd: number }> = [];
  const tRe = /(<w:t(?:\s[^>]*)?>)([\s\S]*?)<\/w:t>/g;
  let m: RegExpExecArray | null;
  while ((m = tRe.exec(paragraphXml)) !== null) {
    spans.push({
      openTag: m[1],
      xmlStart: m.index,
      xmlEnd: m.index + m[0].length,
    });
  }
  if (spans.length === 0) return paragraphXml;

  let patched = paragraphXml;
  for (let i = spans.length - 1; i >= 0; i--) {
    const span = spans[i];
    const nextText = i === 0 ? nextFullText : "";
    const tag = formatTextTag(span.openTag, nextText);
    patched = patched.slice(0, span.xmlStart) + tag + patched.slice(span.xmlEnd);
  }
  return patched;
}

type DocxSectionKey =
  | "header"
  | "summary"
  | "skills"
  | "experience"
  | "education"
  | "projects"
  | "certifications"
  | "languages";

function classifyDocxSectionHeading(text: string): DocxSectionKey | null {
  const cleaned = text
    .trim()
    .replace(/[:\-–—_]+$/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (!cleaned || cleaned.length > 48) return null;
  if (/^(?:professional\s+summary|summary|profile|about\s+me|resumen(?:\s+profesional)?|perfil(?:\s+profesional)?|objetivo)$/.test(cleaned)) {
    return "summary";
  }
  if (/^(?:technical\s+skills|core\s+skills|skills|key\s+skills|competencies|habilidades(?:\s+t[eé]cnicas)?|competencias|tecnolog[ií]as)$/.test(cleaned)) {
    return "skills";
  }
  if (/^(?:work\s+experience|professional\s+experience|experience|employment(?:\s+history)?|experiencia(?:\s+laboral|\s+profesional)?)$/.test(cleaned)) {
    return "experience";
  }
  if (/^(?:education|academic\s+background|educaci[oó]n|formaci[oó]n(?:\s+acad[eé]mica)?)$/.test(cleaned)) {
    return "education";
  }
  if (/^(?:projects|key\s+projects|personal\s+projects|proyectos(?:\s+destacados)?)$/.test(cleaned)) {
    return "projects";
  }
  if (/^(?:certifications|licenses?\s*(?:&|and)\s*certifications|certificaciones)$/.test(cleaned)) {
    return "certifications";
  }
  if (/^(?:languages|idiomas)$/.test(cleaned)) {
    return "languages";
  }
  return null;
}

interface IndexedDocxParagraph {
  xml: string;
  start: number;
  end: number;
  plainText: string;
  section: DocxSectionKey;
  isHeading: boolean;
}

function indexDocxParagraphs(docXml: string): IndexedDocxParagraph[] {
  const list: IndexedDocxParagraph[] = [];
  const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let currentSection: DocxSectionKey = "header";
  let m: RegExpExecArray | null;
  while ((m = pRe.exec(docXml)) !== null) {
    const plainText = extractParagraphPlainText(m[0]);
    const detected = classifyDocxSectionHeading(plainText);
    const isHeading = detected !== null;
    if (detected) {
      currentSection = detected;
    }
    list.push({
      xml: m[0],
      start: m.index,
      end: m.index + m[0].length,
      plainText,
      section: currentSection,
      isHeading,
    });
  }
  return list;
}

function replaceTextInDocumentXml(
  docXml: string,
  oldText: string,
  newText: string,
  preferredSection?: DocxSectionKey
): { xml: string; replaced: boolean } {
  const paragraphs = indexDocxParagraphs(docXml);

  const tryParagraphs = (candidates: IndexedDocxParagraph[]): { xml: string; replaced: boolean } | null => {
    for (const para of candidates) {
      if (para.isHeading) continue;
      const res = replaceTextInParagraphXml(para.xml, oldText, newText);
      if (res.replaced) {
        const nextXml = docXml.slice(0, para.start) + res.xml + docXml.slice(para.end);
        return { xml: nextXml, replaced: true };
      }
    }
    return null;
  };

  if (preferredSection) {
    const scoped = tryParagraphs(paragraphs.filter((p) => p.section === preferredSection));
    if (scoped) return scoped;
  }

  return tryParagraphs(paragraphs) ?? { xml: docXml, replaced: false };
}

function insertClonedBulletParagraph(
  docXml: string,
  anchorText: string,
  newBulletText: string,
  preferredSection?: DocxSectionKey
): { xml: string; inserted: boolean } {
  const cleanAnchor = anchorText.trim();
  const cleanBullet = stripInlineMarkdown(newBulletText).trim();
  if (!cleanAnchor || !cleanBullet) return { xml: docXml, inserted: false };

  const paragraphs = indexDocxParagraphs(docXml);
  const tryInsert = (candidates: IndexedDocxParagraph[]): { xml: string; inserted: boolean } | null => {
    for (const para of candidates) {
      if (para.isHeading) continue;
      if (para.plainText.toLowerCase().includes(cleanAnchor.toLowerCase())) {
        // Preserve literal bullet prefix if the template paragraph uses one (e.g. "- " or "• ")
        const prefixMatch = para.plainText.match(/^(\s*(?:[-*•▪◦–—]\s+))/);
        const bulletPrefix = prefixMatch ? prefixMatch[1] : "";
        const cloned = replaceEntireParagraphText(para.xml, `${bulletPrefix}${cleanBullet}`);
        return {
          xml: docXml.slice(0, para.end) + "\n    " + cloned + docXml.slice(para.end),
          inserted: true,
        };
      }
    }
    return null;
  };

  if (preferredSection) {
    const scoped = tryInsert(paragraphs.filter((p) => p.section === preferredSection));
    if (scoped) return scoped;
  }

  return tryInsert(paragraphs) ?? { xml: docXml, inserted: false };
}

export interface DocxPatchResult {
  buffer: Buffer;
  appliedEditsCount: number;
  styleProfile: PdfStyleProfile;
}

/**
 * Patches a candidate's stored original .docx OOXML archive in place against
 * their edited StructuredResumeContent, preserving original styles, fonts,
 * theme, margins, tables, and XML formatting verbatim.
 */
export function patchDocxInPlace(
  originalDocxBuffer: Buffer,
  updatedStructured: StructuredResumeContent
): DocxPatchResult {
  const rawEntries = parseZipArchive(originalDocxBuffer);
  const styleProfile = extractDocxStyleProfile(originalDocxBuffer);

  const docEntry = rawEntries.find((e) => e.name === "word/document.xml");
  if (!docEntry) {
    return {
      buffer: Buffer.from(originalDocxBuffer),
      appliedEditsCount: 0,
      styleProfile,
    };
  }

  const originalDocXml = inflateZipEntry(docEntry).toString("utf8");
  const baselineText = extractDocumentPlainText(originalDocXml);
  const baseline = parseResumeTextToStructured(baselineText);

  let docXml = originalDocXml;
  let appliedEditsCount = 0;

  const applyReplacement = (
    oldVal: string | undefined,
    newVal: string | undefined,
    section?: DocxSectionKey
  ) => {
    const oldClean = (oldVal ?? "").trim();
    const newClean = stripInlineMarkdown(newVal ?? "").trim();
    if (!oldClean || !newClean || oldClean === newClean) return;
    const res = replaceTextInDocumentXml(docXml, oldClean, newClean, section);
    if (res.replaced) {
      docXml = res.xml;
      appliedEditsCount++;
    }
  };

  // 1. Contact fields
  applyReplacement(baseline.contact.fullName, updatedStructured.contact.fullName, "header");
  applyReplacement(baseline.contact.email, updatedStructured.contact.email, "header");
  applyReplacement(baseline.contact.phone, updatedStructured.contact.phone, "header");
  applyReplacement(baseline.contact.location, updatedStructured.contact.location, "header");
  applyReplacement(baseline.contact.linkedin, updatedStructured.contact.linkedin, "header");
  applyReplacement(baseline.contact.website, updatedStructured.contact.website, "header");

  // 2. Summary
  applyReplacement(baseline.summary, updatedStructured.summary, "summary");

  // 3. Skills list (scoped strictly to skills section)
  if (baseline.skills.length > 0 && updatedStructured.skills.length > 0) {
    const oldSkillsJoined = baseline.skills.join(", ");
    const newSkillsJoined = updatedStructured.skills
      .map((s) => stripInlineMarkdown(s).trim())
      .filter(Boolean)
      .join(", ");
    if (oldSkillsJoined !== newSkillsJoined) {
      const wholeRes = replaceTextInDocumentXml(docXml, oldSkillsJoined, newSkillsJoined, "skills");
      if (wholeRes.replaced) {
        docXml = wholeRes.xml;
        appliedEditsCount++;
      } else {
        // Append newly added skills onto the paragraph inside the skills section
        const baselineLower = new Set(baseline.skills.map((s) => s.toLowerCase()));
        const addedSkills = updatedStructured.skills
          .map((s) => stripInlineMarkdown(s).trim())
          .filter((s) => s && !baselineLower.has(s.toLowerCase()));
        if (addedSkills.length > 0) {
          const lastBaselineSkill = baseline.skills[baseline.skills.length - 1];
          const appendRes = replaceTextInDocumentXml(
            docXml,
            lastBaselineSkill,
            `${lastBaselineSkill}, ${addedSkills.join(", ")}`,
            "skills"
          );
          if (appendRes.replaced) {
            docXml = appendRes.xml;
            appliedEditsCount++;
          }
        }
      }
    }
  }

  // 4. Experience entries & bullets
  const expCount = Math.min(baseline.experience.length, updatedStructured.experience.length);
  for (let i = 0; i < expCount; i++) {
    const oldExp = baseline.experience[i];
    const newExp = updatedStructured.experience[i];
    applyReplacement(oldExp.title, newExp.title, "experience");
    applyReplacement(oldExp.company, newExp.company, "experience");
    applyReplacement(oldExp.location, newExp.location, "experience");
    applyReplacement(oldExp.startDate, newExp.startDate, "experience");
    applyReplacement(
      oldExp.current ? oldExp.endDate || "Present" : oldExp.endDate,
      newExp.current ? newExp.endDate || "Present" : newExp.endDate,
      "experience"
    );

    const bulletOverlap = Math.min(oldExp.bullets.length, newExp.bullets.length);
    let lastAnchorBullet = oldExp.bullets[bulletOverlap - 1] ?? newExp.title ?? oldExp.title;
    for (let b = 0; b < bulletOverlap; b++) {
      const oldBullet = oldExp.bullets[b];
      const newBullet = newExp.bullets[b];
      if (oldBullet !== newBullet) {
        applyReplacement(oldBullet, newBullet, "experience");
        lastAnchorBullet = stripInlineMarkdown(newBullet).trim() || lastAnchorBullet;
      } else {
        lastAnchorBullet = oldBullet;
      }
    }
    // Clone sibling bullet paragraph for newly added bullets
    for (let b = bulletOverlap; b < newExp.bullets.length; b++) {
      const addedBullet = stripInlineMarkdown(newExp.bullets[b]).trim();
      if (!addedBullet) continue;
      const ins = insertClonedBulletParagraph(docXml, lastAnchorBullet, addedBullet, "experience");
      if (ins.inserted) {
        docXml = ins.xml;
        lastAnchorBullet = addedBullet;
        appliedEditsCount++;
      }
    }
  }

  // 5. Education entries
  const eduCount = Math.min(baseline.education.length, updatedStructured.education.length);
  for (let i = 0; i < eduCount; i++) {
    const oldEdu = baseline.education[i];
    const newEdu = updatedStructured.education[i];
    applyReplacement(oldEdu.school, newEdu.school, "education");
    applyReplacement(oldEdu.degree, newEdu.degree, "education");
    applyReplacement(oldEdu.field, newEdu.field, "education");
    applyReplacement(oldEdu.startDate, newEdu.startDate, "education");
    applyReplacement(oldEdu.endDate, newEdu.endDate, "education");
    applyReplacement(oldEdu.gpa, newEdu.gpa, "education");
  }

  // 6. Projects & bullets
  const projCount = Math.min(baseline.projects.length, updatedStructured.projects.length);
  for (let i = 0; i < projCount; i++) {
    const oldProj = baseline.projects[i];
    const newProj = updatedStructured.projects[i];
    applyReplacement(oldProj.name, newProj.name, "projects");
    applyReplacement(oldProj.role, newProj.role, "projects");
    const bulletOverlap = Math.min(oldProj.bullets.length, newProj.bullets.length);
    let lastAnchor = oldProj.bullets[bulletOverlap - 1] ?? newProj.name ?? oldProj.name;
    for (let b = 0; b < bulletOverlap; b++) {
      applyReplacement(oldProj.bullets[b], newProj.bullets[b], "projects");
      lastAnchor = stripInlineMarkdown(newProj.bullets[b]).trim() || lastAnchor;
    }
    for (let b = bulletOverlap; b < newProj.bullets.length; b++) {
      const added = stripInlineMarkdown(newProj.bullets[b]).trim();
      if (!added) continue;
      const ins = insertClonedBulletParagraph(docXml, lastAnchor, added, "projects");
      if (ins.inserted) {
        docXml = ins.xml;
        lastAnchor = added;
        appliedEditsCount++;
      }
    }
  }

  // 7. Certifications
  const oldCerts = baseline.certifications ?? [];
  const newCerts = updatedStructured.certifications ?? [];
  const certCount = Math.min(oldCerts.length, newCerts.length);
  for (let i = 0; i < certCount; i++) {
    applyReplacement(oldCerts[i].name, newCerts[i].name, "certifications");
    applyReplacement(oldCerts[i].issuer, newCerts[i].issuer, "certifications");
    applyReplacement(oldCerts[i].issueDate, newCerts[i].issueDate, "certifications");
  }

  const replacements = new Map<string, Buffer>();
  if (docXml !== originalDocXml) {
    replacements.set("word/document.xml", Buffer.from(docXml, "utf8"));
  }

  // Also patch header/footer XML parts if contact details live there
  for (const entry of rawEntries) {
    if (!/^word\/(?:header|footer)\d*\.xml$/i.test(entry.name)) continue;
    const origPart = inflateZipEntry(entry).toString("utf8");
    let partXml = origPart;
    for (const [oldV, newV] of [
      [baseline.contact.fullName, updatedStructured.contact.fullName],
      [baseline.contact.email, updatedStructured.contact.email],
      [baseline.contact.phone, updatedStructured.contact.phone],
      [baseline.contact.location, updatedStructured.contact.location],
    ]) {
      const oldClean = (oldV ?? "").trim();
      const newClean = (newV ?? "").trim();
      if (oldClean && newClean && oldClean !== newClean) {
        const res = replaceTextInDocumentXml(partXml, oldClean, newClean);
        if (res.replaced) {
          partXml = res.xml;
          appliedEditsCount++;
        }
      }
    }
    if (partXml !== origPart) {
      replacements.set(entry.name, Buffer.from(partXml, "utf8"));
    }
  }

  return {
    buffer: rebuildZipArchive(rawEntries, replacements),
    appliedEditsCount,
    styleProfile,
  };
}

// --- Patched DOCX -> Clean ATS Vector PDF Renderer ---

interface ParsedDocxParagraph {
  text: string;
  align: "left" | "center" | "right";
  fontFamily: PdfFontFamilyClass;
  fontSizePt: number;
  bold: boolean;
  italic: boolean;
  colorHex: string;
  spaceBeforePt: number;
  spaceAfterPt: number;
  indentLeftPt: number;
  bottomBorderHex: string | null;
}

function mapPdfFont(fontClass: PdfFontFamilyClass): "helvetica" | "times" | "courier" {
  if (fontClass === "serif") return "times";
  if (fontClass === "mono") return "courier";
  return "helvetica";
}

function parseDocxParagraphForPdf(
  pXml: string,
  defaults: { fontFamily: PdfFontFamilyClass; fontSizePt: number; textColorHex: string }
): ParsedDocxParagraph {
  const text = extractParagraphPlainText(pXml).replace(/\s+/g, " ").trim();
  const jcMatch = pXml.match(/<w:jc\b[^>]*w:val="(left|center|right)"/);
  const align = (jcMatch?.[1] as "left" | "center" | "right" | undefined) ?? "left";

  const rFontMatch = pXml.match(/<w:rFonts\b[^>]*w:(?:ascii|hAnsi)="([^"]+)"/);
  const fontFamily =
    (rFontMatch?.[1] ? classifyDocxFontName(rFontMatch[1]) : null) ?? defaults.fontFamily;

  // Pick first run's font size or default
  const szMatch = pXml.match(/<w:sz\b[^>]*w:val="(\d+)"/);
  const fontSizePt = szMatch ? Math.max(7.5, Math.min(28, Number(szMatch[1]) / 2)) : defaults.fontSizePt;

  const bold = /<w:b(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/.test(pXml);
  const italic = /<w:i(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/.test(pXml);

  const colorMatch = pXml.match(/<w:rPr>[\s\S]*?<w:color\b[^>]*w:val="([0-9a-fA-F]{6})"/);
  const colorHex = normalizeDocxHexColor(colorMatch?.[1]) ?? defaults.textColorHex;

  const beforeMatch = pXml.match(/<w:spacing\b[^>]*w:before="(\d+)"/);
  const afterMatch = pXml.match(/<w:spacing\b[^>]*w:after="(\d+)"/);
  const spaceBeforePt = beforeMatch ? Math.min(24, Number(beforeMatch[1]) / 20) : 0;
  const spaceAfterPt = afterMatch ? Math.min(24, Number(afterMatch[1]) / 20) : 4;

  const indMatch = pXml.match(/<w:ind\b[^>]*w:left="(\d+)"/);
  const indentLeftPt = indMatch ? Math.min(72, Number(indMatch[1]) / 20) : 0;

  const bdrMatch = pXml.match(/<w:pBdr>[\s\S]*?<w:bottom\b[^>]*w:color="([0-9a-fA-F]{6})"/);
  const hasBottomBdr = /<w:pBdr>[\s\S]*?<w:bottom\b/.test(pXml);
  const bottomBorderHex = hasBottomBdr
    ? normalizeDocxHexColor(bdrMatch?.[1]) ?? "#cbd5e1"
    : null;

  return {
    text,
    align,
    fontFamily,
    fontSizePt,
    bold,
    italic,
    colorHex,
    spaceBeforePt,
    spaceAfterPt,
    indentLeftPt,
    bottomBorderHex,
  };
}

/**
 * Renders a patched .docx archive cleanly to a selectable-text ATS Vector PDF,
 * preserving the .docx's original page size, margins, fonts, colors, spacing,
 * borders, and patched edits verbatim.
 */
export function renderPatchedDocxToAtsVectorPdf(
  patchedDocxBuffer: Buffer,
  options: PdfExportOptions = {}
): jsPDF {
  const entries = readZipEntries(patchedDocxBuffer);
  const docXml = entries.get("word/document.xml")?.toString("utf8") ?? "";
  const style = extractDocxStyleProfile(patchedDocxBuffer);

  const pageSize = options.styleOverrides?.pageSize ?? style.pageSize ?? "letter";
  const doc = new jsPDF({
    unit: "pt",
    format: pageSize === "a4" ? "a4" : "letter",
  });

  const candidateName = options.candidateName || "Candidate";
  doc.setProperties({
    title: options.jobTitle ? `${candidateName} - ${options.jobTitle}` : `${candidateName} - Resume`,
    subject: "ATS Vector PDF Resume",
    author: candidateName,
    keywords: "ATS, Resume, Vector, FlowFRU",
    creator: "FlowFRU ATS Vector PDF",
  });

  const readMarginPt = (attr: string, fallback: number): number => {
    const m = docXml.match(new RegExp(`<w:pgMar\\b[^>]*w:${attr}="(\\d+)"`));
    return m ? Math.max(20, Math.min(90, Number(m[1]) / 20)) : fallback;
  };

  const marginTop = readMarginPt("top", style.marginPt ?? 40);
  const marginBottom = readMarginPt("bottom", style.marginPt ?? 40);
  const marginLeft = readMarginPt("left", style.marginPt ?? 40);
  const marginRight = readMarginPt("right", style.marginPt ?? 40);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - marginLeft - marginRight;
  const maxY = pageHeight - marginBottom;

  const defaults = {
    fontFamily: options.styleOverrides?.fontFamily ?? style.fontFamily,
    fontSizePt: style.baseFontSizePt ?? 10,
    textColorHex: style.textColor,
  };

  let cursorY = marginTop + 12;

  const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let m: RegExpExecArray | null;
  while ((m = pRe.exec(docXml)) !== null) {
    const para = parseDocxParagraphForPdf(m[0], defaults);
    if (!para.text) continue;

    if (cursorY > marginTop + 12) {
      cursorY += para.spaceBeforePt;
    }

    const pdfFont = mapPdfFont(para.fontFamily);
    const fontStyle =
      para.bold && para.italic
        ? "bolditalic"
        : para.bold
          ? "bold"
          : para.italic
            ? "italic"
            : "normal";

    doc.setFont(pdfFont, fontStyle);
    doc.setFontSize(para.fontSizePt);
    const [r, g, b] = hexToRgb(para.colorHex);
    doc.setTextColor(r, g, b);

    const drawX = marginLeft + para.indentLeftPt;
    const availWidth = Math.max(80, contentWidth - para.indentLeftPt);
    const lineHeight = Number((para.fontSizePt * 1.28).toFixed(2));
    const wrapped = doc.splitTextToSize(para.text, availWidth) as string[];

    for (const line of wrapped) {
      if (cursorY > maxY) {
        doc.addPage();
        cursorY = marginTop + 12;
      }
      if (para.align === "center") {
        doc.text(line, marginLeft + contentWidth / 2, cursorY, { align: "center" });
      } else if (para.align === "right") {
        doc.text(line, marginLeft + contentWidth, cursorY, { align: "right" });
      } else {
        doc.text(line, drawX, cursorY);
      }
      cursorY += lineHeight;
    }

    if (para.bottomBorderHex) {
      const [br, bg, bb] = hexToRgb(para.bottomBorderHex);
      const ruleY = cursorY - para.fontSizePt * 0.72;
      if (ruleY <= maxY) {
        doc.setDrawColor(br, bg, bb);
        doc.setLineWidth(0.75);
        doc.line(marginLeft, ruleY, marginLeft + contentWidth, ruleY);
        cursorY = ruleY + Math.max(10, para.spaceAfterPt + 4);
      }
    } else {
      cursorY += para.spaceAfterPt;
    }
  }

  return doc;
}
