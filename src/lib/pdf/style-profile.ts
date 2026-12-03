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
