"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { CompanyBadge } from "./CompanyBadge";
import { MatchDial } from "@/components/jobs/MatchDial";
import { OneClickPromptCopier } from "@/components/llm/OneClickPromptCopier";
import { TailoringDiffModal } from "@/components/cv/TailoringDiffModal";
import type { JobPosting, ResumeProfile, ApplicationStage, MultidimensionalScoreBreakdown } from "@/lib/types";
import {
  getResumeProfiles,
  getActiveProfileId,
  setActiveProfileId,
  getApplications,
  saveApplication,
} from "@/lib/resume-storage";
import { computeMultidimensionalMatchScore } from "@/lib/scoring";

export function JobBoardDetail({ job, onBack }: { job: JobPosting; onBack: () => void }) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [profiles, setProfiles] = useState<ResumeProfile[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [tailorSuccess, setTailorSuccess] = useState<string | null>(null);
  const [currentStage, setCurrentStage] = useState<ApplicationStage>("prospect");
  const [copiedOutreach, setCopiedOutreach] = useState(false);

  useEffect(() => {
    const allProfiles = getResumeProfiles();
    setProfiles(allProfiles);
    const activeId = getActiveProfileId() || allProfiles[0]?.id || "";
    setSelectedProfileId(activeId);

    // Load existing application record if any
    const apps = getApplications();
    const existing = apps.find((a) => a.jobId === job.id);
    if (existing) {
      setCurrentStage(existing.stage);
    }
  }, [job.id]);

  const selectedProfile =
    profiles.find((p) => p.id === selectedProfileId) || profiles[0];

  // Compute live Jobright multidimensional score if profile exists
  const matchBreakdown: MultidimensionalScoreBreakdown | null = selectedProfile
    ? computeMultidimensionalMatchScore(selectedProfile, job)
    : null;

  const displayScore = matchBreakdown ? matchBreakdown.overall : job.matchScore;

  const handleProfileSelect = (id: string) => {
    setSelectedProfileId(id);
    setActiveProfileId(id);
  };

  const handleProfileSaved = (updatedProfile: ResumeProfile) => {
    setTailorSuccess(`Successfully tailored and saved "${updatedProfile.name}"!`);
    const allProfiles = getResumeProfiles();
    setProfiles(allProfiles);
    setSelectedProfileId(updatedProfile.id);
  };

  const handleStageChange = (newStage: ApplicationStage) => {
    setCurrentStage(newStage);
    saveApplication({
      id: `app_${job.id}`,
      jobId: job.id,
      jobTitle: job.title,
      company: job.company,
      location: job.location,
      appliedDate: new Date().toISOString(),
      stage: newStage,
      resumeProfileId: selectedProfile?.id,
      resumeProfileName: selectedProfile?.name,
    });
  };

  // Generate ultra-concise LinkedIn recruiter outreach (≤200 chars)
  const generateLinkedInOutreach = (): string => {
    const role = job.title.slice(0, 30);
    const company = job.company.slice(0, 20);
    const msg = `Hi! I noticed the ${role} opening at ${company}. With my engineering background in ${selectedProfile?.targetRole || "aerospace"}, I'd love to connect!`;
    return msg.slice(0, 200);
  };

  const copyOutreach = () => {
    const msg = generateLinkedInOutreach();
    navigator.clipboard.writeText(msg);
    setCopiedOutreach(true);
    setTimeout(() => setCopiedOutreach(false), 2500);
  };

  const isClosed = job.status === "closed";

  return (
    <>
      <div className="rounded-2xl bg-white p-6 shadow-md shadow-ink/5 md:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <button
            onClick={onBack}
            className="text-sm text-slate hover:text-ink transition-colors font-medium"
          >
            ← Back to the board
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={copyOutreach}
              className="inline-flex items-center gap-1.5 rounded-full border border-sky-soft bg-sky-soft/40 px-3 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft"
              title="Copy concise LinkedIn outreach message (≤200 chars)"
            >
              <span>💬</span>
              <span>{copiedOutreach ? "Copied Outreach!" : "LinkedIn Outreach (≤200c)"}</span>
            </button>

            <OneClickPromptCopier
              params={{
                resumeText: selectedProfile?.content || "# Base Resume",
                jobTitle: job.title,
                company: job.company,
                jobDescription: job.description,
                location: job.location,
                keySkillsMatched: job.keySkillsMatched,
                keySkillsMissing: job.keySkillsMissing,
              }}
              variant="secondary"
              buttonLabel="1-Click Prompt"
            />
          </div>
        </div>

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

        <div className="flex items-start gap-4">
          <CompanyBadge company={job.company} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={`font-display text-2xl ${isClosed ? "text-slate line-through" : "text-ink"}`}>
                {job.title}
              </h2>
              {isClosed && (
                <span className="rounded-full bg-slate/15 px-2.5 py-0.5 text-xs font-semibold text-slate">
                  [Closed / Expired]
                </span>
              )}
              {job.itarRestricted && (
                <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider text-amber-900">
                  ITAR / US Person Required
                </span>
              )}
            </div>

            <p className="mt-1 text-sm text-slate">
              {job.company} · {job.location}
              {job.cluster && (
                <span className="ml-1.5 font-semibold text-sky-deep">({job.cluster} Cluster)</span>
              )}
              {job.remote ? " · Remote" : ""}
            </p>
            <p className="mt-1 text-xs text-slate">
              via {job.source} · posted {job.postedAt}
            </p>
          </div>
          <MatchDial score={displayScore} />
        </div>

        {/* Application Stage Pipeline Tracker */}
        <div className="rounded-2xl bg-surface p-4 border border-line">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate">
                Application Pipeline Stage:
              </span>
              <p className="text-xs text-slate/80 mt-0.5">
                Track your application journey and automate 7-day follow-ups.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(["prospect", "applied", "screening", "interview", "offer", "rejected"] as ApplicationStage[]).map(
                (stage) => (
                  <button
                    key={stage}
                    onClick={() => handleStageChange(stage)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold capitalize transition-all ${
                      currentStage === stage
                        ? "bg-sky-deep text-white shadow-sm"
                        : "bg-white text-slate border border-line hover:border-slate/40"
                    }`}
                  >
                    {stage}
                  </button>
                )
              )}
            </div>
          </div>
        </div>

        {/* Profile Target Selector */}
        {profiles.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-surface p-4 border border-line">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate">
                Select Base CV:
              </span>
              <select
                value={selectedProfileId}
                onChange={(e) => handleProfileSelect(e.target.value)}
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
              Target: <span className="font-semibold text-ink">{selectedProfile?.targetRole}</span>
            </div>
          </div>
        )}

        {/* Jobright.ai Multi-Dimensional Scoring Breakdown */}
        {matchBreakdown && (
          <div className="rounded-2xl border border-sky-soft/60 bg-gradient-to-br from-sky-soft/20 to-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-sky-deep flex items-center gap-1.5">
                <span>📊</span>
                <span>Jobright Multidimensional Match Breakdown</span>
              </h4>
              <span className="text-xs font-bold text-sky-deep">
                Overall: {matchBreakdown.overall}%
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Title & Seniority */}
              <div className="rounded-xl bg-white p-3 border border-line shadow-2xs">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-medium text-slate">Title &amp; Seniority</span>
                  <span className="font-bold text-ink">{matchBreakdown.titleSeniority.score}%</span>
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

              {/* Technical Skills */}
              <div className="rounded-xl bg-white p-3 border border-line shadow-2xs">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-medium text-slate">Technical &amp; Standards</span>
                  <span className="font-bold text-ink">{matchBreakdown.technicalSkills.score}%</span>
                </div>
                <div className="mt-1.5 h-1.5 w-full bg-slate/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-sky-deep rounded-full"
                    style={{ width: `${matchBreakdown.technicalSkills.score}%` }}
                  />
                </div>
                <p className="mt-2 text-2xs text-slate leading-tight">
                  {matchBreakdown.technicalSkills.standardsCovered.length > 0
                    ? `Standards: ${matchBreakdown.technicalSkills.standardsCovered.join(", ")}`
                    : "No specific domain standards detected"}
                </p>
              </div>

              {/* Experience Timeline */}
              <div className="rounded-xl bg-white p-3 border border-line shadow-2xs">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-medium text-slate">Experience Timeline</span>
                  <span className="font-bold text-ink">{matchBreakdown.experienceTimeline.score}%</span>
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

              {/* Education & Credentials */}
              <div className="rounded-xl bg-white p-3 border border-line shadow-2xs">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-medium text-slate">Education &amp; Certs</span>
                  <span className="font-bold text-ink">{matchBreakdown.educationCertifications.score}%</span>
                </div>
                <div className="mt-1.5 h-1.5 w-full bg-slate/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-sky-deep rounded-full"
                    style={{ width: `${matchBreakdown.educationCertifications.score}%` }}
                  />
                </div>
                <p className="mt-2 text-2xs text-slate leading-tight truncate" title={matchBreakdown.educationCertifications.details}>
                  {matchBreakdown.educationCertifications.details}
                </p>
              </div>
            </div>
          </div>
        )}

        {(job.keySkillsMatched.length > 0 || job.keySkillsMissing.length > 0) && (
          <div className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate">
              Required Skills &amp; Keywords
            </h4>
            <div className="flex flex-wrap gap-2">
              {job.keySkillsMatched.map((skill) => (
                <span
                  key={skill}
                  className="rounded-full bg-sky-soft px-2.5 py-1 text-xs text-sky-deep font-medium"
                >
                  ✓ {skill}
                </span>
              ))}
              {job.keySkillsMissing.map((skill) => (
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

        <div className="border-t border-line pt-6">
          <h3 className="text-xs font-medium uppercase tracking-wide text-slate">
            Full description
          </h3>
          {job.description ? (
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ink">
              {job.description}
            </p>
          ) : (
            <p className="mt-3 text-sm text-slate">
              No description was captured for this listing — check the real posting below.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-line">
          {/* Open Interactive Tailoring Modal */}
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-full bg-sky-deep px-6 py-3 text-sm font-semibold text-white shadow-sm transition-opacity hover:opacity-90"
          >
            <span>✨</span>
            <span>Tailor Resume for this Job</span>
          </button>

          <Link
            href={`/cv-customizer?jobId=${job.id}`}
            className="inline-block rounded-full border border-line bg-white px-5 py-3 text-sm font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink"
          >
            Full CV Customizer &rarr;
          </Link>

          {job.url && (
            <a
              href={job.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block rounded-full border border-line bg-white px-5 py-3 text-sm font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink"
            >
              View original listing ↗
            </a>
          )}
        </div>
      </div>

      <TailoringDiffModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        job={job}
        initialProfileId={selectedProfileId}
        onProfileSaved={handleProfileSaved}
      />
    </>
  );
}
