"use client";

import { useState } from "react";
import type { ResumeProfile } from "@/lib/types";
import type { LanguageProficiencyEntry } from "@/lib/structured-resume";
import { buildCvPdfExport } from "@/lib/cv-workspace";
import { formatPdfFilename } from "@/lib/pdf/vector-pdf";
import { buildResumePdfDownloadUrl } from "@/lib/resume-profiles-client";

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
  pageSize?: "letter" | "a4";
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  initialTemplate?: PdfFilenameTemplateFormat;
  initialCustomFilename?: string;
  onDownloadPdf?: (options: PdfExportDownloadOptions) => void;
  onDownloadDocx?: (options: PdfExportDownloadOptions) => void;
  onPreviewHtmlClone?: (options: PdfExportDownloadOptions) => void;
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
  value: PdfFilenameTemplateFormat;
  label: string;
}> = [
  { value: "name-role", label: "Name - Role - Resume" },
  { value: "name-company-role", label: "Name - Company - Role" },
  { value: "name-resume", label: "Name - Resume" },
  { value: "custom", label: "Custom" },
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
      fileName: item.value === "custom" ? params.customFileName : undefined,
    }),
  }));
}

export function PdfExportBar({
  profile,
  company,
  jobTitle,
  compact = false,
  pageSize,
  candidateLanguages,
  initialTemplate,
  initialCustomFilename = "",
  onDownloadPdf,
  onDownloadDocx,
  onPreviewHtmlClone,
}: PdfExportBarProps) {
  const [template, setTemplate] = useState<PdfFilenameTemplateFormat>(
    initialTemplate ?? (company ? "name-company-role" : "name-role")
  );
  const [filename, setFilename] = useState(initialCustomFilename);

  const candidateName = resolvePdfCandidateName(profile);
  const resolvedRole = jobTitle || profile.targetRole;
  const hasOriginalDocx = profileHasOriginalDocx(profile);

  const optionPreviews = buildPdfFilenameOptionPreviews({
    candidateName,
    company,
    jobTitle: resolvedRole,
    customFileName: filename,
  });

  const resolvedFileName =
    optionPreviews.find((opt) => opt.value === template)?.preview ??
    formatPdfFilename({
      candidateName,
      company,
      jobTitle: resolvedRole,
      templateFormat: template,
      fileName: filename,
    });

  const exportOptions: PdfExportDownloadOptions = {
    templateFormat: template,
    candidateName,
    fileName: filename,
    resolvedFileName,
  };

  const docxDownloadUrl = buildResumePdfDownloadUrl(profile.id, {
    templateFormat: template,
    candidateName,
    company,
    jobTitle: resolvedRole,
    fileName: filename,
    pageSize,
    format: "docx",
  });

  const editableHtmlUrl = buildResumePdfDownloadUrl(profile.id, {
    templateFormat: template,
    candidateName,
    company,
    jobTitle: resolvedRole,
    fileName: filename,
    pageSize,
    format: "html",
    editable: true,
  });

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
      fileName: filename,
      candidateLanguages,
    });
    doc.save(fileName);
  }

  function downloadDocx() {
    if (onDownloadDocx) {
      onDownloadDocx(exportOptions);
      return;
    }
    const link = document.createElement("a");
    link.href = docxDownloadUrl;
    link.download = resolvedFileName.replace(/\.pdf$/i, ".docx");
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function previewHtmlClone() {
    if (onPreviewHtmlClone) {
      onPreviewHtmlClone(exportOptions);
      return;
    }
    window.open(editableHtmlUrl, "_blank", "noopener,noreferrer");
  }

  return (
    <div
      className={`no-print space-y-2.5 rounded-xl border border-line bg-white ${
        compact ? "px-3 py-2.5" : "p-3.5 shadow-xs"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2">
          <span className="shrink-0 text-xs font-semibold text-slate">PDF filename</span>
          <span
            data-testid="pdf-active-filename"
            title={resolvedFileName}
            className="min-w-0 truncate rounded-md bg-surface-raised px-2 py-0.5 font-mono text-[11px] font-medium text-ink"
          >
            {resolvedFileName}
          </span>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {hasOriginalDocx && (
            <button
              type="button"
              data-testid="download-patched-docx"
              onClick={downloadDocx}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-sky-deep/30 bg-sky-soft/45 px-3 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft/75"
            >
              Download Patched .docx
            </button>
          )}
          <a
            href={editableHtmlUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="preview-editable-html-layout"
            onClick={(event) => {
              if (onPreviewHtmlClone) {
                event.preventDefault();
                previewHtmlClone();
              }
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface-raised/60 px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:text-sky-deep"
          >
            Preview / Edit Styled Layout
          </a>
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

      <div
        id="pdf-template"
        role="radiogroup"
        aria-label="PDF filename format"
        className="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
      >
        {optionPreviews.map((option) => {
          const isSelected = template === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              data-template-option={option.value}
              aria-checked={isSelected}
              onClick={() => setTemplate(option.value)}
              className={`min-w-0 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                isSelected
                  ? "border-sky-deep bg-sky-soft/45 ring-1 ring-sky-deep/20"
                  : "border-line bg-surface-raised/35 hover:border-ink/25 hover:bg-surface-raised/65"
              }`}
            >
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                <span
                  aria-hidden="true"
                  className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full border ${
                    isSelected
                      ? "border-sky-deep bg-sky-deep shadow-[inset_0_0_0_2px_#fff]"
                      : "border-slate/50 bg-white"
                  }`}
                />
                <span className="truncate">{option.label}</span>
              </span>
              <span
                title={option.preview}
                className={`mt-0.5 block truncate pl-4 font-mono text-[11px] ${
                  isSelected ? "font-medium text-sky-deep" : "text-slate"
                }`}
              >
                {option.preview}
              </span>
            </button>
          );
        })}
      </div>

      {template === "custom" && (
        <div>
          <input
            aria-label="Custom PDF filename"
            value={filename}
            onChange={(event) => setFilename(event.target.value)}
            placeholder={`${candidateName} - Resume.pdf`}
            className="w-full rounded-lg border border-line px-2.5 py-1.5 text-xs text-ink focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
          />
        </div>
      )}
    </div>
  );
}
