"use client";

import { useState, useMemo, useEffect } from "react";
import Link from "next/link";
import { JobBoardCard } from "./JobBoardCard";
import { JobBoardDetail } from "./JobBoardDetail";
import { WindLines } from "./WindLines";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import { getSectors, getSectorById, detectCluster } from "@/lib/sectors";
import {
  fetchResumeProfiles,
  setActiveCloudResumeProfile,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import { computeMultidimensionalMatchScore } from "@/lib/scoring";

interface JobBoardProps {
  jobs: JobPosting[];
  profiles?: CloudResumeProfile[];
  activeProfile?: CloudResumeProfile | null;
  onSelectActiveProfile?: (profileId: string) => void | Promise<void>;
  onProfilesUpdated?: (payload: ResumeProfilesPayload) => void;
}

export function JobBoard({
  jobs,
  profiles: propProfiles,
  activeProfile: propActiveProfile,
  onSelectActiveProfile,
  onProfilesUpdated,
}: JobBoardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeSector, setActiveSector] = useState<string>("all");
  const [activeCluster, setActiveCluster] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [filterItarOnly, setFilterItarOnly] = useState<boolean>(false);
  const [filterActiveOnly, setFilterActiveOnly] = useState<boolean>(false);
  const [localProfiles, setLocalProfiles] = useState<CloudResumeProfile[]>(propProfiles ?? []);
  const [localActiveProfileId, setLocalActiveProfileId] = useState<string | null>(
    propActiveProfile?.id ?? null
  );
  const [sortByMatch, setSortByMatch] = useState<boolean>(false);

  const sectors = getSectors();
  const currentSectorDef = getSectorById(activeSector) || {
    ...sectors[0],
    clusters: sectors.flatMap((sector) =>
      sector.clusters.filter((cluster) => cluster.id !== "all")
    ),
  };

  // Fallback cloud fetch only when JobBoard is mounted without parent-managed profiles
  useEffect(() => {
    if (propProfiles !== undefined) return;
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
  }, [propProfiles]);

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

  // Compute live Match Score for all jobs against the cloud Active Resume
  const scoredJobs = useMemo(() => {
    return jobs.map((job) => {
      const cluster = job.cluster || detectCluster(job.location, job.sector || activeSector);
      if (!activeProfile) {
        return { ...job, cluster };
      }
      const breakdown = computeMultidimensionalMatchScore(activeProfile, job);
      return {
        ...job,
        cluster,
        matchScore: breakdown.overall,
        multidimensionalScore: breakdown,
      };
    });
  }, [jobs, activeProfile, activeSector]);

  // Filter jobs by sector, cluster, search query, itar, and active status
  const filteredJobs = useMemo(() => {
    return scoredJobs
      .filter((job) => {
        if (
          activeSector !== "all" &&
          job.sector?.toLowerCase() !== activeSector.toLowerCase()
        ) {
          return false;
        }

        if (activeCluster !== "all") {
          const clusterDef = currentSectorDef.clusters.find((c) => c.id === activeCluster);
          if (clusterDef) {
            const jobCluster = job.cluster?.toLowerCase().trim();
            const targetCluster = clusterDef.name.toLowerCase();
            const tagMatches =
              Boolean(jobCluster) &&
              (jobCluster === targetCluster ||
                jobCluster.includes(targetCluster) ||
                targetCluster.includes(jobCluster));
            const textToScan =
              `${job.location} ${job.title} ${job.description || ""}`.toLowerCase();
            const keywordMatches =
              Boolean(jobCluster) &&
              (clusterDef.keywords || []).some((kw) =>
                textToScan.includes(kw.toLowerCase())
              );
            if (!tagMatches && !keywordMatches) return false;
          }
        }

        if (filterItarOnly && !job.itarRestricted) {
          return false;
        }

        if (filterActiveOnly && job.status === "closed") {
          return false;
        }

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchesQuery =
            job.title.toLowerCase().includes(q) ||
            job.company.toLowerCase().includes(q) ||
            job.location.toLowerCase().includes(q) ||
            (job.description && job.description.toLowerCase().includes(q));
          if (!matchesQuery) return false;
        }

        return true;
      })
      .sort((a, b) => {
        if (sortByMatch) {
          return b.matchScore - a.matchScore;
        }
        return 0;
      });
  }, [
    scoredJobs,
    activeSector,
    activeCluster,
    currentSectorDef,
    filterItarOnly,
    filterActiveOnly,
    searchQuery,
    sortByMatch,
  ]);

  const selected = scoredJobs.find((job) => job.id === selectedId) ?? null;

  return (
    <div className="flex h-full flex-col space-y-6">
      {/* Top Header & Mode Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl text-ink">Job Feed</h1>
          <p className="text-xs text-slate mt-1">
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
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/cv-customizer"
            className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-slate shadow-2xs transition-colors hover:bg-surface hover:text-ink flex items-center gap-1.5"
          >
            Resume Profiles
          </Link>

          <div className="flex items-center gap-1 rounded-full bg-white p-1 shadow-sm shadow-ink/5 border border-line">
            <button
              onClick={() => setSortByMatch(false)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
                !sortByMatch ? "bg-sky-soft text-sky-deep" : "text-slate hover:text-ink"
              }`}
            >
              Most recent
            </button>
            <button
              onClick={() => setSortByMatch(true)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all ${
                sortByMatch ? "bg-sky-soft text-sky-deep" : "text-slate hover:text-ink"
              }`}
            >
              Best Match Score
            </button>
          </div>
        </div>
      </div>

      {/* Strict filter selectors */}
      <div className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate">
            Sector
            <select
              aria-label="Sector"
              value={activeSector}
              onChange={(e) => {
                setActiveSector(e.target.value);
                setActiveCluster("all");
              }}
              className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-medium normal-case tracking-normal text-ink focus:border-sky-deep focus:outline-none"
            >
              <option value="all">All Sectors</option>
              {sectors.map((sec) => (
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
              value={activeCluster}
              onChange={(e) => setActiveCluster(e.target.value)}
              className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-medium normal-case tracking-normal text-ink focus:border-sky-deep focus:outline-none"
            >
              <option value="all">All Hubs</option>
              {currentSectorDef.clusters.map((cluster) => (
                <option key={cluster.id} value={cluster.id}>
                  {cluster.name}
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

      {/* Main Content Area */}
      {selected ? (
        <JobBoardDetail
          job={selected}
          onBack={() => setSelectedId(null)}
          profiles={profiles}
          activeProfile={activeProfile}
          onSelectActiveProfile={handleSelectActiveProfile}
          onProfilesUpdated={handleProfilesUpdated}
        />
      ) : filteredJobs.length === 0 ? (
        <div className="rounded-2xl bg-white py-16 text-center shadow-md shadow-ink/5 border border-line">
          <WindLines className="mx-auto mb-4 h-8 w-32 text-sky" />
          <p className="font-display text-lg text-ink">No matching roles found.</p>
          <p className="mt-2 text-sm text-slate">
            Try selecting &ldquo;All Hubs&rdquo; or clearing search filters to see all available Job Postings.
          </p>
        </div>
      ) : (
        <div className="space-y-3 overflow-y-auto">
          <div className="text-xs text-slate font-medium px-1">
            Showing <strong>{filteredJobs.length}</strong> Job Postings across{" "}
            {currentSectorDef.name}
          </div>
          {filteredJobs.map((job) => (
            <JobBoardCard key={job.id} job={job} onSelect={() => setSelectedId(job.id)} />
          ))}
        </div>
      )}
    </div>
  );
}
