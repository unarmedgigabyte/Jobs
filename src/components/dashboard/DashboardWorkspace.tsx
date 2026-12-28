"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  mergeCareerMemories,
  type CareerMemoryRecord,
} from "@/lib/career-memory-types";
import {
  PENDING_TAILORED_CV_ACCEPTED_EVENT,
  type AcceptPendingTailoredCvResponse,
} from "@/lib/pending-tailored-cv-client";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import type { LanguageProficiencyEntry } from "@/lib/structured-resume";
import {
  RESUME_PROFILES_CHANGED_EVENT,
  setActiveCloudResumeProfile,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import {
  DEFAULT_CANDIDATE_DASHBOARD_CONTEXT,
  upsertJobPostingInFeed,
  type CandidateDashboardContext,
} from "@/lib/dashboard-jobs";
import { createInitialJobSelectionState } from "@/lib/job-feed-selection";
import type { FeedPageSize } from "@/lib/feed-pagination";
import { JobBoard } from "./JobBoard";
import { CvPanel } from "./CvPanel";
import { ManualJobEntryModal } from "./ManualJobEntryModal";
import { TailoringSessionDrawer } from "@/components/cv";

export interface DashboardWorkspaceProps {
  jobs: JobPosting[];
  savedJobs?: JobPosting[];
  initialPage?: number;
  initialPageSize?: FeedPageSize;
  totalCount?: number;
  totalPages?: number;
  totalPublicJobs?: number;
  hasMorePublicJobs?: boolean;
  fullName: string | null;
  initialProfiles: CloudResumeProfile[];
  initialActiveProfileId: string | null;
  careerMemories?: CareerMemoryRecord[];
  candidate?: CandidateDashboardContext;
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  isGuest?: boolean;
  initialRole?: string;
  initialLocation?: string;
  initialExperience?: string;
  initialJobId?: string | null;
  /** Optional hook point for downstream #46 (Slide-over AI Tailoring Session Drawer). */
  onCustomizeResume?: (job: JobPosting) => void;
}

export function DashboardWorkspace({
  jobs,
  savedJobs = [],
  initialPage,
  initialPageSize,
  totalCount,
  totalPages,
  totalPublicJobs,
  hasMorePublicJobs = false,
  fullName,
  initialProfiles,
  initialActiveProfileId,
  careerMemories = [],
  candidate = DEFAULT_CANDIDATE_DASHBOARD_CONTEXT,
  candidateLanguages,
  isGuest = false,
  initialRole = "",
  initialLocation = "",
  initialExperience = "",
  initialJobId = null,
  onCustomizeResume,
}: DashboardWorkspaceProps) {
  const [feedJobs, setFeedJobs] = useState<JobPosting[]>(jobs);
  const [savedFeedJobs, setSavedFeedJobs] = useState<JobPosting[]>(savedJobs);
  const [profiles, setProfiles] = useState<CloudResumeProfile[]>(initialProfiles);
  const [liveCareerMemories, setLiveCareerMemories] =
    useState<CareerMemoryRecord[]>(careerMemories);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(
    initialActiveProfileId ??
      initialProfiles.find((profile) => profile.isActive)?.id ??
      initialProfiles[0]?.id ??
      null
  );
  const [isSwitchingResume, setIsSwitchingResume] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [isSplitScreenOpen, setIsSplitScreenOpen] = useState(
    Boolean(
      createInitialJobSelectionState(initialJobId, jobs, savedJobs).selectedId
    )
  );
  const [tailoringJob, setTailoringJob] = useState<JobPosting | null>(null);
  const [isAddJobOpen, setIsAddJobOpen] = useState(false);
  const [focusJobId, setFocusJobId] = useState<string | null>(null);

  useEffect(() => {
    setFeedJobs(jobs);
  }, [jobs]);

  useEffect(() => {
    setSavedFeedJobs(savedJobs);
  }, [savedJobs]);

  useEffect(() => {
    setLiveCareerMemories(careerMemories);
  }, [careerMemories]);

  useEffect(() => {
    if (isGuest) return;
    const handleExternalChange = (event: Event) => {
      const detail = (event as CustomEvent<ResumeProfilesPayload>).detail;
      if (!detail || !Array.isArray(detail.profiles)) return;
      setProfiles(detail.profiles);
      setActiveProfileId(detail.activeProfileId);
    };

    const handlePendingAccepted = (event: Event) => {
      const detail = (event as CustomEvent<AcceptPendingTailoredCvResponse>).detail;
      if (!detail || !Array.isArray(detail.savedMemories) || detail.savedMemories.length === 0) {
        return;
      }
      setLiveCareerMemories((prev) =>
        mergeCareerMemories(prev, detail.savedMemories)
      );
    };

    window.addEventListener(RESUME_PROFILES_CHANGED_EVENT, handleExternalChange);
    window.addEventListener(
      PENDING_TAILORED_CV_ACCEPTED_EVENT,
      handlePendingAccepted
    );
    return () => {
      window.removeEventListener(
        RESUME_PROFILES_CHANGED_EVENT,
        handleExternalChange
      );
      window.removeEventListener(
        PENDING_TAILORED_CV_ACCEPTED_EVENT,
        handlePendingAccepted
      );
    };
  }, [isGuest]);

  const activeProfile = isGuest
    ? null
    : profiles.find((profile) => profile.id === activeProfileId) ??
      profiles.find((profile) => profile.isActive) ??
      profiles[0] ??
      null;

  const handleSelectActiveProfile = useCallback(
    async (profileId: string) => {
      if (isGuest || !profileId) return;
      setIsSwitchingResume(true);
      setSwitchError(null);
      // Optimistically reflect selection for immediate Match Score recalculation
      setActiveProfileId(profileId);
      try {
        const payload = await setActiveCloudResumeProfile(profileId);
        setProfiles(payload.profiles);
        setActiveProfileId(payload.activeProfileId);
      } catch (err) {
        setSwitchError(
          err instanceof Error ? err.message : "Failed to switch Active Resume."
        );
      } finally {
        setIsSwitchingResume(false);
      }
    },
    [isGuest]
  );

  const handleProfilesUpdated = useCallback(
    (payload: ResumeProfilesPayload) => {
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
    },
    []
  );

  const handleCustomizeResume = useCallback(
    (job: JobPosting) => {
      if (isGuest) return;
      if (onCustomizeResume) {
        onCustomizeResume(job);
        return;
      }
      setTailoringJob(job);
    },
    [isGuest, onCustomizeResume]
  );

  const handleSelectionChange = useCallback((hasSelectedJob: boolean) => {
    setIsSplitScreenOpen(hasSelectedJob);
    if (!hasSelectedJob) {
      setFocusJobId(null);
    }
  }, []);

  const handleManualJobAdded = useCallback((savedJob: JobPosting) => {
    setSavedFeedJobs((prev) => upsertJobPostingInFeed(prev, savedJob));
    setFocusJobId(savedJob.id);
    setIsSplitScreenOpen(true);
    setIsAddJobOpen(false);
  }, []);

  return (
    <>
      <div
        className={
          isSplitScreenOpen
            ? "grid min-h-0 grid-cols-1 gap-8"
            : "grid grid-cols-1 gap-8 lg:grid-cols-[1fr_320px]"
        }
      >
        <JobBoard
          jobs={feedJobs}
          savedJobs={savedFeedJobs}
          initialPage={initialPage}
          initialPageSize={initialPageSize}
          totalCount={totalCount}
          totalPages={totalPages}
          totalPublicJobs={totalPublicJobs}
          hasMorePublicJobs={hasMorePublicJobs}
          profiles={profiles}
          activeProfile={activeProfile}
          careerMemories={liveCareerMemories}
          candidate={candidate}
          isGuest={isGuest}
          initialSearchQuery={initialRole}
          initialLocationQuery={initialLocation}
          initialExperienceLevel={initialExperience}
          initialSelectedJobId={initialJobId}
          externalSelectedJobId={focusJobId}
          onSelectActiveProfile={handleSelectActiveProfile}
          onProfilesUpdated={handleProfilesUpdated}
          onSelectionChange={handleSelectionChange}
          onAddJobClick={isGuest ? undefined : () => setIsAddJobOpen(true)}
          onCustomizeResume={handleCustomizeResume}
        />
        {!isSplitScreenOpen &&
          (isGuest ? (
            <aside className="flex h-full flex-col gap-4">
              <div className="rounded-2xl border border-sky-deep/15 bg-white p-6 shadow-md shadow-ink/5">
                <span className="inline-flex rounded-full bg-sky-soft px-2.5 py-0.5 text-[11px] font-semibold text-sky-deep">
                  Guest Preview
                </span>
                <h2 className="mt-3 font-display text-lg font-bold text-ink">
                  Unlock your full workspace
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate">
                  Browse roles, filter by location or experience, and open direct
                  employer postings freely. Create an account to score roles
                  against your CV and tailor resumes with your own BYOK Key.
                </p>
                <div className="mt-5 flex flex-col gap-2">
                  <Link
                    href="/signup?next=%2Fdashboard"
                    className="w-full rounded-full bg-sky-deep px-4 py-2.5 text-center text-sm font-semibold text-white transition-colors hover:bg-sky"
                  >
                    Sign up free
                  </Link>
                  <Link
                    href="/login?next=%2Fdashboard"
                    className="w-full rounded-full border border-line bg-white px-4 py-2 text-center text-sm font-medium text-ink transition-colors hover:bg-surface-raised"
                  >
                    Already have an account? Sign in
                  </Link>
                </div>
              </div>
            </aside>
          ) : (
            <CvPanel
              fullName={fullName}
              profiles={profiles}
              activeProfile={activeProfile}
              isSwitching={isSwitchingResume}
              switchError={switchError}
              onSelectActiveProfile={handleSelectActiveProfile}
            />
          ))}
      </div>

      {!isGuest && isAddJobOpen && (
        <ManualJobEntryModal
          isOpen={true}
          onClose={() => setIsAddJobOpen(false)}
          onJobAdded={handleManualJobAdded}
        />
      )}

      {!isGuest && tailoringJob && (
        <TailoringSessionDrawer
          isOpen={true}
          job={tailoringJob}
          profiles={profiles}
          activeProfile={activeProfile}
          careerMemories={liveCareerMemories}
          candidate={candidate}
          candidateLanguages={candidateLanguages}
          onClose={() => setTailoringJob(null)}
          onProfilesUpdated={handleProfilesUpdated}
          onCareerMemoriesUpdated={setLiveCareerMemories}
        />
      )}
    </>
  );
}
