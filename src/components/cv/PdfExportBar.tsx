"use client";

import { useState } from "react";
import type { ResumeProfile } from "@/lib/types";
import type { LanguageProficiencyEntry } from "@/lib/structured-resume";
import { buildCvPdfExport } from "@/lib/cv-workspace";
import { formatPdfFilename } from "@/lib/pdf/vector-pdf";

export interface PdfExportBarProps {
  profile: ResumeProfile;
  company?: string;
  jobTitle?: string;
  compact?: boolean;
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  onDownloadPdf?: (options: {
    templateFormat: "name-company-role" | "name-role" | "name-resume" | "custom";
    fileName: string;
    resolvedFileName: string;
  }) => void;
}

export function PdfExportBar({
  profile,
  company,
  jobTitle,
  compact = false,
  candidateLanguages,
  onDownloadPdf,
}: PdfExportBarProps) {
  const [template, setTemplate] = useState<
    "name-company-role" | "name-role" | "name-resume" | "custom"
  >(company ? "name-company-role" : "name-role");
  const [filename, setFilename] = useState("");

  const resolvedRole = jobTitle || profile.targetRole;
  const resolvedFileName = formatPdfFilename({
    candidateName: profile.name,
    company,
    jobTitle: resolvedRole,
    templateFormat: template,
    fileName: filename,
  });

  function download() {
    if (onDownloadPdf) {
      onDownloadPdf({
        templateFormat: template,
        fileName: filename,
        resolvedFileName,
      });
      return;
    }
    const { doc, fileName } = buildCvPdfExport(profile, {
      candidateName: profile.name,
      company,
      jobTitle: resolvedRole,
      templateFormat: template,
      fileName: filename,
      candidateLanguages,
    });
    doc.save(fileName);
  }

  return (
    <div
      className={`no-print flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white ${
        compact ? "px-3 py-2" : "p-3 shadow-xs"
      }`}
    >
      <label className="text-xs font-semibold text-slate" htmlFor="pdf-template">
        PDF filename
      </label>
      <select
        id="pdf-template"
        value={template}
        onChange={(event) => setTemplate(event.target.value as typeof template)}
        className="rounded-lg border border-line bg-surface-raised/50 px-2.5 py-1.5 text-xs font-medium text-ink focus:border-sky-deep focus:bg-white focus:outline-none"
      >
        <option value="name-role">Name - Role - Resume</option>
        <option value="name-company-role">Name - Company - Role</option>
        <option value="name-resume">Name - Resume</option>
        <option value="custom">Custom</option>
      </select>
      {template === "custom" && (
        <input
          aria-label="Custom PDF filename"
          value={filename}
          onChange={(event) => setFilename(event.target.value)}
          placeholder={`${profile.name} - Resume.pdf`}
          className="rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink focus:border-sky-deep focus:outline-none"
        />
      )}
      <span
        className="max-w-[220px] truncate text-xs text-slate"
        title={resolvedFileName}
      >
        {resolvedFileName}
      </span>
      <button
        type="button"
        onClick={download}
        className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-sky-deep px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky-deep/90"
      >
        <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
          <path
            d="M8 2.5v7.5m0 0 2.75-2.75M8 10 5.25 7.25M3 12.5h10"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Download PDF
      </button>
    </div>
  );
}
