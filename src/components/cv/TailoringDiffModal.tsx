"use client";

import React, { useState, useEffect } from "react";
import type { CloudResumeProfile, JobPosting, ResumeProfile } from "@/lib/types";
import {
  TailoredBulletDiff,
  TailoringAnalysisResult,
  computeLocalTailoringAnalysis,
  analyzeAndTailorResume,
  generateTailoringEnginePrompt,
  parseTailoringResponse,
  mergeAndSaveProfile,
} from "@/lib/llm/tailoring-engine";
import {
  fetchResumeProfiles,
  setActiveCloudResumeProfile,
} from "@/lib/resume-profiles-client";
import { useLLMSettings } from "@/lib/llm/storage";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";
import { copyPromptToClipboard, getWebLLMLaunchUrl, getWebLLMName } from "@/lib/llm/prompt-generator";
import { WebPlatform } from "@/lib/llm/types";

interface TailoringDiffModalProps {
  isOpen: boolean;
  onClose: () => void;
  job: Partial<JobPosting>;
  profiles?: CloudResumeProfile[];
  initialProfileId?: string;
  onProfileSaved?: (profile: ResumeProfile) => void;
}

export function TailoringDiffModal({
  isOpen,
  onClose,
  job,
  profiles: propProfiles,
  initialProfileId,
  onProfileSaved,
}: TailoringDiffModalProps) {
  const [profiles, setProfiles] = useState<ResumeProfile[]>(propProfiles ?? []);
  const [selectedProfileId, setSelectedProfileId] = useState<string>(initialProfileId ?? "");
  const [analysis, setAnalysis] = useState<TailoringAnalysisResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  // Editing state for bullets
  const [editingDiffId, setEditingDiffId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  // Import web LLM response modal/drawer
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  // Saving state
  const [saveAsNew, setSaveAsNew] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  const { settings, isKeyConfigured } = useLLMSettings();

  // Load profiles on open from props or Supabase API
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const applyProfiles = (allProfiles: ResumeProfile[], activeFromServer?: string | null) => {
      if (cancelled) return;
      setProfiles(allProfiles);
      const activeId =
        initialProfileId ||
        activeFromServer ||
        allProfiles.find((p) => p.isActive)?.id ||
        allProfiles[0]?.id ||
        "";
      setSelectedProfileId(activeId);

      const targetProfile = allProfiles.find((p) => p.id === activeId) || allProfiles[0];
      if (targetProfile) {
        const initial = computeLocalTailoringAnalysis(targetProfile, job);
        setAnalysis(initial);
      } else {
        setAnalysis(null);
      }
      setSaveSuccessMsg(null);
      setError(null);
    };

    if (propProfiles && propProfiles.length > 0) {
      applyProfiles(propProfiles);
    } else {
      fetchResumeProfiles()
        .then((payload) => applyProfiles(payload.profiles, payload.activeProfileId))
        .catch((err) => {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : "Failed to load Resume Profiles.");
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialProfileId, job, propProfiles]);

  if (!isOpen) return null;

  const currentProfile =
    profiles.find((p) => p.id === selectedProfileId) || profiles[0];

  const handleProfileChange = async (profileId: string) => {
    setSelectedProfileId(profileId);
    const selected = profiles.find((p) => p.id === profileId);
    if (selected) {
      const localAnalysis = computeLocalTailoringAnalysis(selected, job);
      setAnalysis(localAnalysis);
    }
    setSaveSuccessMsg(null);
    setError(null);
    try {
      const payload = await setActiveCloudResumeProfile(profileId);
      setProfiles(payload.profiles);
    } catch (err: any) {
      setError(err?.message || "Failed to switch Active Resume.");
    }
  };

  // Toggle accept for a bullet
  const handleToggleAccept = (diffId: string) => {
    if (!analysis) return;
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) =>
        b.id === diffId ? { ...b, accepted: !b.accepted } : b
      ),
    });
  };

  // Accept all / Reject all
  const handleAcceptAll = () => {
    if (!analysis) return;
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) => ({ ...b, accepted: true })),
    });
  };

  const handleRejectAll = () => {
    if (!analysis) return;
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) => ({ ...b, accepted: false })),
    });
  };

  // Start editing a bullet
  const handleStartEdit = (diff: TailoredBulletDiff) => {
    setEditingDiffId(diff.id);
    setEditText(diff.rewritten);
  };

  // Save edited bullet
  const handleSaveEdit = (diffId: string) => {
    if (!analysis) return;
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) =>
        b.id === diffId
          ? { ...b, rewritten: editText.trim(), edited: true, accepted: true }
          : b
      ),
    });
    setEditingDiffId(null);
    setEditText("");
  };

  // Run BYOK Tailoring
  const handleRunBYOK = async () => {
    if (!currentProfile) return;

    if (settings.activeProvider === "manual" || !isKeyConfigured) {
      setIsSettingsOpen(true);
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    setSaveSuccessMsg(null);

    try {
      const result = await analyzeAndTailorResume({
        profile: currentProfile,
        job,
      });

      // Auto-accept all newly generated AI diffs by default for convenience
      const updatedDiffs = result.bulletModifications.map((b) => ({
        ...b,
        accepted: true,
      }));

      setAnalysis({
        ...result,
        bulletModifications: updatedDiffs,
      });
    } catch (err: any) {
      setError(err.message || "Failed to generate AI tailoring.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Copy prompt for manual web chat
  const handleCopyPrompt = async () => {
    if (!currentProfile) return;
    const promptText = generateTailoringEnginePrompt({
      profile: currentProfile,
      job,
    });
    const ok = await copyPromptToClipboard(promptText);
    if (ok) {
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2500);
    }
  };

  // Launch web chat
  const handleLaunchWebPlatform = (platform: WebPlatform) => {
    handleCopyPrompt();
    window.open(getWebLLMLaunchUrl(platform), "_blank", "noopener,noreferrer");
  };

  // Import pasted response from web chat
  const handleImportResponse = () => {
    if (!importText.trim() || !currentProfile) return;
    try {
      const parsed = parseTailoringResponse(importText, currentProfile, job);
      if (parsed.bulletModifications.length > 0) {
        setAnalysis({
          ...parsed,
          bulletModifications: parsed.bulletModifications.map((b) => ({ ...b, accepted: true })),
        });
        setIsImportOpen(false);
        setImportText("");
        setImportError(null);
      } else {
        setImportError("Could not extract structured bullet diffs. Ensure you pasted the full JSON or markdown response.");
      }
    } catch (err: any) {
      setImportError("Failed to parse text: " + err.message);
    }
  };

  // Merge and save to Supabase resume_profiles
  const handleSaveToProfile = async () => {
    if (!currentProfile || !analysis) return;

    setError(null);
    setSaveSuccessMsg(null);
    try {
      const acceptedDiffs = analysis.bulletModifications.filter((b) => b.accepted);
      const saved = await mergeAndSaveProfile({
        originalProfile: currentProfile,
        acceptedDiffs,
        jobTitle: job.title,
        company: job.company,
        asNewProfile: saveAsNew,
      });

      const refreshed = await fetchResumeProfiles();
      setProfiles(refreshed.profiles);
      setSelectedProfileId(saved.id);

      setSaveSuccessMsg(
        saveAsNew
          ? `Saved new Resume Profile "${saved.name}" with ${acceptedDiffs.length} accepted optimizations!`
          : `Updated Resume Profile "${saved.name}" with ${acceptedDiffs.length} accepted optimizations!`
      );

      if (onProfileSaved) {
        onProfileSaved(saved);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to save tailored Resume Profile.");
    }
  };

  const acceptedCount = analysis?.bulletModifications.filter((b) => b.accepted).length || 0;
  const totalDiffsCount = analysis?.bulletModifications.length || 0;

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-3 sm:p-4 backdrop-blur-sm animate-in fade-in duration-200">
        <div
          className="relative flex max-h-[94vh] w-full max-w-4xl flex-col rounded-3xl bg-white shadow-2xl shadow-ink/20"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between border-b border-line px-6 py-4 md:px-8">
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-soft text-sky-deep font-semibold">
                ✨
              </span>
              <div>
                <h2 className="font-display text-xl text-ink">
                  Tailor Resume for {job.title || "Target Role"}
                </h2>
                <p className="text-xs text-slate">
                  {job.company || "Target Company"} {job.location ? `· ${job.location}` : ""}
                </p>
              </div>
            </div>

            <button
              onClick={onClose}
              className="rounded-full p-2 text-slate hover:bg-surface-raised hover:text-ink transition-colors"
              aria-label="Close modal"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Body Scrollable Area */}
          <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6">
            {/* Top Bar: Profile Selector & Action Buttons */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between rounded-2xl bg-surface-raised/70 p-4 border border-line">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate">
                  Base CV:
                </label>
                <select
                  value={selectedProfileId}
                  onChange={(e) => handleProfileChange(e.target.value)}
                  className="rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink shadow-sm focus:border-sky-deep focus:outline-none"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.targetRole})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* 1-Click Copy Prompt */}
                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/30 bg-white px-3.5 py-1.5 text-xs font-medium text-sky-deep hover:bg-sky-soft/60 transition-colors shadow-sm"
                  title="Copy formatted ATS prompt to paste into ChatGPT, Claude, or Gemini"
                >
                  <span>📋</span>
                  <span>{copiedPrompt ? "Copied!" : "1-Click Prompt"}</span>
                </button>

                {/* Import Response */}
                <button
                  type="button"
                  onClick={() => setIsImportOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-medium text-slate hover:bg-surface-raised hover:text-ink transition-colors shadow-sm"
                  title="Paste output from ChatGPT or Claude to load diffs"
                >
                  <span>📥</span>
                  <span>Import Response</span>
                </button>

                {/* BYOK AI Tailor */}
                <button
                  type="button"
                  onClick={handleRunBYOK}
                  disabled={isAnalyzing}
                  className="inline-flex items-center gap-1.5 rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-50 transition-all"
                >
                  {isAnalyzing ? (
                    <>
                      <span className="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      <span>Analyzing…</span>
                    </>
                  ) : (
                    <>
                      <span>⚡</span>
                      <span>
                        {isKeyConfigured && settings.activeProvider !== "manual"
                          ? "Run AI Tailoring"
                          : "Configure Key"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Error Banner */}
            {error && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 flex items-center justify-between gap-2">
                <div>
                  <strong>Tailoring notice:</strong> {error}
                </div>
                <button
                  onClick={() => setIsSettingsOpen(true)}
                  className="font-medium underline hover:text-rose-900"
                >
                  AI Settings
                </button>
              </div>
            )}

            {/* Success Banner */}
            {saveSuccessMsg && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-medium text-emerald-800 flex items-center gap-2">
                <span>✓</span>
                <span>{saveSuccessMsg}</span>
              </div>
            )}

            {/* Import Response Drawer / Box */}
            {isImportOpen && (
              <div className="rounded-2xl border border-sky-deep/30 bg-sky-soft/20 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-sky-deep">
                    Paste LLM Response (ChatGPT / Claude / Gemini)
                  </h4>
                  <button
                    onClick={() => setIsImportOpen(false)}
                    className="text-xs text-slate hover:text-ink"
                  >
                    Cancel
                  </button>
                </div>
                <p className="text-xs text-slate">
                  Paste the JSON or Markdown output generated from your 1-Click Copy Prompt:
                </p>
                <textarea
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder='Paste the JSON response or ```json block here...'
                  className="w-full h-28 rounded-xl border border-line bg-white p-3 font-mono text-xs text-ink focus:border-sky-deep focus:outline-none"
                />
                {importError && <p className="text-xs text-rose-600">{importError}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleImportResponse}
                    className="rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white hover:opacity-90 transition-opacity"
                  >
                    Parse &amp; Load Diffs
                  </button>
                </div>
              </div>
            )}

            {/* ATS Keyword Coverage & Match Score Card */}
            {analysis && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 rounded-2xl border border-line bg-surface p-5">
                {/* Score Dial / Bar */}
                <div className="flex flex-col items-center justify-center p-3 text-center border-b md:border-b-0 md:border-r border-line/60">
                  <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-white shadow-sm border-4 border-sky-soft">
                    <span className="font-display text-2xl font-bold text-ink">
                      {analysis.matchScore}%
                    </span>
                  </div>
                  <p className="mt-2 text-xs font-semibold uppercase tracking-wider text-slate">
                    ATS Keyword Score
                  </p>
                </div>

                {/* Keywords Summary */}
                <div className="col-span-2 space-y-3">
                  <div>
                    <span className="text-xs font-semibold text-emerald-700">
                      ✓ Present on CV ({analysis.presentKeywords.length}):
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {analysis.presentKeywords.length > 0 ? (
                        analysis.presentKeywords.map((kw) => (
                          <span
                            key={kw}
                            className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800"
                          >
                            {kw}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-slate italic">
                          No direct domain keywords detected yet
                        </span>
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="text-xs font-semibold text-amber-700">
                      ⚠️ Keywords to Bridge ({analysis.missingKeywords.length}):
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {analysis.missingKeywords.length > 0 ? (
                        analysis.missingKeywords.map((kw) => (
                          <span
                            key={kw}
                            className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-900"
                          >
                            + {kw}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-emerald-700 italic">
                          Complete coverage of target keywords!
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Quick Web LLM Launchers */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line/60 py-3 text-xs text-slate">
              <span>Free Web Chat Launchers:</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleLaunchWebPlatform("chatgpt")}
                  className="rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] font-medium text-ink hover:border-emerald-500 transition-colors"
                >
                  ⚡ ChatGPT Web ↗
                </button>
                <button
                  type="button"
                  onClick={() => handleLaunchWebPlatform("claude")}
                  className="rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] font-medium text-ink hover:border-amber-600 transition-colors"
                >
                  🤖 Claude Web ↗
                </button>
                <button
                  type="button"
                  onClick={() => handleLaunchWebPlatform("gemini")}
                  className="rounded-lg border border-line bg-white px-2.5 py-1 text-[11px] font-medium text-ink hover:border-blue-500 transition-colors"
                >
                  💎 Gemini Web ↗
                </button>
              </div>
            </div>

            {/* Bullet Diff Section */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base text-ink">
                    Google XYZ Bullet Optimizations
                  </h3>
                  <p className="text-xs text-slate">
                    Accomplished [X], as measured by [Y], by doing [Z] — {acceptedCount} of {totalDiffsCount} accepted
                  </p>
                </div>

                {totalDiffsCount > 0 && (
                  <div className="flex items-center gap-2">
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
                )}
              </div>

              {analysis?.bulletModifications.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line p-8 text-center text-xs text-slate">
                  No bullet optimizations available. Click &ldquo;Run AI Tailoring&rdquo; or &ldquo;1-Click Prompt&rdquo; to generate enhancements.
                </div>
              ) : (
                <div className="space-y-4">
                  {analysis?.bulletModifications.map((diff) => {
                    const isAccepted = !!diff.accepted;
                    const isEditing = editingDiffId === diff.id;

                    return (
                      <div
                        key={diff.id}
                        className={`rounded-2xl border p-5 transition-all ${
                          isAccepted
                            ? "border-emerald-500/40 bg-emerald-50/15"
                            : "border-line bg-white hover:border-slate/30"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between border-b border-line/60 pb-2.5 mb-3.5 gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wider text-slate">
                            {diff.section}
                          </span>

                          <div className="flex items-center gap-2">
                            {diff.edited && (
                              <span className="rounded-full bg-slate/10 px-2 py-0.5 text-[10px] text-slate font-medium">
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
                              {isEditing ? "Done" : "Edit"}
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
                              {isAccepted ? "✓ Accepted" : "Accept"}
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <p className="mb-1 text-xs font-medium text-slate">Original Bullet</p>
                            <p className="rounded-xl bg-surface-raised/60 p-3 text-xs leading-relaxed text-slate/80">
                              {diff.original}
                            </p>
                          </div>

                          <div>
                            <p className="mb-1 text-xs font-medium text-sky-deep">
                              Tailored Bullet (Google XYZ Impact)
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
                                    Save
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <p className="rounded-xl border border-sky/20 bg-sky-soft/30 p-3 text-xs font-medium leading-relaxed text-ink">
                                {diff.rewritten}
                              </p>
                            )}

                            <p className="mt-2 text-[11px] italic text-slate/90">
                              💡 {diff.reason}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Footer Save & Merge Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between border-t border-line px-6 py-4 md:px-8 bg-surface-raised/70 rounded-b-3xl gap-4">
            <div className="flex items-center gap-3 text-xs text-slate">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={saveAsNew}
                  onChange={(e) => setSaveAsNew(e.target.checked)}
                  className="rounded border-line text-sky-deep focus:ring-sky-deep"
                />
                <span>
                  Save as new tailored profile:{" "}
                  <strong>
                    {currentProfile.name} ({job.company || "Tailored"})
                  </strong>
                </span>
              </label>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-line bg-white px-5 py-2 text-xs font-medium text-slate hover:bg-surface-raised hover:text-ink transition-colors"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleSaveToProfile}
                disabled={acceptedCount === 0}
                className="inline-flex items-center gap-2 rounded-full bg-ink px-6 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-50 transition-all"
              >
                <span>Save &amp; Merge {acceptedCount > 0 ? `(${acceptedCount})` : ""}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <LLMSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />
    </>
  );
}
