"use client";

import { useCallback, useEffect, useState } from "react";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import {
  RESUME_PROFILES_CHANGED_EVENT,
  setActiveCloudResumeProfile,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import {
  DEFAULT_CANDIDATE_DASHBOARD_CONTEXT,
  type CandidateDashboardContext,
} from "@/lib/dashboard-jobs";
import { JobBoard } from "./JobBoard";
import { CvPanel } from "./CvPanel";

interface DashboardWorkspaceProps {
  jobs: JobPosting[];
  fullName: string | null;
  initialProfiles: CloudResumeProfile[];
  initialActiveProfileId: string | null;
  candidate?: CandidateDashboardContext;
}

export function DashboardWorkspace({
  jobs,
  fullName,
  initialProfiles,
  initialActiveProfileId,
  candidate = DEFAULT_CANDIDATE_DASHBOARD_CONTEXT,
}: DashboardWorkspaceProps) {
  const [profiles, setProfiles] = useState<CloudResumeProfile[]>(initialProfiles);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(
    initialActiveProfileId ??
      initialProfiles.find((profile) => profile.isActive)?.id ??
      initialProfiles[0]?.id ??
      null
  );
  const [isSwitchingResume, setIsSwitchingResume] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [isSplitScreenOpen, setIsSplitScreenOpen] = useState(false);

  useEffect(() => {
    const handleExternalChange = (event: Event) => {
      const detail = (event as CustomEvent<ResumeProfilesPayload>).detail;
      if (!detail || !Array.isArray(detail.profiles)) return;
      setProfiles(detail.profiles);
      setActiveProfileId(detail.activeProfileId);
    };

    window.addEventListener(RESUME_PROFILES_CHANGED_EVENT, handleExternalChange);
    return () => {
      window.removeEventListener(RESUME_PROFILES_CHANGED_EVENT, handleExternalChange);
    };
  }, []);

  const activeProfile =
    profiles.find((profile) => profile.id === activeProfileId) ??
    profiles.find((profile) => profile.isActive) ??
    profiles[0] ??
    null;

  const handleSelectActiveProfile = useCallback(async (profileId: string) => {
    if (!profileId) return;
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
  }, []);

  const handleProfilesUpdated = useCallback((payload: ResumeProfilesPayload) => {
    setProfiles(payload.profiles);
    setActiveProfileId(payload.activeProfileId);
  }, []);

  return (
    <div
      className={
        isSplitScreenOpen
          ? "grid grid-cols-1 gap-8"
          : "grid grid-cols-1 gap-8 lg:grid-cols-[1fr_320px]"
      }
    >
      <JobBoard
        jobs={jobs}
        profiles={profiles}
        activeProfile={activeProfile}
        candidate={candidate}
        onSelectActiveProfile={handleSelectActiveProfile}
        onProfilesUpdated={handleProfilesUpdated}
        onSelectionChange={setIsSplitScreenOpen}
      />
      {!isSplitScreenOpen && (
        <CvPanel
          fullName={fullName}
          profiles={profiles}
          activeProfile={activeProfile}
          isSwitching={isSwitchingResume}
          switchError={switchError}
          onSelectActiveProfile={handleSelectActiveProfile}
        />
      )}
    </div>
  );
}
