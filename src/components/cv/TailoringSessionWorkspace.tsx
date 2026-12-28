"use client";

import React, { useEffect, useMemo, useState } from "react";
import type {
  CloudResumeProfile,
  CvDiffEntry,
  JobPosting,
  ResumeProfile,
} from "@/lib/types";
import { evaluateUnifiedJobMatch } from "@/lib/scoring";
import {
  addCustomKeywordToSelection,
  applyDiffsToResumeContent,
  areAllMissingKeywordsSelected,
  mergeAndSaveProfile,
  runTailoringSession,
  toggleAllMissingKeywords,
  type TailoredBulletDiff,
  type TailoringAnalysisResult,
} from "@/lib/llm/tailoring-engine";
import {
  MAX_RESUME_PROFILES,
  ResumeProfileApiError,
  fetchResumeProfiles,
  setActiveCloudResumeProfile,
} from "@/lib/resume-profiles-client";
import { useByokStatus } from "@/lib/llm/byok-client";
import {
  TAILORING_PROGRESS_STAGES,
  formatLlmConnectionBadge,
  getProgressStageMessage,
} from "@/lib/llm/tailoring-drawer-session";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";
import { WebAiPromptModal } from "@/components/ai/WebAiPromptModal";
import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import { buildCvPdfExport, syncPaperToStructured } from "@/lib/cv-workspace";
import { KeywordChecklistGroups } from "./KeywordChecklistGroups";
import { PaperResumeCanvas } from "./PaperResumeCanvas";

export interface TailoringSessionWorkspaceProps {
  job: Partial<JobPosting>;
  profiles?: CloudResumeProfile[];
  activeProfile?: ResumeProfile | null;
  careerMemories?: CareerMemoryRecord[];
  initialProfileId?: string;
  initialDiffEntries?: CvDiffEntry[];
  onProfileSaved?: (updatedProfile: CloudResumeProfile) => void;
  onClose?: () => void;
  showCloseButton?: boolean;
}

export function TailoringSessionWorkspace({
  job,
  profiles: propProfiles,
  activeProfile: propActiveProfile,
  careerMemories = [],
  initialProfileId,
  initialDiffEntries = [],
  onProfileSaved,
  onClose,
  showCloseButton = false,
}: TailoringSessionWorkspaceProps) {
  const [profiles, setProfiles] = useState<CloudResumeProfile[]>(propProfiles ?? []);
  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    initialProfileId ?? propActiveProfile?.id ?? propProfiles?.[0]?.id ?? ""
  );
  const [selectedKeywords, setSelectedKeywords] = useState<string[]>([]);
  const [customKeywords, setCustomKeywords] = useState<string[]>([]);
  const [focusNotes, setFocusNotes] = useState("");
  const [analysis, setAnalysis] = useState<TailoringAnalysisResult | null>(null);
  const [canvasContentOverride, setCanvasContentOverride] = useState<string | null>(null);
  const [showPaperPreview, setShowPaperPreview] = useState(false);
  const [onePageTarget, setOnePageTarget] = useState(true);

  const [isTailoring, setIsTailoring] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isWebAiOpen, setIsWebAiOpen] = useState(false);

  // Per-bullet inline editing state
  const [editingDiffId, setEditingDiffId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  // Save target state
  const [saveAsNewProfile, setSaveAsNewProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");

  const { status: byokStatus, isConfigured: isByokConfigured } = useByokStatus();
  const llmBadge = useMemo(
    () => formatLlmConnectionBadge(byokStatus),
    [byokStatus]
  );
  const [progressStep, setProgressStep] = useState(0);

  useEffect(() => {
    if (!isTailoring) {
      setProgressStep(0);
      return;
    }
    setProgressStep(0);
    const timers = TAILORING_PROGRESS_STAGES.slice(1).map((stage, idx) =>
      setTimeout(() => setProgressStep(idx + 1), stage.delayMs)
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [isTailoring]);

  // Keep profiles synchronized with props or fetch from Supabase API
  useEffect(() => {
    if (propProfiles) {
      setProfiles(propProfiles);
      setSelectedProfileId((prev) => {
        if (prev && propProfiles.some((p) => p.id === prev)) return prev;
        return (
          initialProfileId ??
          propActiveProfile?.id ??
          propProfiles.find((p) => p.isActive)?.id ??
          propProfiles[0]?.id ??
          ""
        );
      });
      return;
    }

    let cancelled = false;
    fetchResumeProfiles()
      .then((payload) => {
        if (cancelled) return;
        setProfiles(payload.profiles);
        setSelectedProfileId((prev) => {
          if (prev && payload.profiles.some((p) => p.id === prev)) return prev;
          return (
            initialProfileId ??
            propActiveProfile?.id ??
            payload.activeProfileId ??
            payload.profiles[0]?.id ??
            ""
          );
        });
      })
      .catch(() => {
        // Handled cleanly if unauthenticated or unavailable
      });

    return () => {
      cancelled = true;
    };
  }, [propProfiles, propActiveProfile?.id, initialProfileId]);

  const currentProfile: ResumeProfile | null = useMemo(() => {
    if (profiles.length > 0) {
      return (
        profiles.find((p) => p.id === selectedProfileId) ??
        (propActiveProfile
          ? profiles.find((p) => p.id === propActiveProfile.id)
          : undefined) ??
        profiles[0]
      );
    }
    return propActiveProfile ?? null;
  }, [profiles, selectedProfileId, propActiveProfile]);

  const unifiedMatch = useMemo(() => {
    if (!currentProfile) return null;
    return evaluateUnifiedJobMatch(currentProfile, job);
  }, [currentProfile, job]);

  const checklist = useMemo(() => {
    if (!unifiedMatch) {
      return {
        allKeywords: [],
        presentKeywords: [],
        missingKeywords: [],
        requiredPresentKeywords: [],
        requiredMissingKeywords: [],
        preferredPresentKeywords: [],
        preferredMissingKeywords: [],
        coverageScore: 0,
      };
    }
    return unifiedMatch.checklist;
  }, [unifiedMatch]);

  const allMissingSelectableKeywords = useMemo(() => {
    if (customKeywords.length === 0) return checklist.missingKeywords;
    const seen = new Set(checklist.missingKeywords.map((kw) => kw.toLowerCase()));
    return [
      ...checklist.missingKeywords,
      ...customKeywords.filter((kw) => !seen.has(kw.toLowerCase())),
    ];
  }, [checklist.missingKeywords, customKeywords]);

  // Reset unchecked Keyword Checklist and previous session diffs when profile or job changes
  useEffect(() => {
    setSelectedKeywords([]);
    setCustomKeywords([]);
    setCanvasContentOverride(null);
    setSaveSuccess(null);
    setError(null);
    setEditingDiffId(null);

    if (initialDiffEntries.length > 0 && currentProfile) {
      setAnalysis({
        matchScore: unifiedMatch?.matchScore ?? checklist.coverageScore,
        presentKeywords: checklist.presentKeywords,
        missingKeywords: checklist.missingKeywords,
        selectedKeywords: [],
        strengths: [],
        bulletModifications: initialDiffEntries.map((d, idx) => ({
          id: d.id || `diff_${idx + 1}`,
          section: d.section || "Experience",
          original: d.original,
          rewritten: d.rewritten,
          reason: d.reason,
          accepted: false,
        })),
        jobTitle: job.title,
        company: job.company,
      });
    } else {
      setAnalysis(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProfile?.id, job.id, job.title, job.company]);

  const atProfileCap = profiles.length >= MAX_RESUME_PROFILES;

  const defaultNewProfileName = currentProfile
    ? `${currentProfile.name} (${job.company || job.title || "Tailored"})`
    : "Tailored Resume";

  const acceptedDiffs = useMemo(
    () => (analysis?.bulletModifications ?? []).filter((b) => b.accepted),
    [analysis]
  );

  const previewMarkdown = useMemo(() => {
    if (!currentProfile) return "";
    if (canvasContentOverride !== null) return canvasContentOverride;
    return applyDiffsToResumeContent(currentProfile.content, acceptedDiffs);
  }, [currentProfile, canvasContentOverride, acceptedDiffs]);

  const previewStructured = useMemo(() => {
    if (!currentProfile) return null;
    const baseStructured =
      (currentProfile as CloudResumeProfile).structuredContent ?? undefined;
    if (canvasContentOverride === null && acceptedDiffs.length === 0 && baseStructured) {
      return baseStructured;
    }
    return syncPaperToStructured(previewMarkdown, baseStructured);
  }, [currentProfile, canvasContentOverride, acceptedDiffs.length, previewMarkdown]);

  const handleProfileChange = async (profileId: string) => {
    setSelectedProfileId(profileId);
    try {
      const payload = await setActiveCloudResumeProfile(profileId);
      setProfiles(payload.profiles);
    } catch {
      // Switching view locally still works if activation fails transiently
    }
  };

  const handleToggleKeyword = (keyword: string) => {
    setSelectedKeywords((prev) =>
      prev.includes(keyword)
        ? prev.filter((k) => k !== keyword)
        : [...prev, keyword]
    );
  };

  const handleRunTailoring = async () => {
    if (!currentProfile) return;

    if (!isByokConfigured) {
      setIsSettingsOpen(true);
      return;
    }

    setIsTailoring(true);
    setError(null);
    setSaveSuccess(null);
    setCanvasContentOverride(null);

    try {
      const result = await runTailoringSession({
        profile: currentProfile,
        job,
        selectedKeywords,
        additionalNotes: focusNotes.trim() || undefined,
        onePageTarget,
      });

      const diffsWithDefaultAccept = result.bulletModifications.map((b) => ({
        ...b,
        accepted: true,
      }));

      setAnalysis({
        ...result,
        bulletModifications: diffsWithDefaultAccept,
      });

      if (diffsWithDefaultAccept.length === 0) {
        setError(
          "The model returned no structured bullet edits. Try adding a brief focus note or re-running Tailoring."
        );
      }
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to run AI Tailoring Session."
      );
    } finally {
      setIsTailoring(false);
    }
  };

  const handleToggleAccept = (diffId: string) => {
    if (!analysis) return;
    setCanvasContentOverride(null);
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) =>
        b.id === diffId ? { ...b, accepted: !b.accepted } : b
      ),
    });
  };

  const handleAcceptAll = () => {
    if (!analysis) return;
    setCanvasContentOverride(null);
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) => ({
        ...b,
        accepted: true,
      })),
    });
  };

  const handleRejectAll = () => {
    if (!analysis) return;
    setCanvasContentOverride(null);
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) => ({
        ...b,
        accepted: false,
      })),
    });
  };

  const handleStartEdit = (diff: TailoredBulletDiff) => {
    setEditingDiffId(diff.id);
    setEditText(diff.rewritten);
  };

  const handleSaveEdit = (diffId: string) => {
    if (!analysis) return;
    const trimmed = editText.trim();
    if (!trimmed) return;
    setCanvasContentOverride(null);
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) =>
        b.id === diffId
          ? { ...b, rewritten: trimmed, edited: true, accepted: true }
          : b
      ),
    });
    setEditingDiffId(null);
    setEditText("");
  };

  const handleSaveToResumeProfile = async () => {
    if (!currentProfile) return;
    if (acceptedDiffs.length === 0 && canvasContentOverride === null) return;

    if (saveAsNewProfile && atProfileCap) {
      setError(
        `You already have ${MAX_RESUME_PROFILES}/${MAX_RESUME_PROFILES} Resume Profiles. Uncheck "Save as new Resume Profile" to update the current Resume Profile, or delete an existing profile first.`
      );
      return;
    }

    setIsSaving(true);
    setError(null);
    setSaveSuccess(null);

    try {
      const saved = await mergeAndSaveProfile({
        originalProfile: currentProfile,
        acceptedDiffs,
        overrideContent: canvasContentOverride ?? undefined,
        jobTitle: job.title,
        company: job.company,
        asNewProfile: saveAsNewProfile,
        customName: saveAsNewProfile
          ? newProfileName.trim() || defaultNewProfileName
          : undefined,
      });

      const refreshed = await fetchResumeProfiles().catch(() => null);
      if (refreshed) {
        setProfiles(refreshed.profiles);
      }
      setSelectedProfileId(saved.id);
      setCanvasContentOverride(null);
      setSaveSuccess(
        saveAsNewProfile
          ? `Saved new Resume Profile "${saved.name}" (${acceptedDiffs.length} tailored bullets).`
          : `Updated Resume Profile "${saved.name}" (${acceptedDiffs.length} tailored bullets).`
      );
      onProfileSaved?.(saved);
    } catch (err: unknown) {
      if (err instanceof ResumeProfileApiError && err.status === 409) {
        setError(err.message);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to save tailored Resume Profile."
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadPdf = () => {
    if (!currentProfile) return;
    const cloudProfile = currentProfile as CloudResumeProfile;
    const { doc, fileName } = buildCvPdfExport(
      {
        name: currentProfile.name,
        targetRole: job.title || currentProfile.targetRole,
        content: previewMarkdown,
        structuredContent: cloudProfile.structuredContent,
        parsedSkills: currentProfile.parsedSkills,
        styleProfile: cloudProfile.styleProfile ?? undefined,
      },
      {
        candidateName:
          cloudProfile.structuredContent?.contact.fullName.trim() ||
          currentProfile.name,
        company: job.company,
        jobTitle: job.title || currentProfile.targetRole,
        templateFormat: job.company ? "name-company-role" : "name-role",
        onePageTarget,
      }
    );
    doc.save(fileName);
  };

  if (!currentProfile) {
    return (
      <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate shadow-md shadow-ink/5">
        Create or upload a Resume Profile first to start a Tailoring Session for this Job Posting.
      </div>
    );
  }

  const totalDiffs = analysis?.bulletModifications.length ?? 0;
  const acceptedCount = acceptedDiffs.length;
  const canSave = acceptedCount > 0 || canvasContentOverride !== null;

  return (
    <>
      <div className="rounded-2xl bg-white shadow-md shadow-ink/5 flex flex-col">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-5 md:px-8">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-soft text-sky-deep font-semibold">
              ✨
            </span>
            <div>
              <h2 className="font-display text-xl text-ink">
                Tailor Resume {job.title ? `for ${job.title}` : ""}
              </h2>
              <p className="text-xs text-slate">
                {job.company || "Target Company"}
                {job.location ? ` · ${job.location}` : ""} · Grounded strictly in your verified experience
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                llmBadge.isConnected
                  ? "border-emerald-200 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100/80"
                  : "border-sky-deep/30 bg-sky-soft/60 text-sky-deep hover:bg-sky-soft"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  llmBadge.isConnected ? "bg-emerald-500" : "bg-sky-deep"
                }`}
              />
              <span>{llmBadge.label}</span>
            </button>

            {showCloseButton && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-full p-2 text-slate hover:bg-surface-raised hover:text-ink transition-colors"
                aria-label="Close Tailoring Session"
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Workspace Body */}
        <div className="space-y-6 p-6 md:p-8">
          {/* Base Resume Profile selector (when multiple profiles are available) */}
          {profiles.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="tailoring-profile-select"
                  className="text-xs font-semibold uppercase tracking-wider text-slate"
                >
                  Active Resume:
                </label>
                <select
                  id="tailoring-profile-select"
                  value={currentProfile.id}
                  onChange={(e) => void handleProfileChange(e.target.value)}
                  className="rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink shadow-sm focus:border-sky-deep focus:outline-none"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.targetRole})
                    </option>
                  ))}
                </select>
              </div>
              <span className="text-xs text-slate">
                {profiles.length} / {MAX_RESUME_PROFILES} Resume Profiles used
              </span>
            </div>
          )}

          {/* Interactive Keyword Checklist */}
          <div className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                  Keyword Checklist
                </h3>
                <p className="mt-0.5 text-xs text-slate">
                  Tick only skills and tools you genuinely have. Unchecked keywords are never sent to AI or fabricated.
                </p>
              </div>
              <span className="rounded-full bg-white border border-line px-3 py-1 text-xs font-semibold text-sky-deep">
                {checklist.coverageScore}% baseline coverage
              </span>
            </div>

            {/* Already matched in Active Resume */}
            <div>
              <span className="text-xs font-semibold text-emerald-700">
                ✓ Already in Resume ({checklist.presentKeywords.length})
              </span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {checklist.presentKeywords.length > 0 ? (
                  checklist.presentKeywords.map((kw) => (
                    <span
                      key={kw}
                      className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800"
                    >
                      {kw}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate italic">
                    No direct catalog keywords detected in your base Resume Profile yet.
                  </span>
                )}
              </div>
            </div>

            {/* Missing keywords — Candidate Opt-In Checkboxes */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-amber-800">
                  Keyword Checklist ({allMissingSelectableKeywords.length}) —{" "}
                  <span className="text-sky-deep">
                    {selectedKeywords.length} ticked
                  </span>
                </span>
                <div className="flex items-center gap-3">
                  {allMissingSelectableKeywords.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedKeywords((prev) =>
                          toggleAllMissingKeywords(allMissingSelectableKeywords, prev)
                        )
                      }
                      className="text-xs font-semibold text-sky-deep hover:underline"
                    >
                      {areAllMissingKeywordsSelected(
                        allMissingSelectableKeywords,
                        selectedKeywords
                      )
                        ? "Clear All"
                        : "Select All"}
                    </button>
                  )}
                  {selectedKeywords.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedKeywords([])}
                      className="text-xs text-slate hover:text-ink underline"
                    >
                      Clear selection
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-2 space-y-2">
                {allMissingSelectableKeywords.length === 0 && (
                  <p className="text-xs text-emerald-700 italic">
                    Your Resume Profile already covers all extracted keywords for this Job Posting.
                  </p>
                )}
                <KeywordChecklistGroups
                  requiredMissingKeywords={
                    checklist.requiredMissingKeywords ?? checklist.missingKeywords
                  }
                  preferredMissingKeywords={
                    checklist.preferredMissingKeywords ?? []
                  }
                  customKeywords={customKeywords}
                  selectedKeywords={selectedKeywords}
                  onToggleKeyword={handleToggleKeyword}
                  onAddCustomKeyword={(rawKeyword) => {
                    const result = addCustomKeywordToSelection({
                      rawKeyword,
                      customKeywords,
                      existingMissingKeywords: checklist.missingKeywords,
                      existingPresentKeywords: checklist.presentKeywords,
                      selectedKeywords,
                    });
                    if (!result) return;
                    setCustomKeywords(result.customKeywords);
                    setSelectedKeywords(result.selectedKeywords);
                  }}
                />
              </div>
            </div>
          </div>

          {/* Make 1 Page Toggle */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-line/80 bg-surface-raised/35 px-4 py-2.5">
            <div>
              <span className="text-xs font-semibold text-ink">
                Make 1 Page
              </span>
              <p className="text-[11px] text-slate">
                Keep tailored bullets concise and fit the exported PDF onto a single page.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={onePageTarget}
              aria-label="Make 1 Page"
              onClick={() => setOnePageTarget((prev) => !prev)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                onePageTarget ? "bg-sky-deep" : "bg-slate/30"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                  onePageTarget ? "translate-x-[18px]" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          {/* Dual-Path Choice: Use Web AI Prompt ($0) vs Connect API Key */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setIsWebAiOpen(true)}
              className="flex flex-col items-start rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 text-left transition-colors hover:bg-emerald-50"
            >
              <span className="rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                Free · Zero API Key
              </span>
              <span className="mt-1.5 text-sm font-bold text-ink">
                Use Web AI Prompt ($0)
              </span>
              <span className="mt-0.5 text-xs text-slate">
                Copy a grounded single-chat prompt for Gemini, ChatGPT, or Claude and paste back JSON.
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="flex flex-col items-start rounded-2xl border border-sky-deep/25 bg-sky-soft/35 p-4 text-left transition-colors hover:bg-sky-soft/55"
            >
              <span className="rounded-full border border-sky-deep/20 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                {isByokConfigured ? "Connected · In-App Harness" : "Direct API Key"}
              </span>
              <span className="mt-1.5 text-sm font-bold text-ink">
                Connect API Key
              </span>
              <span className="mt-0.5 text-xs text-slate">
                Use your Gemini, Anthropic, or OpenAI key for the in-app Tailoring Harness.
              </span>
            </button>
          </div>

          {/* Focus Note + Single "Tailor Resume" Action Bar */}
          <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-raised/60 p-4 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <label
                htmlFor="tailoring-focus-notes"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate mb-1"
              >
                Optional Focus Note
              </label>
              <input
                id="tailoring-focus-notes"
                type="text"
                value={focusNotes}
                onChange={(e) => setFocusNotes(e.target.value)}
                placeholder="e.g. Emphasize SQL pipeline reliability and stakeholder dashboards"
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-sky-deep"
              />
            </div>

            <button
              type="button"
              onClick={() => void handleRunTailoring()}
              disabled={isTailoring || !isByokConfigured}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-sky-deep px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 transition-all sm:mt-4"
            >
              {isTailoring ? (
                <>
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  <span>{getProgressStageMessage(TAILORING_PROGRESS_STAGES, progressStep)}</span>
                </>
              ) : (
                <span>Tailor Resume</span>
              )}
            </button>
            {!isByokConfigured && (
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                className="inline-flex shrink-0 items-center justify-center rounded-full border border-sky-deep/30 bg-sky-soft/60 px-4 py-2.5 text-xs font-semibold text-sky-deep hover:bg-sky-soft transition-colors sm:mt-4"
              >
                Connect AI
              </button>
            )}
          </div>

          {/* Error Banner */}
          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 flex items-start justify-between gap-3"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                className="shrink-0 font-semibold underline hover:text-rose-950"
              >
                Connect AI
              </button>
            </div>
          )}

          {/* Success Banner */}
          {saveSuccess && (
            <div
              role="status"
              className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-medium text-emerald-800 flex items-center gap-2"
            >
              <span>✓</span>
              <span>{saveSuccess}</span>
            </div>
          )}

          {/* Diff Review + Paper Canvas Preview */}
          {analysis && totalDiffs > 0 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                <div>
                  <h3 className="font-display text-base text-ink">
                    Suggested Bullet Diffs ({acceptedCount} of {totalDiffs} accepted)
                  </h3>
                  <p className="text-xs text-slate">
                    Review, accept, reject, or inline-edit individual bullets before saving.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowPaperPreview((prev) => !prev)}
                    className="rounded-full border border-sky-deep/30 bg-sky-soft/40 px-3 py-1 text-xs font-semibold text-sky-deep hover:bg-sky-soft transition-colors"
                  >
                    {showPaperPreview ? "Hide US Letter Preview" : "Preview US Letter"}
                  </button>
                  <button
                    type="button"
                    onClick={handleAcceptAll}
                    className="text-xs font-medium text-sky-deep hover:underline"
                  >
                    Accept All
                  </button>
                  <span className="text-slate">·</span>
                  <button
                    type="button"
                    onClick={handleRejectAll}
                    className="text-xs font-medium text-slate hover:text-ink"
                  >
                    Reject All
                  </button>
                </div>
              </div>

              {/* Per-bullet Visual Diff Cards */}
              <div className="space-y-4">
                {analysis.bulletModifications.map((diff) => {
                  const isAccepted = Boolean(diff.accepted);
                  const isEditing = editingDiffId === diff.id;

                  return (
                    <div
                      key={diff.id}
                      className={`rounded-2xl border p-5 transition-all ${
                        isAccepted
                          ? "border-emerald-500/40 bg-emerald-50/15"
                          : "border-line bg-surface hover:border-slate/30"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between border-b border-line/60 pb-2.5 mb-3.5 gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-slate">
                          {diff.section}
                        </span>
                        <div className="flex items-center gap-2">
                          {diff.edited && (
                            <span className="rounded-full bg-slate/10 px-2 py-0.5 text-[10px] font-medium text-slate">
                              Edited
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              isEditing ? handleSaveEdit(diff.id) : handleStartEdit(diff)
                            }
                            className="rounded-full border border-line bg-white px-2.5 py-1 text-xs font-medium text-slate hover:bg-surface-raised hover:text-ink transition-colors"
                          >
                            {isEditing ? "Save Edit" : "Inline Edit"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleAccept(diff.id)}
                            className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${
                              isAccepted
                                ? "bg-emerald-600 text-white"
                                : "border border-line bg-white text-slate hover:bg-surface-raised hover:text-ink"
                            }`}
                          >
                            {isAccepted ? "✓ Accepted" : "Rejected (Click to Accept)"}
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <div>
                          <p className="mb-1 text-xs font-medium text-slate">Original</p>
                          <p className="rounded-xl bg-rose-50/50 border border-rose-200/50 p-3 text-xs leading-relaxed text-slate line-through decoration-rose-400/70">
                            {diff.original}
                          </p>
                        </div>
                        <div>
                          <p className="mb-1 text-xs font-medium text-sky-deep">
                            Tailored Bullet
                          </p>
                          {isEditing ? (
                            <div className="space-y-2">
                              <textarea
                                value={editText}
                                onChange={(e) => setEditText(e.target.value)}
                                className="w-full h-24 rounded-xl border border-sky-deep bg-white p-3 text-xs leading-relaxed text-ink focus:outline-none"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingDiffId(null)}
                                  className="rounded-full border border-line px-3 py-1 text-xs text-slate hover:bg-surface-raised"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveEdit(diff.id)}
                                  className="rounded-full bg-sky-deep px-3 py-1 text-xs font-medium text-white hover:opacity-90"
                                >
                                  Apply Edit
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="rounded-xl border border-emerald-300/60 bg-emerald-50/40 p-3 text-xs font-medium leading-relaxed text-ink">
                              {diff.rewritten}
                            </p>
                          )}
                          <p className="mt-2 text-[11px] italic text-slate">
                            {diff.reason}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Read-Only Style-Matched US Letter Preview */}
              {showPaperPreview && (
                <div className="rounded-2xl border border-line bg-surface-raised/40 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate">
                    <span className="font-semibold text-ink">
                      US Letter Preview (read-only)
                    </span>
                    {canvasContentOverride !== null && (
                      <button
                        type="button"
                        onClick={() => setCanvasContentOverride(null)}
                        className="text-sky-deep hover:underline"
                      >
                        Reset imported content to accepted diffs
                      </button>
                    )}
                  </div>
                  <PaperResumeCanvas
                    content={previewMarkdown}
                    structuredContent={previewStructured}
                    diffEntries={acceptedDiffs}
                    styleProfile={(currentProfile as CloudResumeProfile | null)?.styleProfile ?? null}
                  />
                </div>
              )}

              {/* Save Bar */}
              <div className="flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-2">
                  <label className="flex items-center gap-2 text-xs text-slate cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={saveAsNewProfile}
                      disabled={atProfileCap}
                      onChange={(e) => {
                        setSaveAsNewProfile(e.target.checked);
                        if (e.target.checked && !newProfileName) {
                          setNewProfileName(defaultNewProfileName);
                        }
                      }}
                      className="rounded border-line text-sky-deep focus:ring-sky-deep disabled:opacity-40"
                    />
                    <span>
                      Save as new Resume Profile ({profiles.length}/{MAX_RESUME_PROFILES} slots)
                    </span>
                  </label>

                  {saveAsNewProfile && !atProfileCap && (
                    <input
                      type="text"
                      value={newProfileName}
                      onChange={(e) => setNewProfileName(e.target.value)}
                      placeholder={defaultNewProfileName}
                      className="w-full sm:w-80 rounded-xl border border-line bg-white px-3 py-1.5 text-xs text-ink outline-none focus:border-sky-deep"
                    />
                  )}

                  {atProfileCap && (
                    <p className="text-[11px] text-amber-800">
                      5/5 Resume Profiles reached — accepted changes will update your current Resume Profile unless you delete an existing slot.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadPdf}
                    className="inline-flex items-center justify-center gap-2 rounded-full border border-line bg-white px-4 py-2.5 text-xs font-semibold text-ink hover:bg-surface-raised transition-colors"
                  >
                    Download PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveToResumeProfile()}
                    disabled={isSaving || !canSave}
                    className="inline-flex items-center justify-center gap-2 rounded-full bg-ink px-6 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-50 transition-all"
                  >
                    {isSaving
                      ? "Saving to Cloud…"
                      : saveAsNewProfile
                        ? `Save as New Resume Profile (${acceptedCount})`
                        : `Save to Current Resume Profile (${acceptedCount})`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {isSettingsOpen && (
        <LLMSettingsModal
          isOpen={true}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}

      {isWebAiOpen && currentProfile && (
        <WebAiPromptModal
          isOpen={true}
          mode="tailor"
          activeResume={{
            id: currentProfile.id,
            name: currentProfile.name,
            targetRole: currentProfile.targetRole,
            content: currentProfile.content,
            structuredContent: (currentProfile as CloudResumeProfile).structuredContent,
            parsedSkills: currentProfile.parsedSkills,
          }}
          job={job}
          selectedKeywords={selectedKeywords}
          presentKeywords={checklist.presentKeywords}
          missingKeywords={checklist.missingKeywords}
          careerMemories={careerMemories}
          additionalNotes={focusNotes}
          onePageTarget={onePageTarget}
          resumeApplyBehavior="save"
          onClose={() => setIsWebAiOpen(false)}
          onTailoredResumeImported={(imported) => {
            if (imported.markdown) {
              setCanvasContentOverride(imported.markdown);
              setShowPaperPreview(true);
            }
            if (imported.savedProfile) {
              setSaveSuccess(
                `Imported and saved "${imported.savedProfile.name}" from Web AI.`
              );
              onProfileSaved?.(imported.savedProfile);
            }
            setIsWebAiOpen(false);
          }}
        />
      )}
    </>
  );
}

export interface TailoringSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  job: Partial<JobPosting>;
  profiles?: CloudResumeProfile[];
  careerMemories?: CareerMemoryRecord[];
  initialProfileId?: string;
  onProfileSaved?: (profile: CloudResumeProfile) => void;
}

export function TailoringSessionModal({
  isOpen,
  onClose,
  job,
  profiles,
  careerMemories = [],
  initialProfileId,
  onProfileSaved,
}: TailoringSessionModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="relative max-h-[94vh] w-full max-w-4xl overflow-y-auto rounded-3xl bg-white shadow-2xl shadow-ink/20"
        onClick={(e) => e.stopPropagation()}
      >
        <TailoringSessionWorkspace
          job={job}
          profiles={profiles}
          careerMemories={careerMemories}
          initialProfileId={initialProfileId}
          onProfileSaved={onProfileSaved}
          onClose={onClose}
          showCloseButton
        />
      </div>
    </div>
  );
}
