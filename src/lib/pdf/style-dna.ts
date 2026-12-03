import { inflateSync } from "node:zlib";

export type PdfFontFamilyClass = "sans" | "serif" | "mono";
export type PdfLayoutMode = "single-column" | "two-column";
export type PdfHeadingStyle = "uppercase-rule" | "accent-bar" | "clean-bold" | "centered";

export interface PdfStyleProfile {
  accentColor: string;
  textColor: string;
  mutedColor: string;
  fontFamily: PdfFontFamilyClass;
  layout: PdfLayoutMode;
  headingStyle: PdfHeadingStyle;
}

export const DEFAULT_PDF_STYLE_PROFILE: PdfStyleProfile = {
  accentColor: "#0f172a",
  textColor: "#334155",
  mutedColor: "#64748b",
  fontFamily: "sans",
  layout: "single-column",
  headingStyle: "uppercase-rule",
};

const HEX_COLOR_RE = /^#([0-9a-f]{6})$/i;

export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (HEX_COLOR_RE.test(trimmed)) return trimmed.toLowerCase();
  return fallback;
}

export function hexToRgb(hex: string): [number, number, number] {
  const match = hex.trim().match(HEX_COLOR_RE);
  if (!match) return [15, 23, 42];
  const int = parseInt(match[1], 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

function rgbFloatsToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${clampByte(r)}${clampByte(g)}${clampByte(b)}`;
}

export function mergePdfStyleProfile(
  base?: Partial<PdfStyleProfile> | null,
  overrides?: Partial<PdfStyleProfile> | null
): PdfStyleProfile {
  const validFonts: PdfFontFamilyClass[] = ["sans", "serif", "mono"];
  const validLayouts: PdfLayoutMode[] = ["single-column", "two-column"];
  const validHeadings: PdfHeadingStyle[] = [
    "uppercase-rule",
    "accent-bar",
    "clean-bold",
    "centered",
  ];

  const pick = <T extends string>(
    val: unknown,
    allowed: readonly T[],
    fallback: T
  ): T => (typeof val === "string" && (allowed as readonly string[]).includes(val) ? (val as T) : fallback);

  const fontAfterBase = pick(base?.fontFamily, validFonts, DEFAULT_PDF_STYLE_PROFILE.fontFamily);
  const layoutAfterBase = pick(base?.layout, validLayouts, DEFAULT_PDF_STYLE_PROFILE.layout);
  const headingAfterBase = pick(base?.headingStyle, validHeadings, DEFAULT_PDF_STYLE_PROFILE.headingStyle);

  return {
    accentColor: normalizeHexColor(
      overrides?.accentColor,
      normalizeHexColor(base?.accentColor, DEFAULT_PDF_STYLE_PROFILE.accentColor)
    ),
    textColor: normalizeHexColor(
      overrides?.textColor,
      normalizeHexColor(base?.textColor, DEFAULT_PDF_STYLE_PROFILE.textColor)
    ),
    mutedColor: normalizeHexColor(
      overrides?.mutedColor,
      normalizeHexColor(base?.mutedColor, DEFAULT_PDF_STYLE_PROFILE.mutedColor)
    ),
    fontFamily: pick(overrides?.fontFamily, validFonts, fontAfterBase),
    layout: pick(overrides?.layout, validLayouts, layoutAfterBase),
    headingStyle: pick(overrides?.headingStyle, validHeadings, headingAfterBase),
  };
}

function extractPdfContentStreams(pdfBuffer: Buffer): string[] {
  const raw = pdfBuffer.toString("latin1");
  const streams: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;

  while ((match = streamRe.exec(raw)) !== null) {
    const body = match[1];
    // Check preceding dictionary for /FlateDecode
    const dictStart = Math.max(0, match.index - 240);
    const dictSlice = raw.slice(dictStart, match.index);
    if (/\/FlateDecode\b/.test(dictSlice)) {
      try {
        const inflated = inflateSync(Buffer.from(body, "latin1"));
        streams.push(inflated.toString("latin1"));
        continue;
      } catch {
        // Ignore malformed/partial deflate stream
      }
    }
    streams.push(body);
  }

  return streams;
}

function classifyFontName(name: string): PdfFontFamilyClass | null {
  const lower = name.toLowerCase();
  if (/courier|consolas|monaco|menlo|mono|fira\s*code|jetbrains/.test(lower)) {
    return "mono";
  }
  if (/times|georgia|garamond|palatino|cambria|serif|baskerville|book/.test(lower)) {
    return "serif";
  }
  if (/helvetica|arial|calibri|inter|roboto|lato|opensans|sans|segoe|verdana/.test(lower)) {
    return "sans";
  }
  return null;
}

function detectFontFamily(rawPdf: string, combinedStreams: string): PdfFontFamilyClass {
  // Map font resource keys like /F9 -> Times-Roman from PDF font objects
  const fontResourceMap = new Map<string, PdfFontFamilyClass>();
  const fontObjRe = /\/BaseFont\s*\/([^\s/>]+)/g;
  const refFontRe = /\/(F\d+)\s+\d+\s+0\s+R/g;

  // Also check jsPDF-style /F1..F14 mapping if /BaseFont appears in objects
  const objRe = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g;
  const objFontClass = new Map<string, PdfFontFamilyClass>();
  let objMatch: RegExpExecArray | null;
  while ((objMatch = objRe.exec(rawPdf)) !== null) {
    const objId = objMatch[1];
    const objBody = objMatch[2];
    const baseFontMatch = objBody.match(/\/BaseFont\s*\/([^\s/>]+)/);
    if (baseFontMatch) {
      const cls = classifyFontName(baseFontMatch[1]);
      if (cls) objFontClass.set(objId, cls);
    }
  }

  let refMatch: RegExpExecArray | null;
  const refObjRe = /\/(F\d+)\s+(\d+)\s+0\s+R/g;
  while ((refMatch = refObjRe.exec(rawPdf)) !== null) {
    const cls = objFontClass.get(refMatch[2]);
    if (cls) fontResourceMap.set(refMatch[1], cls);
  }

  // Count actual font invocations `/F9 12 Tf` in content streams
  const counts: Record<PdfFontFamilyClass, number> = { sans: 0, serif: 0, mono: 0 };
  const tfRe = /\/(F\d+)\s+[\d.]+\s+Tf/g;
  let tfMatch: RegExpExecArray | null;
  while ((tfMatch = tfRe.exec(combinedStreams)) !== null) {
    const cls = fontResourceMap.get(tfMatch[1]);
    if (cls) counts[cls]++;
  }

  if (counts.serif > 0 || counts.mono > 0 || counts.sans > 0) {
    if (counts.serif > counts.sans && counts.serif >= counts.mono) return "serif";
    if (counts.mono > counts.sans && counts.mono > counts.serif) return "mono";
    return "sans";
  }

  // Fallback: scan BaseFont declarations directly
  let bfMatch: RegExpExecArray | null;
  while ((bfMatch = fontObjRe.exec(rawPdf)) !== null) {
    const cls = classifyFontName(bfMatch[1]);
    if (cls && cls !== "sans") return cls;
  }
  void refFontRe;
  return "sans";
}

function detectColors(combinedStreams: string): {
  accentColor: string;
  textColor: string;
  hasColoredRectOrLine: boolean;
} {
  const rgbRe = /\b(0?\.\d+|1(?:\.0+)?|0)\s+(0?\.\d+|1(?:\.0+)?|0)\s+(0?\.\d+|1(?:\.0+)?|0)\s+(rg|RG)\b/g;
  const accentCounts = new Map<string, number>();
  const darkCounts = new Map<string, number>();
  let hasColoredRectOrLine = false;

  let match: RegExpExecArray | null;
  while ((match = rgbRe.exec(combinedStreams)) !== null) {
    const r = Number(match[1]);
    const g = Number(match[2]);
    const b = Number(match[3]);
    const op = match[4];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const hex = rgbFloatsToHex(r, g, b);

    if (chroma >= 0.18 && luminance < 0.88) {
      accentCounts.set(hex, (accentCounts.get(hex) ?? 0) + 1);
      if (op === "RG" || (op === "rg" && /re\s+f/.test(combinedStreams.slice(match.index, match.index + 80)))) {
        hasColoredRectOrLine = true;
      }
    } else if (chroma < 0.18 && luminance >= 0.04 && luminance <= 0.45) {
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

  return { accentColor, textColor, hasColoredRectOrLine };
}

function detectLayoutAndHeading(
  firstPageStream: string,
  hasColoredRectOrLine: boolean
): { layout: PdfLayoutMode; headingStyle: PdfHeadingStyle } {
  const leftPoints: number[] = [];
  const rightPoints: number[] = [];
  const centeredXs: number[] = [];

  const tdRe = /(-?\d+(?:\.\d*)?)\s+(-?\d+(?:\.\d*)?)\s+T[dD]\b/g;
  const tmRe = /(?:-?\d+(?:\.\d*)?\s+){4}(-?\d+(?:\.\d*)?)\s+(-?\d+(?:\.\d*)?)\s+Tm\b/g;

  const collect = (re: RegExp) => {
    let m: RegExpExecArray | null;
    while ((m = re.exec(firstPageStream)) !== null) {
      const x = Number(m[1]);
      const y = Number(m[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x >= 20 && x < 230) leftPoints.push(y);
      if (x >= 245 && x <= 560) rightPoints.push(y);
      if (x >= 210 && x <= 340) centeredXs.push(x);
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
  const hasFilledBar = /\bre\s+f\*?\b/.test(firstPageStream);

  let headingStyle: PdfHeadingStyle = "clean-bold";
  if (hasFilledBar && hasColoredRectOrLine) {
    headingStyle = "accent-bar";
  } else if (hasHorizontalRule) {
    headingStyle = "uppercase-rule";
  } else if (centeredXs.length >= 2 && layout === "single-column") {
    headingStyle = "centered";
  }

  return { layout, headingStyle };
}

/**
 * Deterministically extracts visual style DNA (colors, font family class,
 * 1-column vs 2-column layout, heading/divider style) from an uploaded PDF.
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
    const streams = extractPdfContentStreams(pdfBuffer);
    const combinedStreams = streams.join("\n");
    const firstPageStream = streams[0] ?? rawPdf;

    const fontFamily = detectFontFamily(rawPdf, combinedStreams);
    const { accentColor, textColor, hasColoredRectOrLine } = detectColors(combinedStreams);
    const { layout, headingStyle } = detectLayoutAndHeading(
      firstPageStream,
      hasColoredRectOrLine
    );

    return {
      accentColor,
      textColor,
      mutedColor: DEFAULT_PDF_STYLE_PROFILE.mutedColor,
      fontFamily,
      layout,
      headingStyle,
    };
  } catch {
    return { ...DEFAULT_PDF_STYLE_PROFILE };
  }
}
