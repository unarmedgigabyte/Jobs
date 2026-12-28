"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CloudResumeProfile, CvDiffEntry, StructuredResumeContent } from "@/lib/types";
import {
  projectLanguagesForResume,
  resolveStructuredResumeContent,
  type LanguageProficiencyEntry,
} from "@/lib/structured-resume";
import { syncStructuredToPaper } from "@/lib/cv-workspace";
import {
  popCvUndoEntry,
  pushCvUndoEntry,
  type CvItemRemovalEvent,
  type CvUndoEntry,
} from "@/lib/cv-editor-state";
import { buildResumePdfDownloadUrl } from "@/lib/resume-profiles-client";
import { StructuredResumeForm } from "./StructuredResumeForm";
import { PaperResumeCanvas } from "./PaperResumeCanvas";
import { PdfExportBar } from "./PdfExportBar";
import { CvUndoToast } from "./CvUndoToast";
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
  const structuredContent = useMemo(
    () =>
      resolveStructuredResumeContent(
        {
          content: profile.content,
          structuredContent: profile.structuredContent,
          parsedSkills: profile.parsedSkills,
        },
        { preserveDrafts: true }
      ),
    [profile.content, profile.structuredContent, profile.parsedSkills]
  );

  const projectedLanguages = useMemo(
    () =>
      candidateLanguages && candidateLanguages.length > 0
        ? projectLanguagesForResume(candidateLanguages)
        : projectLanguagesForResume(structuredContent.languages ?? []),
    [candidateLanguages, structuredContent.languages]
  );

  const [undoStack, setUndoStack] = useState<CvUndoEntry[]>([]);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearUndoTimer = useCallback(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    setUndoStack([]);
    clearUndoTimer();
  }, [profile.id, clearUndoTimer]);

  useEffect(() => clearUndoTimer, [clearUndoTimer]);

  const handleStructuredChange = useCallback(
    (nextStructured: StructuredResumeContent) => {
      const nextMarkdown = syncStructuredToPaper(nextStructured);
      onDocumentChange({
        structuredContent: nextStructured,
        content: nextMarkdown,
      });
    },
    [onDocumentChange]
  );

  const handleItemRemoved = useCallback(
    (event: CvItemRemovalEvent) => {
      setUndoStack((prev) => pushCvUndoEntry(prev, event));
      clearUndoTimer();
      undoTimerRef.current = setTimeout(() => {
        setUndoStack([]);
        undoTimerRef.current = null;
      }, 8000);
    },
    [clearUndoTimer]
  );

  const handleUndo = useCallback(() => {
    clearUndoTimer();
    const { entry, nextStack } = popCvUndoEntry(undoStack);
    if (!entry) return;
    setUndoStack(nextStack);
    handleStructuredChange(entry.previousStructured);
  }, [clearUndoTimer, undoStack, handleStructuredChange]);

  const handleDismissUndo = useCallback(() => {
    clearUndoTimer();
    setUndoStack([]);
  }, [clearUndoTimer]);

  const activeUndoEntry = undoStack.length > 0 ? undoStack[undoStack.length - 1] : null;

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
    });
    const link = document.createElement("a");
    link.href = url;
    link.download = options.resolvedFileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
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

      {/* Split-Screen Editor (~40% Left Form / ~60% Right US Letter WYSIWYG Preview) */}
      <div
        data-testid="cv-split-grid"
        className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
      >
        {/* Left Pane: Structured Section Cards */}
        <div className="no-print min-w-0 space-y-4">
          <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">Resume Details</h2>
              <span className="text-[11px] font-medium text-slate">
                Live synced with US Letter preview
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
            onItemRemoved={handleItemRemoved}
            candidateLanguages={candidateLanguages}
          />
        </div>

        {/* Right Pane: Thin 2-Line Export Card + Wide US Letter WYSIWYG Preview */}
        <div className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)]">
          <div data-testid="cv-details-header" className="no-print shrink-0">
            <PdfExportBar
              profile={{ ...profile, structuredContent }}
              jobTitle={profile.targetRole}
              candidateLanguages={candidateLanguages}
              onDownloadPdf={handleDownloadPdfFromBar}
              compact
            />
          </div>

          <div
            data-testid="cv-preview-scroll-container"
            className="print-only-container min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface-raised/60 p-3 sm:p-4"
          >
            <PaperResumeCanvas
              content={profile.content}
              structuredContent={structuredContent}
              diffEntries={diffEntries}
              projectedLanguages={projectedLanguages}
              styleProfile={profile.styleProfile}
              onStructuredChange={handleStructuredChange}
              onItemRemoved={handleItemRemoved}
            />
          </div>
        </div>
      </div>

      <CvUndoToast
        entry={activeUndoEntry}
        onUndo={handleUndo}
        onDismiss={handleDismissUndo}
      />
    </div>
  );
}
