"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { CompanyBadge } from "./CompanyBadge";
import { CountryFlag } from "@/components/geo";
import { MatchScoreDial } from "@/components/jobs/MatchScoreDial";
import { FreshnessBadge } from "@/components/jobs/FreshnessBadge";
import { TailoringSessionModal } from "@/components/cv/TailoringSessionWorkspace";
import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import { computeTailoringPotential } from "@/lib/tailoring-potential";
import type {
  CloudResumeProfile,
  JobPosting,
  ResumeProfile,
  MultidimensionalScoreBreakdown,
} from "@/lib/types";
import {
  fetchResumeProfiles,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import { evaluateUnifiedJobMatch } from "@/lib/scoring";
import { getSectorById } from "@/lib/sectors";
import type { CandidateDashboardContext } from "@/lib/dashboard-jobs";
import { buildJobTailorPath, buildGuestAuthHref } from "@/lib/redirect-next";
import { isDirectEmployerUrl } from "@/lib/discovery/source-classification";
import { buildDeterministicCompanyProfile } from "@/lib/company-profile";
import {
  extractStructuredJobSections,
  parseJobDescriptionBlocks,
} from "@/lib/job-description";
import {
  formatJobPostedDate,
  getEmploymentTypeLabel,
  getWorkplaceTypeLabel,
} from "@/lib/job-feed-format";

export interface JobBoardDetailProps {
  job: JobPosting;
  allJobs?: JobPosting[];
  isLoadingDescription?: boolean;
  onBack: () => void;
  onSelectJob?: (jobId: string) => void;
  /**
   * Hook point for downstream #46 (Slide-over AI Tailoring Session Drawer).
   * When provided for signed-in users, clicking "Customize Your Resume" invokes
   * this callback instead of mounting the legacy modal fallback.
   */
  onCustomizeResume?: (job: JobPosting) => void;
  profiles?: CloudResumeProfile[];
  activeProfile?: CloudResumeProfile | null;
  careerMemories?: CareerMemoryRecord[];
  candidate?: CandidateDashboardContext | null;
  isGuest?: boolean;
  isLiked?: boolean;
  isApplied?: boolean;
  onToggleLike?: (jobId: string, nextLiked: boolean) => void;
  onToggleApplied?: (jobId: string, nextApplied: boolean) => void;
  onProfilesUpdated?: (payload: ResumeProfilesPayload) => void;
}

function getHostnameLabel(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return null;
  }
}

export function JobBoardDetail({
  job,
  allJobs = [],
  isLoadingDescription = false,
  onBack,
  onSelectJob,
  onCustomizeResume,
  profiles: propProfiles,
  activeProfile: propActiveProfile,
  careerMemories = [],
  candidate = null,
  isGuest = false,
  isLiked: propIsLiked,
  isApplied: propIsApplied,
  onToggleLike,
  onToggleApplied,
  onProfilesUpdated,
}: JobBoardDetailProps) {
  const [activeTab, setActiveTab] = useState<"overview" | "company">("overview");
  const [isFallbackModalOpen, setIsFallbackModalOpen] = useState(false);
  const [localProfiles, setLocalProfiles] = useState<CloudResumeProfile[]>(
    propProfiles ?? []
  );
  const [tailorSuccess, setTailorSuccess] = useState<string | null>(null);
  const [showDidYouApplyPrompt, setShowDidYouApplyPrompt] = useState(false);
  const [showFullDescription, setShowFullDescription] = useState(false);

  const isLiked = propIsLiked ?? Boolean(job.isLiked);
  const isApplied = propIsApplied ?? Boolean(job.isApplied);

  // Reset per-job UI state when switching to a different Job Posting
  useEffect(() => {
    setActiveTab("overview");
    setTailorSuccess(null);
    setShowDidYouApplyPrompt(false);
    setShowFullDescription(false);
  }, [job.id]);

  useEffect(() => {
    if (isApplied) {
      setShowDidYouApplyPrompt(false);
    }
  }, [isApplied]);

  useEffect(() => {
    if (isGuest || propProfiles !== undefined) return;
    let cancelled = false;
    fetchResumeProfiles()
      .then((payload) => {
        if (cancelled) return;
        setLocalProfiles(payload.profiles);
      })
      .catch(() => {
        // Ignore if unauthenticated
      });
    return () => {
      cancelled = true;
    };
  }, [isGuest, propProfiles]);

  const profiles = propProfiles ?? localProfiles;
  const selectedProfile =
    propActiveProfile !== undefined
      ? propActiveProfile
      : profiles.find((p) => p.isActive) ?? profiles[0] ?? null;

  const unifiedMatch =
    !isGuest && selectedProfile
      ? evaluateUnifiedJobMatch(selectedProfile, job, {
          candidateCitizenship: candidate?.primaryCitizenship,
          secondaryCitizenship: candidate?.secondaryCitizenship,
        })
      : null;
  const matchBreakdown: MultidimensionalScoreBreakdown | null =
    unifiedMatch?.breakdown ?? null;

  const tailoringPotential = useMemo(() => {
    if (isGuest || !selectedProfile || !matchBreakdown) {
      return job.tailoringPotential ?? null;
    }
    if (careerMemories.length === 0) {
      return job.tailoringPotential ?? null;
    }
    const res = computeTailoringPotential(
      selectedProfile,
      job,
      careerMemories,
      {
        candidateCitizenship: candidate?.primaryCitizenship,
        secondaryCitizenship: candidate?.secondaryCitizenship,
      },
      matchBreakdown
    );
    return res.delta > 0 || res.coveredMissingSkills.length > 0 ? res : null;
  }, [
    isGuest,
    selectedProfile,
    matchBreakdown,
    careerMemories,
    job,
    candidate?.primaryCitizenship,
    candidate?.secondaryCitizenship,
  ]);

  const memorySkillSet = useMemo(
    () =>
      new Set(
        (tailoringPotential?.coveredMissingSkills ?? []).map((s) =>
          s.toLowerCase()
        )
      ),
    [tailoringPotential]
  );

  const displayScore = unifiedMatch ? unifiedMatch.matchScore : job.matchScore;
  const matchedSkills = unifiedMatch
    ? unifiedMatch.checklist.presentKeywords
    : job.keySkillsMatched;
  const missingSkills = unifiedMatch
    ? unifiedMatch.checklist.missingKeywords
    : job.requiredSkills ?? job.keySkillsMissing;

  const isClosed = job.status === "closed";
  const sectorDisplayName = job.sector
    ? getSectorById(job.sector)?.name ?? null
    : null;
  const workplaceLabel = getWorkplaceTypeLabel(job.workplaceType, job.remote);
  const employmentLabel = getEmploymentTypeLabel(job);
  const dateInfo = formatJobPostedDate({
    postedAt: job.postedAt,
    firstSeenAt: job.firstSeenAt,
  });
  const directEmployer = isDirectEmployerUrl(job.url, job.company);
  const urlHost = getHostnameLabel(job.url);

  const rawDescriptionSource = job.descriptionHtml || job.description;
  const structuredSummary = useMemo(
    () => extractStructuredJobSections(rawDescriptionSource),
    [rawDescriptionSource]
  );
  const descriptionBlocks = useMemo(
    () => parseJobDescriptionBlocks(rawDescriptionSource),
    [rawDescriptionSource]
  );

  const companyProfile = useMemo(
    () =>
      buildDeterministicCompanyProfile(
        job.company,
        allJobs.length > 0 ? allJobs : [job],
        job.id
      ),
    [job, allJobs]
  );

  const handleCustomizeClick = () => {
    if (onCustomizeResume) {
      onCustomizeResume(job);
      return;
    }
    setIsFallbackModalOpen(true);
  };

  const handleProfileSaved = async (updatedProfile: ResumeProfile) => {
    setTailorSuccess(`Tailored and saved "${updatedProfile.name}".`);
    try {
      const payload = await fetchResumeProfiles();
      if (onProfilesUpdated) {
        onProfilesUpdated(payload);
      } else {
        setLocalProfiles(payload.profiles);
      }
    } catch {
      // Non-fatal refresh failure
    }
  };

  const flagCode =
    job.workplaceType === "remote" && !job.countryCode
      ? "Remote"
      : job.countryCode || "MX";

  return (
    <>
      <motion.div
        key={job.id}
        data-testid="job-detail-card"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16, ease: "easeOut" }}
        className="flex max-h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-md shadow-ink/5"
      >
        {/* Top Utility Bar: Back/Close + Direct Employer + Mark Applied + Original Employer Link */}
        <div
          data-testid="job-detail-top-bar"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-raised/45 px-5 py-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1 text-xs font-semibold text-slate transition-colors hover:border-sky-deep/35 hover:text-ink"
            >
              <span className="lg:hidden">← Back to Job Feed</span>
              <span className="hidden lg:inline">✕ Close</span>
            </button>
            {directEmployer && (
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Direct employer
              </span>
            )}
            {!isGuest && (
              <button
                type="button"
                data-testid="job-detail-applied-btn"
                aria-pressed={isApplied}
                onClick={() => onToggleApplied?.(job.id, !isApplied)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  isApplied
                    ? "border-emerald-600 bg-emerald-600 text-white shadow-2xs hover:bg-emerald-700"
                    : "border-line bg-white text-slate hover:border-sky-deep/35 hover:text-ink"
                }`}
              >
                {isApplied ? "Applied" : "Mark Applied"}
              </button>
            )}
          </div>

          {job.url && (
            <a
              href={job.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/25 bg-white px-3.5 py-1 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:border-sky-deep hover:bg-sky-soft/45"
            >
              <span className="truncate max-w-[220px]">
                Original post{urlHost ? ` · ${urlHost}` : ""}
              </span>
              <span aria-hidden="true">↗</span>
            </a>
          )}
        </div>

        {/* Jobright-Style Header */}
        <div className="shrink-0 border-b border-line px-5 py-5 sm:px-6">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
            <div className="flex min-w-0 flex-1 items-start gap-3.5">
              <CompanyBadge company={job.company} sourceUrl={job.url} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2
                    className={`font-display text-xl font-bold leading-tight tracking-tight ${
                      isClosed ? "text-slate line-through" : "text-ink"
                    }`}
                  >
                    {job.title}
                  </h2>
                  {isClosed && (
                    <span className="rounded-full bg-slate/15 px-2.5 py-0.5 text-xs font-semibold text-slate">
                      Closed
                    </span>
                  )}
                  <FreshnessBadge verdict={job.freshnessVerdict} />
                  <span
                    className={`text-xs font-medium ${
                      dateInfo.isEmployerDateListed ? "text-slate" : "text-slate/85"
                    }`}
                  >
                    {dateInfo.detailLabel}
                  </span>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate">
                  <button
                    type="button"
                    onClick={() => setActiveTab("company")}
                    className="font-semibold text-ink hover:text-sky-deep hover:underline"
                  >
                    {job.company}
                  </button>
                  <span aria-hidden="true" className="text-slate/45">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CountryFlag code={flagCode} size="xs" />
                    <span>{job.location}</span>
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded-full border border-line bg-surface-raised px-2.5 py-0.5 font-semibold text-ink/85">
                    {workplaceLabel}
                  </span>
                  <span className="rounded-full border border-line bg-white px-2.5 py-0.5 font-medium text-slate">
                    {employmentLabel}
                  </span>
                  {sectorDisplayName && (
                    <span className="rounded-full bg-sky-soft px-2.5 py-0.5 font-semibold text-sky-deep">
                      {sectorDisplayName}
                    </span>
                  )}
                  {typeof job.experienceYears === "number" && job.experienceYears > 0 ? (
                    <span className="rounded-full border border-line bg-white px-2.5 py-0.5 font-medium text-slate">
                      {job.experienceYears}+ yrs exp
                    </span>
                  ) : job.experienceYears === 0 ? (
                    <span className="rounded-full border border-line bg-white px-2.5 py-0.5 font-medium text-slate">
                      Entry / 0 yrs
                    </span>
                  ) : job.experienceUnlisted ? (
                    <span className="rounded-full border border-dashed border-line bg-surface-raised/60 px-2.5 py-0.5 font-medium text-slate">
                      Experience unlisted
                    </span>
                  ) : null}
                  {job.itarRestricted &&
                    (matchBreakdown?.itarCleared ? (
                      <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 font-semibold uppercase tracking-wide text-emerald-800">
                        ITAR Eligible
                      </span>
                    ) : (
                      <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 font-semibold uppercase tracking-wide text-amber-900">
                        ITAR / US Person
                      </span>
                    ))}
                </div>
              </div>
            </div>

            {/* Right Header Controls: Like Heart + Match Score Dial + Customize Your Resume CTA */}
            <div className="flex shrink-0 flex-wrap items-center gap-3.5 xl:flex-nowrap">
              <button
                type="button"
                data-testid="job-detail-like-btn"
                aria-label={isLiked ? "Unlike job" : "Like job"}
                aria-pressed={isLiked}
                title={isLiked ? "Remove from Liked" : "Save to Liked"}
                onClick={() => onToggleLike?.(job.id, !isLiked)}
                className={`flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
                  isLiked
                    ? "border-rose-200 bg-rose-50 text-rose-500 hover:bg-rose-100"
                    : "border-line bg-white text-slate/70 hover:border-rose-200 hover:text-rose-500"
                }`}
              >
                <svg
                  viewBox="0 0 20 20"
                  fill={isLiked ? "currentColor" : "none"}
                  stroke="currentColor"
                  strokeWidth="1.7"
                  aria-hidden="true"
                  className="h-4 w-4"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M3.172 5.172a4 4 0 0 1 5.656 0L10 6.343l1.172-1.171a4 4 0 1 1 5.656 5.656L10 17.657l-6.828-6.829a4 4 0 0 1 0-5.656Z"
                  />
                </svg>
              </button>

              {!isGuest && (
                <div className="flex flex-col items-end gap-1">
                  <MatchScoreDial
                    score={displayScore}
                    size="md"
                    hasResume={Boolean(selectedProfile)}
                  />
                  {selectedProfile &&
                    tailoringPotential &&
                    tailoringPotential.delta > 0 && (
                      <span
                        title={`Verified Career Memory covers: ${tailoringPotential.coveredMissingSkills.join(", ")}`}
                        className="rounded-full border border-sky-deep/25 bg-sky-soft/75 px-2.5 py-0.5 text-[10px] font-semibold text-sky-deep"
                      >
                        +{tailoringPotential.delta}% with Career Memory
                      </span>
                    )}
                </div>
              )}

              {isGuest ? (
                <Link
                  href={buildGuestAuthHref(buildJobTailorPath(job.id), "signup")}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-sky-deep px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-sky-deep/20 transition-all hover:bg-sky hover:shadow-md"
                >
                  <span>Customize Your Resume</span>
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={handleCustomizeClick}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-sky-deep px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-sky-deep/20 transition-all hover:bg-sky hover:shadow-md"
                >
                  <span>Customize Your Resume</span>
                </button>
              )}
            </div>
          </div>

          {/* Overview / Company Tab Bar */}
          <div
            role="tablist"
            aria-label="Job Posting detail sections"
            className="mt-5 flex items-center gap-6 border-t border-line/70 pt-3"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "overview"}
              onClick={() => setActiveTab("overview")}
              className={`relative pb-1.5 text-sm font-semibold transition-colors ${
                activeTab === "overview"
                  ? "text-sky-deep"
                  : "text-slate hover:text-ink"
              }`}
            >
              Overview
              {activeTab === "overview" && (
                <span className="absolute inset-x-0 -bottom-0.5 h-0.5 rounded-full bg-sky-deep" />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "company"}
              onClick={() => setActiveTab("company")}
              className={`relative inline-flex items-center gap-1.5 pb-1.5 text-sm font-semibold transition-colors ${
                activeTab === "company"
                  ? "text-sky-deep"
                  : "text-slate hover:text-ink"
              }`}
            >
              <span>Company</span>
              <span className="rounded-full bg-surface-raised px-1.5 py-0.5 text-[10px] font-semibold text-slate">
                {companyProfile.openRoleCount}
              </span>
              {activeTab === "company" && (
                <span className="absolute inset-x-0 -bottom-0.5 h-0.5 rounded-full bg-sky-deep" />
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Tab Body */}
        <div
          data-testid="job-detail-body-scroll"
          className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6"
        >
          {tailorSuccess && (
            <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
              <span>✓ {tailorSuccess}</span>
              <Link
                href={`/cv-customizer?jobId=${encodeURIComponent(job.id)}`}
                className="font-semibold underline hover:text-emerald-950"
              >
                Open CV →
              </Link>
            </div>
          )}

          {activeTab === "overview" ? (
            <div role="tabpanel" aria-label="Overview" className="space-y-6">
              {isGuest && (
                <div className="flex flex-col gap-3 rounded-2xl border border-sky-deep/15 bg-gradient-to-r from-sky-soft/45 to-white p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <span className="inline-flex rounded-full bg-sky-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-deep">
                      Guest Preview
                    </span>
                    <p className="mt-1 text-xs leading-relaxed text-slate">
                      Sign up free to compute your 0–100 Match Score against your
                      Active Resume and tailor your CV with your BYOK Key.
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Link
                      href={buildGuestAuthHref(buildJobTailorPath(job.id), "signup")}
                      className="rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky"
                    >
                      Sign up
                    </Link>
                    <Link
                      href={buildGuestAuthHref(buildJobTailorPath(job.id), "login")}
                      className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-raised"
                    >
                      Sign in
                    </Link>
                  </div>
                </div>
              )}

              {matchBreakdown?.itarDetails && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                    matchBreakdown.itarCleared
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-amber-200 bg-amber-50 text-amber-900"
                  }`}
                >
                  {matchBreakdown.itarDetails}
                </div>
              )}

              {/* Concise Requirement / Keyword Highlights */}
              {(matchedSkills.length > 0 || missingSkills.length > 0) && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                      {isGuest
                        ? "Key Skills Mentioned"
                        : "Skills & Keyword Highlights"}
                    </h3>
                    {!isGuest && selectedProfile && (
                      <span className="inline-flex min-w-0 max-w-[55%] items-center gap-1 text-[11px] font-medium text-slate">
                        <span className="shrink-0">vs.</span>
                        <strong
                          title={selectedProfile.name}
                          className="min-w-0 truncate text-ink"
                        >
                          {selectedProfile.name}
                        </strong>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {isGuest ? (
                      [...matchedSkills, ...missingSkills].map((skill) => (
                        <span
                          key={skill}
                          className="rounded-full bg-sky-soft/75 px-2.5 py-1 text-xs font-medium text-sky-deep"
                        >
                          {skill}
                        </span>
                      ))
                    ) : (
                      <>
                        {matchedSkills.map((skill) => (
                          <span
                            key={`m-${skill}`}
                            className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800"
                          >
                            ✓ {skill}
                          </span>
                        ))}
                        {missingSkills.map((skill) => {
                          const inCareerMemory = memorySkillSet.has(
                            skill.toLowerCase()
                          );
                          return (
                            <span
                              key={`x-${skill}`}
                              title={
                                inCareerMemory
                                  ? "Covered by your verified Career Memory — ready to tailor into your CV"
                                  : undefined
                              }
                              className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                                inCareerMemory
                                  ? "border-sky-deep/35 bg-sky-soft/65 text-sky-deep"
                                  : "border-amber-200 bg-amber-50 text-amber-900"
                              }`}
                            >
                              + {skill}
                              {inCareerMemory ? " · Career Memory" : ""}
                            </span>
                          );
                        })}
                      </>
                    )}
                  </div>
                </section>
              )}

              {/* Structured Semantic Job Description */}
              <section className="space-y-3 border-t border-line pt-5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                  Role Overview
                </h3>

                {isLoadingDescription ? (
                  <div
                    data-testid="job-description-loading"
                    className="space-y-2.5 py-2"
                    aria-busy="true"
                  >
                    <div className="h-3.5 w-3/4 animate-pulse rounded bg-surface-raised" />
                    <div className="h-3.5 w-full animate-pulse rounded bg-surface-raised" />
                    <div className="h-3.5 w-5/6 animate-pulse rounded bg-surface-raised" />
                    <p className="pt-1 text-xs text-slate">
                      Loading full Job Posting description...
                    </p>
                  </div>
                ) : structuredSummary.hasStructuredBullets ? (
                  <div className="space-y-4">
                    {structuredSummary.sections.map((section, sectionIdx) => (
                      <div
                        key={section.id ?? `${section.key}-${sectionIdx}`}
                        className="rounded-xl border border-line/80 bg-surface-raised/35 p-3.5"
                      >
                        <h4 className="font-display text-xs font-bold uppercase tracking-wider text-ink">
                          {section.title}
                        </h4>
                        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink/90 marker:text-sky-deep/75">
                          {section.bullets.map((bullet, bulletIdx) => (
                            <li key={`${section.id ?? section.key}-${bulletIdx}`}>{bullet}</li>
                          ))}
                        </ul>
                      </div>
                    ))}

                    {descriptionBlocks.length > 0 && (
                      <div className="pt-1">
                        <button
                          type="button"
                          aria-expanded={showFullDescription}
                          onClick={() => setShowFullDescription((prev) => !prev)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:bg-surface-raised"
                        >
                          <span>
                            {showFullDescription
                              ? "Hide full original description"
                              : "Show full original description"}
                          </span>
                          <span aria-hidden="true">
                            {showFullDescription ? "▴" : "▾"}
                          </span>
                        </button>

                        {showFullDescription && (
                          <div className="mt-3 space-y-3.5 rounded-xl border border-line/70 bg-white p-4 text-sm leading-relaxed text-ink/90">
                            {descriptionBlocks.map((block, index) => {
                              if (block.type === "heading") {
                                return (
                                  <h4
                                    key={`h-${index}`}
                                    className="pt-2 font-display text-sm font-bold tracking-tight text-ink first:pt-0"
                                  >
                                    {block.text}
                                  </h4>
                                );
                              }
                              if (block.type === "list") {
                                return (
                                  <ul
                                    key={`ul-${index}`}
                                    className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink/90 marker:text-sky-deep/75"
                                  >
                                    {block.items.map((item, itemIdx) => (
                                      <li key={`li-${index}-${itemIdx}`}>{item}</li>
                                    ))}
                                  </ul>
                                );
                              }
                              return (
                                <p key={`p-${index}`} className="text-sm leading-relaxed text-ink/90">
                                  {block.text}
                                </p>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : descriptionBlocks.length > 0 ? (
                  <div className="space-y-3.5 text-sm leading-relaxed text-ink/90">
                    {descriptionBlocks.map((block, index) => {
                      if (block.type === "heading") {
                        return (
                          <h4
                            key={`h-${index}`}
                            className="pt-2 font-display text-sm font-bold tracking-tight text-ink first:pt-0"
                          >
                            {block.text}
                          </h4>
                        );
                      }
                      if (block.type === "list") {
                        return (
                          <ul
                            key={`ul-${index}`}
                            className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink/90 marker:text-sky-deep/75"
                          >
                            {block.items.map((item, itemIdx) => (
                              <li key={`li-${index}-${itemIdx}`}>{item}</li>
                            ))}
                          </ul>
                        );
                      }
                      return (
                        <p key={`p-${index}`} className="text-sm leading-relaxed text-ink/90">
                          {block.text}
                        </p>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-slate">
                    No full description was captured for this Job Posting. Use the
                    original employer link above to view complete role details.
                  </p>
                )}
              </section>
            </div>
          ) : (
            /* 100% Deterministic Company Tab — Zero AI Calls */
            <div role="tabpanel" aria-label="Company" className="space-y-6">
              <div className="rounded-2xl border border-line bg-surface-raised/40 p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <CompanyBadge
                      company={companyProfile.companyName}
                      sourceUrl={companyProfile.links.websiteUrl ?? job.url}
                      size="lg"
                    />
                    <div>
                      <h3 className="font-display text-lg font-bold text-ink">
                        {companyProfile.companyName}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate">
                        {companyProfile.openRoleCount} active{" "}
                        {companyProfile.openRoleCount === 1
                          ? "Job Posting"
                          : "Job Postings"}{" "}
                        observed in FlowFRU
                      </p>
                    </div>
                  </div>

                  {/* Deterministic Employer Links */}
                  <div className="flex flex-wrap items-center gap-2">
                    {companyProfile.links.websiteUrl && (
                      <a
                        href={companyProfile.links.websiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:text-sky-deep"
                      >
                        Website ↗
                      </a>
                    )}
                    {companyProfile.links.careersUrl && (
                      <a
                        href={companyProfile.links.careersUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full border border-sky-deep/25 bg-sky-soft/50 px-3 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft"
                      >
                        Careers / ATS ↗
                      </a>
                    )}
                    <a
                      href={companyProfile.links.linkedinUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:text-sky-deep"
                    >
                      LinkedIn ↗
                    </a>
                  </div>
                </div>
              </div>

              {/* Observed Locations & Active Sectors */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-line bg-white p-4">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Observed Hiring Locations
                  </h4>
                  {companyProfile.observedLocations.length > 0 ? (
                    <ul className="mt-3 space-y-2">
                      {companyProfile.observedLocations.map((loc) => (
                        <li
                          key={`${loc.countryCode}-${loc.location}`}
                          className="flex items-center justify-between gap-2 text-xs text-ink"
                        >
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <CountryFlag code={loc.countryCode} size="xs" />
                            <span className="truncate">{loc.location}</span>
                          </span>
                          <span className="shrink-0 rounded-full bg-surface-raised px-2 py-0.5 text-[11px] font-semibold text-slate">
                            {loc.count}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-slate">No locations indexed yet.</p>
                  )}
                </div>

                <div className="space-y-4 rounded-2xl border border-line bg-white p-4">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate">
                      Active Sectors
                    </h4>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {companyProfile.activeSectors.length > 0 ? (
                        companyProfile.activeSectors.map((sec) => (
                          <span
                            key={sec.id}
                            className="inline-flex items-center gap-1 rounded-full bg-sky-soft px-2.5 py-1 text-xs font-semibold text-sky-deep"
                          >
                            <span>{sec.name}</span>
                            <span className="text-[10px] opacity-80">({sec.count})</span>
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-slate">General</span>
                      )}
                    </div>
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate">
                      Workplace &amp; Employment Modes
                    </h4>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[
                        ...companyProfile.workplaceTypes,
                        ...companyProfile.employmentTypes,
                      ].map((mode) => (
                        <span
                          key={mode}
                          className="rounded-full border border-line bg-surface-raised/60 px-2.5 py-0.5 text-[11px] font-medium text-ink/85"
                        >
                          {mode}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Other Open Job Postings at Same Employer */}
              <section className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate">
                  Other Open Job Postings at {companyProfile.companyName}
                </h4>

                {companyProfile.otherOpenJobs.length > 0 ? (
                  <div className="space-y-2">
                    {companyProfile.otherOpenJobs.map((other) => (
                      <button
                        key={other.id}
                        type="button"
                        onClick={() => onSelectJob?.(other.id)}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-white px-4 py-3 text-left transition-all hover:border-sky-deep/40 hover:bg-surface-raised/50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-display text-sm font-semibold text-ink">
                            {other.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate">
                            <span className="inline-flex items-center gap-1.5">
                              <CountryFlag
                                code={other.countryCode || "MX"}
                                size="xs"
                              />
                              <span className="truncate max-w-[220px]">
                                {other.location}
                              </span>
                            </span>
                            <span>·</span>
                            <span>
                              {getWorkplaceTypeLabel(
                                other.workplaceType,
                                other.remote
                              )}
                            </span>
                            <span>·</span>
                            <span>
                              {
                                formatJobPostedDate({
                                  postedAt: other.postedAt,
                                  firstSeenAt: other.firstSeenAt,
                                }).compactLabel
                              }
                            </span>
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-semibold text-sky-deep">
                          View →
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-line bg-surface-raised/35 px-4 py-4 text-xs text-slate">
                    This is currently the only active Job Posting indexed for{" "}
                    <strong className="text-ink">{companyProfile.companyName}</strong>{" "}
                    in FlowFRU.
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        {/* Pinned Card Footer with Crisp Border */}
        <div
          data-testid="job-detail-footer"
          className="shrink-0 border-t border-line bg-surface-raised/35 px-5 py-3.5 sm:px-6"
        >
          {showDidYouApplyPrompt && !isApplied && !isGuest && (
            <div
              data-testid="did-you-apply-prompt"
              className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-deep/25 bg-sky-soft/50 px-3.5 py-2 text-xs"
            >
              <span className="font-medium text-ink">
                Did you apply to <strong>{job.title}</strong>?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onToggleApplied?.(job.id, true);
                    setShowDidYouApplyPrompt(false);
                  }}
                  className="rounded-full bg-sky-deep px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-sky"
                >
                  Yes, I applied
                </button>
                <button
                  type="button"
                  onClick={() => setShowDidYouApplyPrompt(false)}
                  className="rounded-full border border-line bg-white px-3 py-1 text-xs font-semibold text-slate transition-colors hover:text-ink"
                >
                  Not yet
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {job.applyMethod === "email" && job.recruiterEmail ? (
                <a
                  href={`mailto:${job.recruiterEmail}?subject=${encodeURIComponent(`Application: ${job.title}`)}`}
                  data-testid="job-detail-email-recruiter-btn"
                  onClick={() => {
                    if (!isGuest && !isApplied) {
                      setShowDidYouApplyPrompt(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/30 bg-sky-soft/70 px-4 py-2 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-deep hover:text-white"
                >
                  <span>Email Recruiter</span>
                  <span aria-hidden="true">✉</span>
                </a>
              ) : null}

              {job.url ? (
                <a
                  href={job.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    if (!isGuest && !isApplied) {
                      setShowDidYouApplyPrompt(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink shadow-2xs transition-colors hover:border-sky-deep/40 hover:bg-surface-raised"
                >
                  <span>Apply on employer site</span>
                  <span aria-hidden="true">↗</span>
                </a>
              ) : job.applyMethod === "email" && job.recruiterEmail ? null : (
                <span className="text-xs text-slate">via {job.source}</span>
              )}
            </div>

            {isGuest ? (
              <Link
                href={buildGuestAuthHref(buildJobTailorPath(job.id), "signup")}
                className="inline-flex items-center gap-1.5 rounded-full bg-sky-soft px-4 py-2 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
              >
                Customize Your Resume →
              </Link>
            ) : (
              <button
                type="button"
                onClick={handleCustomizeClick}
                className="inline-flex items-center gap-1.5 rounded-full bg-sky-soft px-4 py-2 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
              >
                Customize Your Resume →
              </button>
            )}
          </div>
        </div>
      </motion.div>

      {/* Fallback modal only used when #46 slide-over drawer callback is not yet mounted */}
      {!isGuest && !onCustomizeResume && (
        <TailoringSessionModal
          isOpen={isFallbackModalOpen}
          onClose={() => setIsFallbackModalOpen(false)}
          job={job}
          profiles={profiles}
          careerMemories={careerMemories}
          initialProfileId={selectedProfile?.id ?? ""}
          onProfileSaved={(saved) => {
            void handleProfileSaved(saved);
          }}
        />
      )}
    </>
  );
}
