"use client";

import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type {
  CvDiffEntry,
  JobPosting,
  ResumeProfile,
  StructuredResumeContent,
} from "@/lib/types";
import type {
  BulletVerificationWarning,
  TailoringHarnessUsage,
} from "@/lib/llm/tailoring-harness/types";
import {
  projectLanguagesForResume,
  type LanguageProficiencyEntry,
} from "@/lib/structured-resume";
import { buildCvPdfExport } from "@/lib/cv-workspace";
import { mergePdfStyleProfile, type PdfStyleProfile } from "@/lib/pdf/style-profile";
import {
  TAILORABLE_SECTION_META,
  type TailorableSectionKey,
  type TailoringChatMessage,
} from "@/lib/llm/tailoring-drawer-session";
import { MatchScoreDial } from "@/components/jobs/MatchScoreDial";
import { PaperResumeCanvas } from "./PaperResumeCanvas";
import { StructuredResumeForm } from "./StructuredResumeForm";
import {
  PdfExportBar,
  type PdfExportDownloadOptions,
} from "./PdfExportBar";

const QUICK_TWEAK_PROMPTS = [
  "Make experience bullets more concise and impact-driven",
  "Emphasize measurable business outcomes without inventing metrics",
  "Tighten the professional summary to 2 crisp sentences",
] as const;

/**
 * Computes human-readable before/after diff entries between the base Resume Profile
 * and the tailored Resume Profile so PDF Review & Apply can highlight and summarize
 * every rewritten summary, bullet, or newly added skill.
 */
export function computeTailoredDiffEntries(
  baseStructured: StructuredResumeContent | null | undefined,
  tailoredStructured: StructuredResumeContent | null | undefined
): CvDiffEntry[] {
  if (!baseStructured || !tailoredStructured) return [];

  const diffs: CvDiffEntry[] = [];
  const norm = (value: string) => value.trim().replace(/\s+/g, " ");

  const baseSummary = norm(baseStructured.summary || "");
  const nextSummary = norm(tailoredStructured.summary || "");
  if (nextSummary && nextSummary !== baseSummary) {
    diffs.push({
      id: "diff-summary",
      section: "Summary",
      original: baseSummary,
      rewritten: nextSummary,
      reason: "Tailored professional summary",
    });
  }

  const baseSkillKeys = new Set(baseStructured.skills.map((s) => s.trim().toLowerCase()));
  const addedSkills = tailoredStructured.skills.filter(
    (s) => s.trim() && !baseSkillKeys.has(s.trim().toLowerCase())
  );
  if (addedSkills.length > 0) {
    diffs.push({
      id: "diff-skills",
      section: "Skills",
      original: baseStructured.skills.join(", "),
      rewritten: tailoredStructured.skills.join(", "),
      reason: `Added: ${addedSkills.join(", ")}`,
    });
  }

  for (let i = 0; i < tailoredStructured.experience.length; i += 1) {
    const nextExp = tailoredStructured.experience[i];
    const baseExp =
      baseStructured.experience.find((e) => e.id && nextExp.id && e.id === nextExp.id) ??
      baseStructured.experience[i];
    const baseBullets = baseExp?.bullets ?? [];
    for (let b = 0; b < nextExp.bullets.length; b += 1) {
      const nextBullet = norm(nextExp.bullets[b] || "");
      const origBullet = norm(baseBullets[b] || "");
      if (nextBullet && nextBullet !== origBullet) {
        diffs.push({
          id: `diff-exp-${i}-${b}`,
          section: nextExp.company
            ? `${nextExp.title || "Experience"} · ${nextExp.company}`
            : nextExp.title || "Work Experience",
          original: origBullet,
          rewritten: nextBullet,
          reason: origBullet ? "Rewritten bullet" : "Added bullet",
        });
      }
    }
  }

  for (let i = 0; i < tailoredStructured.projects.length; i += 1) {
    const nextProj = tailoredStructured.projects[i];
    const baseProj =
      baseStructured.projects.find((p) => p.id && nextProj.id && p.id === nextProj.id) ??
      baseStructured.projects[i];
    const baseBullets = baseProj?.bullets ?? [];
    for (let b = 0; b < nextProj.bullets.length; b += 1) {
      const nextBullet = norm(nextProj.bullets[b] || "");
      const origBullet = norm(baseBullets[b] || "");
      if (nextBullet && nextBullet !== origBullet) {
        diffs.push({
          id: `diff-proj-${i}-${b}`,
          section: nextProj.name ? `Project · ${nextProj.name}` : "Projects",
          original: origBullet,
          rewritten: nextBullet,
          reason: origBullet ? "Rewritten project bullet" : "Added project bullet",
        });
      }
    }
  }

  return diffs;
}

const ReviewCvTitleInput = memo(function ReviewCvTitleInput({
  initialValue,
  onValueChange,
}: {
  initialValue: string;
  onValueChange: (val: string) => void;
}) {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);

  return (
    <div className="min-w-[180px] flex-1">
      <label
        htmlFor="pdf-review-cv-title"
        className="block text-[10px] font-semibold uppercase tracking-wider text-slate"
      >
        CV Name
      </label>
      <input
        id="pdf-review-cv-title"
        aria-label="Editable CV name"
        type="text"
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          setValue(next);
          onValueChange(next);
        }}
        placeholder="Tailored Resume Name"
        className="mt-0.5 w-full rounded-lg border border-transparent bg-surface-raised/40 px-2.5 py-1 text-sm font-bold text-ink transition-colors hover:border-line focus:border-sky-deep focus:bg-white focus:outline-none"
      />
    </div>
  );
});

const ReviewTweakChatComposer = memo(function ReviewTweakChatComposer({
  resetKey,
  disabled,
  errorMessage,
  onSend,
}: {
  resetKey: string;
  disabled: boolean;
  errorMessage?: string | null;
  onSend: (instruction: string) => void;
}) {
  const [draft, setDraft] = useState("");

  useEffect(() => {
    setDraft("");
  }, [resetKey]);

  const submitDraft = () => {
    const trimmed = draft.trim();
    if (!trimmed || disabled) return;
    setDraft("");
    onSend(trimmed);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitDraft();
    }
  };

  return (
    <div className="shrink-0 space-y-2 border-t border-line bg-white p-4">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800"
        >
          {errorMessage}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {QUICK_TWEAK_PROMPTS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={disabled}
            onClick={() => onSend(chip)}
            className="rounded-full border border-line bg-surface-raised/60 px-2.5 py-1 text-[11px] font-medium text-slate transition-colors hover:border-sky-deep/35 hover:bg-sky-soft/40 hover:text-sky-deep disabled:opacity-50"
          >
            {chip}
          </button>
        ))}
      </div>

      <div className="flex items-end gap-2">
        <textarea
          rows={2}
          aria-label="AI Tweak Chat instruction"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          placeholder="Ask AI to refine bullets, tighten summary, or reorder skills…"
          className="min-h-[44px] flex-1 resize-none rounded-xl border border-line bg-surface-raised/40 px-3 py-2 text-xs text-ink placeholder:text-slate/70 focus:border-sky-deep focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-soft disabled:opacity-50"
        />
        <button
          type="button"
          disabled={disabled || !draft.trim()}
          onClick={submitDraft}
          className="shrink-0 rounded-xl bg-sky-deep px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
        >
          Send
        </button>
      </div>
    </div>
  );
});

export interface PdfReviewScoreSummary {
  beforeScore: number;
  afterScore: number;
  scoreDelta: number;
  beforeKeywordCoveragePct?: number;
  afterKeywordCoveragePct?: number;
  beforeWritingScore?: number | null;
  afterWritingScore?: number | null;
  newlyCoveredKeywords?: string[];
  remainingMissingKeywords?: string[];
  harnessUsage?: TailoringHarnessUsage | null;
  verificationWarnings?: BulletVerificationWarning[];
  lockedFieldWarnings?: string[];
}

export interface PdfReviewAndApplyViewProps {
  profile: ResumeProfile;
  job?: Partial<JobPosting> | null;
  tailoredStructured: StructuredResumeContent;
  tailoredMarkdown: string;
  diffEntries?: CvDiffEntry[];
  styleProfile?: Partial<PdfStyleProfile> | null;
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  isPrimary: boolean;
  isSaving?: boolean;
  isMakingPrimary?: boolean;
  isUpdatingProfile?: boolean;
  statusMessage?: string | null;
  errorMessage?: string | null;
  scoreSummary?: PdfReviewScoreSummary | null;
  /** AI Tweak Chat is rendered ONLY when an AI Connection is configured AND `onSendTweak` is wired. */
  isAiConnected: boolean;
  chatMessages?: TailoringChatMessage[];
  selectedSections?: TailorableSectionKey[];
  isTweaking?: boolean;
  tweakingStageLabel?: string;
  sessionResetKey?: string;
  onePageTarget?: boolean;
  showBackButton?: boolean;
  onBack?: () => void;
  onCvTitleChange?: (nextTitle: string) => void;
  onStructuredChange: (nextStructured: StructuredResumeContent) => void;
  onMakePrimary: () => void;
  onUpdateToProfile: () => void;
  onDownloadPdf?: (options: PdfExportDownloadOptions) => void;
  onToggleSection?: (section: TailorableSectionKey) => void;
  onSendTweak?: (instruction: string) => void;
  /** Optional inline slot-override picker (shown when saving an unsaved BYOK draft at 5/5 slots). */
  slotPickerSlot?: React.ReactNode;
}

export function PdfReviewAndApplyView({
  profile,
  job = null,
  tailoredStructured,
  tailoredMarkdown,
  diffEntries = [],
  styleProfile,
  candidateLanguages,
  isPrimary,
  isSaving = false,
  isMakingPrimary = false,
  isUpdatingProfile = false,
  statusMessage = null,
  errorMessage = null,
  scoreSummary = null,
  isAiConnected,
  chatMessages = [],
  selectedSections = [],
  isTweaking = false,
  tweakingStageLabel = "Updating resume…",
  sessionResetKey = "review",
  onePageTarget = true,
  showBackButton = false,
  onBack,
  onCvTitleChange,
  onStructuredChange,
  onMakePrimary,
  onUpdateToProfile,
  onDownloadPdf,
  onToggleSection,
  onSendTweak,
  slotPickerSlot,
}: PdfReviewAndApplyViewProps) {
  const [editorView, setEditorView] = useState<"paper" | "structured">("paper");
  const [showChangesHighlight, setShowChangesHighlight] = useState(true);
  const [showChangesList, setShowChangesList] = useState(true);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isAiConnected && chatMessages.length > 0) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [isAiConnected, chatMessages.length]);

  const effectiveStyle = useMemo(
    () => mergePdfStyleProfile(styleProfile ?? profile.styleProfile),
    [styleProfile, profile.styleProfile]
  );

  const projectedLanguages = useMemo(
    () =>
      candidateLanguages && candidateLanguages.length > 0
        ? projectLanguagesForResume(candidateLanguages)
        : projectLanguagesForResume(tailoredStructured.languages ?? []),
    [candidateLanguages, tailoredStructured.languages]
  );

  const exportProfile: ResumeProfile = useMemo(
    () => ({
      ...profile,
      content: tailoredMarkdown,
      structuredContent: tailoredStructured,
      parsedSkills: tailoredStructured.skills,
      styleProfile: effectiveStyle,
    }),
    [profile, tailoredMarkdown, tailoredStructured, effectiveStyle]
  );

  const handleDefaultDownloadPdf = (options: PdfExportDownloadOptions) => {
    if (onDownloadPdf) {
      onDownloadPdf(options);
      return;
    }
    const { doc, fileName } = buildCvPdfExport(exportProfile, {
      candidateName: options.candidateName,
      company: job?.company,
      jobTitle: job?.title || profile.targetRole,
      templateFormat: options.templateFormat,
      fileName: options.templateFormat === "custom" ? options.fileName : undefined,
      candidateLanguages,
      onePageTarget,
    });
    doc.save(fileName);
  };

  const applyUrl =
    typeof job?.url === "string" && /^https?:\/\//i.test(job.url.trim())
      ? job.url.trim()
      : null;

  const showAiTweakChat = Boolean(isAiConnected && onSendTweak);
  const hasLeftColumn = Boolean(scoreSummary || diffEntries.length > 0 || showAiTweakChat);

  return (
    <div
      data-testid="pdf-review-and-apply"
      className="flex min-h-0 flex-1 flex-col lg:flex-row"
    >
      {/* LEFT COLUMN: Match Score Delta + What Changed + AI Tweak Chat (ONLY when AI Connection configured) */}
      {hasLeftColumn && (
        <section
          aria-label="Changes summary and diagnostics"
          className="flex min-h-0 flex-col border-b border-line bg-white lg:w-[380px] lg:shrink-0 lg:border-b-0 lg:border-r xl:w-[410px]"
        >
          <div className="min-h-0 flex-1 overflow-y-auto">
            {scoreSummary && (
              <div className="space-y-3 border-b border-line p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate">
                    Match Score Improvement
                  </h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                      scoreSummary.scoreDelta > 0
                        ? "bg-emerald-100 text-emerald-800"
                        : scoreSummary.scoreDelta < 0
                          ? "bg-rose-100 text-rose-700"
                          : "bg-surface-raised text-slate"
                    }`}
                  >
                    {scoreSummary.scoreDelta > 0
                      ? `+${scoreSummary.scoreDelta}% boost`
                      : scoreSummary.scoreDelta < 0
                        ? `${scoreSummary.scoreDelta}%`
                        : "No change"}
                  </span>
                </div>

                <div className="flex items-center justify-around rounded-2xl border border-line bg-[#F8FBFE] px-4 py-3">
                  <MatchScoreDial
                    score={scoreSummary.beforeScore}
                    size="md"
                    hasResume={true}
                    label="Before"
                  />
                  <div className="flex flex-col items-center gap-0.5 text-slate">
                    <span className="text-lg font-bold text-emerald-600" aria-hidden="true">
                      →
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider">
                      Live
                    </span>
                  </div>
                  <MatchScoreDial
                    score={scoreSummary.afterScore}
                    size="md"
                    hasResume={true}
                    label="After"
                    delta={scoreSummary.scoreDelta}
                  />
                </div>

                {(scoreSummary.afterKeywordCoveragePct !== undefined ||
                  scoreSummary.afterWritingScore !== undefined) && (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-line bg-[#F8FBFE] px-3 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate">
                        JD Coverage
                      </span>
                      <span className="mt-0.5 block text-xs font-bold text-ink tabular-nums">
                        {scoreSummary.beforeKeywordCoveragePct ?? 0}% →{" "}
                        {scoreSummary.afterKeywordCoveragePct ?? 0}%
                      </span>
                    </div>
                    <div className="rounded-xl border border-line bg-[#F8FBFE] px-3 py-2">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate">
                        Writing Quality
                      </span>
                      <span className="mt-0.5 block text-xs font-bold text-ink tabular-nums">
                        {scoreSummary.beforeWritingScore ?? "—"} →{" "}
                        {scoreSummary.afterWritingScore ?? "—"}/100
                      </span>
                    </div>
                  </div>
                )}

                {scoreSummary.harnessUsage && (
                  <div
                    aria-label="Tailoring Harness usage readout"
                    className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-slate"
                  >
                    <span className="rounded-full bg-sky-soft/75 px-2 py-0.5 text-sky-deep">
                      {scoreSummary.harnessUsage.mode === "deep"
                        ? "Deep Tailor"
                        : "Quick Rewrite"}
                    </span>
                    <span className="rounded-full bg-surface-raised px-2 py-0.5 tabular-nums">
                      {scoreSummary.harnessUsage.turnsUsed}/
                      {scoreSummary.harnessUsage.maxTurns} turns
                    </span>
                    {scoreSummary.harnessUsage.repairTurnsUsed > 0 && (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
                        {scoreSummary.harnessUsage.repairTurnsUsed} auto-repair
                      </span>
                    )}
                    <span className="rounded-full bg-surface-raised px-2 py-0.5 tabular-nums">
                      {scoreSummary.harnessUsage.totalTokens.toLocaleString()} tokens
                    </span>
                    {scoreSummary.harnessUsage.cacheReadTokens > 0 && (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 tabular-nums">
                        {scoreSummary.harnessUsage.cacheReadTokens.toLocaleString()} cached
                      </span>
                    )}
                  </div>
                )}

                {((scoreSummary.verificationWarnings?.length ?? 0) > 0 ||
                  (scoreSummary.lockedFieldWarnings?.length ?? 0) > 0) && (
                  <div
                    role="status"
                    className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50/80 p-3 text-[11px] text-amber-950"
                  >
                    <p className="font-bold">
                      Verification Gate Notices (
                      {(scoreSummary.verificationWarnings?.length ?? 0) +
                        (scoreSummary.lockedFieldWarnings?.length ?? 0)}
                      )
                    </p>
                    <ul className="space-y-1">
                      {(scoreSummary.lockedFieldWarnings ?? []).slice(0, 3).map((msg, idx) => (
                        <li key={`lock-${idx}`} className="leading-snug">
                          • <span className="font-semibold">Locked field preserved:</span>{" "}
                          {msg}
                        </li>
                      ))}
                      {(scoreSummary.verificationWarnings ?? []).slice(0, 4).map((w, idx) => (
                        <li key={`warn-${idx}`} className="leading-snug">
                          •{" "}
                          <span className="font-mono text-[10px] font-semibold">
                            {w.path}
                          </span>
                          : {w.reasons[0]}
                          {w.reverted ? " (reverted to safe original)" : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {(scoreSummary.newlyCoveredKeywords?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-emerald-700">
                      Added:
                    </span>
                    {scoreSummary.newlyCoveredKeywords!.map((kw) => (
                      <span
                        key={kw}
                        className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800"
                      >
                        ✓ {kw}
                      </span>
                    ))}
                  </div>
                )}

                {scoreSummary.remainingMissingKeywords && (
                  <div className="space-y-1">
                    <span className="text-[11px] font-semibold text-slate">
                      Remaining missing keywords (
                      {scoreSummary.remainingMissingKeywords.length})
                    </span>
                    {scoreSummary.remainingMissingKeywords.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {scoreSummary.remainingMissingKeywords.map((kw) => (
                          <span
                            key={kw}
                            className="rounded-full border border-amber-200 bg-amber-50/70 px-2 py-0.5 text-[11px] font-medium text-amber-900"
                          >
                            {kw}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs font-medium text-emerald-700">
                        All extracted job keywords are covered!
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* What Changed Review Summary */}
            {diffEntries.length > 0 && (
              <div
                data-testid="pdf-review-changes"
                className="space-y-2.5 border-b border-line p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowChangesList((prev) => !prev)}
                    className="text-left text-xs font-bold uppercase tracking-wider text-ink hover:text-sky-deep"
                  >
                    What Changed ({diffEntries.length})
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate">
                    <input
                      type="checkbox"
                      checked={showChangesHighlight}
                      onChange={(e) => setShowChangesHighlight(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-line accent-sky-deep"
                    />
                    <span>Highlight on PDF</span>
                  </label>
                </div>

                {showChangesList && (
                  <ul className="space-y-2">
                    {diffEntries.slice(0, 8).map((entry, idx) => (
                      <li
                        key={`${entry.section}-${idx}`}
                        className="rounded-xl border border-emerald-200/70 bg-emerald-50/35 px-3 py-2 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-ink">{entry.section}</span>
                          {entry.reason && (
                            <span className="text-[10px] font-medium text-emerald-700">
                              {entry.reason}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 line-clamp-3 leading-snug text-ink/90">
                          {entry.rewritten}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* AI Tweak Chat — ONLY mounted when an AI Connection is configured */}
            {showAiTweakChat && onSendTweak && (
              <div className="flex min-h-[280px] flex-col">
                {onToggleSection && (
                  <div className="border-b border-line/70 px-5 py-3">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate">
                      AI-editable sections in chat
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {TAILORABLE_SECTION_META.map((sec) => {
                        const active = selectedSections.includes(sec.key);
                        return (
                          <button
                            key={sec.key}
                            type="button"
                            onClick={() => onToggleSection(sec.key)}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                              active
                                ? "border-sky-deep/35 bg-sky-soft text-sky-deep"
                                : "border-line bg-surface-raised/60 text-slate line-through opacity-70 hover:opacity-100"
                            }`}
                          >
                            {sec.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between border-b border-line/70 px-5 py-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                    AI Tweak Chat
                  </h3>
                  <span className="text-[11px] text-slate">
                    Updates preview &amp; score live
                  </span>
                </div>

                <div className="min-h-[140px] max-h-[320px] flex-1 space-y-3 overflow-y-auto px-4 py-4">
                  {chatMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        msg.role === "user" ? "items-end" : "items-start"
                      }`}
                    >
                      <div
                        className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                          msg.role === "user"
                            ? "rounded-br-sm bg-sky-deep text-white"
                            : "rounded-bl-sm border border-line bg-surface-raised/65 text-ink"
                        }`}
                      >
                        <p className="whitespace-pre-line">{msg.content}</p>
                        {msg.role === "assistant" &&
                          (msg.updatedSections?.length ||
                            typeof msg.scoreAfter === "number") && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-1.5 text-[10px] font-semibold text-slate">
                              {msg.updatedSections &&
                                msg.updatedSections.length > 0 && (
                                  <span className="rounded-full bg-white px-2 py-0.5 text-sky-deep">
                                    Updated: {msg.updatedSections.join(", ")}
                                  </span>
                                )}
                              {typeof msg.scoreAfter === "number" && (
                                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800">
                                  Score: {msg.scoreAfter}%
                                </span>
                              )}
                            </div>
                          )}
                      </div>
                    </div>
                  ))}

                  {isTweaking && (
                    <div
                      role="status"
                      className="flex items-center gap-2 rounded-2xl border border-line bg-surface-raised/65 px-3.5 py-2.5 text-xs text-slate"
                    >
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-sky-deep border-t-transparent" />
                      <span>{tweakingStageLabel}</span>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>

                <ReviewTweakChatComposer
                  resetKey={sessionResetKey}
                  disabled={isTweaking}
                  errorMessage={errorMessage}
                  onSend={onSendTweak}
                />
              </div>
            )}
          </div>
        </section>
      )}

      {/* RIGHT COLUMN: Actions + Consolidated PdfExportBar + Editable US Letter PDF */}
      <section
        aria-label="PDF Review and Apply"
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#F3F8FC]"
      >
        <div className="no-print shrink-0 space-y-3 border-b border-line bg-white px-5 py-3.5 sm:px-6">
          {/* Row 1: Title + View Toggle + Make Primary + Update to Profile + Primary Apply */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {showBackButton && onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-surface-raised/60 px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-ink/25 hover:bg-surface-raised"
                >
                  ← Back to CV
                </button>
              )}

              {onCvTitleChange ? (
                <ReviewCvTitleInput
                  initialValue={profile.name}
                  onValueChange={onCvTitleChange}
                />
              ) : (
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-sm font-bold text-ink">
                    {profile.name}
                  </p>
                  {job?.title && (
                    <p className="truncate text-xs text-slate">
                      {job.title}
                      {job.company ? ` · ${job.company}` : ""}
                    </p>
                  )}
                </div>
              )}

              {isSaving && (
                <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-amber-700">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
                  Saving…
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Paper / Structured Toggle */}
              <div
                role="tablist"
                aria-label="Resume edit mode"
                className="inline-flex rounded-full border border-line bg-surface-raised/60 p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorView === "paper"}
                  onClick={() => setEditorView("paper")}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                    editorView === "paper"
                      ? "bg-white text-sky-deep shadow-2xs"
                      : "text-slate hover:text-ink"
                  }`}
                >
                  Paper Preview
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editorView === "structured"}
                  onClick={() => setEditorView("structured")}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                    editorView === "structured"
                      ? "bg-white text-sky-deep shadow-2xs"
                      : "text-slate hover:text-ink"
                  }`}
                >
                  Structured Fields
                </button>
              </div>

              {/* Make Primary */}
              <button
                type="button"
                data-testid="pdf-review-make-primary"
                aria-pressed={isPrimary}
                disabled={isMakingPrimary}
                onClick={onMakePrimary}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  isPrimary
                    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                    : "border-line bg-white text-ink hover:border-emerald-300 hover:bg-emerald-50/70 hover:text-emerald-800"
                }`}
              >
                {isPrimary && (
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                    aria-hidden="true"
                  />
                )}
                <span>{isMakingPrimary ? "Setting Primary…" : "Make Primary"}</span>
              </button>

              {/* Update to Profile */}
              <button
                type="button"
                data-testid="pdf-review-update-profile"
                disabled={isUpdatingProfile}
                onClick={onUpdateToProfile}
                className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/40 disabled:opacity-50"
              >
                {isUpdatingProfile ? "Updating Profile…" : "Update to Profile"}
              </button>

              {/* Primary Apply CTA */}
              {applyUrl ? (
                <a
                  href={applyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="pdf-review-apply"
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-5 py-1.5 text-xs font-semibold text-white shadow-sm shadow-emerald-600/20 transition-colors hover:bg-emerald-700"
                >
                  <span>Apply</span>
                  <span aria-hidden="true">↗</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  data-testid="pdf-review-apply"
                  title="Add a Job Posting link to open the employer site directly"
                  className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-full bg-emerald-600/45 px-5 py-1.5 text-xs font-semibold text-white"
                >
                  <span>Apply</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Exact Consolidated PdfExportBar from CV editor (#119) */}
          <div className="border-t border-line/70 pt-2.5">
            <PdfExportBar
              profile={exportProfile}
              company={job?.company}
              jobTitle={job?.title || profile.targetRole}
              candidateLanguages={candidateLanguages}
              onDownloadPdf={handleDefaultDownloadPdf}
              compact
              embedded
            />
          </div>

          {/* Optional 5-slot override picker slot (e.g. unsaved BYOK draft at 5/5 slots) */}
          {slotPickerSlot}

          {/* Error Banner (when AI Tweak Chat isn't showing it) */}
          {errorMessage && !showAiTweakChat && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800"
            >
              {errorMessage}
            </div>
          )}

          {/* Status Banner */}
          {statusMessage && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800"
            >
              <span>✓ {statusMessage}</span>
              {applyUrl && (
                <a
                  href={applyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline hover:text-emerald-950"
                >
                  Open employer site ↗
                </a>
              )}
            </div>
          )}
        </div>

        {/* Editable US Letter PDF Preview or Structured Form */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {editorView === "paper" ? (
            <div className="space-y-2.5">
              <p className="text-center text-xs text-slate">
                Click any text on the US Letter PDF to edit inline, or switch to Structured
                Fields.
              </p>
              <PaperResumeCanvas
                content={tailoredMarkdown}
                structuredContent={tailoredStructured}
                diffEntries={showChangesHighlight ? diffEntries : []}
                projectedLanguages={projectedLanguages}
                styleProfile={effectiveStyle}
                onStructuredChange={onStructuredChange}
              />
            </div>
          ) : (
            <div className="mx-auto max-w-2xl">
              <StructuredResumeForm
                value={tailoredStructured}
                onChange={onStructuredChange}
                candidateLanguages={candidateLanguages}
                compact={true}
              />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
