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
import {
  mergePdfStyleProfile,
  type PdfSpacingDensity,
  type PdfStyleProfile,
} from "@/lib/pdf/style-profile";
import { StructuredResumeForm } from "./StructuredResumeForm";
import { PaperResumeCanvas, type CvPreviewZoom } from "./PaperResumeCanvas";
import { PdfExportBar } from "./PdfExportBar";
import { CvUndoToast } from "./CvUndoToast";
import { BilingualCombobox } from "@/components/forms";
import { TARGET_ROLE_OPTIONS } from "@/lib/structured-inputs";

export type CvEditorViewMode = "split" | "pdf" | "cards";

export interface CvSplitEditorProps {
  profile: CloudResumeProfile;
  isPrimary: boolean;
  isSaving: boolean;
  isMutating: boolean;
  isSyncingProfile: boolean;
  diffEntries?: CvDiffEntry[];
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  initialViewMode?: CvEditorViewMode;
  initialZoom?: CvPreviewZoom;
  onBack: () => void;
  onTitleChange: (name: string) => void;
  onTargetRoleChange: (targetRole: string) => void;
  onDocumentChange: (update: {
    structuredContent: StructuredResumeContent;
    content: string;
  }) => void;
  onStyleProfileChange?: (nextStyle: PdfStyleProfile) => void;
  onSetPrimary: (id: string) => void;
  onSyncToProfile: (id: string) => void;
  onOpenTailor?: () => void;
  tailorLabel?: string;
}

const VIEW_MODE_OPTIONS: ReadonlyArray<{ value: CvEditorViewMode; label: string }> = [
  { value: "split", label: "Split" },
  { value: "pdf", label: "PDF Only" },
  { value: "cards", label: "Cards Only" },
];

const ZOOM_OPTIONS: ReadonlyArray<{ value: CvPreviewZoom; label: string }> = [
  { value: "fit", label: "Fit" },
  { value: "100", label: "100%" },
  { value: "125", label: "125%" },
];

const SPACING_OPTIONS: ReadonlyArray<{ value: PdfSpacingDensity; label: string }> = [
  { value: "compact", label: "Compact" },
  { value: "normal", label: "Normal" },
  { value: "relaxed", label: "Relaxed" },
];

export function CvSplitEditor({
  profile,
  isPrimary,
  isSaving,
  isMutating,
  isSyncingProfile,
  diffEntries = [],
  candidateLanguages,
  initialViewMode = "split",
  initialZoom = "fit",
  onBack,
  onTitleChange,
  onTargetRoleChange,
  onDocumentChange,
  onStyleProfileChange,
  onSetPrimary,
  onSyncToProfile,
  onOpenTailor,
  tailorLabel,
}: CvSplitEditorProps) {
  const [editorViewMode, setEditorViewMode] = useState<CvEditorViewMode>(initialViewMode);
  const [zoom, setZoom] = useState<CvPreviewZoom>(initialZoom);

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

  const effectiveStyle = useMemo(
    () => mergePdfStyleProfile(profile.styleProfile),
    [profile.styleProfile]
  );
  const sectionLinesOn = effectiveStyle.headingStyle !== "clean-bold";
  const activeSpacingDensity: PdfSpacingDensity =
    effectiveStyle.spacingDensity ?? "normal";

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

  const handleToggleSectionLines = useCallback(
    (enabled: boolean) => {
      const nextStyle = mergePdfStyleProfile(effectiveStyle, {
        headingStyle: enabled ? "uppercase-rule" : "clean-bold",
      });
      onStyleProfileChange?.(nextStyle);
    },
    [effectiveStyle, onStyleProfileChange]
  );

  const handleSpacingDensityChange = useCallback(
    (spacingDensity: PdfSpacingDensity) => {
      const nextStyle = mergePdfStyleProfile(effectiveStyle, {
        spacingDensity,
      });
      onStyleProfileChange?.(nextStyle);
    },
    [effectiveStyle, onStyleProfileChange]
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
      headingStyle: effectiveStyle.headingStyle,
      spacingDensity: activeSpacingDensity,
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

  const resumeDetailsCard = (
    <div
      data-testid="cv-details-header"
      className="no-print shrink-0 space-y-2.5 rounded-2xl border border-line bg-white px-4 py-3 shadow-sm"
    >
      {/* Row 1: Resume Details heading + compact Section lines & Spacing toggles */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-ink">
          Resume Details
        </h2>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate">Section lines</span>
            <div
              role="group"
              aria-label="Section lines"
              data-testid="cv-style-section-lines"
              className="inline-flex rounded-lg border border-line bg-surface-raised/60 p-0.5"
            >
              <button
                type="button"
                data-testid="cv-style-section-lines-on"
                aria-pressed={sectionLinesOn}
                onClick={() => handleToggleSectionLines(true)}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  sectionLinesOn
                    ? "bg-white text-sky-deep shadow-2xs"
                    : "text-slate hover:text-ink"
                }`}
              >
                On
              </button>
              <button
                type="button"
                data-testid="cv-style-section-lines-off"
                aria-pressed={!sectionLinesOn}
                onClick={() => handleToggleSectionLines(false)}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  !sectionLinesOn
                    ? "bg-white text-sky-deep shadow-2xs"
                    : "text-slate hover:text-ink"
                }`}
              >
                Off
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate">Spacing</span>
            <div
              role="group"
              aria-label="Spacing"
              data-testid="cv-style-spacing"
              className="inline-flex rounded-lg border border-line bg-surface-raised/60 p-0.5"
            >
              {SPACING_OPTIONS.map((option) => {
                const isActive = activeSpacingDensity === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={`cv-style-spacing-${option.value}`}
                    aria-pressed={isActive}
                    onClick={() => handleSpacingDensityChange(option.value)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      isActive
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
        </div>
      </div>

      {/* Row 2: CV Name + Target Role */}
      <div className="grid gap-2.5 sm:grid-cols-2">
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
            className="w-full rounded-xl border border-ink/15 bg-white px-3 py-1.5 text-xs font-semibold text-ink focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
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

      {/* Row 3: Consolidated Reusable Filename + 3 Presets + Download PDF */}
      <div className="border-t border-line/70 pt-2.5">
        <PdfExportBar
          profile={{ ...profile, structuredContent, styleProfile: effectiveStyle }}
          jobTitle={profile.targetRole}
          candidateLanguages={candidateLanguages}
          onDownloadPdf={handleDownloadPdfFromBar}
          compact
          embedded
        />
      </div>
    </div>
  );

  const showCards = editorViewMode !== "pdf";
  const showPreview = editorViewMode !== "cards";

  return (
    <div className="space-y-4">
      {/* Top Workspace Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-3 shadow-sm">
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
          {/* View Mode Switcher: Split | PDF Only | Cards Only */}
          <div
            role="group"
            aria-label="Editor view mode"
            data-testid="cv-view-mode-switcher"
            className="inline-flex rounded-full border border-line bg-surface-raised/60 p-0.5"
          >
            {VIEW_MODE_OPTIONS.map((option) => {
              const isActive = editorViewMode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  data-testid={`cv-view-mode-${option.value}`}
                  aria-pressed={isActive}
                  onClick={() => setEditorViewMode(option.value)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    isActive
                      ? "bg-white text-sky-deep shadow-2xs"
                      : "text-slate hover:text-ink"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {/* Preview Zoom Control: Fit | 100% | 125% */}
          {showPreview && (
            <div
              role="group"
              aria-label="Preview zoom"
              data-testid="cv-zoom-controls"
              className="inline-flex items-center rounded-full border border-line bg-surface-raised/60 p-0.5"
            >
              {ZOOM_OPTIONS.map((option) => {
                const isActive = zoom === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={`cv-zoom-${option.value}`}
                    aria-pressed={isActive}
                    onClick={() => setZoom(option.value)}
                    className={`rounded-full px-2 py-1 text-[11px] font-semibold transition-colors ${
                      isActive
                        ? "bg-white text-sky-deep shadow-2xs"
                        : "text-slate hover:text-ink"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          )}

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

      {/* Editor Content Area: Split (~35% Cards / ~65% PDF), PDF Only, or Cards Only */}
      <div
        data-testid="cv-split-grid"
        data-view-mode={editorViewMode}
        className={
          editorViewMode === "split"
            ? "grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,35fr)_minmax(0,65fr)]"
            : "grid grid-cols-1 items-start gap-4"
        }
      >
        {/* Cards Pane (Left in Split, Full-Width in Cards Only) */}
        {showCards && (
          <div data-testid="cv-cards-pane" className="no-print min-w-0 space-y-4">
            {editorViewMode === "cards" && resumeDetailsCard}
            <StructuredResumeForm
              value={structuredContent}
              onChange={handleStructuredChange}
              onItemRemoved={handleItemRemoved}
              candidateLanguages={candidateLanguages}
            />
          </div>
        )}

        {/* Preview Pane: Consolidated Resume Details Card directly above US Letter WYSIWYG Preview */}
        {showPreview && (
          <div
            className={`flex min-w-0 flex-col gap-3 ${
              editorViewMode === "split"
                ? "lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)]"
                : ""
            }`}
          >
            {resumeDetailsCard}

            <div
              data-testid="cv-preview-scroll-container"
              className="print-only-container min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain rounded-2xl border border-line bg-surface-raised/60 p-3 sm:p-4"
            >
              <PaperResumeCanvas
                content={profile.content}
                structuredContent={structuredContent}
                diffEntries={diffEntries}
                projectedLanguages={projectedLanguages}
                styleProfile={effectiveStyle}
                zoom={zoom}
                onStructuredChange={handleStructuredChange}
                onItemRemoved={handleItemRemoved}
              />
            </div>
          </div>
        )}
      </div>

      <CvUndoToast
        entry={activeUndoEntry}
        onUndo={handleUndo}
        onDismiss={handleDismissUndo}
      />
    </div>
  );
}
