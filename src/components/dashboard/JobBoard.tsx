"use client";

import { useState, useMemo, useEffect } from "react";
import { JobBoardCard } from "./JobBoardCard";
import { JobBoardDetail } from "./JobBoardDetail";
import { WindLines } from "./WindLines";
import type { JobPosting, ResumeProfile } from "@/lib/types";
import { getSectors, getSectorById, detectCluster } from "@/lib/sectors";
import { getResumeProfiles, getActiveProfileId, downloadBackupArchive, importBackupArchive } from "@/lib/resume-storage";
import { computeMultidimensionalMatchScore } from "@/lib/scoring";

export function JobBoard({ jobs }: { jobs: JobPosting[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeSector, setActiveSector] = useState<string>("all");
  const [activeCluster, setActiveCluster] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [filterItarOnly, setFilterItarOnly] = useState<boolean>(false);
  const [filterActiveOnly, setFilterActiveOnly] = useState<boolean>(false);
  const [activeProfile, setActiveProfile] = useState<ResumeProfile | null>(null);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState<boolean>(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [sortByMatch, setSortByMatch] = useState<boolean>(false);

  const sectors = getSectors();
  const currentSectorDef = getSectorById(activeSector) || { ...sectors[0], clusters: sectors.flatMap((sector) => sector.clusters.filter((cluster) => cluster.id !== "all")) };

  useEffect(() => {
    const profiles = getResumeProfiles();
    const activeId = getActiveProfileId();
    const found = profiles.find((p) => p.id === activeId) || profiles[0] || null;
    setActiveProfile(found);
  }, []);

  // Compute live match score for all jobs against active CV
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
    return scoredJobs.filter((job) => {
      // Sector filter: active sector must match explicitly; untagged jobs stay hidden.
      if (activeSector !== "all" && job.sector?.toLowerCase() !== activeSector.toLowerCase()) {
        return false;
      }

      // Cluster filter: active cluster must have a matching tag or known location keyword.
      if (activeCluster !== "all") {
        const clusterDef = currentSectorDef.clusters.find((c) => c.id === activeCluster);
        if (clusterDef) {
          const jobCluster = job.cluster?.toLowerCase().trim();
          const targetCluster = clusterDef.name.toLowerCase();
          const tagMatches = Boolean(jobCluster) &&
            (jobCluster === targetCluster || jobCluster.includes(targetCluster) || targetCluster.includes(jobCluster));
          const textToScan = `${job.location} ${job.title} ${job.description || ""}`.toLowerCase();
          const keywordMatches = Boolean(jobCluster) &&
            (clusterDef.keywords || []).some((kw) => textToScan.includes(kw.toLowerCase()));
          if (!tagMatches && !keywordMatches) return false;
        }
      }

      // ITAR restriction filter
      if (filterItarOnly && !job.itarRestricted) {
        return false;
      }

      // Active status filter
      if (filterActiveOnly && job.status === "closed") {
        return false;
      }

      // Search Query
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
    }).sort((a, b) => {
      if (sortByMatch) {
        return b.matchScore - a.matchScore;
      }
      return 0; // maintain default date order
    });
  }, [scoredJobs, activeSector, activeCluster, currentSectorDef, filterItarOnly, filterActiveOnly, searchQuery, sortByMatch]);

  const selected = scoredJobs.find((job) => job.id === selectedId) ?? null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = ev.target?.result as string;
      const res = importBackupArchive(content);
      if (res.success) {
        setImportStatus(`Successfully restored ${res.profileCount} profiles & ${res.applicationCount} applications!`);
        const profiles = getResumeProfiles();
        setActiveProfile(profiles[0] || null);
      } else {
        setImportStatus(`Error: ${res.error}`);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="flex h-full flex-col space-y-6">
      {/* Top Header & Mode Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl text-ink">Aerospace &amp; Tech Job Board</h1>
          <p className="text-xs text-slate mt-1">
            Zero-cost, direct ATS ingestion from major employers across Mexico.
            {activeProfile && (
              <span className="ml-1 font-medium text-sky-deep">
                Scoring against: <strong>{activeProfile.name}</strong>
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setIsBackupModalOpen(true)}
            className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-slate shadow-2xs transition-colors hover:bg-surface hover:text-ink flex items-center gap-1.5"
            title="1-Click JSON Backup & Restore for complete data portability"
          >
            <span>Backup / Restore</span>
          </button>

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
              Recommended (Jobright Match)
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
              {sectors.map((sec) => <option key={sec.id} value={sec.id}>{sec.name}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate">
            Regional Hub
            <select
              aria-label="Regional Hub"
              value={activeCluster}
              onChange={(e) => setActiveCluster(e.target.value)}
              className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-medium normal-case tracking-normal text-ink focus:border-sky-deep focus:outline-none"
            >
              <option value="all">All Hubs</option>
              {currentSectorDef.clusters.map((cluster) => <option key={cluster.id} value={cluster.id}>{cluster.name}</option>)}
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
        <JobBoardDetail job={selected} onBack={() => setSelectedId(null)} />
      ) : filteredJobs.length === 0 ? (
        <div className="rounded-2xl bg-white py-16 text-center shadow-md shadow-ink/5 border border-line">
          <WindLines className="mx-auto mb-4 h-8 w-32 text-sky" />
          <p className="font-display text-lg text-ink">No matching roles found.</p>
          <p className="mt-2 text-sm text-slate">
            Try selecting "All Hubs" or clearing search filters to see all available postings.
          </p>
        </div>
      ) : (
        <div className="space-y-3 overflow-y-auto">
          <div className="text-xs text-slate font-medium px-1">
            Showing <strong>{filteredJobs.length}</strong> opportunities across {currentSectorDef.name}
          </div>
          {filteredJobs.map((job) => (
            <JobBoardCard key={job.id} job={job} onSelect={() => setSelectedId(job.id)} />
          ))}
        </div>
      )}

      {/* Backup & Portability Modal */}
      {isBackupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl border border-line space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg text-ink flex items-center gap-2">
                    <span>1-Click Backup &amp; Restore</span>
              </h3>
              <button
                onClick={() => {
                  setIsBackupModalOpen(false);
                  setImportStatus(null);
                }}
                className="text-slate hover:text-ink text-sm font-semibold"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate leading-relaxed">
              Export all your resume profiles, tailored CV iterations, and application pipeline history into a single portable JSON file. No account or server required.
            </p>

            {importStatus && (
              <div className="rounded-xl bg-surface p-3 text-xs font-medium text-ink border border-line">
                {importStatus}
              </div>
            )}

            <div className="space-y-3 pt-2">
              <button
                onClick={downloadBackupArchive}
                className="w-full rounded-xl bg-sky-deep px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-90 transition-opacity"
              >
                Download JSON Backup Archive (.json)
              </button>

              <div className="relative">
                <label className="flex w-full cursor-pointer items-center justify-center rounded-xl border border-dashed border-slate/40 bg-surface px-4 py-3 text-xs font-medium text-slate hover:border-sky-deep hover:text-ink transition-colors">
                  <span>Restore from JSON File</span>
                  <input
                    type="file"
                    accept=".json"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="pt-2 text-center">
              <button
                onClick={() => {
                  setIsBackupModalOpen(false);
                  setImportStatus(null);
                }}
                className="text-xs font-medium text-slate hover:text-ink underline"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

