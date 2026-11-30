import { jsPDF } from "jspdf";
import {
  formatResumeLanguagesSummary,
  projectLanguagesForResume,
  type LanguageProficiencyEntry,
  type ResumeLanguageEntry,
  type StructuredResumeContent,
} from "@/lib/structured-resume";

export interface PdfExportOptions {
  fileName?: string;
  candidateName?: string;
  jobTitle?: string;
  company?: string;
  templateFormat?: "name-company-role" | "name-role" | "name-resume" | "custom";
  candidateLanguages?: readonly (LanguageProficiencyEntry | ResumeLanguageEntry)[];
}

function sanitizeFilenameSegment(value?: string): string {
  if (!value) return "";
  return value
    .replace(/[\x00-\x1f/\\?%*:|"<>]/g, "")
    .replace(/\.{2,}/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
}

function sanitizeCustomPdfFilename(fileName?: string): string {
  const withoutExt = (fileName ?? "").trim().replace(/\.pdf$/i, "");
  const cleanBase = sanitizeFilenameSegment(withoutExt);
  return cleanBase ? `${cleanBase}.pdf` : "";
}

export function formatPdfFilename(options: PdfExportOptions): string {
  const name = sanitizeFilenameSegment(options.candidateName) || "Resume";
  const company = sanitizeFilenameSegment(options.company) || "Company";
  const role = sanitizeFilenameSegment(options.jobTitle) || "Role";

  switch (options.templateFormat) {
    case "name-company-role":
      return `${name} - ${company} - ${role}.pdf`;
    case "name-role":
      return `${name} - ${role} - Resume.pdf`;
    case "name-resume":
      return `${name} - Resume.pdf`;
    case "custom":
      return sanitizeCustomPdfFilename(options.fileName) || `${name} - Resume.pdf`;
    default:
      return sanitizeCustomPdfFilename(options.fileName) || `${name} - ${company} - ${role}.pdf`;
  }
}

const HORIZONTAL_RULE_RE = /^(?:[-*_]\s*){3,}$/;
const HEADING_RE = /^(#{1,6})\s+(.+?)(?:\s+#+)?$/;
const UNORDERED_BULLET_RE = /^[-*+•]\s+(.*)$/;
const NESTED_BULLET_RE = /^\s{2,}[-*+•]\s+/;

export function stripInlineMarkdown(input: string): string {
  let text = input;

  // Strip markdown images and links -> keep readable label text
  text = text.replace(/!?\[([^\]]+)\]\((?:[^()\s]+|\([^)]*\))*\)/g, "$1");
  text = text.replace(/!?\[([^\]]+)\]\([^)\n]+\)/g, "$1");

  // Strip inline code backticks
  text = text.replace(/`+([^`\n]+?)`+/g, "$1");
  text = text.replace(/`/g, "");

  // Strip strikethrough
  text = text.replace(/~~([^~\n]+?)~~/g, "$1");

  // Convert inline triple-hyphen dividers into clean em-dash
  text = text.replace(/---+/g, "—");

  // Strip asterisk emphasis (bold+italic, bold supporting nested single-asterisk italic, italic)
  text = text.replace(/\*\*\*([^*\n]+?)\*\*\*/g, "$1");
  text = text.replace(/\*\*((?:(?!\*\*).)+?)\*\*/g, "$1");
  text = text.replace(/\*([^\s*\n](?:[^*\n]*?[^\s*\n])?)\*/g, "$1");

  // Remove any leftover/unclosed markdown asterisks
  text = text.replace(/\*{2,}/g, "");
  text = text.replace(/(^|[\s([{"'])\*+/g, "$1");
  text = text.replace(/\*+(?=$|[\s)\]}"'.,;:!?])/g, "");

  // Strip underscore emphasis only at non-word boundaries so snake_case identifiers stay intact
  text = text.replace(
    /(^|[^\p{L}\p{N}_])___([^\s_](?:.*?[^\s_])?)___(?=$|[^\p{L}\p{N}_])/gu,
    "$1$2"
  );
  text = text.replace(
    /(^|[^\p{L}\p{N}_])__([^\s_](?:.*?[^\s_])?)__(?=$|[^\p{L}\p{N}_])/gu,
    "$1$2"
  );
  text = text.replace(
    /(^|[^\p{L}\p{N}_])_([^\s_](?:.*?[^\s_])?)_(?=$|[^\p{L}\p{N}_])/gu,
    "$1$2"
  );
  text = text.replace(/(^|[^\p{L}\p{N}_])_{2,}(?=$|[^\p{L}\p{N}_])/gu, "$1");

  return text.replace(/[ \t]{2,}/g, " ").trim();
}

export function generateStructuredAtsVectorPdf(
  structured: StructuredResumeContent,
  options: PdfExportOptions = {}
): jsPDF {
  const candidateName =
    stripInlineMarkdown(options.candidateName || structured.contact.fullName || "Candidate") ||
    "Candidate";

  const doc = new jsPDF({
    unit: "pt",
    format: "letter",
  });

  doc.setProperties({
    title: options.jobTitle
      ? `${candidateName} - ${options.jobTitle}`
      : `${candidateName} - Resume`,
    subject: "ATS Vector PDF Resume",
    author: candidateName,
    keywords: "ATS, Resume, Vector, FlowFRU",
    creator: "FlowFRU ATS Vector PDF",
  });

  const margin = 40;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;
  const topY = margin + 12;
  const maxY = pageHeight - margin;
  let cursorY = topY;

  const startNewPage = () => {
    doc.addPage();
    cursorY = topY;
  };

  const ensureSpace = (neededHeight: number) => {
    if (cursorY > topY && cursorY + neededHeight > maxY) {
      startNewPage();
    }
  };

  const drawWrappedLines = (
    wrapped: string[],
    x: number,
    lineHeight: number,
    afterSpacing: number,
    bulletX?: number
  ) => {
    for (let idx = 0; idx < wrapped.length; idx++) {
      if (cursorY > maxY) {
        startNewPage();
      }
      if (idx === 0 && bulletX !== undefined) {
        doc.text("•", bulletX, cursorY);
      }
      doc.text(wrapped[idx], x, cursorY);
      cursorY += lineHeight;
    }
    cursorY += afterSpacing;
  };

  const drawSectionHeading = (title: string) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11.5);
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(title.toUpperCase(), contentWidth) as string[];
    const gapBefore = cursorY > topY ? 10 : 0;
    ensureSpace(gapBefore + wrapped.length * 14 + 4 + 14 + 14);
    if (cursorY > topY) {
      cursorY += gapBefore;
    }
    for (const line of wrapped) {
      if (cursorY > maxY) {
        startNewPage();
      }
      doc.text(line, margin, cursorY);
      cursorY += 14;
    }
    const dividerY = cursorY - 9;
    if (dividerY <= maxY) {
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.75);
      doc.line(margin, dividerY, margin + contentWidth, dividerY);
      cursorY = dividerY + 14;
    } else {
      startNewPage();
    }
  };

  const drawBullets = (bullets: string[]) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85);
    const bulletX = margin + 8;
    const textX = margin + 18;
    const maxBulletWidth = contentWidth - (textX - margin);
    for (const rawBullet of bullets) {
      const clean = stripInlineMarkdown(rawBullet);
      if (!clean) continue;
      const wrapped = doc.splitTextToSize(clean, maxBulletWidth) as string[];
      drawWrappedLines(wrapped, textX, 12.5, 3, bulletX);
    }
  };

  // 1. Header (Name & Contact)
  const cleanName = stripInlineMarkdown(structured.contact.fullName || candidateName);
  if (cleanName) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.setTextColor(20, 24, 33);
    const wrappedName = doc.splitTextToSize(cleanName, contentWidth) as string[];
    ensureSpace(wrappedName.length * 22);
    drawWrappedLines(wrappedName, margin, 22, 2);
  }

  const contactParts = [
    structured.contact.email,
    structured.contact.phone,
    structured.contact.location,
    structured.contact.linkedin,
    structured.contact.website,
  ]
    .map((part) => stripInlineMarkdown(part ?? ""))
    .filter(Boolean);

  if (contactParts.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    const contactLine = contactParts.join(" | ");
    const wrappedContact = doc.splitTextToSize(contactLine, contentWidth) as string[];
    drawWrappedLines(wrappedContact, margin, 12, 6);
  }

  // 2. Professional Summary
  const cleanSummary = stripInlineMarkdown(structured.summary || "");
  if (cleanSummary) {
    drawSectionHeading("Professional Summary");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85);
    const wrappedSummary = doc.splitTextToSize(cleanSummary, contentWidth) as string[];
    drawWrappedLines(wrappedSummary, margin, 12.5, 4);
  }

  // 3. Technical Skills
  const cleanSkills = structured.skills
    .map((skill) => stripInlineMarkdown(skill))
    .filter(Boolean);
  if (cleanSkills.length > 0) {
    drawSectionHeading("Technical Skills");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85);
    const wrappedSkills = doc.splitTextToSize(cleanSkills.join(", "), contentWidth) as string[];
    drawWrappedLines(wrappedSkills, margin, 12.5, 4);
  }

  // 4. Professional Experience
  if (structured.experience.length > 0) {
    drawSectionHeading("Professional Experience");
    for (const entry of structured.experience) {
      const title = stripInlineMarkdown(entry.title);
      const company = stripInlineMarkdown(entry.company);
      const location = stripInlineMarkdown(entry.location);
      const start = stripInlineMarkdown(entry.startDate);
      const end = stripInlineMarkdown(entry.current ? entry.endDate || "Present" : entry.endDate);
      const dateRange = start && end ? `${start} – ${end}` : start || end;
      const heading = [title, company].filter(Boolean).join(" — ");

      if (heading) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10.5);
        doc.setTextColor(30, 41, 59);
        const wrappedHeading = doc.splitTextToSize(heading, contentWidth) as string[];
        ensureSpace(wrappedHeading.length * 14 + 24);
        drawWrappedLines(wrappedHeading, margin, 14, 1);
      }

      const metaLine = [location, dateRange].filter(Boolean).join(" | ");
      if (metaLine) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        const wrappedMeta = doc.splitTextToSize(metaLine, contentWidth) as string[];
        drawWrappedLines(wrappedMeta, margin, 12, 3);
      }

      if (entry.bullets.length > 0) {
        drawBullets(entry.bullets);
      }
      cursorY += 4;
    }
  }

  // 5. Education
  if (structured.education.length > 0) {
    drawSectionHeading("Education");
    for (const entry of structured.education) {
      const degree = stripInlineMarkdown(entry.degree);
      const field = stripInlineMarkdown(entry.field);
      const school = stripInlineMarkdown(entry.school);
      const degreeField = [degree, field].filter(Boolean).join(", ");
      const heading = [degreeField, school].filter(Boolean).join(" — ");

      const start = stripInlineMarkdown(entry.startDate);
      const end = stripInlineMarkdown(entry.endDate);
      const dateRange = start && end ? `${start} – ${end}` : start || end;
      const gpa = entry.gpa ? `GPA: ${stripInlineMarkdown(entry.gpa)}` : "";
      const metaLine = [dateRange, gpa].filter(Boolean).join(" | ");

      if (heading) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(30, 41, 59);
        const wrappedHeading = doc.splitTextToSize(heading, contentWidth) as string[];
        ensureSpace(wrappedHeading.length * 13 + (metaLine ? 14 : 4));
        drawWrappedLines(wrappedHeading, margin, 13, metaLine ? 1 : 4);
      }

      if (metaLine) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        const wrappedMeta = doc.splitTextToSize(metaLine, contentWidth) as string[];
        drawWrappedLines(wrappedMeta, margin, 12, 5);
      }
    }
  }

  // 6. Projects
  if (structured.projects.length > 0) {
    drawSectionHeading("Projects");
    for (const entry of structured.projects) {
      const name = stripInlineMarkdown(entry.name);
      const role = stripInlineMarkdown(entry.role ?? "");
      const heading = [name, role].filter(Boolean).join(" — ");
      const start = stripInlineMarkdown(entry.startDate ?? "");
      const end = stripInlineMarkdown(entry.endDate ?? "");
      const dateRange = start && end ? `${start} – ${end}` : start || end;
      const url = stripInlineMarkdown(entry.url ?? "");
      const metaLine = [dateRange, url].filter(Boolean).join(" | ");

      if (heading) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(30, 41, 59);
        const wrappedHeading = doc.splitTextToSize(heading, contentWidth) as string[];
        ensureSpace(wrappedHeading.length * 13 + 18);
        drawWrappedLines(wrappedHeading, margin, 13, 1);
      }

      if (metaLine) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        const wrappedMeta = doc.splitTextToSize(metaLine, contentWidth) as string[];
        drawWrappedLines(wrappedMeta, margin, 12, 3);
      }

      if (entry.bullets.length > 0) {
        drawBullets(entry.bullets);
      }
      cursorY += 4;
    }
  }

  // 7. Certifications
  const certifications = structured.certifications ?? [];
  if (certifications.length > 0) {
    drawSectionHeading("Certifications");
    for (const entry of certifications) {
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
      const metaLine = [dateRange, credentialId, url].filter(Boolean).join(" | ");

      if (heading) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10);
        doc.setTextColor(30, 41, 59);
        const wrappedHeading = doc.splitTextToSize(heading, contentWidth) as string[];
        ensureSpace(wrappedHeading.length * 13 + (metaLine ? 14 : 4));
        drawWrappedLines(wrappedHeading, margin, 13, metaLine ? 1 : 4);
      }

      if (metaLine) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        const wrappedMeta = doc.splitTextToSize(metaLine, contentWidth) as string[];
        drawWrappedLines(wrappedMeta, margin, 12, 5);
      }
    }
  }

  // 8. Languages (concise `Language (General)` projection only — ADR-0005)
  const projectedLanguages =
    options.candidateLanguages && options.candidateLanguages.length > 0
      ? projectLanguagesForResume(options.candidateLanguages)
      : projectLanguagesForResume(structured.languages ?? []);
  if (projectedLanguages.length > 0) {
    drawSectionHeading("Languages");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85);
    const summaryLine = stripInlineMarkdown(formatResumeLanguagesSummary(projectedLanguages));
    if (summaryLine) {
      const wrappedLangs = doc.splitTextToSize(summaryLine, contentWidth) as string[];
      drawWrappedLines(wrappedLangs, margin, 12.5, 4);
    }
  }

  return doc;
}

export function generateAtsVectorPdf(
  resumeInput: string | StructuredResumeContent,
  options: PdfExportOptions = {}
): jsPDF {
  if (typeof resumeInput !== "string") {
    return generateStructuredAtsVectorPdf(resumeInput, options);
  }
  const resumeMarkdown = resumeInput;
  const doc = new jsPDF({
    unit: "pt",
    format: "letter",
  });

  // ATS Vector PDF metadata
  doc.setProperties({
    title: options.jobTitle
      ? `${options.candidateName || "Candidate"} - ${options.jobTitle}`
      : `${options.candidateName || "Candidate"} - Resume`,
    subject: "ATS Vector PDF Resume",
    author: options.candidateName || "Candidate",
    keywords: "ATS, Resume, Vector, FlowFRU",
    creator: "FlowFRU ATS Vector PDF",
  });

  const margin = 40;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;
  const topY = margin + 12;
  const maxY = pageHeight - margin;
  let cursorY = topY;

  const startNewPage = () => {
    doc.addPage();
    cursorY = topY;
  };

  const ensureSpace = (neededHeight: number) => {
    if (cursorY > topY && cursorY + neededHeight > maxY) {
      startNewPage();
    }
  };

  const drawWrappedLines = (
    wrapped: string[],
    x: number,
    lineHeight: number,
    afterSpacing: number,
    bulletX?: number
  ) => {
    for (let idx = 0; idx < wrapped.length; idx++) {
      if (cursorY > maxY) {
        startNewPage();
      }
      if (idx === 0 && bulletX !== undefined) {
        doc.text("•", bulletX, cursorY);
      }
      doc.text(wrapped[idx], x, cursorY);
      cursorY += lineHeight;
    }
    cursorY += afterSpacing;
  };

  const lines = resumeMarkdown.replace(/\r\n?/g, "\n").split("\n");

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (cursorY > topY) {
        cursorY += 8;
      }
      continue;
    }

    if (HORIZONTAL_RULE_RE.test(trimmed)) {
      // Render horizontal rules as clean vector lines (never literal --- / *** / ___ text)
      if (cursorY > topY) {
        if (cursorY + 6 > maxY) {
          startNewPage();
        } else {
          const ruleY = cursorY - 2;
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.5);
          doc.line(margin, ruleY, margin + contentWidth, ruleY);
          cursorY = ruleY + 10;
        }
      }
      continue;
    }

    const headingMatch = trimmed.match(HEADING_RE);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const cleanHeading = stripInlineMarkdown(headingMatch[2]);
      if (!cleanHeading) continue;

      if (level === 1) {
        // Header 1 (Candidate Name)
        doc.setFont("helvetica", "bold");
        doc.setFontSize(18);
        doc.setTextColor(20, 24, 33);
        const wrapped = doc.splitTextToSize(cleanHeading, contentWidth) as string[];
        ensureSpace(wrapped.length * 22);
        drawWrappedLines(wrapped, margin, 22, 2);
      } else if (level === 2) {
        // Header 2 (Section Titles)
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(15, 23, 42);
        const wrapped = doc.splitTextToSize(cleanHeading.toUpperCase(), contentWidth) as string[];
        const gapBefore = cursorY > topY ? 8 : 0;
        // Keep section title + divider + at least one line of content together
        ensureSpace(gapBefore + wrapped.length * 15 + 4 + 14 + 12);
        if (cursorY > topY) {
          cursorY += gapBefore;
        }
        for (const line of wrapped) {
          if (cursorY > maxY) {
            startNewPage();
          }
          doc.text(line, margin, cursorY);
          cursorY += 15;
        }
        const dividerY = cursorY - 10;
        if (dividerY <= maxY) {
          doc.setDrawColor(203, 213, 225);
          doc.setLineWidth(0.75);
          doc.line(margin, dividerY, margin + contentWidth, dividerY);
          cursorY = dividerY + 14;
        } else {
          startNewPage();
        }
      } else if (level === 3) {
        // Header 3 (Job Title / Company)
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10.5);
        doc.setTextColor(30, 41, 59);
        const wrapped = doc.splitTextToSize(cleanHeading, contentWidth) as string[];
        ensureSpace(wrapped.length * 14 + 12);
        drawWrappedLines(wrapped, margin, 14, 2);
      } else {
        // Header 4-6 (Subsection Title)
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(30, 41, 59);
        const wrapped = doc.splitTextToSize(cleanHeading, contentWidth) as string[];
        ensureSpace(wrapped.length * 13 + 12);
        drawWrappedLines(wrapped, margin, 13, 2);
      }
      continue;
    }

    const bulletMatch = trimmed.match(UNORDERED_BULLET_RE);
    if (bulletMatch) {
      // Bullet point
      const bulletText = stripInlineMarkdown(bulletMatch[1]);
      if (!bulletText) continue;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(51, 65, 85);

      const isNested = NESTED_BULLET_RE.test(rawLine);
      const bulletX = margin + (isNested ? 18 : 8);
      const textX = margin + (isNested ? 28 : 18);
      const wrapped = doc.splitTextToSize(bulletText, contentWidth - (textX - margin)) as string[];

      drawWrappedLines(wrapped, textX, 12, 4, bulletX);
      continue;
    }

    // Normal paragraph text (also strip leading blockquote > if present)
    const paragraphSource = trimmed.replace(/^>\s*/, "");
    const cleanParagraph = stripInlineMarkdown(paragraphSource);
    if (!cleanParagraph) continue;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);

    const wrapped = doc.splitTextToSize(cleanParagraph, contentWidth) as string[];
    drawWrappedLines(wrapped, margin, 12, 4);
  }

  return doc;
}
