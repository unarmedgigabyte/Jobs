"use client";

import { useMemo, useState } from "react";
import type { CloudResumeProfile, CvDiffEntry, StructuredResumeContent } from "@/lib/types";
import type { PdfPageSize } from "@/lib/pdf/style-profile";
import {
  projectLanguagesForResume,
  resolveStructuredResumeContent,
  type LanguageProficiencyEntry,
} from "@/lib/structured-resume";
import {
  syncPaperToStructured,
  syncStructuredToPaper,
} from "@/lib/cv-workspace";
import { buildResumePdfDownloadUrl } from "@/lib/resume-profiles-client";
import { StructuredResumeForm } from "./StructuredResumeForm";
import { PaperResumeCanvas } from "./PaperResumeCanvas";
import { PdfExportBar } from "./PdfExportBar";
import { BilingualCombobox } from "@/components/forms";
import { TARGET_ROLE_OPTIONS } from "@/lib/structured-inputs";

export interface CvSplitEditorProps {
  profile: CloudResumeProfile;
  isPrimary: boolean;
  isSaving: boolean;
  isMutating: boolean;
  isSyncingProfile: boolean;
  diffEntries?: CvDiffEntry[];
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  onBack: () => void;
  onTitleChange: (name: string) => void;
  onTargetRoleChange: (targetRole: string) => void;
  onDocumentChange: (update: {
    structuredContent: StructuredResumeContent;
    content: string;
  }) => void;
  onSetPrimary: (id: string) => void;
  onSyncToProfile: (id: string) => void;
  onOpenTailor?: () => void;
  tailorLabel?: string;
}

export function CvSplitEditor({
  profile,
  isPrimary,
  isSaving,
  isMutating,
  isSyncingProfile,
  diffEntries = [],
  candidateLanguages,
  onBack,
  onTitleChange,
  onTargetRoleChange,
  onDocumentChange,
  onSetPrimary,
  onSyncToProfile,
  onOpenTailor,
  tailorLabel,
}: CvSplitEditorProps) {
  const defaultPageSize: PdfPageSize =
    profile.styleProfile?.pageSize === "a4" ? "a4" : "letter";
  const [pageSize, setPageSize] = useState<PdfPageSize>(defaultPageSize);

  const structuredContent = useMemo(
    () =>
      resolveStructuredResumeContent({
        content: profile.content,
        structuredContent: profile.structuredContent,
        parsedSkills: profile.parsedSkills,
      }),
    [profile.content, profile.structuredContent, profile.parsedSkills]
  );

  const projectedLanguages = useMemo(
    () =>
      candidateLanguages && candidateLanguages.length > 0
        ? projectLanguagesForResume(candidateLanguages)
        : projectLanguagesForResume(structuredContent.languages ?? []),
    [candidateLanguages, structuredContent.languages]
  );

  const handleStructuredChange = (nextStructured: StructuredResumeContent) => {
    const nextMarkdown = syncStructuredToPaper(nextStructured);
    onDocumentChange({
      structuredContent: nextStructured,
      content: nextMarkdown,
    });
  };

  const handlePaperChange = (nextMarkdown: string) => {
    const nextStructured = syncPaperToStructured(nextMarkdown, structuredContent);
    onDocumentChange({
      structuredContent: nextStructured,
      content: nextMarkdown,
    });
  };

  const handleDownloadPdfFromBar = (options: {
    templateFormat: "name-company-role" | "name-role" | "name-resume" | "custom";
    candidateName: string;
    fileName: string;
    resolvedFileName: string;
  }) => {
    const url = buildResumePdfDownloadUrl(profile.id, {
      templateFormat: options.templateFormat,
      candidateName: options.candidateName,
      jobTitle: profile.targetRole,
      fileName: options.fileName,
      ...(pageSize !== defaultPageSize ? { pageSize } : {}),
    });
    const link = document.createElement("a");
    link.href = url;
    link.download = options.resolvedFileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleDownloadDocxFromBar = (options: {
    templateFormat: "name-company-role" | "name-role" | "name-resume" | "custom";
    candidateName: string;
    fileName: string;
    resolvedFileName: string;
  }) => {
    const url = buildResumePdfDownloadUrl(profile.id, {
      templateFormat: options.templateFormat,
      candidateName: options.candidateName,
      jobTitle: profile.targetRole,
      fileName: options.fileName,
      format: "docx",
      ...(pageSize !== defaultPageSize ? { pageSize } : {}),
    });
    const link = document.createElement("a");
    link.href = url;
    link.download = options.resolvedFileName.replace(/\.pdf$/i, ".docx");
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handlePreviewHtmlCloneFromBar = (options: {
    templateFormat: "name-company-role" | "name-role" | "name-resume" | "custom";
    candidateName: string;
    fileName: string;
    resolvedFileName: string;
  }) => {
    const url = buildResumePdfDownloadUrl(profile.id, {
      templateFormat: options.templateFormat,
      candidateName: options.candidateName,
      jobTitle: profile.targetRole,
      fileName: options.fileName,
      format: "html",
      editable: true,
      ...(pageSize !== defaultPageSize ? { pageSize } : {}),
    });
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const formattedUpdatedAt = new Date(profile.updatedAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="space-y-5">
      {/* Top Sticky-Friendly Workspace Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white px-5 py-3.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-raised/60 px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-ink/25 hover:bg-surface-raised"
          >
            <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
              <path
                d="M10 3.5 5.5 8l4.5 4.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Back to CV
          </button>

          <span className="h-4 w-px bg-line" aria-hidden="true" />

          {isPrimary ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
              Primary (Active Resume)
            </span>
          ) : (
            <button
              type="button"
              disabled={isMutating}
              onClick={() => onSetPrimary(profile.id)}
              className="rounded-full border border-emerald-300 bg-emerald-50/70 px-3 py-1 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-50"
            >
              Use as primary
            </button>
          )}

          <span className="text-xs text-slate">
            {isSaving ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
                Saving to cloud…
              </span>
            ) : (
              <span>Saved · {formattedUpdatedAt}</span>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenTailor && (
            <button
              type="button"
              onClick={onOpenTailor}
              className="rounded-full border border-sky-deep/30 bg-sky-soft/70 px-3.5 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
            >
              {tailorLabel || "Tailor for Job"}
            </button>
          )}

          <button
            type="button"
            disabled={isMutating || isSyncingProfile}
            onClick={() => onSyncToProfile(profile.id)}
            className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/40 disabled:opacity-50"
          >
            {isSyncingProfile ? "Updating profile…" : "Update to profile"}
          </button>
        </div>
      </div>

      {/* Split-Screen Editor & Live Paper Preview */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,0.88fr)_minmax(0,1.12fr)]">
        {/* Left Pane: Structured Section Cards */}
        <div className="no-print space-y-4">
          <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Resume Details</h2>
              <span className="text-[11px] font-medium text-slate">
                Live synced with paper preview
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="cv-editor-title"
                  className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate"
                >
                  CV Name
                </label>
                <input
                  id="cv-editor-title"
                  type="text"
                  value={profile.name}
                  onChange={(e) => onTitleChange(e.target.value)}
                  placeholder="e.g. Senior Data Analyst — CDMX"
                  className="w-full rounded-xl border border-ink/15 bg-white px-3 py-2 text-xs font-semibold text-ink focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
                />
              </div>
              <div>
                <BilingualCombobox
                  id="cv-editor-role"
                  label="Target Role"
                  compact
                  value={profile.targetRole}
                  onChange={onTargetRoleChange}
                  options={TARGET_ROLE_OPTIONS}
                  placeholder="e.g. Senior Data Analyst"
                />
              </div>
            </div>
          </div>

          <StructuredResumeForm
            value={structuredContent}
            onChange={handleStructuredChange}
            candidateLanguages={candidateLanguages}
          />
        </div>

        {/* Right Pane: Viewport-Bounded Sticky Container with Independent Vertical Scroller */}
        <div className="flex flex-col gap-3 xl:sticky xl:top-6 xl:max-h-[calc(100vh-3rem)]">
          <div
            data-testid="cv-details-header"
            className="no-print shrink-0 space-y-2.5 rounded-2xl border border-line bg-white p-4 shadow-sm"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold text-ink">{profile.name}</h2>
                <p className="text-xs text-slate">
                  Click any line on the page below to edit directly, or edit structured sections on the left.
                </p>
              </div>
              <div
                role="radiogroup"
                aria-label="Paper size"
                className="inline-flex shrink-0 items-center rounded-lg border border-line bg-surface-raised/60 p-0.5 text-[11px]"
              >
                {(
                  [
                    { value: "letter", label: "Letter (8.5×11)" },
                    { value: "a4", label: "A4" },
                  ] as const
                ).map((option) => {
                  const selected = pageSize === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setPageSize(option.value)}
                      className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                        selected
                          ? "bg-white text-sky-deep shadow-2xs"
                          : "text-slate hover:text-ink"
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <PdfExportBar
              profile={{ ...profile, structuredContent }}
              jobTitle={profile.targetRole}
              pageSize={pageSize}
              candidateLanguages={candidateLanguages}
              onDownloadPdf={handleDownloadPdfFromBar}
              onDownloadDocx={handleDownloadDocxFromBar}
              onPreviewHtmlClone={handlePreviewHtmlCloneFromBar}
              compact
            />
          </div>

          <div
            data-testid="cv-preview-scroll-container"
            className="print-only-container min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface-raised/60 p-4 sm:p-6"
          >
            <PaperResumeCanvas
              content={profile.content}
              diffEntries={diffEntries}
              projectedLanguages={projectedLanguages}
              pageSize={pageSize}
              styleProfile={profile.styleProfile}
              onChange={handlePaperChange}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
