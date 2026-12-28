export type PdfFontFamilyClass = "sans" | "serif" | "mono";
export type PdfLayoutMode = "single-column" | "two-column";
export type PdfHeadingStyle = "uppercase-rule" | "accent-bar" | "clean-bold" | "centered";
export type PdfSpacingDensity = "compact" | "normal" | "relaxed";
export type PdfPageSize = "letter" | "a4";

export const MIN_COMFORTABLE_MARGIN_PT = 32;
export const DEFAULT_MARGIN_PT = 40;
export const MAX_COMFORTABLE_MARGIN_PT = 64;

export const SPACING_DENSITY_SCALES: Record<PdfSpacingDensity, number> = {
  compact: 0.85,
  normal: 1.0,
  relaxed: 1.2,
};

export function resolveSpacingScale(density?: PdfSpacingDensity): number {
  return SPACING_DENSITY_SCALES[density ?? "normal"] ?? 1.0;
}

export function clampComfortableMarginPt(marginPt?: number): number {
  if (typeof marginPt !== "number" || !Number.isFinite(marginPt)) {
    return DEFAULT_MARGIN_PT;
  }
  return Math.max(
    MIN_COMFORTABLE_MARGIN_PT,
    Math.min(MAX_COMFORTABLE_MARGIN_PT, Math.round(marginPt))
  );
}

export interface PdfPageDimensions {
  pageSize: PdfPageSize;
  label: string;
  shortLabel: string;
  widthPt: number;
  heightPt: number;
  widthCss: string;
  heightCss: string;
  aspectRatio: string;
  aspectRatioNumeric: number;
  maxWidthPx: number;
}

export const PDF_PAGE_DIMENSIONS: Record<PdfPageSize, PdfPageDimensions> = {
  letter: {
    pageSize: "letter",
    label: "US Letter (8.5 × 11 in)",
    shortLabel: "Letter",
    widthPt: 612,
    heightPt: 792,
    widthCss: "8.5in",
    heightCss: "11in",
    aspectRatio: "8.5 / 11",
    aspectRatioNumeric: 8.5 / 11,
    maxWidthPx: 816,
  },
  a4: {
    pageSize: "a4",
    label: "A4 (210 × 297 mm)",
    shortLabel: "A4",
    widthPt: 595.28,
    heightPt: 841.89,
    widthCss: "210mm",
    heightCss: "297mm",
    aspectRatio: "210 / 297",
    aspectRatioNumeric: 210 / 297,
    maxWidthPx: 794,
  },
};

export interface PdfStyleProfile {
  accentColor: string;
  textColor: string;
  mutedColor: string;
  fontFamily: PdfFontFamilyClass;
  layout: PdfLayoutMode;
  headingStyle: PdfHeadingStyle;
  spacingDensity?: PdfSpacingDensity;
  pageSize?: PdfPageSize;
  primaryFontName?: string;
  headerAlignment?: "left" | "center";
  baseFontSizePt?: number;
  marginPt?: number;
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
  const validDensities: PdfSpacingDensity[] = ["compact", "normal", "relaxed"];

  const pick = <T extends string>(
    val: unknown,
    allowed: readonly T[],
    fallback: T
  ): T => (typeof val === "string" && (allowed as readonly string[]).includes(val) ? (val as T) : fallback);

  const fontAfterBase = pick(base?.fontFamily, validFonts, DEFAULT_PDF_STYLE_PROFILE.fontFamily);
  const layoutAfterBase = pick(base?.layout, validLayouts, DEFAULT_PDF_STYLE_PROFILE.layout);
  const headingAfterBase = pick(base?.headingStyle, validHeadings, DEFAULT_PDF_STYLE_PROFILE.headingStyle);

  const merged: PdfStyleProfile = {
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

  const spacingDensity =
    typeof overrides?.spacingDensity === "string" &&
    (validDensities as readonly string[]).includes(overrides.spacingDensity)
      ? (overrides.spacingDensity as PdfSpacingDensity)
      : typeof base?.spacingDensity === "string" &&
          (validDensities as readonly string[]).includes(base.spacingDensity)
        ? (base.spacingDensity as PdfSpacingDensity)
        : undefined;
  if (spacingDensity) merged.spacingDensity = spacingDensity;

  const pageSize =
    overrides?.pageSize === "letter" || overrides?.pageSize === "a4"
      ? overrides.pageSize
      : base?.pageSize === "letter" || base?.pageSize === "a4"
        ? base.pageSize
        : undefined;
  if (pageSize) merged.pageSize = pageSize;

  const primaryFontName =
    typeof overrides?.primaryFontName === "string" && overrides.primaryFontName.trim()
      ? overrides.primaryFontName.trim()
      : typeof base?.primaryFontName === "string" && base.primaryFontName.trim()
        ? base.primaryFontName.trim()
        : undefined;
  if (primaryFontName) merged.primaryFontName = primaryFontName;

  const headerAlignment =
    overrides?.headerAlignment === "left" || overrides?.headerAlignment === "center"
      ? overrides.headerAlignment
      : base?.headerAlignment === "left" || base?.headerAlignment === "center"
        ? base.headerAlignment
        : undefined;
  if (headerAlignment) merged.headerAlignment = headerAlignment;

  const baseFontSizePt =
    typeof overrides?.baseFontSizePt === "number" &&
    Number.isFinite(overrides.baseFontSizePt) &&
    overrides.baseFontSizePt >= 7 &&
    overrides.baseFontSizePt <= 16
      ? overrides.baseFontSizePt
      : typeof base?.baseFontSizePt === "number" &&
          Number.isFinite(base.baseFontSizePt) &&
          base.baseFontSizePt >= 7 &&
          base.baseFontSizePt <= 16
        ? base.baseFontSizePt
        : undefined;
  if (baseFontSizePt !== undefined) merged.baseFontSizePt = baseFontSizePt;

  const marginPt =
    typeof overrides?.marginPt === "number" &&
    Number.isFinite(overrides.marginPt) &&
    overrides.marginPt >= 16 &&
    overrides.marginPt <= 90
      ? overrides.marginPt
      : typeof base?.marginPt === "number" &&
          Number.isFinite(base.marginPt) &&
          base.marginPt >= 16 &&
          base.marginPt <= 90
        ? base.marginPt
        : undefined;
  if (marginPt !== undefined) merged.marginPt = marginPt;

  return merged;
}
