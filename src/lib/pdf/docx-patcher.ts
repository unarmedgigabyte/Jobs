import { jsPDF } from "jspdf";
import {
  inflateZipEntry,
  parseZipArchive,
  readZipEntries,
  rebuildZipArchive,
} from "./zip-codec";
import {
  DEFAULT_PDF_STYLE_PROFILE,
  clampComfortableMarginPt,
  hexToRgb,
  type PdfFontFamilyClass,
  type PdfHeadingStyle,
  type PdfLayoutMode,
  type PdfPageSize,
  type PdfSpacingDensity,
  type PdfStyleProfile,
} from "./style-profile";
import {
  parseResumeTextToStructured,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import { stripInlineMarkdown, type PdfExportOptions } from "./vector-pdf";

export { readZipEntries };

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

    // 4. Margins (<w:pgMar w:left="..." .../> in twips), floored to comfortable minimum
    let marginPt: number | undefined;
    const pgMarMatch = docXml.match(/<w:pgMar\b[^>]*w:left="(\d+)"/);
    if (pgMarMatch) {
      marginPt = clampComfortableMarginPt(Math.round(Number(pgMarMatch[1]) / 20));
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

    // 7. Heading style — inspect BOTH document.xml and styles.xml for paragraph/table borders and chromatic shading
    const hasVisibleBorderSide = (xml: string, containerTag: string, sidePattern: string): boolean => {
      const containerRe = new RegExp(`<${containerTag}\\b[^>]*>([\\s\\S]*?)<\\/${containerTag}>`, "g");
      let cm: RegExpExecArray | null;
      while ((cm = containerRe.exec(xml)) !== null) {
        const sideRe = new RegExp(`<w:(?:${sidePattern})\\b([^>]*)>`, "g");
        let sm: RegExpExecArray | null;
        while ((sm = sideRe.exec(cm[1])) !== null) {
          const attrs = sm[1];
          const valMatch = attrs.match(/w:val="([^"]+)"/i);
          const val = valMatch?.[1]?.toLowerCase() ?? "single";
          if (val !== "none" && val !== "nil") {
            return true;
          }
        }
      }
      return false;
    };

    const hasChromaticShading = (xml: string): boolean => {
      const shdRe = /<w:shd\b[^>]*w:fill="([0-9a-fA-F]{6})"/g;
      let sm: RegExpExecArray | null;
      while ((sm = shdRe.exec(xml)) !== null) {
        const hex = normalizeDocxHexColor(sm[1]);
        if (hex && isChromaticAccent(hex)) return true;
      }
      return false;
    };

    const hasParagraphBottomRule = hasVisibleBorderSide(combinedXml, "w:pBdr", "bottom");
    const hasTableBottomRule =
      hasVisibleBorderSide(combinedXml, "w:tcBorders", "bottom") ||
      hasVisibleBorderSide(combinedXml, "w:tblBorders", "bottom|insideH");
    const hasDrawingRule = /<(?:a:ln|v:line)\b/.test(docXml);
    const hasHorizontalDivider =
      hasParagraphBottomRule || hasTableBottomRule || hasDrawingRule;

    const hasLeftAccentBar =
      hasVisibleBorderSide(combinedXml, "w:pBdr", "left") ||
      hasChromaticShading(docXml);

    // Default uncertain uploads to uppercase-rule (matching newly created CVs)
    let headingStyle: PdfHeadingStyle = "uppercase-rule";
    if (hasHorizontalDivider) {
      headingStyle = "uppercase-rule";
    } else if (hasLeftAccentBar) {
      headingStyle = "accent-bar";
    } else if (/<w:jc\b[^>]*w:val="center"/.test(docXml)) {
      headingStyle = "centered";
    }

    // 8. Spacing density from <w:spacing w:line="..." w:after="..."/>
    let spacingDensity: PdfSpacingDensity = "normal";
    const lineValues: number[] = [];
    const afterValues: number[] = [];
    const spacingRe = /<w:spacing\b([^>]*)\/?>/g;
    while ((m = spacingRe.exec(combinedXml)) !== null) {
      const attrs = m[1];
      const lineMatch = attrs.match(/w:line="(\d+)"/);
      if (lineMatch) lineValues.push(Number(lineMatch[1]));
      const afterMatch = attrs.match(/w:after="(\d+)"/);
      if (afterMatch) afterValues.push(Number(afterMatch[1]));
    }
    const median = (arr: number[]) => {
      if (arr.length === 0) return null;
      const sorted = [...arr].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };
    const medLine = median(lineValues);
    const medAfter = median(afterValues);
    if ((medLine !== null && medLine >= 312) || (medAfter !== null && medAfter >= 180)) {
      spacingDensity = "relaxed";
    } else if (
      medLine !== null &&
      medLine > 0 &&
      medLine <= 220 &&
      (medAfter === null || medAfter <= 40)
    ) {
      spacingDensity = "compact";
    }

    return {
      accentColor,
      textColor,
      mutedColor: DEFAULT_PDF_STYLE_PROFILE.mutedColor,
      fontFamily,
      layout,
      headingStyle,
      spacingDensity,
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

interface DocxStyleDef {
  align?: "left" | "center" | "right";
  fontFamily?: PdfFontFamilyClass;
  fontSizePt?: number;
  bold?: boolean;
  italic?: boolean;
  colorHex?: string;
}

function normalizeDocxAlignment(raw: string | undefined): "left" | "center" | "right" | undefined {
  if (!raw) return undefined;
  const val = raw.toLowerCase();
  if (val === "center") return "center";
  if (val === "right" || val === "end") return "right";
  if (val === "left" || val === "start" || val === "both") return "left";
  return undefined;
}

function parseDocxStylesMap(stylesXml: string): Map<string, DocxStyleDef> {
  const styles = new Map<string, DocxStyleDef>();
  if (!stylesXml) return styles;
  const styleRe = /<w:style\b[^>]*w:styleId="([^"]+)"[^>]*>([\s\S]*?)<\/w:style>/g;
  let m: RegExpExecArray | null;
  while ((m = styleRe.exec(stylesXml)) !== null) {
    const id = m[1];
    const body = m[2];
    const jcMatch = body.match(/<w:jc\b[^>]*w:val="([^"]+)"/);
    const szMatch = body.match(/<w:sz\b[^>]*w:val="(\d+)"/);
    const rFontMatch = body.match(/<w:rFonts\b[^>]*w:(?:ascii|hAnsi)="([^"]+)"/);
    const colorMatch = body.match(/<w:rPr>[\s\S]*?<w:color\b[^>]*w:val="([0-9a-fA-F]{6})"/);
    const def: DocxStyleDef = {
      align: normalizeDocxAlignment(jcMatch?.[1]),
      fontSizePt: szMatch ? Math.max(7.5, Math.min(28, Number(szMatch[1]) / 2)) : undefined,
      fontFamily: rFontMatch?.[1] ? classifyDocxFontName(rFontMatch[1]) ?? undefined : undefined,
      bold: /<w:b(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/.test(body) || undefined,
      italic: /<w:i(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/.test(body) || undefined,
      colorHex: normalizeDocxHexColor(colorMatch?.[1]) ?? undefined,
    };
    styles.set(id, def);
  }
  return styles;
}

function parseDocxParagraphForPdf(
  pXml: string,
  defaults: { fontFamily: PdfFontFamilyClass; fontSizePt: number; textColorHex: string },
  stylesMap: Map<string, DocxStyleDef>
): ParsedDocxParagraph {
  const text = extractParagraphPlainText(pXml).replace(/\s+/g, " ").trim();
  const pStyleMatch = pXml.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/);
  const styleDef = pStyleMatch?.[1] ? stylesMap.get(pStyleMatch[1]) : undefined;

  const jcMatch = pXml.match(/<w:jc\b[^>]*w:val="([^"]+)"/);
  const align = normalizeDocxAlignment(jcMatch?.[1]) ?? styleDef?.align ?? "left";

  const rFontMatch = pXml.match(/<w:rFonts\b[^>]*w:(?:ascii|hAnsi)="([^"]+)"/);
  const fontFamily =
    (rFontMatch?.[1] ? classifyDocxFontName(rFontMatch[1]) : null) ??
    styleDef?.fontFamily ??
    defaults.fontFamily;

  // Pick explicit run/paragraph font size, falling back to paragraph style then document default
  const szMatch = pXml.match(/<w:sz\b[^>]*w:val="(\d+)"/);
  const fontSizePt = szMatch
    ? Math.max(7.5, Math.min(28, Number(szMatch[1]) / 2))
    : styleDef?.fontSizePt ?? defaults.fontSizePt;

  const bold =
    /<w:b(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/.test(pXml) || Boolean(styleDef?.bold);
  const italic =
    /<w:i(?:\s*\/>|\s+w:val="(?:1|true)"\s*\/>)/.test(pXml) || Boolean(styleDef?.italic);

  const colorMatch = pXml.match(/<w:rPr>[\s\S]*?<w:color\b[^>]*w:val="([0-9a-fA-F]{6})"/);
  const colorHex =
    normalizeDocxHexColor(colorMatch?.[1]) ?? styleDef?.colorHex ?? defaults.textColorHex;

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

interface DocxBodyBlock {
  kind: "p" | "tbl";
  xml: string;
}

/**
 * Extracts top-level `<w:p>` and `<w:tbl>` elements from `<w:body>` in document
 * order without double-emitting paragraphs nested inside tables.
 */
function extractTopLevelBodyBlocks(docXml: string): DocxBodyBlock[] {
  const bodyMatch = docXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : docXml;
  const blocks: DocxBodyBlock[] = [];
  const tokenRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(bodyXml)) !== null) {
    const raw = m[0];
    blocks.push({
      kind: raw.startsWith("<w:tbl") ? "tbl" : "p",
      xml: raw,
    });
  }
  return blocks;
}

function computeTableColumnWidths(
  tblXml: string,
  cellXmls: string[],
  totalWidth: number
): number[] {
  const colCount = Math.max(1, cellXmls.length);
  const gridCols: number[] = [];
  const gridRe = /<w:gridCol\b[^>]*w:w="(\d+)"/g;
  let gm: RegExpExecArray | null;
  while ((gm = gridRe.exec(tblXml)) !== null) {
    const val = Number(gm[1]);
    if (Number.isFinite(val) && val > 0) gridCols.push(val);
  }
  if (gridCols.length === colCount) {
    const sum = gridCols.reduce((a, b) => a + b, 0);
    return gridCols.map((w) => (w / sum) * totalWidth);
  }

  const tcWidths = cellXmls.map((cell) => {
    const m = cell.match(/<w:tcW\b[^>]*w:w="(\d+)"/);
    return m ? Number(m[1]) : 0;
  });
  if (tcWidths.every((w) => w > 0)) {
    const sum = tcWidths.reduce((a, b) => a + b, 0);
    return tcWidths.map((w) => (w / sum) * totalWidth);
  }

  return Array.from({ length: colCount }, () => totalWidth / colCount);
}

/**
 * Renders a patched .docx archive cleanly to a selectable-text ATS Vector PDF,
 * preserving the .docx's original page size, margins, fonts, colors, alignment
 * (`<w:jc>`), font sizes (`<w:sz>`), simple `<w:tbl>` table rows, spacing,
 * borders, and patched edits verbatim.
 */
export function renderPatchedDocxToAtsVectorPdf(
  patchedDocxBuffer: Buffer,
  options: PdfExportOptions = {}
): jsPDF {
  const entries = readZipEntries(patchedDocxBuffer);
  const docXml = entries.get("word/document.xml")?.toString("utf8") ?? "";
  const stylesXml = entries.get("word/styles.xml")?.toString("utf8") ?? "";
  const stylesMap = parseDocxStylesMap(stylesXml);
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

  const drawParagraphInBox = (
    para: ParsedDocxParagraph,
    boxX: number,
    boxWidth: number,
    startY: number,
    allowPageBreak: boolean
  ): number => {
    if (!para.text) return startY;
    let y = startY;
    if (allowPageBreak && y > marginTop + 12) {
      y += para.spaceBeforePt;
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

    const drawX = boxX + para.indentLeftPt;
    const availWidth = Math.max(40, boxWidth - para.indentLeftPt);
    const lineHeight = Number((para.fontSizePt * 1.28).toFixed(2));
    const wrapped = doc.splitTextToSize(para.text, availWidth) as string[];

    for (const line of wrapped) {
      if (allowPageBreak && y > maxY) {
        doc.addPage();
        y = marginTop + 12;
      }
      if (para.align === "center") {
        doc.text(line, boxX + boxWidth / 2, y, { align: "center" });
      } else if (para.align === "right") {
        doc.text(line, boxX + boxWidth, y, { align: "right" });
      } else {
        doc.text(line, drawX, y);
      }
      y += lineHeight;
    }

    if (para.bottomBorderHex) {
      const [br, bg, bb] = hexToRgb(para.bottomBorderHex);
      const ruleY = y - para.fontSizePt * 0.72;
      if (ruleY <= maxY) {
        doc.setDrawColor(br, bg, bb);
        doc.setLineWidth(0.75);
        doc.line(boxX, ruleY, boxX + boxWidth, ruleY);
        y = ruleY + Math.max(10, para.spaceAfterPt + 4);
      }
    } else {
      y += para.spaceAfterPt;
    }

    return y;
  };

  const blocks = extractTopLevelBodyBlocks(docXml);
  for (const block of blocks) {
    if (block.kind === "p") {
      const para = parseDocxParagraphForPdf(block.xml, defaults, stylesMap);
      cursorY = drawParagraphInBox(para, marginLeft, contentWidth, cursorY, true);
      continue;
    }

    // Simple <w:tbl> table rendering: render each <w:tr> row's <w:tc> cells side-by-side
    const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
    let rm: RegExpExecArray | null;
    while ((rm = rowRe.exec(block.xml)) !== null) {
      const rowXml = rm[1];
      const cellXmls: string[] = [];
      const cellRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
      let cm: RegExpExecArray | null;
      while ((cm = cellRe.exec(rowXml)) !== null) {
        cellXmls.push(cm[1]);
      }
      if (cellXmls.length === 0) continue;

      if (cursorY > maxY - 16) {
        doc.addPage();
        cursorY = marginTop + 12;
      }

      const colWidths = computeTableColumnWidths(block.xml, cellXmls, contentWidth);
      const cellGap = cellXmls.length > 1 ? 8 : 0;
      const rowStartY = cursorY;
      let maxCellEndY = rowStartY;
      let colX = marginLeft;

      for (let cIdx = 0; cIdx < cellXmls.length; cIdx++) {
        const rawColW = colWidths[cIdx];
        const effectiveColW = Math.max(40, rawColW - (cIdx < cellXmls.length - 1 ? cellGap : 0));
        let cellY = rowStartY;
        const cellPRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
        let pm: RegExpExecArray | null;
        while ((pm = cellPRe.exec(cellXmls[cIdx])) !== null) {
          const para = parseDocxParagraphForPdf(pm[0], defaults, stylesMap);
          cellY = drawParagraphInBox(para, colX, effectiveColW, cellY, false);
        }
        if (cellY > maxCellEndY) {
          maxCellEndY = cellY;
        }
        colX += rawColW;
      }

      cursorY = maxCellEndY + 2;
    }
  }

  return doc;
}
