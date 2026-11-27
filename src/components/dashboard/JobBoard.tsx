"use client";

import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { JobBoardCard } from "./JobBoardCard";
import { JobBoardDetail } from "./JobBoardDetail";
import { WindLines } from "./WindLines";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import { getEnabledSectors, getMexicoHubs, getSectorById } from "@/lib/sectors";
import {
  fetchResumeProfiles,
  setActiveCloudResumeProfile,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import {
  filterAndScoreDashboardJobs,
  type CandidateDashboardContext,
} from "@/lib/dashboard-jobs";
import { getExperienceTierOption } from "@/lib/landing-search";
import { getGuestGatedHref } from "@/lib/redirect-next";

export interface JobBoardProps {
  jobs: JobPosting[];
  profiles?: CloudResumeProfile[];
  activeProfile?: CloudResumeProfile | null;
  candidate?: CandidateDashboardContext | null;
  isGuest?: boolean;
  initialSearchQuery?: string;
  initialLocationQuery?: string;
  initialExperienceLevel?: string;
  initialSelectedJobId?: string | null;
  onSelectActiveProfile?: (profileId: string) => void | Promise<void>;
  onProfilesUpdated?: (payload: ResumeProfilesPayload) => void;
  onSelectionChange?: (hasSelectedJob: boolean) => void;
}

export function JobBoard({
  jobs,
  profiles: propProfiles,
  activeProfile: propActiveProfile,
  candidate = null,
  isGuest = false,
  initialSearchQuery = "",
  initialLocationQuery = "",
  initialExperienceLevel = "",
  initialSelectedJobId = null,
  onSelectActiveProfile,
  onProfilesUpdated,
  onSelectionChange,
}: JobBoardProps) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedJobId && jobs.some((job) => job.id === initialSelectedJobId)
      ? initialSelectedJobId
      : null
  );
  const [activeSector, setActiveSector] = useState<string>("all");
  const [activeHub, setActiveHub] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery);
  const [locationQuery, setLocationQuery] = useState<string>(initialLocationQuery);
  const [experienceLevel, setExperienceLevel] = useState<string>(initialExperienceLevel);
  const [filterItarOnly, setFilterItarOnly] = useState<boolean>(false);
  const [filterActiveOnly, setFilterActiveOnly] = useState<boolean>(false);
  const [localProfiles, setLocalProfiles] = useState<CloudResumeProfile[]>(propProfiles ?? []);
  const [localActiveProfileId, setLocalActiveProfileId] = useState<string | null>(
    propActiveProfile?.id ?? null
  );
  const [sortByMatch, setSortByMatch] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncFeedback, setSyncFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const enabledSectors = getEnabledSectors();
  const mexicoHubs = getMexicoHubs();
  const activeSectorLabel =
    activeSector === "all"
      ? "All Sectors"
      : getSectorById(activeSector)?.name ?? activeSector;

  // Fallback cloud fetch only when JobBoard is mounted authenticated without parent-managed profiles
  useEffect(() => {
    if (isGuest || propProfiles !== undefined) return;
    let cancelled = false;
    fetchResumeProfiles()
      .then((payload) => {
        if (cancelled) return;
        setLocalProfiles(payload.profiles);
        setLocalActiveProfileId(payload.activeProfileId);
      })
      .catch(() => {
        // Ignore if unauthenticated or offline
      });
    return () => {
      cancelled = true;
    };
  }, [isGuest, propProfiles]);

  const profiles = propProfiles ?? localProfiles;
  const activeProfile =
    propActiveProfile !== undefined
      ? propActiveProfile
      : profiles.find((p) => p.id === localActiveProfileId) ??
        profiles.find((p) => p.isActive) ??
        profiles[0] ??
        null;

  const handleSelectActiveProfile = async (profileId: string) => {
    if (onSelectActiveProfile) {
      await onSelectActiveProfile(profileId);
      return;
    }
    setLocalActiveProfileId(profileId);
    const payload = await setActiveCloudResumeProfile(profileId);
    setLocalProfiles(payload.profiles);
    setLocalActiveProfileId(payload.activeProfileId);
  };

  const handleProfilesUpdated = (payload: ResumeProfilesPayload) => {
    if (onProfilesUpdated) {
      onProfilesUpdated(payload);
      return;
    }
    setLocalProfiles(payload.profiles);
    setLocalActiveProfileId(payload.activeProfileId);
  };

  const handleSyncNow = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const response = await fetch("/api/jobs/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sector: activeSector !== "all" ? activeSector : undefined,
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        upserted?: number;
        total?: number;
        removedClosed?: number;
        staleClosed?: number;
        error?: string;
      } | null;

      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || `Sync failed (HTTP ${response.status})`);
      }

      const upserted = payload.upserted ?? payload.total ?? 0;
      const closed = (payload.removedClosed ?? 0) + (payload.staleClosed ?? 0);
      setSyncFeedback({
        kind: "success",
        message:
          closed > 0
            ? `Synced ${upserted} Job Postings (${closed} closed).`
            : `Synced ${upserted} Job Postings.`,
      });
      router.refresh();
    } catch (err) {
      setSyncFeedback({
        kind: "error",
        message: err instanceof Error ? err.message : "Failed to sync Job Postings.",
      });
    } finally {
      setIsSyncing(false);
    }
  };

  // Compute live 4-axis Match Score & apply strict Sector, unified Hub, Location, Experience, Citizenship/ITAR, and Apply Scope filters
  const filteredJobs = useMemo(
    () =>
      filterAndScoreDashboardJobs(jobs, {
        activeSector,
        activeHub,
        searchQuery,
        locationQuery,
        experienceLevel,
        filterItarOnly,
        filterActiveOnly,
        sortByMatch: isGuest ? false : sortByMatch,
        activeProfile: isGuest ? null : activeProfile,
        candidate,
      }),
    [
      jobs,
      activeSector,
      activeHub,
      searchQuery,
      locationQuery,
      experienceLevel,
      filterItarOnly,
      filterActiveOnly,
      sortByMatch,
      isGuest,
      activeProfile,
      candidate,
    ]
  );

  // Also keep selected Job Posting dynamically scored against the current Active Resume
  const selected = useMemo(() => {
    if (!selectedId) return null;
    const inFiltered = filteredJobs.find((job) => job.id === selectedId);
    if (inFiltered) return inFiltered;
    const raw = jobs.find((job) => job.id === selectedId);
    if (!raw) return null;
    const rescored = filterAndScoreDashboardJobs([raw], {
      activeSector: "all",
      activeHub: "all",
      activeProfile,
      candidate: candidate
        ? { ...candidate, hideRestrictedCitizenshipJobs: false, applyScope: "worldwide" }
        : null,
    });
    return rescored[0] ?? raw;
  }, [selectedId, filteredJobs, jobs, activeProfile, candidate]);

  const selectJob = (id: string | null) => {
    setSelectedId(id);
    onSelectionChange?.(Boolean(id));
  };

  return (
    <div className="flex h-full flex-col space-y-6">
      {/* Top Header & Mode Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink">
            Job Feed
          </h1>
          <p className="text-xs text-slate mt-1">
            {isGuest ? (
              <>
                Browsing live Job Postings in{" "}
                <span className="font-semibold text-sky-deep">Guest Preview</span>.{" "}
                <Link
                  href="/signup?next=%2Fdashboard"
                  className="text-sky-deep underline"
                >
                  Sign up free
                </Link>{" "}
                for personalized Match Scores &amp; AI tailoring.
              </>
            ) : (
              <>
                Live Match Scores computed against your cloud Active Resume.
                {activeProfile ? (
                  <span className="ml-1 font-medium text-sky-deep">
                    Scoring against: <strong>{activeProfile.name}</strong>
                  </span>
                ) : (
                  <span className="ml-1 text-slate">
                    No Active Resume yet —{" "}
                    <Link href="/cv-customizer" className="text-sky-deep underline">
                      create one
                    </Link>
                    .
                  </span>
                )}
              </>
            )}
          </p>
          {syncFeedback && (
            <p
              role="status"
              className={`mt-1.5 text-xs font-medium ${
                syncFeedback.kind === "error" ? "text-red-600" : "text-emerald-700"
              }`}
            >
              {syncFeedback.message}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isGuest && (
            <button
              type="button"
              onClick={handleSyncNow}
              disabled={isSyncing}
              className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft disabled:opacity-60 flex items-center gap-1.5"
            >
              {isSyncing ? "Syncing..." : "Sync Now"}
            </button>
          )}

          <Link
            href={getGuestGatedHref("/cv-customizer", isGuest, "signup")}
            className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-slate shadow-2xs transition-colors hover:bg-surface hover:text-ink flex items-center gap-1.5"
          >
            Resume Profiles
          </Link>

          <div className="flex items-center gap-1 rounded-full bg-white p-1 shadow-sm shadow-ink/5 border border-line">
            <button
              type="button"
              onClick={() => setSortByMatch(false)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
                !sortByMatch || isGuest
                  ? "bg-sky-soft text-sky-deep"
                  : "text-slate hover:text-ink"
              }`}
            >
              Most recent
            </button>
            {isGuest ? (
              <Link
                href="/signup?next=%2Fdashboard"
                className="rounded-full px-4 py-1.5 text-xs font-semibold text-slate transition-all hover:text-sky-deep"
                title="Sign up to sort by Match Score"
              >
                Best Match Score
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => setSortByMatch(true)}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
                  sortByMatch
                    ? "bg-sky-soft text-sky-deep"
                    : "text-slate hover:text-ink"
                }`}
              >
                Best Match Score
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Strict Sector & Unified Mexico Hub filter selectors */}
      <div className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate">
            Sector
            <select
              aria-label="Sector"
              value={activeSector}
              onChange={(e) => {
                setActiveSector(e.target.value);
              }}
              className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-medium normal-case tracking-normal text-ink focus:border-sky-deep focus:outline-none"
            >
              <option value="all">All Sectors</option>
              {enabledSectors.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate">
            Hub
            <select
              aria-label="Hub"
              value={activeHub}
              onChange={(e) => setActiveHub(e.target.value)}
              className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-medium normal-case tracking-normal text-ink focus:border-sky-deep focus:outline-none"
            >
              <option value="all">All Hubs</option>
              {mexicoHubs.map((hub) => (
                <option key={hub.id} value={hub.id}>
                  {hub.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Search and Boolean Filters */}
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            placeholder="Search keywords, titles, companies..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="rounded-full border border-line bg-white px-4 py-1.5 text-xs text-ink placeholder:text-slate/60 focus:border-sky-deep focus:outline-none w-full sm:w-64"
          />

          <Link
            href={getGuestGatedHref("/dashboard/add-job", isGuest, "signup")}
            className="text-xs font-medium text-sky-deep underline"
          >
            + Add a job manually
          </Link>

          <label className="flex items-center gap-1.5 text-xs text-slate cursor-pointer font-medium select-none">
            <input
              type="checkbox"
              checked={filterItarOnly}
              onChange={(e) => setFilterItarOnly(e.target.checked)}
              className="rounded border-line text-sky-deep focus:ring-0"
            />
            <span>ITAR only</span>
          </label>

          <label className="flex items-center gap-1.5 text-xs text-slate cursor-pointer font-medium select-none">
            <input
              type="checkbox"
              checked={filterActiveOnly}
              onChange={(e) => setFilterActiveOnly(e.target.checked)}
              className="rounded border-line text-sky-deep focus:ring-0"
            />
            <span>Active only</span>
          </label>
        </div>
      </div>

      {/* Active pre-applied landing filter chips */}
      {(locationQuery || experienceLevel) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-slate">Active filters:</span>
          {locationQuery && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/20 bg-sky-soft/70 px-3 py-1 font-medium text-sky-deep">
              Location: {locationQuery}
              <button
                type="button"
                onClick={() => setLocationQuery("")}
                aria-label="Clear location filter"
                className="ml-0.5 rounded-full px-1 hover:bg-sky-deep/15"
              >
                ×
              </button>
            </span>
          )}
          {experienceLevel && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/20 bg-sky-soft/70 px-3 py-1 font-medium text-sky-deep">
              Experience: {getExperienceTierOption(experienceLevel).label}
              <button
                type="button"
                onClick={() => setExperienceLevel("")}
                aria-label="Clear experience filter"
                className="ml-0.5 rounded-full px-1 hover:bg-sky-deep/15"
              >
                ×
              </button>
            </span>
          )}
        </div>
      )}

      {/* Main Content Area */}
      {selected ? (
        <JobBoardDetail
          job={selected}
          onBack={() => selectJob(null)}
          profiles={profiles}
          activeProfile={activeProfile}
          candidate={candidate}
          isGuest={isGuest}
          onSelectActiveProfile={handleSelectActiveProfile}
          onProfilesUpdated={handleProfilesUpdated}
        />
      ) : filteredJobs.length === 0 ? (
        <div className="rounded-2xl bg-white py-16 text-center shadow-md shadow-ink/5 border border-line">
          <WindLines className="mx-auto mb-4 h-8 w-32 text-sky" />
          <p className="font-display text-lg text-ink">No matching Job Postings found.</p>
          <p className="mt-2 text-sm text-slate">
            Try selecting &ldquo;All Hubs&rdquo;, &ldquo;All Sectors&rdquo;, or clearing search filters to see all available Job Postings.
          </p>
        </div>
      ) : (
        <div className="space-y-3 overflow-y-auto">
          <div className="text-xs text-slate font-medium px-1">
            Showing <strong>{filteredJobs.length}</strong> Job Postings across{" "}
            {activeSectorLabel}
          </div>
          {filteredJobs.map((job) => (
            <JobBoardCard
              key={job.id}
              job={job}
              isGuest={isGuest}
              onSelect={() => selectJob(job.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
