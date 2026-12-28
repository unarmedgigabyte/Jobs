"use client";

import { useState } from "react";
import type { ResumeProfile } from "@/lib/types";
import type { LanguageProficiencyEntry } from "@/lib/structured-resume";
import { buildCvPdfExport } from "@/lib/cv-workspace";
import { formatPdfFilename } from "@/lib/pdf/vector-pdf";

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export type PdfFilenameTemplateFormat =
  | "name-company-role"
  | "name-role"
  | "name-resume"
  | "custom";

export interface PdfFilenameOptionPreview {
  value: PdfFilenameTemplateFormat;
  label: string;
  preview: string;
}

export interface PdfExportDownloadOptions {
  templateFormat: PdfFilenameTemplateFormat;
  candidateName: string;
  fileName: string;
  resolvedFileName: string;
}

export interface PdfExportBarProps {
  profile: ResumeProfile;
  company?: string;
  jobTitle?: string;
  compact?: boolean;
  embedded?: boolean;
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  initialTemplate?: PdfFilenameTemplateFormat;
  initialCustomFilename?: string;
  onDownloadPdf?: (options: PdfExportDownloadOptions) => void;
}

export function profileHasOriginalDocx(
  profile: Pick<ResumeProfile, "originalDocxPath" | "originalFileMime" | "originalFilePath">
): boolean {
  return Boolean(
    profile.originalDocxPath ||
      profile.originalFileMime === DOCX_MIME_TYPE ||
      profile.originalFilePath?.toLowerCase().endsWith(".docx")
  );
}

/**
 * Resolves the candidate name for PDF filenames, preferring `contact.fullName`
 * and falling back to the Resume Profile name only when contact full name is empty.
 */
export function resolvePdfCandidateName(
  profile: Pick<ResumeProfile, "name" | "structuredContent">
): string {
  const contactName = profile.structuredContent?.contact?.fullName?.trim();
  return contactName || profile.name;
}

const PDF_NAMING_TEMPLATE_META: ReadonlyArray<{
  value: Exclude<PdfFilenameTemplateFormat, "custom">;
  label: string;
}> = [
  { value: "name-role", label: "Name - Role" },
  { value: "name-company-role", label: "Name - Company - Role" },
  { value: "name-resume", label: "Name - Resume" },
];

export function buildPdfFilenameOptionPreviews(params: {
  candidateName: string;
  company?: string;
  jobTitle?: string;
  customFileName?: string;
}): PdfFilenameOptionPreview[] {
  return PDF_NAMING_TEMPLATE_META.map((item) => ({
    value: item.value,
    label: item.label,
    preview: formatPdfFilename({
      candidateName: params.candidateName,
      company: params.company,
      jobTitle: params.jobTitle,
      templateFormat: item.value,
    }),
  }));
}

export function applyFilenamePresetSelection(params: {
  nextTemplate: PdfFilenameTemplateFormat;
  currentInputValue: string;
  candidateName: string;
  company?: string;
  jobTitle?: string;
}): {
  template: PdfFilenameTemplateFormat;
  inputValue: string;
} {
  if (params.nextTemplate === "custom") {
    const trimmed = params.currentInputValue.trim();
    const fallback = formatPdfFilename({
      candidateName: params.candidateName,
      company: params.company,
      jobTitle: params.jobTitle,
      templateFormat: "name-resume",
    });
    return {
      template: "custom",
      inputValue: trimmed || fallback,
    };
  }

  return {
    template: params.nextTemplate,
    inputValue: formatPdfFilename({
      candidateName: params.candidateName,
      company: params.company,
      jobTitle: params.jobTitle,
      templateFormat: params.nextTemplate,
    }),
  };
}

export function applyFilenameInputEdit(nextValue: string): {
  template: "custom";
  inputValue: string;
} {
  return {
    template: "custom",
    inputValue: nextValue,
  };
}

export function PdfExportBar({
  profile,
  company,
  jobTitle,
  compact = false,
  embedded = false,
  candidateLanguages,
  initialTemplate,
  initialCustomFilename = "",
  onDownloadPdf,
}: PdfExportBarProps) {
  const candidateName = resolvePdfCandidateName(profile);
  const resolvedRole = jobTitle || profile.targetRole;
  const defaultTemplate: PdfFilenameTemplateFormat =
    initialTemplate ?? (company ? "name-company-role" : "name-role");

  const [template, setTemplate] = useState<PdfFilenameTemplateFormat>(defaultTemplate);
  const [customFilename, setCustomFilename] = useState<string>(() => {
    if (defaultTemplate === "custom") {
      return initialCustomFilename.trim()
        ? formatPdfFilename({
            candidateName,
            company,
            jobTitle: resolvedRole,
            templateFormat: "custom",
            fileName: initialCustomFilename,
          })
        : formatPdfFilename({
            candidateName,
            company,
            jobTitle: resolvedRole,
            templateFormat: "name-resume",
          });
    }
    return initialCustomFilename;
  });

  const presetFilename = formatPdfFilename({
    candidateName,
    company,
    jobTitle: resolvedRole,
    templateFormat: template === "custom" ? "name-resume" : template,
  });

  const displayFilename = template === "custom" ? customFilename : presetFilename;

  const resolvedFileName = formatPdfFilename({
    candidateName,
    company,
    jobTitle: resolvedRole,
    templateFormat: template,
    fileName: template === "custom" ? customFilename : undefined,
  });

  const exportOptions: PdfExportDownloadOptions = {
    templateFormat: template,
    candidateName,
    fileName: template === "custom" ? customFilename : "",
    resolvedFileName,
  };

  function handlePresetChange(nextTemplate: PdfFilenameTemplateFormat) {
    const next = applyFilenamePresetSelection({
      nextTemplate,
      currentInputValue: displayFilename,
      candidateName,
      company,
      jobTitle: resolvedRole,
    });
    setTemplate(next.template);
    if (next.template === "custom") {
      setCustomFilename(next.inputValue);
    }
  }

  function handleFilenameChange(nextValue: string) {
    const next = applyFilenameInputEdit(nextValue);
    setTemplate(next.template);
    setCustomFilename(next.inputValue);
  }

  function download() {
    if (onDownloadPdf) {
      onDownloadPdf(exportOptions);
      return;
    }
    const { doc, fileName } = buildCvPdfExport(profile, {
      candidateName,
      company,
      jobTitle: resolvedRole,
      templateFormat: template,
      fileName: template === "custom" ? customFilename : undefined,
      candidateLanguages,
    });
    doc.save(fileName);
  }

  return (
    <div
      className={
        embedded
          ? "no-print space-y-2"
          : `no-print space-y-2 rounded-xl border border-line bg-white ${
              compact ? "px-3 py-2" : "px-3.5 py-2.5 shadow-xs"
            }`
      }
    >
      {/* Line 1: Directly editable .pdf filename (standard sans-serif font) */}
      <div data-testid="pdf-export-line-1" className="min-w-0">
        <input
          type="text"
          data-testid="pdf-filename-input"
          aria-label="PDF filename"
          value={displayFilename}
          onChange={(event) => handleFilenameChange(event.target.value)}
          placeholder={`${candidateName} - Resume.pdf`}
          className="w-full min-w-0 rounded-lg border border-line bg-surface-raised/35 px-2.5 py-1.5 font-sans text-xs font-medium text-ink transition-colors focus:border-sky-deep focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-soft"
        />
      </div>

      {/* Line 2: Inline filename preset buttons + Download PDF button on the same line */}
      <div
        data-testid="pdf-export-line-2"
        className="flex flex-wrap items-center justify-between gap-2"
      >
        <div
          role="group"
          aria-label="PDF filename format"
          data-testid="pdf-filename-presets"
          className="flex min-w-0 flex-wrap items-center gap-1"
        >
          {PDF_NAMING_TEMPLATE_META.map((option) => {
            const isActive = template === option.value;
            return (
              <button
                key={option.value}
                type="button"
                data-testid={`pdf-filename-preset-${option.value}`}
                aria-pressed={isActive}
                onClick={() => handlePresetChange(option.value)}
                className={`whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                  isActive
                    ? "border-sky-deep bg-sky-soft/75 text-sky-deep shadow-2xs"
                    : "border-line bg-white text-slate hover:border-sky-deep/35 hover:text-ink"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={download}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-deep px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky-deep/90"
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
    </div>
  );
}
