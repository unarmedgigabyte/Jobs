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

export type LetterPreviewBlock =
  | { kind: "section-heading"; title: string; key: string }
  | { kind: "paragraph"; text: string; key: string }
  | { kind: "entry-header"; heading: string; meta?: string; key: string }
  | { kind: "bullet"; text: string; key: string }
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
  const charsPerLine = Math.max(8, Math.floor((maxWidthPt / charWidthPt) * 0.94));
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

function estimateBlockHeightPt(
  block: LetterPreviewBlock,
  colWidthPt: number,
  fontFamily: PdfFontFamilyClass,
  isFirstOnPage: boolean
): number {
  switch (block.kind) {
    case "section-heading": {
      const lines = estimateWrappedLines(block.title, 11.5, colWidthPt, fontFamily);
      const topGap = isFirstOnPage ? 0 : 11;
      return topGap + lines * 15 + 8;
    }
    case "paragraph": {
      const lines = estimateWrappedLines(block.text, 9.5, colWidthPt, fontFamily);
      return lines * 13.5 + 5;
    }
    case "entry-header": {
      const headingLines = block.heading
        ? estimateWrappedLines(block.heading, 10.5, colWidthPt, fontFamily)
        : 0;
      const metaLines = block.meta
        ? estimateWrappedLines(block.meta, 9, colWidthPt, fontFamily)
        : 0;
      return headingLines * 14.5 + (metaLines > 0 ? metaLines * 12.5 + 3 : 2);
    }
    case "bullet": {
      const bulletTextWidth = Math.max(40, colWidthPt - 16);
      const lines = estimateWrappedLines(block.text, 9.5, bulletTextWidth, fontFamily);
      return lines * 13.5 + 3.5;
    }
    case "entry-spacer":
      return 5;
  }
}

function paginateBlocks(
  blocks: LetterPreviewBlock[],
  colWidthPt: number,
  fontFamily: PdfFontFamilyClass,
  firstPageBudgetPt: number,
  nextPageBudgetPt: number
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
    const blockHeight = estimateBlockHeightPt(block, colWidthPt, fontFamily, isFirst);

    // Keep section heading or entry header paired with its first following content block
    let lookaheadHeight = 0;
    if (
      (block.kind === "section-heading" || block.kind === "entry-header") &&
      i + 1 < blocks.length &&
      blocks[i + 1].kind !== "entry-spacer"
    ) {
      lookaheadHeight = estimateBlockHeightPt(blocks[i + 1], colWidthPt, fontFamily, false);
    }

    if (!isFirst && usedHeight + blockHeight + lookaheadHeight > currentBudget()) {
      pushNewPage();
    }

    const effectiveHeight = estimateBlockHeightPt(
      block,
      colWidthPt,
      fontFamily,
      pages[pageIndex].length === 0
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
    blocks.push({ kind: "paragraph", text: cleanSummary, key: "summary-body" });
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
          meta: meta || undefined,
          key: `exp-header-${entry.id || idx}`,
        });
      }
      entry.bullets.forEach((rawBullet, bIdx) => {
        const clean = stripInlineMarkdown(rawBullet);
        if (!clean) return;
        blocks.push({
          kind: "bullet",
          text: clean,
          key: `exp-bullet-${entry.id || idx}-${bIdx}`,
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
          meta: meta || undefined,
          key: `edu-header-${entry.id || idx}`,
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
          meta: meta || undefined,
          key: `proj-header-${entry.id || idx}`,
        });
      }
      entry.bullets.forEach((rawBullet, bIdx) => {
        const clean = stripInlineMarkdown(rawBullet);
        if (!clean) return;
        blocks.push({
          kind: "bullet",
          text: clean,
          key: `proj-bullet-${entry.id || idx}-${bIdx}`,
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
      const meta = [dateRange, credentialId, url].filter(Boolean).join(" | ");
      if (heading || meta) {
        blocks.push({
          kind: "entry-header",
          heading,
          meta: meta || undefined,
          key: `cert-header-${entry.id || idx}`,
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
  const marginPt =
    typeof mergedStyle.marginPt === "number" && Number.isFinite(mergedStyle.marginPt)
      ? Math.max(24, Math.min(64, Math.round(mergedStyle.marginPt)))
      : 40;
  const marginXPercent = Number(((marginPt / US_LETTER_WIDTH_PT) * 100).toFixed(2));
  const marginYPercent = Number(((marginPt / US_LETTER_HEIGHT_PT) * 100).toFixed(2));
  const contentWidthPt = US_LETTER_WIDTH_PT - marginPt * 2;
  const usableHeightPt = US_LETTER_HEIGHT_PT - marginPt * 2 - 20;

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

  const nameLines = fullName
    ? estimateWrappedLines(fullName, 18, contentWidthPt, mergedStyle.fontFamily)
    : 0;
  const contactLines = contactLine
    ? estimateWrappedLines(contactLine, 9, contentWidthPt, mergedStyle.fontFamily)
    : 0;
  const headerHeightPt =
    (nameLines > 0 ? nameLines * 22 + 4 : 0) +
    (contactLines > 0 ? contactLines * 12.5 + 8 : 0) +
    (nameLines > 0 || contactLines > 0 ? 6 : 0);

  const firstPageBodyBudgetPt = Math.max(120, usableHeightPt - headerHeightPt);

  const hasStructuredSections =
    Boolean(structured.summary.trim()) ||
    structured.skills.length > 0 ||
    structured.experience.length > 0 ||
    structured.education.length > 0 ||
    structured.projects.length > 0 ||
    (structured.certifications?.length ?? 0) > 0 ||
    (structured.languages?.length ?? 0) > 0 ||
    (params.projectedLanguages?.length ?? 0) > 0;

  let pages: LetterPreviewPage[];

  if (!hasStructuredSections && params.content.trim()) {
    const fallbackBlocks = buildFallbackMarkdownBlocks(params.content);
    const paginated = paginateBlocks(
      fallbackBlocks,
      contentWidthPt,
      mergedStyle.fontFamily,
      firstPageBodyBudgetPt,
      usableHeightPt
    );
    pages = paginated.map((singleColumnBlocks, idx) => ({
      pageNumber: idx + 1,
      hasHeader: idx === 0,
      singleColumnBlocks,
      sidebarBlocks: [],
      mainBlocks: [],
    }));
  } else if (mergedStyle.layout === "two-column") {
    const gapPt = 20;
    const sidebarWidthPt = Math.round(contentWidthPt * 0.34);
    const mainWidthPt = contentWidthPt - sidebarWidthPt - gapPt;

    const sidebarAll = [
      ...buildSectionBlocks(structured, "skills"),
      ...buildSectionBlocks(structured, "education"),
      ...buildSectionBlocks(structured, "certifications"),
      ...buildSectionBlocks(structured, "languages", params.projectedLanguages),
    ];
    const mainAll = [
      ...buildSectionBlocks(structured, "summary"),
      ...buildSectionBlocks(structured, "experience"),
      ...buildSectionBlocks(structured, "projects"),
    ];

    const sidebarPages = paginateBlocks(
      sidebarAll,
      sidebarWidthPt,
      mergedStyle.fontFamily,
      firstPageBodyBudgetPt,
      usableHeightPt
    );
    const mainPages = paginateBlocks(
      mainAll,
      mainWidthPt,
      mergedStyle.fontFamily,
      firstPageBodyBudgetPt,
      usableHeightPt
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
    const allBlocks = [
      ...buildSectionBlocks(structured, "summary"),
      ...buildSectionBlocks(structured, "skills"),
      ...buildSectionBlocks(structured, "experience"),
      ...buildSectionBlocks(structured, "education"),
      ...buildSectionBlocks(structured, "projects"),
      ...buildSectionBlocks(structured, "certifications"),
      ...buildSectionBlocks(structured, "languages", params.projectedLanguages),
    ];

    const paginated = paginateBlocks(
      allBlocks,
      contentWidthPt,
      mergedStyle.fontFamily,
      firstPageBodyBudgetPt,
      usableHeightPt
    );
    pages = paginated.map((singleColumnBlocks, idx) => ({
      pageNumber: idx + 1,
      hasHeader: idx === 0,
      singleColumnBlocks,
      sidebarBlocks: [],
      mainBlocks: [],
    }));
  }

  return {
    style: mergedStyle,
    marginPt,
    marginXPercent,
    marginYPercent,
    fontStack: buildLetterPreviewFontStack(
      mergedStyle.fontFamily,
      mergedStyle.primaryFontName
    ),
    headerAlign,
    fullName,
    contactLine,
    pages,
  };
}
