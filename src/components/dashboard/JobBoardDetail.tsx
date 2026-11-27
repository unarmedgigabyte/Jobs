"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { CompanyBadge } from "./CompanyBadge";
import { MatchDial } from "@/components/jobs/MatchDial";
import { FreshnessBadge } from "@/components/jobs/FreshnessBadge";
import { TailoringSessionModal } from "@/components/cv/TailoringSessionWorkspace";
import { PaperResumeCanvas } from "@/components/cv/PaperResumeCanvas";
import { PdfExportBar } from "@/components/cv/PdfExportBar";
import type {
  CloudResumeProfile,
  JobPosting,
  ResumeProfile,
  MultidimensionalScoreBreakdown,
} from "@/lib/types";
import {
  fetchResumeProfiles,
  setActiveCloudResumeProfile,
  updateCloudResumeProfile,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import { computeMultidimensionalMatchScore } from "@/lib/scoring";
import { sanitizeJobDescription } from "@/lib/job-description";
import { getHubName, getSectorById } from "@/lib/sectors";
import type { CandidateDashboardContext } from "@/lib/dashboard-jobs";
import { buildJobTailorPath, buildGuestAuthHref } from "@/lib/redirect-next";

const INLINE_AUTOSAVE_DELAY_MS = 600;

export interface JobBoardDetailProps {
  job: JobPosting;
  onBack: () => void;
  profiles?: CloudResumeProfile[];
  activeProfile?: CloudResumeProfile | null;
  candidate?: CandidateDashboardContext | null;
  isGuest?: boolean;
  onSelectActiveProfile?: (profileId: string) => void | Promise<void>;
  onProfilesUpdated?: (payload: ResumeProfilesPayload) => void;
}

export function JobBoardDetail({
  job,
  onBack,
  profiles: propProfiles,
  activeProfile: propActiveProfile,
  candidate = null,
  isGuest = false,
  onSelectActiveProfile,
  onProfilesUpdated,
}: JobBoardDetailProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [rightPaneTab, setRightPaneTab] = useState<"score" | "editor">("score");
  const [localProfiles, setLocalProfiles] = useState<CloudResumeProfile[]>(
    propProfiles ?? []
  );
  const [localSelectedId, setLocalSelectedId] = useState<string>(
    propActiveProfile?.id ?? ""
  );
  const [tailorSuccess, setTailorSuccess] = useState<string | null>(null);
  const [inlineDraft, setInlineDraft] = useState<{ profileId: string; content: string } | null>(
    null
  );
  const [isSavingInline, setIsSavingInline] = useState(false);
  const [inlineSaveStatus, setInlineSaveStatus] = useState<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{ id: string; content: string } | null>(null);

  useEffect(() => {
    if (isGuest || propProfiles !== undefined) return;
    let cancelled = false;
    fetchResumeProfiles()
      .then((payload) => {
        if (cancelled) return;
        setLocalProfiles(payload.profiles);
        setLocalSelectedId(payload.activeProfileId ?? payload.profiles[0]?.id ?? "");
      })
      .catch(() => {
        // Ignore if unauthenticated
      });
    return () => {
      cancelled = true;
    };
  }, [isGuest, job.id, propProfiles]);

  const flushInlineSave = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;

    setIsSavingInline(true);
    try {
      const payload = await updateCloudResumeProfile(pending.id, {
        content: pending.content,
      });
      if (onProfilesUpdated) {
        onProfilesUpdated(payload);
      } else {
        setLocalProfiles(payload.profiles);
      }
      setInlineSaveStatus("Saved to cloud");
    } catch {
      setInlineSaveStatus("Failed to save changes");
    } finally {
      setIsSavingInline(false);
    }
  }, [onProfilesUpdated]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const pending = pendingSaveRef.current;
      if (pending) {
        pendingSaveRef.current = null;
        void updateCloudResumeProfile(pending.id, { content: pending.content }).catch(
          () => {}
        );
      }
    };
  }, []);

  const profiles = propProfiles ?? localProfiles;
  const baseSelectedProfile =
    propActiveProfile !== undefined
      ? propActiveProfile
      : profiles.find((p) => p.id === localSelectedId) ?? profiles[0] ?? null;
  const selectedProfile =
    baseSelectedProfile && inlineDraft?.profileId === baseSelectedProfile.id
      ? { ...baseSelectedProfile, content: inlineDraft.content }
      : baseSelectedProfile;
  const selectedProfileId = selectedProfile?.id ?? "";

  const handleInlineContentChange = useCallback(
    (nextContent: string) => {
      if (!selectedProfileId) return;
      setInlineDraft({ profileId: selectedProfileId, content: nextContent });
      setInlineSaveStatus(null);
      pendingSaveRef.current = { id: selectedProfileId, content: nextContent };
      setIsSavingInline(true);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void flushInlineSave();
      }, INLINE_AUTOSAVE_DELAY_MS);
    },
    [selectedProfileId, flushInlineSave]
  );

  // Compute live 4-axis Match Score & Score Breakdown from Active Resume + Job Posting + Citizenship
  const matchBreakdown: MultidimensionalScoreBreakdown | null = selectedProfile
    ? computeMultidimensionalMatchScore(selectedProfile, job, {
        candidateCitizenship: candidate?.primaryCitizenship,
        secondaryCitizenship: candidate?.secondaryCitizenship,
      })
    : null;

  const displayScore = matchBreakdown ? matchBreakdown.overall : 0;
  const matchedSkills = matchBreakdown
    ? matchBreakdown.technicalSkills.matched
    : job.keySkillsMatched;
  const missingSkills = matchBreakdown
    ? matchBreakdown.technicalSkills.missing
    : job.requiredSkills ?? job.keySkillsMissing;

  const handleProfileSelect = async (id: string) => {
    await flushInlineSave();
    setInlineDraft(null);
    setInlineSaveStatus(null);
    if (onSelectActiveProfile) {
      await onSelectActiveProfile(id);
      return;
    }
    setLocalSelectedId(id);
    try {
      const payload = await setActiveCloudResumeProfile(id);
      setLocalProfiles(payload.profiles);
      setLocalSelectedId(payload.activeProfileId ?? id);
      onProfilesUpdated?.(payload);
    } catch {
      // Ignore transient failure
    }
  };

  const handleProfileSaved = async (updatedProfile: ResumeProfile) => {
    setInlineDraft(null);
    setInlineSaveStatus(null);
    setTailorSuccess(`Successfully tailored and saved "${updatedProfile.name}"!`);
    try {
      const payload = await fetchResumeProfiles();
      if (onProfilesUpdated) {
        onProfilesUpdated(payload);
      } else {
        setLocalProfiles(payload.profiles);
        setLocalSelectedId(updatedProfile.id);
      }
    } catch {
      // Non-fatal refresh failure
    }
  };

  const isClosed = job.status === "closed";
  const cleanDescription = sanitizeJobDescription(job.description);
  const hubDisplayName = getHubName(job.hub || job.cluster);
  const sectorDisplayName = job.sector
    ? getSectorById(job.sector)?.name ?? job.sector
    : null;
  const totalEvaluatedSkills = matchedSkills.length + missingSkills.length;

  return (
    <>
      <motion.div
        layout
        initial={{ opacity: 0, x: 24 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 24 }}
        transition={{ duration: 0.2 }}
        className="grid min-h-[calc(100vh-8rem)] grid-cols-1 overflow-hidden rounded-2xl border border-line bg-white shadow-md shadow-ink/5 lg:grid-cols-[minmax(0,1.1fr)_minmax(320px,0.9fr)]"
      >
        <section className="min-w-0 border-b border-line p-6 md:p-8 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between gap-4 border-b border-line pb-5">
            <button
              onClick={onBack}
              className="text-sm font-medium text-slate transition-colors hover:text-ink"
            >
              ← Back to Job Feed
            </button>
            {job.url && (
              <a
                href={job.url}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold text-slate hover:bg-surface hover:text-ink"
              >
                View original Job Posting ↗
              </a>
            )}
          </div>
          <div className="mt-6 flex items-start gap-4">
            <CompanyBadge company={job.company} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  className={`font-display text-2xl ${
                    isClosed ? "text-slate line-through" : "text-ink"
                  }`}
                >
                  {job.title}
                </h2>
                {isClosed && (
                  <span className="rounded-full bg-slate/15 px-2.5 py-0.5 text-xs font-semibold text-slate">
                    [Closed / Expired]
                  </span>
                )}
                <FreshnessBadge verdict={job.freshnessVerdict} />
                {sectorDisplayName && (
                  <span className="rounded-full bg-sky-soft/70 px-2.5 py-0.5 text-2xs font-semibold text-sky-deep">
                    {sectorDisplayName}
                  </span>
                )}
                {job.itarRestricted &&
                  (matchBreakdown?.itarCleared ? (
                    <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-emerald-800">
                      ITAR Eligible (US Person)
                    </span>
                  ) : (
                    <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-amber-900">
                      ITAR / US Person Required
                    </span>
                  ))}
              </div>
              <p className="mt-1 text-sm text-slate">
                {job.company} · {job.location}
                {hubDisplayName && (
                  <span className="ml-1.5 font-semibold text-sky-deep">
                    ({hubDisplayName})
                  </span>
                )}
              </p>
              <p className="mt-1 text-xs text-slate">
                via {job.source} · posted {job.postedAt}
              </p>
            </div>
            {!isGuest && <MatchDial score={displayScore} />}
          </div>
          <div className="mt-8 border-t border-line pt-6">
            <h3 className="text-xs font-medium uppercase tracking-wide text-slate">
              Full description
            </h3>
            <div className="prose prose-sm mt-3 max-w-none whitespace-pre-line leading-relaxed text-ink">
              {cleanDescription || "No description was captured for this Job Posting."}
            </div>
          </div>
        </section>
        <section className="min-w-0 space-y-6 overflow-y-auto p-6 md:p-8">
          {isGuest ? (
            <div className="space-y-6">
              <div className="rounded-2xl border border-sky-deep/15 bg-gradient-to-br from-sky-soft/40 to-white p-6 space-y-4">
                <span className="inline-flex rounded-full bg-sky-soft px-2.5 py-0.5 text-[11px] font-semibold text-sky-deep">
                  Guest Preview
                </span>
                <h3 className="font-display text-xl font-bold text-ink">
                  Customize your resume for {job.company}
                </h3>
                <p className="text-sm leading-relaxed text-slate">
                  Create a free FlowFRU account to compute your live 4-axis Match
                  Score for this role, tick missing keywords, and tailor your CV
                  with your own BYOK Key.
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Link
                    href={buildGuestAuthHref(buildJobTailorPath(job.id), "signup")}
                    className="rounded-full bg-sky-deep px-6 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky"
                  >
                    Customize Your Resume
                  </Link>
                  <Link
                    href={buildGuestAuthHref(buildJobTailorPath(job.id), "login")}
                    className="rounded-full border border-line bg-white px-5 py-3 text-sm font-semibold text-ink transition-colors hover:bg-surface-raised"
                  >
                    Sign in
                  </Link>
                </div>
              </div>

              {(matchedSkills.length > 0 || missingSkills.length > 0) && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Key Skills Mentioned
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {[...matchedSkills, ...missingSkills].map((skill) => (
                      <span
                        key={skill}
                        className="rounded-full bg-sky-soft/70 px-2.5 py-1 text-xs font-medium text-sky-deep"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {job.url && (
                <div className="border-t border-line pt-5">
                  <a
                    href={job.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:border-sky-deep/30 hover:bg-surface-raised"
                  >
                    Apply on employer site ↗
                  </a>
                </div>
              )}
            </div>
          ) : (
            <>
              {tailorSuccess && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-medium text-emerald-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span>✓</span>
                <span>{tailorSuccess}</span>
              </div>
              <Link
                href={`/cv-customizer?jobId=${job.id}`}
                className="underline font-semibold hover:text-emerald-950"
              >
                Open in Full Editor →
              </Link>
            </div>
          )}

          {/* Active Resume Selector & Split-Screen Workspace Tabs */}
          {profiles.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-surface p-4 border border-line">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Active Resume:
                  </span>
                  <select
                    aria-label="Active Resume"
                    value={selectedProfileId}
                    onChange={(e) => void handleProfileSelect(e.target.value)}
                    className="rounded-xl border border-line bg-white px-3 py-1 text-xs font-medium text-ink shadow-sm focus:border-sky-deep focus:outline-none"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.targetRole})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="text-xs text-slate">
                  Target:{" "}
                  <span className="font-semibold text-ink">
                    {selectedProfile?.targetRole}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Right pane workspace mode"
                  className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface p-1 text-xs"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightPaneTab === "score"}
                    onClick={() => setRightPaneTab("score")}
                    className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                      rightPaneTab === "score"
                        ? "bg-white text-ink shadow-2xs"
                        : "text-slate hover:text-ink"
                    }`}
                  >
                    Score Breakdown
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightPaneTab === "editor"}
                    onClick={() => setRightPaneTab("editor")}
                    className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                      rightPaneTab === "editor"
                        ? "bg-white text-ink shadow-2xs"
                        : "text-slate hover:text-ink"
                    }`}
                  >
                    Inline Resume Editor
                  </button>
                </div>

                {rightPaneTab === "editor" && (
                  <div className="flex items-center gap-2 text-2xs text-slate">
                    {isSavingInline ? (
                      <span className="font-medium text-amber-700">Saving to cloud…</span>
                    ) : inlineSaveStatus ? (
                      <span className="font-medium text-emerald-700">{inlineSaveStatus}</span>
                    ) : (
                      <span>Click any bullet to edit inline</span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {rightPaneTab === "editor" && selectedProfile ? (
            <div className="space-y-4">
              <div className="max-h-[540px] overflow-y-auto rounded-2xl border border-line bg-surface/60 p-3">
                <PaperResumeCanvas
                  content={selectedProfile.content}
                  onChange={handleInlineContentChange}
                />
              </div>
            </div>
          ) : (
            <>
              {/* Score Breakdown */}
              {matchBreakdown && (
                <div className="rounded-2xl border border-sky-soft/60 bg-gradient-to-br from-sky-soft/20 to-white p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-sky-deep">
                      Score Breakdown
                    </h4>
                    <span className="text-xs font-bold text-sky-deep">
                      Match Score: {matchBreakdown.overall}%
                    </span>
                  </div>

                  {matchBreakdown.itarDetails && (
                    <div
                      className={`rounded-xl px-3 py-2 text-xs font-medium border ${
                        matchBreakdown.itarCleared
                          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                          : "border-amber-200 bg-amber-50 text-amber-900"
                      }`}
                    >
                      {matchBreakdown.itarDetails}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="rounded-xl bg-white p-3 border border-line shadow-2xs">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-medium text-slate">Title &amp; Seniority</span>
                        <span className="font-bold text-ink">
                          {matchBreakdown.titleSeniority.score}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full bg-slate/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-sky-deep rounded-full"
                          style={{ width: `${matchBreakdown.titleSeniority.score}%` }}
                        />
                      </div>
                      <p className="mt-2 text-2xs text-slate leading-tight">
                        {matchBreakdown.titleSeniority.details}
                      </p>
                    </div>

                    <div className="rounded-xl bg-white p-3 border border-line shadow-2xs">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-medium text-slate">Technical Skills</span>
                        <span className="font-bold text-ink">
                          {matchBreakdown.technicalSkills.score}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full bg-slate/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-sky-deep rounded-full"
                          style={{ width: `${matchBreakdown.technicalSkills.score}%` }}
                        />
                      </div>
                      <p className="mt-2 text-2xs text-slate leading-tight">
                        {totalEvaluatedSkills > 0
                          ? `${matchedSkills.length}/${totalEvaluatedSkills} skills matched${
                              matchBreakdown.technicalSkills.standardsCovered.length > 0
                                ? ` · ${matchBreakdown.technicalSkills.standardsCovered.join(", ")}`
                                : ""
                            }`
                          : matchBreakdown.technicalSkills.standardsCovered.length > 0
                            ? `Standards: ${matchBreakdown.technicalSkills.standardsCovered.join(", ")}`
                            : "General skill alignment"}
                      </p>
                    </div>

                    <div className="rounded-xl bg-white p-3 border border-line shadow-2xs">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-medium text-slate">Experience Timeline</span>
                        <span className="font-bold text-ink">
                          {matchBreakdown.experienceTimeline.score}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full bg-slate/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-sky-deep rounded-full"
                          style={{ width: `${matchBreakdown.experienceTimeline.score}%` }}
                        />
                      </div>
                      <p className="mt-2 text-2xs text-slate leading-tight">
                        {matchBreakdown.experienceTimeline.details}
                      </p>
                    </div>

                    <div className="rounded-xl bg-white p-3 border border-line shadow-2xs">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-medium text-slate">Education &amp; Certs</span>
                        <span className="font-bold text-ink">
                          {matchBreakdown.educationCertifications.score}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full bg-slate/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-sky-deep rounded-full"
                          style={{ width: `${matchBreakdown.educationCertifications.score}%` }}
                        />
                      </div>
                      <p
                        className="mt-2 text-2xs text-slate leading-tight truncate"
                        title={matchBreakdown.educationCertifications.details}
                      >
                        {matchBreakdown.educationCertifications.details}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {(matchedSkills.length > 0 || missingSkills.length > 0) && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Required Skills &amp; Keywords
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {matchedSkills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-full bg-sky-soft px-2.5 py-1 text-xs text-sky-deep font-medium"
                      >
                        ✓ {skill}
                      </span>
                    ))}
                    {missingSkills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs text-amber-900"
                      >
                        + {skill} to highlight
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="space-y-4 border-t border-line pt-6">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setIsModalOpen(true)}
                className="rounded-full bg-sky-deep px-6 py-3 text-sm font-semibold text-white shadow-sm transition-opacity hover:opacity-90"
              >
                Tailor Resume
              </button>
              <Link
                href={`/cv-customizer?jobId=${job.id}`}
                className="rounded-full border border-line bg-white px-5 py-3 text-sm font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink"
              >
                Open in Resume Editor →
              </Link>
            </div>

            {selectedProfile && (
              <PdfExportBar
                profile={selectedProfile}
                company={job.company}
                jobTitle={job.title}
              />
            )}
          </div>
            </>
          )}
        </section>
      </motion.div>

      {!isGuest && (
        <TailoringSessionModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          job={job}
          profiles={profiles}
          initialProfileId={selectedProfileId}
          onProfileSaved={(saved) => {
            void handleProfileSaved(saved);
          }}
        />
      )}
    </>
  );
}
