import { inflateSync } from "node:zlib";
import {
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
    const streamMatch = body.match(/([\s\S]*?)\bstream\r?\n([\s\S]*?)\r?\n?endstream/);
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

    // Also inspect any Form XObjects referenced by this page if primary content stream is tiny
    const joined = parts.join("\n");
    if (joined.trim()) {
      pageStreams.push(joined);
    }
  }

  // Fallback for PDFs with compressed /ObjStm page dicts: classify and score actual content streams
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
      // Preserve document order among genuine page content streams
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

function detectLayoutAndHeading(
  firstPageStream: string,
  pageWidthPt: number,
  hasColoredRectOrLine: boolean
): {
  layout: PdfLayoutMode;
  headingStyle: PdfHeadingStyle;
  headerAlignment?: "left" | "center";
  baseFontSizePt?: number;
  marginPt?: number;
} {
  const leftPoints: number[] = [];
  const rightPoints: number[] = [];
  const centeredXs: number[] = [];
  const allLeftXs: number[] = [];

  const leftMax = pageWidthPt * 0.39;
  const rightMin = pageWidthPt * 0.36;
  // Cap rightMin..rightMax at 68% of page width so right-aligned dates on
  // single-column resumes (typically x > 70% of width) never false-positive as two-column.
  const rightMax = pageWidthPt * 0.68;
  const centerMin = pageWidthPt * 0.34;
  const centerMax = pageWidthPt * 0.58;

  const tdRe = /(-?\d+(?:\.\d*)?)\s+(-?\d+(?:\.\d*)?)\s+T[dD]\b/g;
  const tmRe = /(?:-?\d+(?:\.\d*)?\s+){4}(-?\d+(?:\.\d*)?)\s+(-?\d+(?:\.\d*)?)\s+Tm\b/g;

  const collect = (re: RegExp) => {
    let m: RegExpExecArray | null;
    while ((m = re.exec(firstPageStream)) !== null) {
      const x = Number(m[1]);
      const y = Number(m[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x >= 16 && x <= pageWidthPt * 0.25) allLeftXs.push(x);
      if (x >= 16 && x < leftMax) leftPoints.push(y);
      if (x >= rightMin && x <= rightMax) rightPoints.push(y);
      if (x >= centerMin && x <= centerMax) centeredXs.push(x);
    }
  };

  collect(tdRe);
  collect(tmRe);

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

  const hasHorizontalRule = /\bm\s+[\d.]+\s+[\d.]+\s+l\s+S\b/.test(firstPageStream);
  const hasThinHorizontalRect = /\b[\d.]+\s+[\d.]+\s+(?:[89]\d|[1-9]\d{2,})(?:\.\d+)?\s+(?:0?\.\d+|[12](?:\.\d+)?)\s+re\s+f\*?\b/.test(
    firstPageStream
  );
  const hasFilledBar = /\bre\s+f\*?\b/.test(firstPageStream);

  let headingStyle: PdfHeadingStyle = "clean-bold";
  if (hasFilledBar && hasColoredRectOrLine && !hasThinHorizontalRect) {
    headingStyle = "accent-bar";
  } else if (hasHorizontalRule || hasThinHorizontalRect) {
    headingStyle = "uppercase-rule";
  } else if (centeredXs.length >= 2 && layout === "single-column") {
    headingStyle = "centered";
  }

  // Detect modal body font size (between 8pt and 13pt)
  const fontSizeCounts = new Map<number, number>();
  const sizeRe = /\/[A-Za-z0-9_+-]+\s+([\d.]+)\s+Tf\b/g;
  let sizeMatch: RegExpExecArray | null;
  while ((sizeMatch = sizeRe.exec(firstPageStream)) !== null) {
    const pt = Math.round(Number(sizeMatch[1]) * 2) / 2;
    if (pt >= 8 && pt <= 13) {
      fontSizeCounts.set(pt, (fontSizeCounts.get(pt) ?? 0) + 1);
    }
  }
  let baseFontSizePt: number | undefined;
  let bestSizeCount = 0;
  for (const [pt, count] of fontSizeCounts.entries()) {
    if (count > bestSizeCount) {
      bestSizeCount = count;
      baseFontSizePt = pt;
    }
  }

  const marginPt =
    allLeftXs.length > 0
      ? Math.max(20, Math.min(72, Math.round(Math.min(...allLeftXs))))
      : undefined;

  return {
    layout,
    headingStyle,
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
    const { pageStreams, firstPageStream, pageWidthPt, pageSize, hasExplicitMediaBox } =
      extractPageContentStreams(pdfBuffer, objects);
    const combinedPageStreams = pageStreams.join("\n");

    const { fontFamily, primaryFontName } = detectFontFamily(
      rawPdf,
      objects,
      combinedPageStreams
    );
    const { accentColor, textColor, hasColoredRectOrLine } = detectColors(combinedPageStreams);
    const { layout, headingStyle, headerAlignment, baseFontSizePt, marginPt } =
      detectLayoutAndHeading(firstPageStream || combinedPageStreams, pageWidthPt, hasColoredRectOrLine);

    return {
      accentColor,
      textColor,
      mutedColor: DEFAULT_PDF_STYLE_PROFILE.mutedColor,
      fontFamily,
      layout,
      headingStyle,
      ...(hasExplicitMediaBox ? { pageSize } : {}),
      ...(primaryFontName ? { primaryFontName } : {}),
      ...(headerAlignment ? { headerAlignment } : {}),
      ...(baseFontSizePt !== undefined ? { baseFontSizePt } : {}),
      ...(marginPt !== undefined ? { marginPt } : {}),
    };
  } catch {
    return { ...DEFAULT_PDF_STYLE_PROFILE };
  }
}
