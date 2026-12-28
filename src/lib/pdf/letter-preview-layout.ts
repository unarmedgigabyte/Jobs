import {
  formatResumeLanguagesSummary,
  projectLanguagesForResume,
  resolveStructuredResumeContent,
  type LanguageProficiencyEntry,
  type ResumeLanguageEntry,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import {
  mergePdfStyleProfile,
  type PdfFontFamilyClass,
  type PdfStyleProfile,
} from "@/lib/pdf/style-profile";
import { stripInlineMarkdown } from "@/lib/pdf/vector-pdf";

export const US_LETTER_WIDTH_PT = 612;
export const US_LETTER_HEIGHT_PT = 792;

export type LetterPreviewEditTarget =
  | { section: "summary" }
  | { section: "skills" }
  | { section: "experience-header"; entryIndex: number }
  | { section: "experience-bullet"; entryIndex: number; bulletIndex: number }
  | { section: "education-header"; entryIndex: number }
  | { section: "project-header"; entryIndex: number }
  | { section: "project-bullet"; entryIndex: number; bulletIndex: number }
  | { section: "certification-header"; entryIndex: number };

export type LetterPreviewBlock =
  | { kind: "section-heading"; title: string; key: string }
  | { kind: "paragraph"; text: string; key: string; editTarget?: LetterPreviewEditTarget }
  | {
      kind: "entry-header";
      heading: string;
      dateText?: string;
      subMeta?: string;
      meta?: string;
      key: string;
      editTarget?: LetterPreviewEditTarget;
    }
  | { kind: "bullet"; text: string; key: string; editTarget?: LetterPreviewEditTarget }
  | { kind: "entry-spacer"; key: string };

export interface LetterPreviewPage {
  pageNumber: number;
  hasHeader: boolean;
  singleColumnBlocks: LetterPreviewBlock[];
  sidebarBlocks: LetterPreviewBlock[];
  mainBlocks: LetterPreviewBlock[];
}

export interface LetterPreviewDocument {
  style: PdfStyleProfile;
  marginPt: number;
  marginXPercent: number;
  marginYPercent: number;
  baseFontSizePt: number;
  fontScale: number;
  spacingScale: number;
  fontStack: string;
  headerAlign: "left" | "center";
  fullName: string;
  contactLine: string;
  pages: LetterPreviewPage[];
}

function sanitizeCssFontName(fontName?: string): string {
  if (!fontName) return "";
  return fontName.replace(/[^A-Za-z0-9\s-]/g, "").trim();
}

export function buildLetterPreviewFontStack(
  fontFamily: PdfFontFamilyClass,
  primaryFontName?: string
): string {
  const safePrimary = sanitizeCssFontName(primaryFontName);
  const quoted = safePrimary ? `"${safePrimary}", ` : "";
  switch (fontFamily) {
    case "serif":
      return `${quoted}Georgia, "Times New Roman", Times, serif`;
    case "mono":
      return `${quoted}"Courier New", Consolas, Monaco, monospace`;
    default:
      return `${quoted}Inter, "Helvetica Neue", Arial, Helvetica, sans-serif`;
  }
}

function avgCharWidthFactor(fontFamily: PdfFontFamilyClass): number {
  switch (fontFamily) {
    case "mono":
      return 0.62;
    case "serif":
      return 0.51;
    default:
      return 0.53;
  }
}

function estimateWrappedLines(
  text: string,
  fontSizePt: number,
  maxWidthPt: number,
  fontFamily: PdfFontFamilyClass
): number {
  const clean = text.trim();
  if (!clean) return 0;
  const charWidthPt = Math.max(1, fontSizePt * avgCharWidthFactor(fontFamily));
  const charsPerLine = Math.max(8, Math.floor((maxWidthPt / charWidthPt) * 0.98));
  let totalLines = 0;
  for (const rawLine of clean.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      totalLines += 1;
      continue;
    }
    const words = trimmed.split(/\s+/);
    let currentLen = 0;
    let lines = 1;
    for (const word of words) {
      if (word.length > charsPerLine) {
        if (currentLen > 0) {
          lines += 1;
          currentLen = 0;
        }
        const chunks = Math.ceil(word.length / charsPerLine);
        lines += Math.max(0, chunks - 1);
        currentLen = word.length % charsPerLine || charsPerLine;
        continue;
      }
      if (currentLen === 0) {
        currentLen = word.length;
      } else if (currentLen + 1 + word.length <= charsPerLine) {
        currentLen += 1 + word.length;
      } else {
        lines += 1;
        currentLen = word.length;
      }
    }
    totalLines += lines;
  }
  return Math.max(1, totalLines);
}

interface DensityCalibration {
  fontScale: number;
  spacingScale: number;
}

function estimateBlockHeightPt(
  block: LetterPreviewBlock,
  colWidthPt: number,
  fontFamily: PdfFontFamilyClass,
  isFirstOnPage: boolean,
  cal: DensityCalibration
): number {
  const fs = (pt: number) => pt * cal.fontScale;
  const sp = (pt: number) => pt * cal.spacingScale;
  const lh = (pt: number) => pt * cal.fontScale * (0.86 + 0.14 * cal.spacingScale);

  switch (block.kind) {
    case "section-heading": {
      const lines = estimateWrappedLines(block.title, fs(11), colWidthPt, fontFamily);
      const topGap = isFirstOnPage ? 0 : sp(9);
      return topGap + lines * lh(13.5) + sp(6);
    }
    case "paragraph": {
      const lines = estimateWrappedLines(block.text, fs(9.5), colWidthPt, fontFamily);
      return lines * lh(12.5) + sp(4);
    }
    case "entry-header": {
      // Dates sit right-aligned on the same row as the heading (saves a full line per entry)
      const dateWidthReserve = block.dateText ? Math.min(colWidthPt * 0.34, block.dateText.length * fs(5.2) + 12) : 0;
      const headingWidth = Math.max(60, colWidthPt - dateWidthReserve);
      const headingLines = block.heading
        ? estimateWrappedLines(block.heading, fs(10), headingWidth, fontFamily)
        : block.dateText
          ? 1
          : 0;
      const subMetaLines = block.subMeta
        ? estimateWrappedLines(block.subMeta, fs(8.8), colWidthPt, fontFamily)
        : 0;
      return headingLines * lh(13.2) + (subMetaLines > 0 ? subMetaLines * lh(11.5) + sp(2) : sp(1.5));
    }
    case "bullet": {
      const bulletTextWidth = Math.max(40, colWidthPt - 14);
      const lines = estimateWrappedLines(block.text, fs(9.5), bulletTextWidth, fontFamily);
      return lines * lh(12.4) + sp(2.5);
    }
    case "entry-spacer":
      return sp(4);
  }
}

function paginateBlocks(
  blocks: LetterPreviewBlock[],
  colWidthPt: number,
  fontFamily: PdfFontFamilyClass,
  firstPageBudgetPt: number,
  nextPageBudgetPt: number,
  cal: DensityCalibration
): LetterPreviewBlock[][] {
  if (blocks.length === 0) return [[]];

  const pages: LetterPreviewBlock[][] = [[]];
  let pageIndex = 0;
  let usedHeight = 0;

  const currentBudget = () => (pageIndex === 0 ? firstPageBudgetPt : nextPageBudgetPt);

  const pushNewPage = () => {
    pageIndex += 1;
    pages.push([]);
    usedHeight = 0;
  };

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.kind === "entry-spacer" && pages[pageIndex].length === 0) {
      continue;
    }

    const isFirst = pages[pageIndex].length === 0;
    const blockHeight = estimateBlockHeightPt(block, colWidthPt, fontFamily, isFirst, cal);

    // Keep section heading or entry header paired with its first following content block
    let lookaheadHeight = 0;
    if (
      (block.kind === "section-heading" || block.kind === "entry-header") &&
      i + 1 < blocks.length &&
      blocks[i + 1].kind !== "entry-spacer"
    ) {
      lookaheadHeight = estimateBlockHeightPt(blocks[i + 1], colWidthPt, fontFamily, false, cal);
    }

    if (!isFirst && usedHeight + blockHeight + lookaheadHeight > currentBudget()) {
      pushNewPage();
    }

    const effectiveHeight = estimateBlockHeightPt(
      block,
      colWidthPt,
      fontFamily,
      pages[pageIndex].length === 0,
      cal
    );
    pages[pageIndex].push(block);
    usedHeight += effectiveHeight;
  }

  // Trim trailing entry-spacer on each page
  for (const page of pages) {
    while (page.length > 0 && page[page.length - 1].kind === "entry-spacer") {
      page.pop();
    }
  }

  return pages;
}

function buildSectionBlocks(
  structured: StructuredResumeContent,
  sectionKey:
    | "summary"
    | "skills"
    | "experience"
    | "education"
    | "projects"
    | "certifications"
    | "languages",
  projectedLanguages?: readonly (LanguageProficiencyEntry | ResumeLanguageEntry)[]
): LetterPreviewBlock[] {
  const blocks: LetterPreviewBlock[] = [];

  if (sectionKey === "summary") {
    const cleanSummary = stripInlineMarkdown(structured.summary || "");
    if (!cleanSummary) return blocks;
    blocks.push({
      kind: "section-heading",
      title: "Professional Summary",
      key: "heading-summary",
    });
    blocks.push({
      kind: "paragraph",
      text: cleanSummary,
      key: "summary-body",
      editTarget: { section: "summary" },
    });
    return blocks;
  }

  if (sectionKey === "skills") {
    const cleanSkills = structured.skills
      .map((skill) => stripInlineMarkdown(skill))
      .filter(Boolean);
    if (cleanSkills.length === 0) return blocks;
    blocks.push({
      kind: "section-heading",
      title: "Technical Skills",
      key: "heading-skills",
    });
    blocks.push({
      kind: "paragraph",
      text: cleanSkills.join(", "),
      key: "skills-body",
      editTarget: { section: "skills" },
    });
    return blocks;
  }

  if (sectionKey === "experience") {
    if (structured.experience.length === 0) return blocks;
    blocks.push({
      kind: "section-heading",
      title: "Professional Experience",
      key: "heading-experience",
    });
    structured.experience.forEach((entry, idx) => {
      const title = stripInlineMarkdown(entry.title);
      const company = stripInlineMarkdown(entry.company);
      const location = stripInlineMarkdown(entry.location);
      const start = stripInlineMarkdown(entry.startDate);
      const end = stripInlineMarkdown(
        entry.current ? entry.endDate || "Present" : entry.endDate
      );
      const dateRange = start && end ? `${start} – ${end}` : start || end;
      const heading = [title, company].filter(Boolean).join(" — ");
      const meta = [location, dateRange].filter(Boolean).join(" | ");
      if (heading || meta) {
        blocks.push({
          kind: "entry-header",
          heading,
          dateText: dateRange || undefined,
          subMeta: location || undefined,
          meta: meta || undefined,
          key: `exp-header-${entry.id || idx}`,
          editTarget: { section: "experience-header", entryIndex: idx },
        });
      }
      entry.bullets.forEach((rawBullet, bIdx) => {
        const clean = stripInlineMarkdown(rawBullet);
        if (!clean) return;
        blocks.push({
          kind: "bullet",
          text: clean,
          key: `exp-bullet-${entry.id || idx}-${bIdx}`,
          editTarget: { section: "experience-bullet", entryIndex: idx, bulletIndex: bIdx },
        });
      });
      if (idx < structured.experience.length - 1) {
        blocks.push({ kind: "entry-spacer", key: `exp-spacer-${entry.id || idx}` });
      }
    });
    return blocks;
  }

  if (sectionKey === "education") {
    if (structured.education.length === 0) return blocks;
    blocks.push({
      kind: "section-heading",
      title: "Education",
      key: "heading-education",
    });
    structured.education.forEach((entry, idx) => {
      const degree = stripInlineMarkdown(entry.degree);
      const field = stripInlineMarkdown(entry.field);
      const school = stripInlineMarkdown(entry.school);
      const degreeField = [degree, field].filter(Boolean).join(", ");
      const heading = [degreeField, school].filter(Boolean).join(" — ");
      const start = stripInlineMarkdown(entry.startDate);
      const end = stripInlineMarkdown(entry.endDate);
      const dateRange = start && end ? `${start} – ${end}` : start || end;
      const gpa = entry.gpa ? `GPA: ${stripInlineMarkdown(entry.gpa)}` : "";
      const meta = [dateRange, gpa].filter(Boolean).join(" | ");
      if (heading || meta) {
        blocks.push({
          kind: "entry-header",
          heading,
          dateText: dateRange || undefined,
          subMeta: gpa || undefined,
          meta: meta || undefined,
          key: `edu-header-${entry.id || idx}`,
          editTarget: { section: "education-header", entryIndex: idx },
        });
      }
      if (idx < structured.education.length - 1) {
        blocks.push({ kind: "entry-spacer", key: `edu-spacer-${entry.id || idx}` });
      }
    });
    return blocks;
  }

  if (sectionKey === "projects") {
    if (structured.projects.length === 0) return blocks;
    blocks.push({
      kind: "section-heading",
      title: "Projects",
      key: "heading-projects",
    });
    structured.projects.forEach((entry, idx) => {
      const name = stripInlineMarkdown(entry.name);
      const role = stripInlineMarkdown(entry.role ?? "");
      const heading = [name, role].filter(Boolean).join(" — ");
      const start = stripInlineMarkdown(entry.startDate ?? "");
      const end = stripInlineMarkdown(entry.endDate ?? "");
      const dateRange = start && end ? `${start} – ${end}` : start || end;
      const url = stripInlineMarkdown(entry.url ?? "");
      const meta = [dateRange, url].filter(Boolean).join(" | ");
      if (heading || meta) {
        blocks.push({
          kind: "entry-header",
          heading,
          dateText: dateRange || undefined,
          subMeta: url || undefined,
          meta: meta || undefined,
          key: `proj-header-${entry.id || idx}`,
          editTarget: { section: "project-header", entryIndex: idx },
        });
      }
      entry.bullets.forEach((rawBullet, bIdx) => {
        const clean = stripInlineMarkdown(rawBullet);
        if (!clean) return;
        blocks.push({
          kind: "bullet",
          text: clean,
          key: `proj-bullet-${entry.id || idx}-${bIdx}`,
          editTarget: { section: "project-bullet", entryIndex: idx, bulletIndex: bIdx },
        });
      });
      if (idx < structured.projects.length - 1) {
        blocks.push({ kind: "entry-spacer", key: `proj-spacer-${entry.id || idx}` });
      }
    });
    return blocks;
  }

  if (sectionKey === "certifications") {
    const certifications = structured.certifications ?? [];
    if (certifications.length === 0) return blocks;
    blocks.push({
      kind: "section-heading",
      title: "Certifications",
      key: "heading-certifications",
    });
    certifications.forEach((entry, idx) => {
      const name = stripInlineMarkdown(entry.name);
      const issuer = stripInlineMarkdown(entry.issuer);
      const heading = [name, issuer].filter(Boolean).join(" — ");
      const issueDate = stripInlineMarkdown(entry.issueDate ?? "");
      const expirationDate = stripInlineMarkdown(entry.expirationDate ?? "");
      const dateRange =
        issueDate && expirationDate
          ? `${issueDate} – ${expirationDate}`
          : issueDate || expirationDate;
      const credentialId = entry.credentialId
        ? `Credential ID: ${stripInlineMarkdown(entry.credentialId)}`
        : "";
      const url = stripInlineMarkdown(entry.url ?? "");
      const subMeta = [credentialId, url].filter(Boolean).join(" | ");
      const meta = [dateRange, credentialId, url].filter(Boolean).join(" | ");
      if (heading || meta) {
        blocks.push({
          kind: "entry-header",
          heading,
          dateText: dateRange || undefined,
          subMeta: subMeta || undefined,
          meta: meta || undefined,
          key: `cert-header-${entry.id || idx}`,
          editTarget: { section: "certification-header", entryIndex: idx },
        });
      }
      if (idx < certifications.length - 1) {
        blocks.push({ kind: "entry-spacer", key: `cert-spacer-${entry.id || idx}` });
      }
    });
    return blocks;
  }

  if (sectionKey === "languages") {
    const resolvedLanguages =
      projectedLanguages && projectedLanguages.length > 0
        ? projectLanguagesForResume(projectedLanguages)
        : projectLanguagesForResume(structured.languages ?? []);
    if (resolvedLanguages.length === 0) return blocks;
    const summaryLine = stripInlineMarkdown(formatResumeLanguagesSummary(resolvedLanguages));
    if (!summaryLine) return blocks;
    blocks.push({
      kind: "section-heading",
      title: "Languages",
      key: "heading-languages",
    });
    blocks.push({ kind: "paragraph", text: summaryLine, key: "languages-body" });
    return blocks;
  }

  return blocks;
}

function buildFallbackMarkdownBlocks(content: string): LetterPreviewBlock[] {
  const blocks: LetterPreviewBlock[] = [];
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed || /^[-*_]{3,}$/.test(trimmed)) return;
    if (trimmed.startsWith("## ")) {
      blocks.push({
        kind: "section-heading",
        title: stripInlineMarkdown(trimmed.slice(3)),
        key: `fb-h2-${idx}`,
      });
    } else if (trimmed.startsWith("### ")) {
      blocks.push({
        kind: "entry-header",
        heading: stripInlineMarkdown(trimmed.slice(4)),
        key: `fb-h3-${idx}`,
      });
    } else if (/^[-*+•]\s+/.test(trimmed)) {
      blocks.push({
        kind: "bullet",
        text: stripInlineMarkdown(trimmed.replace(/^[-*+•]\s+/, "")),
        key: `fb-b-${idx}`,
      });
    } else if (!trimmed.startsWith("# ")) {
      const clean = stripInlineMarkdown(trimmed);
      if (clean) {
        blocks.push({ kind: "paragraph", text: clean, key: `fb-p-${idx}` });
      }
    }
  });
  return blocks;
}

/**
 * Builds a deterministic, style-matched, multi-page US Letter (8.5 × 11 in)
 * layout model mirroring `generateStructuredAtsVectorPdf` 1:1 (ADR-0010).
 */
export function buildLetterPreviewDocument(params: {
  content: string;
  structuredContent?: StructuredResumeContent | null;
  projectedLanguages?: readonly (LanguageProficiencyEntry | ResumeLanguageEntry)[];
  styleProfile?: Partial<PdfStyleProfile> | null;
}): LetterPreviewDocument {
  const mergedStyle = mergePdfStyleProfile(params.styleProfile, { pageSize: "letter" });
  const initialMarginPt =
    typeof mergedStyle.marginPt === "number" && Number.isFinite(mergedStyle.marginPt)
      ? Math.max(24, Math.min(54, Math.round(mergedStyle.marginPt)))
      : 36;
  const baseFontSizePt =
    typeof mergedStyle.baseFontSizePt === "number" && Number.isFinite(mergedStyle.baseFontSizePt)
      ? Math.max(8, Math.min(11, mergedStyle.baseFontSizePt))
      : 9.5;
  const initialFontScale = Number((baseFontSizePt / 9.5).toFixed(3));

  const structured =
    params.structuredContent ??
    resolveStructuredResumeContent({
      content: params.content,
    });

  const fullName = stripInlineMarkdown(structured.contact.fullName || "");
  const contactLine = [
    structured.contact.email,
    structured.contact.phone,
    structured.contact.location,
    structured.contact.linkedin,
    structured.contact.website,
  ]
    .map((part) => stripInlineMarkdown(part ?? ""))
    .filter(Boolean)
    .join(" | ");

  const headerAlign: "left" | "center" =
    mergedStyle.headingStyle === "centered" || mergedStyle.headerAlignment === "center"
      ? "center"
      : "left";

  const hasStructuredSections =
    Boolean(structured.summary.trim()) ||
    structured.skills.length > 0 ||
    structured.experience.length > 0 ||
    structured.education.length > 0 ||
    structured.projects.length > 0 ||
    (structured.certifications?.length ?? 0) > 0 ||
    (structured.languages?.length ?? 0) > 0 ||
    (params.projectedLanguages?.length ?? 0) > 0;

  const fallbackBlocks =
    !hasStructuredSections && params.content.trim()
      ? buildFallbackMarkdownBlocks(params.content)
      : null;

  const sidebarAll =
    !fallbackBlocks && mergedStyle.layout === "two-column"
      ? [
          ...buildSectionBlocks(structured, "skills"),
          ...buildSectionBlocks(structured, "education"),
          ...buildSectionBlocks(structured, "certifications"),
          ...buildSectionBlocks(structured, "languages", params.projectedLanguages),
        ]
      : [];

  const mainAll =
    !fallbackBlocks && mergedStyle.layout === "two-column"
      ? [
          ...buildSectionBlocks(structured, "summary"),
          ...buildSectionBlocks(structured, "experience"),
          ...buildSectionBlocks(structured, "projects"),
        ]
      : [];

  const singleAll =
    !fallbackBlocks && mergedStyle.layout !== "two-column"
      ? [
          ...buildSectionBlocks(structured, "summary"),
          ...buildSectionBlocks(structured, "skills"),
          ...buildSectionBlocks(structured, "experience"),
          ...buildSectionBlocks(structured, "education"),
          ...buildSectionBlocks(structured, "projects"),
          ...buildSectionBlocks(structured, "certifications"),
          ...buildSectionBlocks(structured, "languages", params.projectedLanguages),
        ]
      : [];

  const layoutPass = (marginPt: number, fontScale: number, spacingScale: number) => {
    const contentWidthPt = US_LETTER_WIDTH_PT - marginPt * 2;
    const usableHeightPt = US_LETTER_HEIGHT_PT - marginPt * 2;
    const cal: DensityCalibration = { fontScale, spacingScale };

    const nameLines = fullName
      ? estimateWrappedLines(fullName, 17 * fontScale, contentWidthPt, mergedStyle.fontFamily)
      : 0;
    const contactLines = contactLine
      ? estimateWrappedLines(contactLine, 8.8 * fontScale, contentWidthPt, mergedStyle.fontFamily)
      : 0;
    const headerHeightPt =
      (nameLines > 0 ? nameLines * 20 * fontScale + 3 * spacingScale : 0) +
      (contactLines > 0 ? contactLines * 11.5 * fontScale + 6 * spacingScale : 0) +
      (nameLines > 0 || contactLines > 0 ? 4 * spacingScale : 0);

    const firstPageBodyBudgetPt = Math.max(120, usableHeightPt - headerHeightPt);

    let pages: LetterPreviewPage[];
    if (fallbackBlocks) {
      const paginated = paginateBlocks(
        fallbackBlocks,
        contentWidthPt,
        mergedStyle.fontFamily,
        firstPageBodyBudgetPt,
        usableHeightPt,
        cal
      );
      pages = paginated.map((singleColumnBlocks, idx) => ({
        pageNumber: idx + 1,
        hasHeader: idx === 0,
        singleColumnBlocks,
        sidebarBlocks: [],
        mainBlocks: [],
      }));
    } else if (mergedStyle.layout === "two-column") {
      const gapPt = 18;
      const sidebarWidthPt = Math.round(contentWidthPt * 0.34);
      const mainWidthPt = contentWidthPt - sidebarWidthPt - gapPt;
      const sidebarPages = paginateBlocks(
        sidebarAll,
        sidebarWidthPt,
        mergedStyle.fontFamily,
        firstPageBodyBudgetPt,
        usableHeightPt,
        cal
      );
      const mainPages = paginateBlocks(
        mainAll,
        mainWidthPt,
        mergedStyle.fontFamily,
        firstPageBodyBudgetPt,
        usableHeightPt,
        cal
      );
      const pageCount = Math.max(1, sidebarPages.length, mainPages.length);
      pages = Array.from({ length: pageCount }, (_, idx) => ({
        pageNumber: idx + 1,
        hasHeader: idx === 0,
        singleColumnBlocks: [],
        sidebarBlocks: sidebarPages[idx] ?? [],
        mainBlocks: mainPages[idx] ?? [],
      }));
    } else {
      const paginated = paginateBlocks(
        singleAll,
        contentWidthPt,
        mergedStyle.fontFamily,
        firstPageBodyBudgetPt,
        usableHeightPt,
        cal
      );
      pages = paginated.map((singleColumnBlocks, idx) => ({
        pageNumber: idx + 1,
        hasHeader: idx === 0,
        singleColumnBlocks,
        sidebarBlocks: [],
        mainBlocks: [],
      }));
    }

    return { marginPt, fontScale, spacingScale, pages };
  };

  // Start with the uploaded CV's own margins & font scale; if a near-1-page CV spills
  // slightly onto page 2, gently calibrate density so genuine 1-page uploads stay on 1 page
  // while truly multi-page CVs still flow naturally onto 2+ pages.
  let chosen = layoutPass(initialMarginPt, initialFontScale, 1);
  if (chosen.pages.length === 2) {
    const mildPresets: Array<[number, number, number]> = [
      [Math.min(initialMarginPt, 32), Number((initialFontScale * 0.94).toFixed(3)), 0.86],
      [Math.min(initialMarginPt, 26), Number((initialFontScale * 0.88).toFixed(3)), 0.76],
    ];
    for (const [m, f, s] of mildPresets) {
      const candidate = layoutPass(m, f, s);
      if (candidate.pages.length === 1) {
        chosen = candidate;
        break;
      }
    }
  }

  const marginPt = chosen.marginPt;
  const marginXPercent = Number(((marginPt / US_LETTER_WIDTH_PT) * 100).toFixed(2));
  const marginYPercent = Number(((marginPt / US_LETTER_HEIGHT_PT) * 100).toFixed(2));

  return {
    style: mergedStyle,
    marginPt,
    marginXPercent,
    marginYPercent,
    baseFontSizePt,
    fontScale: chosen.fontScale,
    spacingScale: chosen.spacingScale,
    fontStack: buildLetterPreviewFontStack(
      mergedStyle.fontFamily,
      mergedStyle.primaryFontName
    ),
    headerAlign,
    fullName,
    contactLine,
    pages: chosen.pages,
  };
}
