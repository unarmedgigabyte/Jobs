"use client";

import React, { useState, useEffect } from "react";
import type { CvDiffEntry, JobPosting, ResumeProfile } from "@/lib/types";
import {
  TailoredBulletDiff,
  TailoringAnalysisResult,
  computeLocalTailoringAnalysis,
  analyzeAndTailorResume,
  generateTailoringEnginePrompt,
  parseTailoringResponse,
  mergeAndSaveProfile,
  applyDiffsToResumeContent,
} from "@/lib/llm/tailoring-engine";
import { fetchResumeProfiles } from "@/lib/resume-profiles-client";
import { OneClickPromptCopier } from "@/components/llm/OneClickPromptCopier";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";
import { useLLMSettings } from "@/lib/llm/storage";

interface CvOptimizerPreviewProps {
  diffEntries?: CvDiffEntry[] | TailoredBulletDiff[];
  jobTitle?: string;
  company?: string;
  jobDescription?: string;
  resumeText?: string;
  activeProfile?: ResumeProfile;
  targetJob?: Partial<JobPosting>;
  keySkillsMatched?: string[];
  keySkillsMissing?: string[];
  onAcceptAll?: (entries: CvDiffEntry[]) => void;
  onProfileUpdated?: (updatedProfile: ResumeProfile) => void;
}

export function CvOptimizerPreview({
  diffEntries: initialDiffEntries = [],
  jobTitle = "Target Role",
  company = "Target Company",
  jobDescription,
  resumeText,
  activeProfile: propActiveProfile,
  targetJob,
  keySkillsMatched = [],
  keySkillsMissing = [],
  onAcceptAll,
  onProfileUpdated,
}: CvOptimizerPreviewProps) {
  const [profile, setProfile] = useState<ResumeProfile | null>(
    propActiveProfile ?? null
  );
  const [analysis, setAnalysis] = useState<TailoringAnalysisResult | null>(null);
  const [isTailoring, setIsTailoring] = useState(false);
  const [tailorError, setTailorError] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  // Bullet edit state
  const [editingDiffId, setEditingDiffId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  // Manual import modal/box
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);
  const [saveAsNewProfile, setSaveAsNewProfile] = useState(false);
  const [customInstruction, setCustomInstruction] = useState("");

  const { settings, isKeyConfigured } = useLLMSettings();

  // Resolved Job Object
  const currentJob: Partial<JobPosting> = targetJob || {
    title: jobTitle,
    company,
    description: jobDescription,
    keySkillsMatched,
    keySkillsMissing,
  };

  // Sync profile from props or Supabase API on mount
  useEffect(() => {
    if (propActiveProfile) {
      setProfile(
        resumeText && resumeText !== propActiveProfile.content
          ? { ...propActiveProfile, content: resumeText }
          : propActiveProfile
      );
      return;
    }

    let cancelled = false;
    fetchResumeProfiles()
      .then((payload) => {
        if (cancelled) return;
        const found =
          payload.profiles.find((p) => p.id === payload.activeProfileId) ||
          payload.profiles[0] ||
          null;
        if (!found) {
          setProfile(null);
          return;
        }
        setProfile(
          resumeText && resumeText !== found.content
            ? { ...found, content: resumeText }
            : found
        );
      })
      .catch(() => {
        if (!cancelled) setProfile(null);
      });

    return () => {
      cancelled = true;
    };
  }, [propActiveProfile, resumeText]);

  // Run initial analysis or convert initial diffs
  useEffect(() => {
    if (profile) {
      const local = computeLocalTailoringAnalysis(profile, currentJob);

      // If initial diffEntries passed in, merge them
      if (initialDiffEntries && initialDiffEntries.length > 0) {
        const mappedDiffs: TailoredBulletDiff[] = initialDiffEntries.map((d, idx) => ({
          id: d.id || `diff_${idx + 1}`,
          section: d.section || "Experience",
          original: d.original,
          rewritten: d.rewritten,
          reason: d.reason,
          accepted: false,
        }));
        setAnalysis({
          ...local,
          bulletModifications: mappedDiffs,
        });
      } else {
        setAnalysis(local);
      }
    }
  }, [profile?.id, jobTitle, company, jobDescription]);

  // Toggle Accept
  const handleToggleAccept = (diffId: string) => {
    if (!analysis) return;
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) =>
        b.id === diffId ? { ...b, accepted: !b.accepted } : b
      ),
    });
  };

  // Accept All
  const handleAcceptAll = () => {
    if (!analysis) return;
    const updated = analysis.bulletModifications.map((b) => ({ ...b, accepted: true }));
    setAnalysis({
      ...analysis,
      bulletModifications: updated,
    });
    if (onAcceptAll) {
      onAcceptAll(
        updated.map((u) => ({
          id: u.id,
          section: u.section,
          original: u.original,
          rewritten: u.rewritten,
          reason: u.reason,
        }))
      );
    }
  };

  // Reject All
  const handleRejectAll = () => {
    if (!analysis) return;
    setAnalysis({
      ...analysis,
      bulletModifications: analysis.bulletModifications.map((b) => ({ ...b, accepted: false })),
    });
  };

  // Edit Bullet
  const handleStartEdit = (diff: TailoredBulletDiff) => {
    setEditingDiffId(diff.id);
    setEditText(diff.rewritten);
  };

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

  // Run BYOK AI
  const handleRunBYOK = async () => {
    if (!profile) return;
    if (settings.activeProvider === "manual" || !isKeyConfigured) {
      setIsSettingsOpen(true);
      return;
    }

    setIsTailoring(true);
    setTailorError(null);
    setSaveSuccess(null);

    try {
      const result = await analyzeAndTailorResume({
        profile,
        job: {
          ...currentJob,
          description: `${currentJob.description || ""}\n\nCustom instruction: ${customInstruction.trim()}`,
        },
      });

      // Auto-accept newly generated diffs
      const withAccepted = result.bulletModifications.map((b) => ({ ...b, accepted: true }));
      setAnalysis({
        ...result,
        bulletModifications: withAccepted,
      });
    } catch (err: any) {
      setTailorError(err.message || "Failed to generate AI tailoring.");
    } finally {
      setIsTailoring(false);
    }
  };

  // Import pasted text from web chat
  const handleImportResponse = () => {
    if (!importText.trim() || !profile) return;
    try {
      const parsed = parseTailoringResponse(importText, profile, currentJob);
      if (parsed.bulletModifications.length > 0) {
        setAnalysis({
          ...parsed,
          bulletModifications: parsed.bulletModifications.map((b) => ({ ...b, accepted: true })),
        });
        setIsImportOpen(false);
        setImportText("");
        setImportError(null);
      } else {
        setImportError("Could not extract structured bullet diffs from pasted text.");
      }
    } catch (err: any) {
      setImportError("Failed to parse response: " + err.message);
    }
  };

  // Save and merge accepted diffs into Supabase resume_profiles
  const handleMergeAndSave = async () => {
    if (!analysis || !profile) return;

    setTailorError(null);
    setSaveSuccess(null);
    try {
      const acceptedDiffs = analysis.bulletModifications.filter((b) => b.accepted);
      const saved = await mergeAndSaveProfile({
        originalProfile: profile,
        acceptedDiffs,
        jobTitle: currentJob.title,
        company: currentJob.company,
        asNewProfile: saveAsNewProfile,
      });

      setProfile(saved);
      setSaveSuccess(
        saveAsNewProfile
          ? `Saved as new Resume Profile "${saved.name}" with ${acceptedDiffs.length} bullet optimizations!`
          : `Updated Resume Profile "${saved.name}" with ${acceptedDiffs.length} bullet optimizations!`
      );

      if (onProfileUpdated) {
        onProfileUpdated(saved);
      }
    } catch (err: any) {
      setTailorError(err?.message || "Failed to save tailored Resume Profile.");
    }
  };

  if (!profile) {
    return (
      <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate shadow-md shadow-ink/5">
        Create or upload a Resume Profile first to tailor your resume for this role.
      </div>
    );
  }

  const acceptedCount = analysis?.bulletModifications.filter((b) => b.accepted).length || 0;
  const totalCount = analysis?.bulletModifications.length || 0;

  return (
    <>
      <div className="rounded-2xl bg-white p-6 shadow-md shadow-ink/5 md:p-8 space-y-6">
        {/* Header Bar */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-baseline sm:justify-between border-b border-line pb-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-soft text-xs text-sky-deep">
                ✨
              </span>
              <h2 className="font-display text-xl text-ink">
                Tailored for {currentJob.title || "Target Role"}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate">
              Every change is strictly grounded in your authentic resume — zero hallucinations.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 1-Click Copy Prompt Button */}
            <OneClickPromptCopier
              params={{
                resumeText: profile.content,
                jobTitle: currentJob.title || "Target Role",
                company: currentJob.company || "Target Company",
                jobDescription: currentJob.description,
                keySkillsMatched: currentJob.keySkillsMatched,
                keySkillsMissing: currentJob.keySkillsMissing,
              }}
              variant="secondary"
              buttonLabel="1-Click Prompt"
            />

            {/* Import Response Button */}
            <button
              type="button"
              onClick={() => setIsImportOpen(true)}
              className="rounded-full border border-line bg-white px-3.5 py-2 text-xs font-medium text-slate hover:bg-surface-raised hover:text-ink transition-colors shadow-sm"
              title="Import pasted response from ChatGPT or Claude"
            >
              📥 Import Response
            </button>

            {/* Run BYOK AI Button */}
            <button
              type="button"
              onClick={handleRunBYOK}
              disabled={isTailoring}
              className="inline-flex items-center gap-2 rounded-full bg-sky-deep px-4 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-50 transition-all"
            >
              {isTailoring ? (
                <>
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  <span>Tailoring…</span>
                </>
              ) : (
                <>
                  <span>⚡</span>
                  <span>
                    {isKeyConfigured && settings.activeProvider !== "manual"
                      ? "Run AI Tailor (BYOK)"
                      : "Configure LLM Key"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-3 sm:flex-row sm:items-center">
          <label htmlFor="tailoring-instruction" className="text-xs font-semibold text-slate">Custom instruction</label>
          <input
            id="tailoring-instruction"
            value={customInstruction}
            onChange={(event) => setCustomInstruction(event.target.value)}
            placeholder="Emphasize measurable manufacturing impact"
            className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink"
          />
        </div>

        {/* Error message if BYOK call fails */}
        {tailorError && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 flex items-start justify-between gap-2">
            <div>
              <strong>Error tailoring with {settings.activeProvider}:</strong> {tailorError}
            </div>
            <button
              onClick={() => setIsSettingsOpen(true)}
              className="font-medium underline hover:text-rose-900"
            >
              Check AI Settings
            </button>
          </div>
        )}

        {/* Success message on save */}
        {saveSuccess && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-medium text-emerald-800 flex items-center gap-2">
            <span>✓</span>
            <span>{saveSuccess}</span>
          </div>
        )}

        {/* Import Response Box */}
        {isImportOpen && (
          <div className="rounded-2xl border border-sky-deep/30 bg-sky-soft/20 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-sky-deep">
                Paste Web Chat Output (ChatGPT / Claude / Gemini)
              </h4>
              <button
                onClick={() => setIsImportOpen(false)}
                className="text-xs text-slate hover:text-ink"
              >
                Cancel
              </button>
            </div>
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="Paste the JSON response or full markdown from your web chat session..."
              className="w-full h-28 rounded-xl border border-line bg-white p-3 font-mono text-xs text-ink focus:border-sky-deep focus:outline-none"
            />
            {importError && <p className="text-xs text-rose-600">{importError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={handleImportResponse}
                className="rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white hover:opacity-90 transition-opacity"
              >
                Load Diffs
              </button>
            </div>
          </div>
        )}

        {/* ATS Keyword Coverage & Match Score Card */}
        {analysis && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 rounded-2xl border border-line bg-surface p-5">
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

            <div className="col-span-2 space-y-3">
              <div>
                <span className="text-xs font-semibold text-emerald-700">
                  ✓ Present on CV ({analysis.presentKeywords.length}):
                </span>
                <div className="mt-1 flex flex-wrap gap-1.5">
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
                <div className="mt-1 flex flex-wrap gap-1.5">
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
                      Full keyword coverage for key requirements!
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Diffs List */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div>
              <h3 className="font-display text-base text-ink">
                Suggested Bullet Modifications
              </h3>
              <p className="text-xs text-slate">
                Grounded in Google XYZ Impact Formula: Accomplished [X], as measured by [Y], by doing [Z]
              </p>
            </div>

            {totalCount > 0 && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleAcceptAll}
                  className="text-xs font-medium text-sky-deep hover:underline"
                >
                  Accept all ({totalCount})
                </button>
                <span className="text-slate">·</span>
                <button
                  type="button"
                  onClick={handleRejectAll}
                  className="text-xs font-medium text-slate hover:text-ink"
                >
                  Reject all
                </button>
              </div>
            )}
          </div>

          {totalCount === 0 ? (
            <div className="py-12 text-center">
              <p className="font-display text-base text-ink">No bullet diffs generated yet.</p>
              <p className="mt-1 text-xs text-slate">
                Use &ldquo;Run AI Tailor (BYOK)&rdquo; or &ldquo;1-Click Prompt&rdquo; to generate bullet optimizations.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {analysis?.bulletModifications.map((entry) => {
                const isAccepted = !!entry.accepted;
                const isEditing = editingDiffId === entry.id;

                return (
                  <div
                    key={entry.id}
                    className={`rounded-2xl border p-5 transition-all ${
                      isAccepted
                        ? "border-emerald-500/40 bg-emerald-50/20"
                        : "border-line bg-surface hover:border-slate/30"
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-line/60 pb-3 mb-4">
                      <span className="text-xs font-semibold uppercase tracking-wider text-slate">
                        {entry.section}
                      </span>
                      <div className="flex items-center gap-2">
                        {entry.edited && (
                          <span className="rounded-full bg-slate/10 px-2 py-0.5 text-[10px] text-slate font-medium">
                            User Edited
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            isEditing ? handleSaveEdit(entry.id) : handleStartEdit(entry)
                          }
                          className="rounded-full border border-line bg-white px-2.5 py-1 text-xs font-medium text-slate hover:bg-surface-raised hover:text-ink transition-colors"
                        >
                          {isEditing ? "Done" : "Edit"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleAccept(entry.id)}
                          className={`rounded-full px-3 py-1 text-xs font-medium transition-all ${
                            isAccepted
                              ? "bg-emerald-600 text-white"
                              : "border border-line bg-white text-slate hover:bg-surface-raised hover:text-ink"
                          }`}
                        >
                          {isAccepted ? "✓ Accepted" : "Accept change"}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div>
                        <p className="mb-1.5 text-xs font-medium text-slate">Original Bullet</p>
                        <p className="text-xs leading-relaxed text-slate/80 bg-surface-raised/50 p-3 rounded-xl">
                          {entry.original}
                        </p>
                      </div>
                      <div>
                        <p className="mb-1.5 text-xs font-medium text-sky-deep">
                          After (Google XYZ Impact Optimized)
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
                                onClick={() => handleSaveEdit(entry.id)}
                                className="rounded-full bg-sky-deep px-3 py-1 text-xs font-medium text-white hover:opacity-90"
                              >
                                Save
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs leading-relaxed font-medium text-ink bg-sky-soft/30 p-3 rounded-xl border border-sky/20">
                            {entry.rewritten}
                          </p>
                        )}
                        <p className="mt-2 text-xs italic text-slate/90">
                          💡 {entry.reason}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom Merge & Save Section */}
        {totalCount > 0 && (
          <div className="flex flex-col sm:flex-row items-center justify-between border-t border-line pt-5 gap-4">
            <label className="flex items-center gap-2 text-xs text-slate cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveAsNewProfile}
                onChange={(e) => setSaveAsNewProfile(e.target.checked)}
                className="rounded border-line text-sky-deep focus:ring-sky-deep"
              />
              <span>
                Save as new tailored profile:{" "}
                <strong>
                  {profile.name} ({currentJob.company || "Tailored"})
                </strong>
              </span>
            </label>

            <button
              type="button"
              onClick={handleMergeAndSave}
              disabled={acceptedCount === 0}
              className="inline-flex items-center gap-2 rounded-full bg-ink px-6 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-90 disabled:opacity-50 transition-all"
            >
              <span>Merge &amp; Save to Resume Profile ({acceptedCount} Accepted)</span>
            </button>
          </div>
        )}
      </div>

      <LLMSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />
    </>
  );
}
