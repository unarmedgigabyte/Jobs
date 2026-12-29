import type { jsPDF } from "jspdf";
import {
  formatResumeLanguagesSummary,
  projectLanguagesForResume,
  type LanguageProficiencyEntry,
  type ResumeLanguageEntry,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import {
  PDF_PAGE_DIMENSIONS,
  clampComfortableMarginPt,
  mergePdfStyleProfile,
  resolveSpacingScale,
  type PdfFontFamilyClass,
  type PdfPageSize,
  type PdfStyleProfile,
} from "./style-profile";
import {
  formatPdfFilename,
  generateStructuredAtsVectorPdf,
  stripInlineMarkdown,
  type PdfExportOptions,
} from "./vector-pdf";

export interface HtmlCloneOptions {
  styleProfile?: Partial<PdfStyleProfile> | null;
  styleOverrides?: Partial<PdfStyleProfile> | null;
  candidateName?: string;
  candidateLanguages?: readonly (LanguageProficiencyEntry | ResumeLanguageEntry)[];
  editable?: boolean;
}

export interface StyledResumeHtmlClone {
  html: string;
  css: string;
  styleProfile: PdfStyleProfile;
  pageSize: PdfPageSize;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeCssFontName(fontName?: string): string {
  if (!fontName) return "";
  return fontName.replace(/[^A-Za-z0-9\s-]/g, "").trim();
}

function buildFontStack(fontFamily: PdfFontFamilyClass, primaryFontName?: string): string {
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

function buildHeadingCss(style: PdfStyleProfile): string {
  switch (style.headingStyle) {
    case "accent-bar":
      return [
        "text-transform: uppercase;",
        "border-left: 3.5pt solid var(--cv-accent);",
        "padding-left: 8pt;",
        "letter-spacing: 0.04em;",
      ].join(" ");
    case "centered":
      return [
        "text-align: center;",
        "text-transform: uppercase;",
        "border-bottom: 0.75pt solid var(--cv-accent);",
        "padding-bottom: 3pt;",
        "letter-spacing: 0.05em;",
      ].join(" ");
    case "clean-bold":
      return "letter-spacing: 0.01em;";
    case "uppercase-rule":
    default:
      return [
        "text-transform: uppercase;",
        "border-bottom: 0.75pt solid var(--cv-accent);",
        "padding-bottom: 3pt;",
        "letter-spacing: 0.05em;",
      ].join(" ");
  }
}

function cleanEscaped(raw?: string): string {
  return escapeHtml(stripInlineMarkdown(raw ?? ""));
}

/**
 * Tier 3 Export: generates a self-contained, style-matched HTML/CSS layout clone
 * informed by repaired PDF style DNA (exact Letter/A4 @page geometry, colors,
 * typography stack, 1-column vs 2-column grid, and heading/divider treatment).
 */
export function buildStyledResumeHtmlClone(
  structured: StructuredResumeContent,
  options: HtmlCloneOptions = {}
): StyledResumeHtmlClone {
  const style = mergePdfStyleProfile(options.styleProfile, {
    ...options.styleOverrides,
    pageSize: "letter",
  });
  const pageSize: PdfPageSize = "letter";
  const dims = PDF_PAGE_DIMENSIONS[pageSize];
  const marginPt = clampComfortableMarginPt(style.marginPt);
  const baseFontSizePt =
    typeof style.baseFontSizePt === "number" && Number.isFinite(style.baseFontSizePt)
      ? style.baseFontSizePt
      : 9.5;
  const spacingScale = resolveSpacingScale(style.spacingDensity);
  const spPt = (pt: number) => `${(pt * spacingScale).toFixed(2)}pt`;
  const fontStack = buildFontStack(style.fontFamily, style.primaryFontName);
  const headerAlign =
    style.headerAlignment === "center" || style.headingStyle === "centered" ? "center" : "left";
  const editAttr = options.editable ? ' contenteditable="true"' : "";

  const css = [
    `@page { size: ${dims.widthCss} ${dims.heightCss}; margin: ${marginPt}pt; }`,
    `:root {`,
    `  --cv-accent: ${style.accentColor};`,
    `  --cv-text: ${style.textColor};`,
    `  --cv-muted: ${style.mutedColor};`,
    `  --cv-font-family: ${fontStack};`,
    `  --cv-base-font-size: ${baseFontSizePt}pt;`,
    `  --cv-margin: ${marginPt}pt;`,
    `  --cv-page-width: ${dims.widthCss};`,
    `  --cv-page-height: ${dims.heightCss};`,
    `  --cv-aspect-ratio: ${dims.aspectRatio};`,
    `}`,
    `* { box-sizing: border-box; }`,
    `body { margin: 0; padding: 0; background: #ffffff; color: var(--cv-text); font-family: var(--cv-font-family); font-size: var(--cv-base-font-size); line-height: 1.35; }`,
    `.cv-page { width: var(--cv-page-width); min-height: var(--cv-page-height); aspect-ratio: var(--cv-aspect-ratio); margin: 0 auto; padding: var(--cv-margin); background: #ffffff; }`,
    `.cv-header { text-align: ${headerAlign}; margin-bottom: 12pt; }`,
    `.cv-name { margin: 0 0 4pt 0; font-size: 18pt; font-weight: 700; color: var(--cv-accent); line-height: 1.15; }`,
    `.cv-contact { margin: 0; font-size: 9pt; color: var(--cv-muted); }`,
    `.cv-body--two-column { display: grid; grid-template-columns: 34% 1fr; gap: 20pt; align-items: start; }`,
    `.cv-body--single-column { display: block; }`,
    `.cv-section { margin-bottom: ${spPt(10)}; break-inside: avoid; }`,
    `.cv-section-heading { margin: 0 0 ${spPt(6)} 0; font-size: 11pt; font-weight: 700; color: var(--cv-accent); ${buildHeadingCss(style)} }`,
    `.cv-entry { margin-bottom: ${spPt(8)}; }`,
    `.cv-entry-title { margin: 0; font-size: 10.5pt; font-weight: 700; color: #1e293b; }`,
    `.cv-entry-meta { margin: 1pt 0 ${spPt(3)} 0; font-size: 9pt; font-style: italic; color: var(--cv-muted); }`,
    `.cv-paragraph { margin: 0 0 ${spPt(4)} 0; color: var(--cv-text); }`,
    `.cv-bullets { margin: 0; padding-left: 14pt; }`,
    `.cv-bullets li { margin-bottom: ${spPt(2.5)}; color: var(--cv-text); }`,
  ].join("\n");

  const candidateName =
    cleanEscaped(options.candidateName || structured.contact.fullName || "Candidate") || "Candidate";
  const contactLine = [
    structured.contact.email,
    structured.contact.phone,
    structured.contact.location,
    structured.contact.linkedin,
    structured.contact.website,
  ]
    .map((v) => cleanEscaped(v))
    .filter(Boolean)
    .join(" | ");

  const renderSection = (title: string, bodyHtml: string): string => {
    if (!bodyHtml.trim()) return "";
    return `<section class="cv-section"><h2 class="cv-section-heading"${editAttr}>${escapeHtml(title)}</h2>${bodyHtml}</section>`;
  };

  const summaryHtml = structured.summary.trim()
    ? renderSection(
        "Professional Summary",
        `<p class="cv-paragraph"${editAttr}>${cleanEscaped(structured.summary)}</p>`
      )
    : "";

  const cleanSkills = structured.skills.map((s) => cleanEscaped(s)).filter(Boolean);
  const skillsHtml =
    cleanSkills.length > 0
      ? renderSection(
          "Technical Skills",
          `<p class="cv-paragraph"${editAttr}>${cleanSkills.join(", ")}</p>`
        )
      : "";

  const experienceItems = structured.experience
    .map((entry) => {
      const heading = [cleanEscaped(entry.title), cleanEscaped(entry.company)]
        .filter(Boolean)
        .join(" — ");
      const start = cleanEscaped(entry.startDate);
      const end = cleanEscaped(entry.current ? entry.endDate || "Present" : entry.endDate);
      const dateRange = start && end ? `${start} – ${end}` : start || end;
      const meta = [cleanEscaped(entry.location), dateRange].filter(Boolean).join(" | ");
      const bullets = entry.bullets
        .map((b) => cleanEscaped(b))
        .filter(Boolean)
        .map((b) => `<li${editAttr}>${b}</li>`)
        .join("");
      return [
        `<div class="cv-entry">`,
        heading ? `<h3 class="cv-entry-title"${editAttr}>${heading}</h3>` : "",
        meta ? `<p class="cv-entry-meta"${editAttr}>${meta}</p>` : "",
        bullets ? `<ul class="cv-bullets">${bullets}</ul>` : "",
        `</div>`,
      ].join("");
    })
    .join("");
  const experienceHtml = experienceItems
    ? renderSection("Professional Experience", experienceItems)
    : "";

  const educationItems = structured.education
    .map((entry) => {
      const degreeField = [cleanEscaped(entry.degree), cleanEscaped(entry.field)]
        .filter(Boolean)
        .join(", ");
      const heading = [degreeField, cleanEscaped(entry.school)].filter(Boolean).join(" — ");
      const start = cleanEscaped(entry.startDate);
      const end = cleanEscaped(entry.endDate);
      const dateRange = start && end ? `${start} – ${end}` : start || end;
      const gpa = entry.gpa ? `GPA: ${cleanEscaped(entry.gpa)}` : "";
      const meta = [dateRange, gpa].filter(Boolean).join(" | ");
      return [
        `<div class="cv-entry">`,
        heading ? `<h3 class="cv-entry-title"${editAttr}>${heading}</h3>` : "",
        meta ? `<p class="cv-entry-meta"${editAttr}>${meta}</p>` : "",
        `</div>`,
      ].join("");
    })
    .join("");
  const educationHtml = educationItems ? renderSection("Education", educationItems) : "";

  const projectItems = structured.projects
    .map((entry) => {
      const heading = [cleanEscaped(entry.name), cleanEscaped(entry.role)]
        .filter(Boolean)
        .join(" — ");
      const start = cleanEscaped(entry.startDate);
      const end = cleanEscaped(entry.endDate);
      const dateRange = start && end ? `${start} – ${end}` : start || end;
      const meta = [dateRange, cleanEscaped(entry.url)].filter(Boolean).join(" | ");
      const bullets = entry.bullets
        .map((b) => cleanEscaped(b))
        .filter(Boolean)
        .map((b) => `<li${editAttr}>${b}</li>`)
        .join("");
      return [
        `<div class="cv-entry">`,
        heading ? `<h3 class="cv-entry-title"${editAttr}>${heading}</h3>` : "",
        meta ? `<p class="cv-entry-meta"${editAttr}>${meta}</p>` : "",
        bullets ? `<ul class="cv-bullets">${bullets}</ul>` : "",
        `</div>`,
      ].join("");
    })
    .join("");
  const projectsHtml = projectItems ? renderSection("Projects", projectItems) : "";

  const certItems = (structured.certifications ?? [])
    .map((entry) => {
      const heading = [cleanEscaped(entry.name), cleanEscaped(entry.issuer)]
        .filter(Boolean)
        .join(" — ");
      const dateRange = [cleanEscaped(entry.issueDate), cleanEscaped(entry.expirationDate)]
        .filter(Boolean)
        .join(" – ");
      const cred = entry.credentialId ? `Credential ID: ${cleanEscaped(entry.credentialId)}` : "";
      const meta = [dateRange, cred, cleanEscaped(entry.url)].filter(Boolean).join(" | ");
      return [
        `<div class="cv-entry">`,
        heading ? `<h3 class="cv-entry-title"${editAttr}>${heading}</h3>` : "",
        meta ? `<p class="cv-entry-meta"${editAttr}>${meta}</p>` : "",
        `</div>`,
      ].join("");
    })
    .join("");
  const certsHtml = certItems ? renderSection("Certifications", certItems) : "";

  const projectedLangs =
    options.candidateLanguages && options.candidateLanguages.length > 0
      ? projectLanguagesForResume(options.candidateLanguages)
      : projectLanguagesForResume(structured.languages ?? []);
  const langsSummary =
    projectedLangs.length > 0 ? cleanEscaped(formatResumeLanguagesSummary(projectedLangs)) : "";
  const languagesHtml = langsSummary
    ? renderSection("Languages", `<p class="cv-paragraph"${editAttr}>${langsSummary}</p>`)
    : "";

  const bodyContent =
    style.layout === "two-column"
      ? `<div class="cv-body--two-column"><aside class="cv-sidebar">${skillsHtml}${educationHtml}${certsHtml}${languagesHtml}</aside><main class="cv-main">${summaryHtml}${experienceHtml}${projectsHtml}</main></div>`
      : `<div class="cv-body--single-column">${summaryHtml}${skillsHtml}${experienceHtml}${educationHtml}${projectsHtml}${certsHtml}${languagesHtml}</div>`;

  const html = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<title>${candidateName} - Resume</title>`,
    `<style>\n${css}\n</style>`,
    "</head>",
    "<body>",
    `<article class="cv-page" data-layout="${style.layout}" data-page-size="${pageSize}" data-heading-style="${style.headingStyle}" data-spacing-density="${style.spacingDensity ?? "normal"}" data-font-family="${style.fontFamily}" data-accent-color="${style.accentColor}">`,
    `<header class="cv-header">`,
    `<h1 class="cv-name"${editAttr}>${candidateName}</h1>`,
    contactLine ? `<p class="cv-contact"${editAttr}>${contactLine}</p>` : "",
    `</header>`,
    bodyContent,
    "</article>",
    "</body>",
    "</html>",
  ].join("\n");

  return {
    html,
    css,
    styleProfile: style,
    pageSize,
  };
}

export function renderHtmlCloneToAtsVectorPdf(
  structured: StructuredResumeContent,
  options: PdfExportOptions = {}
): {
  doc: jsPDF;
  htmlClone: StyledResumeHtmlClone;
  fileName: string;
} {
  const htmlClone = buildStyledResumeHtmlClone(structured, {
    styleProfile: options.styleProfile,
    styleOverrides: options.styleOverrides,
    candidateName: options.candidateName,
    candidateLanguages: options.candidateLanguages,
  });

  const fileName = formatPdfFilename({
    ...options,
    candidateName: options.candidateName || structured.contact.fullName || "Resume",
  });

  const doc = generateStructuredAtsVectorPdf(structured, {
    ...options,
    styleProfile: htmlClone.styleProfile,
    styleOverrides: undefined,
  });

  return { doc, htmlClone, fileName };
}
