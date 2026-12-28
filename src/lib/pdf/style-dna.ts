import { inflateSync } from "node:zlib";
import {
  DEFAULT_PDF_STYLE_PROFILE,
  MIN_COMFORTABLE_MARGIN_PT,
  MAX_COMFORTABLE_MARGIN_PT,
  PDF_PAGE_DIMENSIONS,
  clampComfortableMarginPt,
  hexToRgb,
  mergePdfStyleProfile,
  normalizeHexColor,
  type PdfFontFamilyClass,
  type PdfHeadingStyle,
  type PdfLayoutMode,
  type PdfPageDimensions,
  type PdfPageSize,
  type PdfSpacingDensity,
  type PdfStyleProfile,
} from "./style-profile";

export {
  DEFAULT_PDF_STYLE_PROFILE,
  PDF_PAGE_DIMENSIONS,
  hexToRgb,
  mergePdfStyleProfile,
  normalizeHexColor,
  type PdfFontFamilyClass,
  type PdfHeadingStyle,
  type PdfLayoutMode,
  type PdfPageDimensions,
  type PdfPageSize,
  type PdfSpacingDensity,
  type PdfStyleProfile,
};

interface ParsedPdfObject {
  id: string;
  body: string;
  dict: string;
  decodedStream: string | null;
  hasStream: boolean;
}

function rgbFloatsToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${clampByte(r)}${clampByte(g)}${clampByte(b)}`;
}

function cmykFloatsToRgb(c: number, m: number, y: number, k: number): [number, number, number] {
  const r = (1 - Math.min(1, Math.max(0, c))) * (1 - Math.min(1, Math.max(0, k)));
  const g = (1 - Math.min(1, Math.max(0, m))) * (1 - Math.min(1, Math.max(0, k)));
  const b = (1 - Math.min(1, Math.max(0, y))) * (1 - Math.min(1, Math.max(0, k)));
  return [r, g, b];
}

function decodeObjectStream(dict: string, rawStreamBody: string): string | null {
  if (/\/Filter\s*(?:\[[^\]]*)?\/(?:DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/.test(dict)) {
    return null;
  }
  if (/\/FlateDecode\b/.test(dict)) {
    const candidates = [
      rawStreamBody,
      rawStreamBody.replace(/\r?\n$/, ""),
    ];
    for (const candidate of candidates) {
      try {
        const inflated = inflateSync(Buffer.from(candidate, "latin1"));
        return inflated.toString("latin1");
      } catch {
        // Try next candidate
      }
    }
    return null;
  }
  return rawStreamBody;
}

function parsePdfObjects(rawPdf: string): Map<string, ParsedPdfObject> {
  const objects = new Map<string, ParsedPdfObject>();
  const objRe = /(?:^|[\r\n])\s*(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj\b/g;
  let match: RegExpExecArray | null;

  while ((match = objRe.exec(rawPdf)) !== null) {
    const id = match[1];
    const body = match[2];
    const streamMatch = body.match(
      /([\s\S]*?)\bstream(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)?endstream/
    );
    if (streamMatch) {
      const dict = streamMatch[1];
      const rawStreamBody = streamMatch[2];
      const decodedStream = decodeObjectStream(dict, rawStreamBody);
      objects.set(id, {
        id,
        body,
        dict,
        decodedStream,
        hasStream: true,
      });
    } else {
      objects.set(id, {
        id,
        body,
        dict: body,
        decodedStream: null,
        hasStream: false,
      });
    }
  }

  // Unpack PDF 1.5+ compressed /ObjStm object streams so compressed /Page, /Font, and /Resources dicts are visible
  for (const obj of Array.from(objects.values())) {
    if (!/\/Type\s*\/ObjStm\b/.test(obj.dict) || !obj.decodedStream) continue;
    const firstMatch = obj.dict.match(/\/First\s+(\d+)/);
    const nMatch = obj.dict.match(/\/N\s+(\d+)/);
    if (!firstMatch || !nMatch) continue;
    const firstOffset = Number(firstMatch[1]);
    const count = Number(nMatch[1]);
    if (!Number.isFinite(firstOffset) || !Number.isFinite(count) || count <= 0) continue;

    const headerText = obj.decodedStream.slice(0, firstOffset).trim();
    const nums = headerText.split(/\s+/).map(Number);
    const entries: Array<{ id: string; offset: number }> = [];
    for (let i = 0; i < count * 2 && i + 1 < nums.length; i += 2) {
      const embId = nums[i];
      const embOffset = nums[i + 1];
      if (Number.isFinite(embId) && Number.isFinite(embOffset)) {
        entries.push({ id: String(embId), offset: embOffset });
      }
    }
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (objects.has(entry.id)) continue;
      const start = firstOffset + entry.offset;
      const end =
        i + 1 < entries.length
          ? firstOffset + entries[i + 1].offset
          : obj.decodedStream.length;
      const embeddedBody = obj.decodedStream.slice(start, end).trim();
      if (embeddedBody) {
        objects.set(entry.id, {
          id: entry.id,
          body: embeddedBody,
          dict: embeddedBody,
          decodedStream: null,
          hasStream: false,
        });
      }
    }
  }

  return objects;
}

function isNonPageContentObject(obj: ParsedPdfObject): boolean {
  const dict = obj.dict;
  // Embedded fonts, images, metadata, object streams, cross-reference streams
  if (
    /\/Length1\b/.test(dict) ||
    /\/Subtype\s*\/(?:Image|Type1C|CIDFontType0C|OpenType|XML)\b/.test(dict) ||
    /\/Type\s*\/(?:ObjStm|XRef|Metadata)\b/.test(dict) ||
    /\/Filter\s*(?:\[[^\]]*)?\/(?:DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/.test(dict)
  ) {
    return true;
  }

  const stream = obj.decodedStream;
  if (!stream) return true;

  // CMap streams, XMP XML metadata, or embedded binary font headers (TTF/OTF/WOFF)
  if (
    /begincmap\b/.test(stream) ||
    stream.includes("<?xpacket") ||
    stream.startsWith("\x00\x01\x00\x00") ||
    stream.startsWith("OTTO") ||
    stream.startsWith("wOFF") ||
    stream.startsWith("wOF2")
  ) {
    return true;
  }

  // Reject binary streams with high density of non-printable control characters
  const sampleLen = Math.min(stream.length, 512);
  if (sampleLen > 0) {
    let controlCount = 0;
    for (let i = 0; i < sampleLen; i++) {
      const code = stream.charCodeAt(i);
      if ((code < 9) || (code >= 14 && code < 32)) {
        controlCount++;
      }
    }
    if (controlCount / sampleLen > 0.15) {
      return true;
    }
  }

  return false;
}

function scoreContentStream(stream: string): number {
  let score = 0;
  if (/\bBT\b[\s\S]*?\bET\b/.test(stream)) score += 5;
  if (/\/[A-Za-z0-9_+-]+\s+[\d.]+\s+Tf\b/.test(stream)) score += 4;
  if (/\bT[dDm]\b/.test(stream)) score += 3;
  if (/\b(?:Tj|TJ)\b/.test(stream)) score += 2;
  if (/\b(?:rg|RG|sc|SC|scn|SCN|k|K)\b/.test(stream)) score += 2;
  if (/\bre\s+f\*?\b|\bm\s+[\d.]+\s+[\d.]+\s+l\s+S\b/.test(stream)) score += 2;
  return score;
}

function extractMediaBox(
  pageDict: string,
  objects: Map<string, ParsedPdfObject>,
  rawPdf: string
): { widthPt: number; heightPt: number; pageSize: PdfPageSize } {
  const parseBox = (source: string): { widthPt: number; heightPt: number } | null => {
    const match = source.match(
      /\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/
    );
    if (!match) return null;
    const widthPt = Math.abs(Number(match[3]) - Number(match[1]));
    const heightPt = Math.abs(Number(match[4]) - Number(match[2]));
    if (!Number.isFinite(widthPt) || !Number.isFinite(heightPt) || widthPt < 100 || heightPt < 100) {
      return null;
    }
    return { widthPt, heightPt };
  };

  let box = parseBox(pageDict);
  if (!box) {
    for (const obj of objects.values()) {
      if (/\/Type\s*\/Pages\b/.test(obj.dict)) {
        box = parseBox(obj.dict);
        if (box) break;
      }
    }
  }
  if (!box) {
    box = parseBox(rawPdf);
  }
  if (!box) {
    return {
      widthPt: PDF_PAGE_DIMENSIONS.letter.widthPt,
      heightPt: PDF_PAGE_DIMENSIONS.letter.heightPt,
      pageSize: "letter",
    };
  }

  // A4 is ~595.28 x 841.89 pt; Letter is 612 x 792 pt
  const isA4 = box.heightPt >= 820 && box.heightPt <= 865 && box.widthPt >= 575 && box.widthPt <= 610;
  return {
    widthPt: box.widthPt,
    heightPt: box.heightPt,
    pageSize: isA4 ? "a4" : "letter",
  };
}

function extractNestedDictSection(source: string, key: string): string | null {
  const keyRe = new RegExp(`\\/${key}\\s*<<`);
  const match = keyRe.exec(source);
  if (!match) return null;
  let idx = match.index + match[0].length;
  let depth = 1;
  const start = idx;
  while (idx < source.length && depth > 0) {
    if (source[idx] === "<" && source[idx + 1] === "<") {
      depth++;
      idx += 2;
    } else if (source[idx] === ">" && source[idx + 1] === ">") {
      depth--;
      if (depth === 0) {
        return source.slice(start, idx);
      }
      idx += 2;
    } else {
      idx++;
    }
  }
  return null;
}

function collectFormXObjectStreams(
  ownerDict: string,
  objects: Map<string, ParsedPdfObject>,
  visited: Set<string>,
  depth = 0
): string[] {
  if (depth > 3) return [];
  let resourcesDict = extractNestedDictSection(ownerDict, "Resources");
  if (!resourcesDict) {
    const resRef = ownerDict.match(/\/Resources\s+(\d+)\s+\d+\s+R/);
    if (resRef) {
      resourcesDict = objects.get(resRef[1])?.dict ?? null;
    }
  }
  if (!resourcesDict) return [];

  let xObjDict = extractNestedDictSection(resourcesDict, "XObject");
  if (!xObjDict) {
    const xObjRef = resourcesDict.match(/\/XObject\s+(\d+)\s+\d+\s+R/);
    if (xObjRef) {
      xObjDict = objects.get(xObjRef[1])?.dict ?? null;
    }
  }
  if (!xObjDict) return [];

  const streams: string[] = [];
  const refRe = /\/[A-Za-z0-9_+-]+\s+(\d+)\s+\d+\s+R/g;
  let refMatch: RegExpExecArray | null;
  while ((refMatch = refRe.exec(xObjDict)) !== null) {
    const xObjId = refMatch[1];
    if (visited.has(xObjId)) continue;
    const xObj = objects.get(xObjId);
    if (!xObj || !xObj.hasStream || !xObj.decodedStream) continue;
    if (!/\/Subtype\s*\/Form\b/.test(xObj.dict)) continue;
    if (isNonPageContentObject(xObj)) continue;

    visited.add(xObjId);
    const matrixMatch = xObj.dict.match(
      /\/Matrix\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/
    );
    const wrapped = matrixMatch
      ? `q\n${matrixMatch[1]} ${matrixMatch[2]} ${matrixMatch[3]} ${matrixMatch[4]} ${matrixMatch[5]} ${matrixMatch[6]} cm\n${xObj.decodedStream}\nQ`
      : `q\n${xObj.decodedStream}\nQ`;
    streams.push(wrapped);

    const nested = collectFormXObjectStreams(xObj.dict, objects, visited, depth + 1);
    streams.push(...nested);
  }

  return streams;
}

function extractPageContentStreams(
  pdfBuffer: Buffer,
  objects: Map<string, ParsedPdfObject>
): {
  pageStreams: string[];
  firstPageStream: string;
  pageWidthPt: number;
  pageHeightPt: number;
  pageSize: PdfPageSize;
  hasExplicitMediaBox: boolean;
} {
  const rawPdf = pdfBuffer.toString("latin1");
  const pageObjects: ParsedPdfObject[] = [];

  for (const obj of objects.values()) {
    // Match /Type /Page but NOT /Type /Pages
    if (/\/Type\s*\/Page\b(?![sS])/.test(obj.dict)) {
      pageObjects.push(obj);
    }
  }

  // Sort by numeric object ID so page order is deterministic
  pageObjects.sort((a, b) => Number(a.id) - Number(b.id));

  const pageStreams: string[] = [];
  let firstPageDict = "";

  for (const pageObj of pageObjects) {
    if (!firstPageDict) firstPageDict = pageObj.dict;

    const refIds: string[] = [];
    const arrayMatch = pageObj.dict.match(/\/Contents\s*\[([\s\S]*?)\]/);
    if (arrayMatch) {
      const refRe = /(\d+)\s+\d+\s+R/g;
      let refMatch: RegExpExecArray | null;
      while ((refMatch = refRe.exec(arrayMatch[1])) !== null) {
        refIds.push(refMatch[1]);
      }
    } else {
      const singleMatch = pageObj.dict.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
      if (singleMatch) {
        refIds.push(singleMatch[1]);
      }
    }

    const parts: string[] = [];
    for (const refId of refIds) {
      const contentObj = objects.get(refId);
      if (contentObj && contentObj.hasStream && !isNonPageContentObject(contentObj) && contentObj.decodedStream) {
        parts.push(contentObj.decodedStream);
      }
    }

    // Also include Form XObjects referenced by this page (used heavily by Figma/Canva/Word/Chromium PDFs)
    const formStreams = collectFormXObjectStreams(pageObj.dict, objects, new Set<string>());
    parts.push(...formStreams);

    const joined = parts.join("\n");
    if (joined.trim()) {
      pageStreams.push(joined);
    }
  }

  // Fallback for PDFs with unrecognized page dicts: classify and score actual content/Form streams
  if (pageStreams.length === 0) {
    const scored: Array<{ stream: string; score: number }> = [];
    for (const obj of objects.values()) {
      if (!obj.hasStream || isNonPageContentObject(obj) || !obj.decodedStream) continue;
      const score = scoreContentStream(obj.decodedStream);
      if (score > 0) {
        scored.push({ stream: obj.decodedStream, score });
      }
    }
    if (scored.length > 0) {
      for (const item of scored) {
        pageStreams.push(item.stream);
      }
    }
  }

  const hasExplicitMediaBox = /\/MediaBox\s*\[/.test(firstPageDict || rawPdf);
  const box = extractMediaBox(firstPageDict, objects, rawPdf);
  return {
    pageStreams,
    firstPageStream: pageStreams[0] ?? "",
    pageWidthPt: box.widthPt,
    pageHeightPt: box.heightPt,
    pageSize: box.pageSize,
    hasExplicitMediaBox,
  };
}

function cleanPdfBaseFontName(rawBaseFont: string): string {
  // Strip subset tag prefix (e.g. "ABCDEF+Georgia-Bold" -> "Georgia-Bold")
  const withoutSubset = rawBaseFont.replace(/^[A-Z]{6}\+/, "");
  // Strip style suffixes (-Bold, -Italic, MT, PS, PSMT, ,Bold, etc.)
  const base = withoutSubset
    .replace(/[,_-](?:BoldItalic|BoldOblique|Bold|Italic|Oblique|Regular|Medium|Light|SemiBold|Semibold|DemiBold|Book|Roman|Thin|Black|ExtraBold|Condensed)$/i, "")
    .replace(/(?:PSMT|MT|PS)$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();

  if (!base) return "";
  if (/^times$/i.test(base) || /^times\s*new\s*roman$/i.test(base)) return "Times New Roman";
  if (/^helvetica$/i.test(base)) return "Helvetica";
  if (/^courier$/i.test(base)) return "Courier New";
  return base;
}

function classifyFontName(name: string): PdfFontFamilyClass | null {
  const lower = name.toLowerCase();
  if (/courier|consolas|monaco|menlo|mono|fira\s*code|jetbrains|inconsolata|source\s*code|cmtt/.test(lower)) {
    return "mono";
  }
  if (/times|georgia|garamond|palatino|cambria|serif|baskerville|book|century|didot|bodoni|charter|merriweather|lora|playfair|libertine|cmr\b/.test(lower)) {
    return "serif";
  }
  if (/helvetica|arial|calibri|inter|roboto|lato|open\s*sans|sans|segoe|verdana|tahoma|trebuchet|montserrat|poppins|nunito|raleway|ubuntu|work\s*sans|avenir|proxima|gill|futura|aptos|franklin|myriad|cmss/.test(lower)) {
    return "sans";
  }
  return null;
}

function detectFontFamily(
  rawPdf: string,
  objects: Map<string, ParsedPdfObject>,
  combinedPageStreams: string
): { fontFamily: PdfFontFamilyClass; primaryFontName?: string } {
  const objFontInfo = new Map<string, { cls: PdfFontFamilyClass; displayName: string }>();

  // Pass 1: Direct /BaseFont on font objects
  for (const obj of objects.values()) {
    const baseFontMatch = obj.dict.match(/\/BaseFont\s*\/([^\s/><[\]()]+)/);
    if (baseFontMatch) {
      const rawName = baseFontMatch[1];
      const cls = classifyFontName(rawName);
      if (cls) {
        objFontInfo.set(obj.id, {
          cls,
          displayName: cleanPdfBaseFontName(rawName),
        });
      }
    }
  }

  // Pass 2: Type0 composite fonts referencing /DescendantFonts [N 0 R]
  for (const obj of objects.values()) {
    if (objFontInfo.has(obj.id)) continue;
    const descMatch = obj.dict.match(/\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/);
    if (descMatch) {
      const descInfo = objFontInfo.get(descMatch[1]);
      if (descInfo) {
        objFontInfo.set(obj.id, descInfo);
      }
    }
  }

  // Map ANY font resource key (e.g. /F9, /TT0, /C2_0, /R8) -> font info
  const fontResourceMap = new Map<string, { cls: PdfFontFamilyClass; displayName: string }>();
  const refObjRe = /\/([A-Za-z0-9_+-]+)\s+(\d+)\s+0\s+R/g;
  let refMatch: RegExpExecArray | null;
  while ((refMatch = refObjRe.exec(rawPdf)) !== null) {
    const info = objFontInfo.get(refMatch[2]);
    if (info) {
      fontResourceMap.set(refMatch[1], info);
    }
  }

  // Count actual font invocations `/FontKey size Tf` in page content streams
  const counts: Record<PdfFontFamilyClass, number> = { sans: 0, serif: 0, mono: 0 };
  const nameCounts = new Map<string, number>();
  const tfRe = /\/([A-Za-z0-9_+-]+)\s+[\d.]+\s+Tf\b/g;
  let tfMatch: RegExpExecArray | null;
  while ((tfMatch = tfRe.exec(combinedPageStreams)) !== null) {
    const info = fontResourceMap.get(tfMatch[1]);
    if (info) {
      counts[info.cls]++;
      if (info.displayName) {
        nameCounts.set(info.displayName, (nameCounts.get(info.displayName) ?? 0) + 1);
      }
    }
  }

  let primaryFontName: string | undefined;
  let bestNameCount = 0;
  for (const [name, count] of nameCounts.entries()) {
    if (count > bestNameCount) {
      bestNameCount = count;
      primaryFontName = name;
    }
  }

  if (counts.serif > 0 || counts.mono > 0 || counts.sans > 0) {
    if (counts.serif > counts.sans && counts.serif >= counts.mono) {
      return { fontFamily: "serif", primaryFontName };
    }
    if (counts.mono > counts.sans && counts.mono > counts.serif) {
      return { fontFamily: "mono", primaryFontName };
    }
    return { fontFamily: "sans", primaryFontName };
  }

  // Fallback: scan /BaseFont declarations directly
  for (const info of objFontInfo.values()) {
    if (info.cls !== "sans") {
      return { fontFamily: info.cls, primaryFontName: info.displayName || undefined };
    }
  }
  for (const info of objFontInfo.values()) {
    return { fontFamily: info.cls, primaryFontName: info.displayName || undefined };
  }
  return { fontFamily: "sans" };
}

function detectColors(combinedPageStreams: string): {
  accentColor: string;
  textColor: string;
  hasColoredRectOrLine: boolean;
} {
  const accentCounts = new Map<string, number>();
  const darkCounts = new Map<string, number>();
  let hasColoredRectOrLine = false;

  const recordColor = (r: number, g: number, b: number, op: string, matchIndex: number) => {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const hex = rgbFloatsToHex(r, g, b);

    if (chroma >= 0.16 && luminance < 0.88) {
      accentCounts.set(hex, (accentCounts.get(hex) ?? 0) + 1);
      const isStrokeOp = op === "RG" || op === "SC" || op === "SCN" || op === "K";
      if (
        isStrokeOp ||
        /re\s+f\*?/.test(combinedPageStreams.slice(matchIndex, matchIndex + 120))
      ) {
        hasColoredRectOrLine = true;
      }
    } else if (chroma < 0.16 && luminance >= 0.04 && luminance <= 0.45) {
      darkCounts.set(hex, (darkCounts.get(hex) ?? 0) + 1);
    }
  };

  // DeviceRGB & ICCBased RGB color operators: rg, RG, sc, SC, scn, SCN
  const rgbRe =
    /\b(0?\.\d+|1(?:\.0+)?|0)\s+(0?\.\d+|1(?:\.0+)?|0)\s+(0?\.\d+|1(?:\.0+)?|0)\s+(rg|RG|scn|SCN|sc|SC)\b/g;
  let match: RegExpExecArray | null;
  while ((match = rgbRe.exec(combinedPageStreams)) !== null) {
    recordColor(Number(match[1]), Number(match[2]), Number(match[3]), match[4], match.index);
  }

  // DeviceCMYK color operators: k, K
  const cmykRe =
    /\b(0?\.\d+|1(?:\.0+)?|0)\s+(0?\.\d+|1(?:\.0+)?|0)\s+(0?\.\d+|1(?:\.0+)?|0)\s+(0?\.\d+|1(?:\.0+)?|0)\s+(k|K)\b/g;
  while ((match = cmykRe.exec(combinedPageStreams)) !== null) {
    const [r, g, b] = cmykFloatsToRgb(
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      Number(match[4])
    );
    recordColor(r, g, b, match[5], match.index);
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

  return { accentColor, textColor, hasColoredRectOrLine };
}

type Matrix2D = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformPoint(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function tokenizePdfContentStream(stream: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const len = stream.length;

  while (i < len) {
    const ch = stream[i];
    if (ch <= " ") {
      i++;
      continue;
    }
    // Comment to end of line
    if (ch === "%") {
      while (i < len && stream[i] !== "\n" && stream[i] !== "\r") i++;
      continue;
    }
    // Literal string (...) — skip body so parentheses text doesn't pollute operator parsing
    if (ch === "(") {
      let depth = 1;
      i++;
      while (i < len && depth > 0) {
        if (stream[i] === "\\") {
          i += 2;
          continue;
        }
        if (stream[i] === "(") depth++;
        else if (stream[i] === ")") depth--;
        i++;
      }
      tokens.push("()");
      continue;
    }
    // Hex string <...> or dict <<...>>
    if (ch === "<") {
      if (stream[i + 1] === "<") {
        i += 2;
        tokens.push("<<");
      } else {
        i++;
        while (i < len && stream[i] !== ">") i++;
        if (i < len) i++;
        tokens.push("<>");
      }
      continue;
    }
    if (ch === ">" && stream[i + 1] === ">") {
      i += 2;
      tokens.push(">>");
      continue;
    }
    // Array brackets
    if (ch === "[" || ch === "]") {
      tokens.push(ch);
      i++;
      continue;
    }
    // Name /Foo
    if (ch === "/") {
      const start = i;
      i++;
      while (i < len && stream[i] > " " && !"[]()<>{}/%".includes(stream[i])) {
        i++;
      }
      tokens.push(stream.slice(start, i));
      continue;
    }
    // Number or operator word
    const start = i;
    while (i < len && stream[i] > " " && !"[]()<>{}/%".includes(stream[i])) {
      i++;
    }
    tokens.push(stream.slice(start, i));
  }

  return tokens;
}

function detectLayoutAndHeading(
  firstPageStream: string,
  pageWidthPt: number,
  pageHeightPt: number,
  hasColoredRectOrLine: boolean
): {
  layout: PdfLayoutMode;
  headingStyle: PdfHeadingStyle;
  spacingDensity: PdfSpacingDensity;
  headerAlignment?: "left" | "center";
  baseFontSizePt?: number;
  marginPt?: number;
} {
  const leftPoints: number[] = [];
  const rightPoints: number[] = [];
  const centeredXs: number[] = [];
  const leftEdgeXs: number[] = [];
  const fontSizeCounts = new Map<number, number>();
  const lineDeltas: number[] = [];

  const leftMax = pageWidthPt * 0.39;
  const rightMin = pageWidthPt * 0.36;
  // Cap rightMin..rightMax at 68% of page width so right-aligned dates on
  // single-column resumes (typically x > 70% of width) never false-positive as two-column.
  const rightMax = pageWidthPt * 0.68;
  const centerMin = pageWidthPt * 0.34;
  const centerMax = pageWidthPt * 0.58;

  const tokens = tokenizePdfContentStream(firstPageStream);
  const ctmStack: Matrix2D[] = [];
  let ctm: Matrix2D = [1, 0, 0, 1, 0, 0];

  let inText = false;
  let textMatrix: Matrix2D = [1, 0, 0, 1, 0, 0];
  let textLineMatrix: Matrix2D = [1, 0, 0, 1, 0, 0];
  let textLeading = 0;
  let lastTextPageY: number | null = null;
  let isFirstLineInBlock = true;

  let pathStart: [number, number] | null = null;
  let pathCurrent: [number, number] | null = null;
  let pendingSegments: Array<[[number, number], [number, number]]> = [];
  let pendingRects: Array<{ x: number; y: number; w: number; h: number }> = [];

  let hasHorizontalRule = false;
  let hasVerticalAccentBar = false;

  const operandStack: number[] = [];

  const popNumbers = (count: number): number[] | null => {
    if (operandStack.length < count) {
      operandStack.length = 0;
      return null;
    }
    const vals = operandStack.slice(operandStack.length - count);
    operandStack.length = 0;
    return vals;
  };

  const recordTextPosition = (isRelativeAdvance: boolean) => {
    const [px, py] = transformPoint(ctm, textMatrix[4], textMatrix[5]);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;

    if (px >= 16 && px < leftMax) leftPoints.push(py);
    if (px >= rightMin && px <= rightMax) rightPoints.push(py);
    if (px >= centerMin && px <= centerMax) centeredXs.push(px);

    // Record left-edge candidates ONLY for non-indented / absolute positions or first lines in text blocks
    if (px >= 24 && px <= pageWidthPt * 0.25 && (!isRelativeAdvance || isFirstLineInBlock)) {
      leftEdgeXs.push(px);
    }

    if (lastTextPageY !== null) {
      const dy = Math.abs(py - lastTextPageY);
      if (dy >= 7 && dy <= 30) {
        lineDeltas.push(dy);
      }
    }
    lastTextPageY = py;
    isFirstLineInBlock = false;
  };

  const inspectPendingPaths = (kind: "stroke" | "fill" | "fillStroke") => {
    if (kind === "stroke" || kind === "fillStroke") {
      for (const [p1, p2] of pendingSegments) {
        const [x1, y1] = transformPoint(ctm, p1[0], p1[1]);
        const [x2, y2] = transformPoint(ctm, p2[0], p2[1]);
        const dx = Math.abs(x2 - x1);
        const dy = Math.abs(y2 - y1);
        const midY = (y1 + y2) / 2;
        if (dy <= 2.5 && dx >= 60 && midY > 6 && midY < pageHeightPt - 6) {
          hasHorizontalRule = true;
        }
      }
    }

    for (const rect of pendingRects) {
      const effW = Math.hypot(ctm[0] * rect.w, ctm[1] * rect.w);
      const effH = Math.hypot(ctm[2] * rect.h, ctm[3] * rect.h);
      const [, y1] = transformPoint(ctm, rect.x, rect.y);
      const [, y2] = transformPoint(ctm, rect.x, rect.y + rect.h);
      const midY = (y1 + y2) / 2;

      if (effW >= 60 && effH > 0 && effH <= 4.5 && midY > 6 && midY < pageHeightPt - 6) {
        hasHorizontalRule = true;
      } else if (
        (kind === "fill" || kind === "fillStroke") &&
        effW >= 1.5 &&
        effW <= 12 &&
        effH >= 8 &&
        effH <= 36
      ) {
        hasVerticalAccentBar = true;
      }
    }

    pendingSegments = [];
    pendingRects = [];
    pathStart = null;
    pathCurrent = null;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(tok)) {
      operandStack.push(Number(tok));
      continue;
    }

    switch (tok) {
      case "q":
        ctmStack.push([...ctm]);
        operandStack.length = 0;
        break;
      case "Q":
        ctm = ctmStack.pop() ?? [1, 0, 0, 1, 0, 0];
        operandStack.length = 0;
        break;
      case "cm": {
        const vals = popNumbers(6);
        if (vals) {
          ctm = multiplyMatrix(ctm, vals as Matrix2D);
        }
        break;
      }
      case "BT":
        inText = true;
        textMatrix = [1, 0, 0, 1, 0, 0];
        textLineMatrix = [1, 0, 0, 1, 0, 0];
        lastTextPageY = null;
        isFirstLineInBlock = true;
        operandStack.length = 0;
        break;
      case "ET":
        inText = false;
        lastTextPageY = null;
        operandStack.length = 0;
        break;
      case "Tf": {
        const vals = popNumbers(1);
        if (vals) {
          const scaleY = Math.hypot(ctm[2], ctm[3]) || 1;
          const pt = Math.round(Math.abs(vals[0] * scaleY) * 2) / 2;
          if (pt >= 8 && pt <= 13) {
            fontSizeCounts.set(pt, (fontSizeCounts.get(pt) ?? 0) + 1);
          }
        }
        break;
      }
      case "TL": {
        const vals = popNumbers(1);
        if (vals) textLeading = vals[0];
        break;
      }
      case "Tm": {
        const vals = popNumbers(6);
        if (vals && inText) {
          textMatrix = vals as Matrix2D;
          textLineMatrix = [...textMatrix];
          recordTextPosition(false);
        }
        break;
      }
      case "Td":
      case "TD": {
        const vals = popNumbers(2);
        if (vals && inText) {
          const [tx, ty] = vals;
          if (tok === "TD") textLeading = -ty;
          const isFirst = isFirstLineInBlock;
          textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, tx, ty]);
          textMatrix = [...textLineMatrix];
          recordTextPosition(!isFirst && tx > 0);
        }
        break;
      }
      case "T*":
        if (inText && textLeading !== 0) {
          textLineMatrix = multiplyMatrix(textLineMatrix, [1, 0, 0, 1, 0, -textLeading]);
          textMatrix = [...textLineMatrix];
          recordTextPosition(false);
        }
        operandStack.length = 0;
        break;
      case "m": {
        const vals = popNumbers(2);
        if (vals) {
          pathStart = [vals[0], vals[1]];
          pathCurrent = [vals[0], vals[1]];
        }
        break;
      }
      case "l": {
        const vals = popNumbers(2);
        if (vals && pathCurrent) {
          const nextPt: [number, number] = [vals[0], vals[1]];
          pendingSegments.push([pathCurrent, nextPt]);
          pathCurrent = nextPt;
        }
        break;
      }
      case "h":
        if (pathCurrent && pathStart) {
          pendingSegments.push([pathCurrent, pathStart]);
          pathCurrent = pathStart;
        }
        operandStack.length = 0;
        break;
      case "re": {
        const vals = popNumbers(4);
        if (vals) {
          pendingRects.push({ x: vals[0], y: vals[1], w: vals[2], h: vals[3] });
        }
        break;
      }
      case "S":
      case "s":
        inspectPendingPaths("stroke");
        operandStack.length = 0;
        break;
      case "f":
      case "F":
      case "f*":
        inspectPendingPaths("fill");
        operandStack.length = 0;
        break;
      case "B":
      case "B*":
      case "b":
      case "b*":
        inspectPendingPaths("fillStroke");
        operandStack.length = 0;
        break;
      case "W":
      case "W*":
      case "n":
        // Clipping / end-path without painting: discard pending geometry
        pendingSegments = [];
        pendingRects = [];
        pathStart = null;
        pathCurrent = null;
        operandStack.length = 0;
        break;
      default:
        operandStack.length = 0;
        break;
    }
  }

  let overlappingRows = 0;
  for (const ly of leftPoints) {
    if (rightPoints.some((ry) => Math.abs(ry - ly) <= 24)) {
      overlappingRows++;
    }
  }

  const layout: PdfLayoutMode =
    leftPoints.length >= 2 && rightPoints.length >= 2 && overlappingRows >= 2
      ? "two-column"
      : "single-column";

  // Default uncertain detections to uppercase-rule (matching newly created CVs)
  let headingStyle: PdfHeadingStyle = "uppercase-rule";
  if (hasHorizontalRule) {
    headingStyle = "uppercase-rule";
  } else if (hasVerticalAccentBar && hasColoredRectOrLine) {
    headingStyle = "accent-bar";
  } else if (centeredXs.length >= 2 && layout === "single-column") {
    headingStyle = "centered";
  }

  let baseFontSizePt: number | undefined;
  let bestSizeCount = 0;
  for (const [pt, count] of fontSizeCounts.entries()) {
    if (count > bestSizeCount) {
      bestSizeCount = count;
      baseFontSizePt = pt;
    }
  }

  // Compute margin from modal/15th-percentile left-edge X, floored at comfortable minimum
  let marginPt: number | undefined;
  if (leftEdgeXs.length > 0) {
    const sorted = [...leftEdgeXs].sort((a, b) => a - b);
    const pctIdx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.15));
    const candidate = Math.round(sorted[pctIdx]);
    marginPt = Math.max(
      MIN_COMFORTABLE_MARGIN_PT,
      Math.min(MAX_COMFORTABLE_MARGIN_PT, candidate)
    );
  }

  // Infer original spacing density without aggressively crushing layout
  let spacingDensity: PdfSpacingDensity = "normal";
  const effectiveBodyPt = baseFontSizePt ?? 9.5;
  const bodyDeltas = lineDeltas.filter(
    (d) => d >= effectiveBodyPt * 0.85 && d <= effectiveBodyPt * 2.4
  );
  if (bodyDeltas.length >= 3) {
    const sortedDeltas = [...bodyDeltas].sort((a, b) => a - b);
    const medianDy = sortedDeltas[Math.floor(sortedDeltas.length / 2)];
    if (medianDy >= effectiveBodyPt * 1.45) {
      spacingDensity = "relaxed";
    } else if (medianDy <= effectiveBodyPt * 1.1 && bodyDeltas.length >= 10) {
      spacingDensity = "compact";
    }
  }

  return {
    layout,
    headingStyle,
    spacingDensity,
    headerAlignment: headingStyle === "centered" ? "center" : "left",
    ...(baseFontSizePt !== undefined ? { baseFontSizePt } : {}),
    ...(marginPt !== undefined ? { marginPt } : {}),
  };
}

/**
 * Deterministically extracts visual style DNA (colors, font family class,
 * 1-column vs 2-column layout, heading/divider style, and page size) by
 * resolving actual /Page /Contents streams instead of blindly reading stream 0.
 */
export function extractPdfStyleProfile(pdfBuffer: Buffer): PdfStyleProfile {
  if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.length < 16) {
    return { ...DEFAULT_PDF_STYLE_PROFILE };
  }
  const header = pdfBuffer.subarray(0, 8).toString("latin1");
  if (!header.includes("%PDF-")) {
    return { ...DEFAULT_PDF_STYLE_PROFILE };
  }

  try {
    const rawPdf = pdfBuffer.toString("latin1");
    const objects = parsePdfObjects(rawPdf);
    const { pageStreams, firstPageStream, pageWidthPt, pageHeightPt, pageSize, hasExplicitMediaBox } =
      extractPageContentStreams(pdfBuffer, objects);
    const combinedPageStreams = pageStreams.join("\n");

    const { fontFamily, primaryFontName } = detectFontFamily(
      rawPdf,
      objects,
      combinedPageStreams
    );
    const { accentColor, textColor, hasColoredRectOrLine } = detectColors(combinedPageStreams);
    const { layout, headingStyle, spacingDensity, headerAlignment, baseFontSizePt, marginPt } =
      detectLayoutAndHeading(
        firstPageStream || combinedPageStreams,
        pageWidthPt,
        pageHeightPt,
        hasColoredRectOrLine
      );

    return {
      accentColor,
      textColor,
      mutedColor: DEFAULT_PDF_STYLE_PROFILE.mutedColor,
      fontFamily,
      layout,
      headingStyle,
      spacingDensity,
      ...(hasExplicitMediaBox ? { pageSize } : {}),
      ...(primaryFontName ? { primaryFontName } : {}),
      ...(headerAlignment ? { headerAlignment } : {}),
      ...(baseFontSizePt !== undefined ? { baseFontSizePt } : {}),
      ...(marginPt !== undefined ? { marginPt: clampComfortableMarginPt(marginPt) } : {}),
    };
  } catch {
    return { ...DEFAULT_PDF_STYLE_PROFILE };
  }
}
