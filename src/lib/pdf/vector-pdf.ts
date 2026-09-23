import { jsPDF } from "jspdf";

export interface PdfExportOptions {
  fileName?: string;
  candidateName?: string;
  jobTitle?: string;
  company?: string;
  templateFormat?: "name-company-role" | "name-role" | "name-resume" | "custom";
}

export function formatPdfFilename(options: PdfExportOptions): string {
  const name = (options.candidateName || "Resume").replace(/[/\\?%*:|"<>]/g, "").trim();
  const company = (options.company || "Company").replace(/[/\\?%*:|"<>]/g, "").trim();
  const role = (options.jobTitle || "Engineer").replace(/[/\\?%*:|"<>]/g, "").trim();

  switch (options.templateFormat) {
    case "name-company-role":
      return `${name} - ${company} - ${role}.pdf`;
    case "name-role":
      return `${name} - ${role} - Resume.pdf`;
    case "name-resume":
      return `${name} - Resume.pdf`;
    case "custom":
      return options.fileName ? (options.fileName.endsWith(".pdf") ? options.fileName : `${options.fileName}.pdf`) : `${name} - Resume.pdf`;
    default:
      return options.fileName || `${name} - ${company} - ${role}.pdf`;
  }
}

export function generateAtsVectorPdf(
  resumeMarkdown: string,
  options: PdfExportOptions = {}
): jsPDF {
  const doc = new jsPDF({
    unit: "pt",
    format: "letter",
  });

  // ATS Metadata compliance
  doc.setProperties({
    title: options.jobTitle ? `${options.candidateName || "Candidate"} - ${options.jobTitle}` : "Resume",
    subject: "ATS-Optimized Engineering Resume",
    author: options.candidateName || "Candidate",
    keywords: "Engineering, Aerospace, ATS, Resume, Vector",
    creator: "Wayfinder ATS Engine",
  });

  const margin = 40;
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - margin * 2;
  let cursorY = margin;

  const lines = resumeMarkdown.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      cursorY += 8;
      continue;
    }

    if (cursorY > doc.internal.pageSize.getHeight() - margin) {
      doc.addPage();
      cursorY = margin;
    }

    if (trimmed.startsWith("# ")) {
      // Header 1 (Candidate Name)
      doc.setFont("helvetica", "bold");
      doc.setFontSize(18);
      doc.setTextColor(20, 24, 33);
      const text = trimmed.replace(/^#\s*/, "");
      doc.text(text, margin, cursorY);
      cursorY += 22;
    } else if (trimmed.startsWith("## ")) {
      // Header 2 (Section Titles)
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.setTextColor(15, 23, 42);
      cursorY += 8;
      const text = trimmed.replace(/^##\s*/, "").toUpperCase();
      doc.text(text, margin, cursorY);
      cursorY += 4;
      // Draw clean divider line
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.75);
      doc.line(margin, cursorY, margin + contentWidth, cursorY);
      cursorY += 14;
    } else if (trimmed.startsWith("### ")) {
      // Header 3 (Job Title / Company)
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(30, 41, 59);
      const text = trimmed.replace(/^###\s*/, "");
      doc.text(text, margin, cursorY);
      cursorY += 14;
    } else if (trimmed.startsWith("- ") || trimmed.startsWith("* ") || trimmed.startsWith("• ")) {
      // Bullet point
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(51, 65, 85);

      const bulletText = trimmed.replace(/^[-*•]\s*/, "");
      const wrapped = doc.splitTextToSize(`•  ${bulletText}`, contentWidth - 10);

      doc.text(wrapped, margin + 10, cursorY);
      cursorY += wrapped.length * 12 + 4;
    } else {
      // Normal paragraph text
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(71, 85, 105);

      const wrapped = doc.splitTextToSize(trimmed, contentWidth);
      doc.text(wrapped, margin, cursorY);
      cursorY += wrapped.length * 12 + 4;
    }
  }

  return doc;
}
