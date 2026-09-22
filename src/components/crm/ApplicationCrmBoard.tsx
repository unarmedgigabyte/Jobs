"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import type { ApplicationRecord, ApplicationStage, ResumeProfile } from "@/lib/types";
import {
  getApplications,
  saveApplication,
  deleteApplication,
  getResumeProfiles,
} from "@/lib/resume-storage";

const STAGE_LABELS: Record<ApplicationStage, string> = {
  prospect: "Prospect",
  applied: "Applied",
  screening: "Screening",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

const STAGE_COLORS: Record<ApplicationStage, { bg: string; text: string; border: string }> = {
  prospect: { bg: "bg-slate/10", text: "text-slate", border: "border-slate/20" },
  applied: { bg: "bg-sky-soft/60", text: "text-sky-deep", border: "border-sky-deep/30" },
  screening: { bg: "bg-indigo-50", text: "text-indigo-700", border: "border-indigo-200" },
  interview: { bg: "bg-amber-50", text: "text-amber-800", border: "border-amber-300" },
  offer: { bg: "bg-emerald-50", text: "text-emerald-800", border: "border-emerald-300" },
  rejected: { bg: "bg-rose-50", text: "text-rose-700", border: "border-rose-200" },
  withdrawn: { bg: "bg-gray-100", text: "text-gray-600", border: "border-gray-200" },
};

export function ApplicationCrmBoard() {
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [profiles, setProfiles] = useState<ResumeProfile[]>([]);
  const [selectedStage, setSelectedStage] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [copiedAppId, setCopiedAppId] = useState<string | null>(null);
  const [editingNotesAppId, setEditingNotesAppId] = useState<string | null>(null);
  const [notesText, setNotesText] = useState<string>("");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  // New Application Form State
  const [newJobTitle, setNewJobTitle] = useState("");
  const [newCompany, setNewCompany] = useState("");
  const [newLocation, setNewLocation] = useState("Querétaro, MX");
  const [newStage, setNewStage] = useState<ApplicationStage>("applied");
  const [newProfileId, setNewProfileId] = useState("");
  const [newNotes, setNewNotes] = useState("");

  const reloadData = () => {
    const loadedApps = getApplications();
    setApplications(loadedApps);
    const loadedProfiles = getResumeProfiles();
    setProfiles(loadedProfiles);
    if (loadedProfiles.length > 0 && !newProfileId) {
      setNewProfileId(loadedProfiles[0].id);
    }
  };

  useEffect(() => {
    reloadData();
  }, []);

  // Stats calculation
  const stats = useMemo(() => {
    const total = applications.length;
    const active = applications.filter((a) =>
      ["applied", "screening", "interview"].includes(a.stage)
    ).length;
    const interviewCount = applications.filter((a) => a.stage === "interview").length;
    const offerCount = applications.filter((a) => a.stage === "offer").length;
    const followUpCount = applications.filter((a) => {
      if (a.stage !== "applied") return false;
      const appliedTime = new Date(a.appliedDate).getTime();
      const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
      return appliedTime < sevenDaysAgo;
    }).length;

    return { total, active, interviewCount, offerCount, followUpCount };
  }, [applications]);

  // Stage change handler
  const handleStageUpdate = (app: ApplicationRecord, stage: ApplicationStage) => {
    saveApplication({
      ...app,
      stage,
    });
    setApplications(getApplications());
  };

  // Delete handler
  const handleDelete = (id: string) => {
    if (window.confirm("Remove this application from your CRM?")) {
      deleteApplication(id);
      setApplications(getApplications());
    }
  };

  // Follow-up mark handler
  const handleMarkFollowedUp = (app: ApplicationRecord) => {
    saveApplication({
      ...app,
      lastFollowUpDate: new Date().toISOString(),
      needsFollowUp: false,
    });
    setApplications(getApplications());
  };

  // Notes save handler
  const handleSaveNotes = (app: ApplicationRecord) => {
    saveApplication({
      ...app,
      notes: notesText.trim() || undefined,
    });
    setEditingNotesAppId(null);
    setNotesText("");
    setApplications(getApplications());
  };

  // 1-Click LinkedIn Outreach generator (≤200 chars)
  const generateOutreachMessage = (app: ApplicationRecord): string => {
    const role = app.jobTitle.slice(0, 30);
    const comp = app.company.slice(0, 20);
    const profile = profiles.find((p) => p.id === app.resumeProfileId);
    const domain = profile?.targetRole || "aerospace";
    const msg = `Hi! I noticed the ${role} opening at ${comp}. With my background in ${domain}, I'd love to connect!`;
    return msg.slice(0, 200);
  };

  const handleCopyOutreach = (app: ApplicationRecord) => {
    const msg = generateOutreachMessage(app);
    navigator.clipboard.writeText(msg);
    setCopiedAppId(app.id);
    setTimeout(() => setCopiedAppId(null), 2500);
  };

  // Filtered applications
  const filteredApplications = useMemo(() => {
    return applications.filter((app) => {
      // Stage filter
      if (selectedStage === "needs-followup") {
        const appliedTime = new Date(app.appliedDate).getTime();
        const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        if (app.stage !== "applied" || appliedTime >= sevenDaysAgo) {
          return false;
        }
      } else if (selectedStage !== "all" && app.stage !== selectedStage) {
        return false;
      }

      // Search Query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matches =
          app.jobTitle.toLowerCase().includes(q) ||
          app.company.toLowerCase().includes(q) ||
          app.location.toLowerCase().includes(q) ||
          (app.notes && app.notes.toLowerCase().includes(q)) ||
          (app.resumeProfileName && app.resumeProfileName.toLowerCase().includes(q));
        if (!matches) return false;
      }

      return true;
    });
  }, [applications, selectedStage, searchQuery]);

  // Create new manual application
  const handleCreateApplication = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newJobTitle.trim() || !newCompany.trim()) return;

    const matchedProfile = profiles.find((p) => p.id === newProfileId);
    const newRecord: ApplicationRecord = {
      id: `app_manual_${Date.now()}`,
      jobId: `manual_${Date.now()}`,
      jobTitle: newJobTitle.trim(),
      company: newCompany.trim(),
      location: newLocation.trim() || "Mexico",
      appliedDate: new Date().toISOString(),
      stage: newStage,
      resumeProfileId: matchedProfile?.id,
      resumeProfileName: matchedProfile?.name,
      notes: newNotes.trim() || undefined,
    };

    saveApplication(newRecord);
    setApplications(getApplications());

    // Reset Form
    setNewJobTitle("");
    setNewCompany("");
    setNewNotes("");
    setIsAddModalOpen(false);
  };

  // Helper for days ago
  const getDaysAgo = (dateStr: string) => {
    const diffMs = Date.now() - new Date(dateStr).getTime();
    const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    if (days <= 0) return "Today";
    if (days === 1) return "1 day ago";
    return `${days} days ago`;
  };

  return (
    <div className="space-y-6">
      {/* Top Stat Highlights */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
          <p className="text-2xs font-semibold uppercase tracking-wider text-slate">Total Tracked</p>
          <p className="mt-1 font-display text-2xl font-bold text-ink">{stats.total}</p>
        </div>
        <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
          <p className="text-2xs font-semibold uppercase tracking-wider text-sky-deep">In Pipeline</p>
          <p className="mt-1 font-display text-2xl font-bold text-sky-deep">{stats.active}</p>
        </div>
        <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
          <p className="text-2xs font-semibold uppercase tracking-wider text-amber-700">Interviews</p>
          <p className="mt-1 font-display text-2xl font-bold text-amber-700">{stats.interviewCount}</p>
        </div>
        <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
          <p className="text-2xs font-semibold uppercase tracking-wider text-emerald-700">Offers</p>
          <p className="mt-1 font-display text-2xl font-bold text-emerald-700">{stats.offerCount}</p>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-2xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm">
          <p className="text-2xs font-semibold uppercase tracking-wider text-amber-900">Needs Follow-Up</p>
          <p className="mt-1 font-display text-2xl font-bold text-amber-900">{stats.followUpCount}</p>
        </div>
      </div>

      {/* Control Bar: Filters & Actions */}
      <div className="rounded-2xl bg-white p-4 shadow-md shadow-ink/5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        {/* Stage Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
          <button
            onClick={() => setSelectedStage("all")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-all ${
              selectedStage === "all"
                ? "bg-ink text-white shadow-sm"
                : "bg-surface text-slate hover:text-ink hover:bg-surface-raised"
            }`}
          >
            All ({applications.length})
          </button>

          <button
            onClick={() => setSelectedStage("needs-followup")}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-all flex items-center gap-1.5 ${
              selectedStage === "needs-followup"
                ? "bg-amber-600 text-white shadow-sm"
                : "border border-amber-300 bg-amber-50/80 text-amber-900 hover:bg-amber-100"
            }`}
          >
            <span>⚠️ Needs Follow-Up</span>
            {stats.followUpCount > 0 && (
              <span className="rounded-full bg-amber-700 px-1.5 py-0.2 text-[10px] text-white">
                {stats.followUpCount}
              </span>
            )}
          </button>

          {(["prospect", "applied", "screening", "interview", "offer", "rejected"] as ApplicationStage[]).map(
            (stage) => {
              const count = applications.filter((a) => a.stage === stage).length;
              return (
                <button
                  key={stage}
                  onClick={() => setSelectedStage(stage)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium capitalize transition-all ${
                    selectedStage === stage
                      ? "bg-sky-deep text-white shadow-sm"
                      : "bg-surface text-slate hover:text-ink hover:bg-surface-raised"
                  }`}
                >
                  {stage} ({count})
                </button>
              );
            }
          )}
        </div>

        {/* Search & Add New */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-60">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search applications..."
              className="w-full rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs text-ink placeholder:text-slate/60 focus:border-sky-deep focus:bg-white focus:outline-none"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate hover:text-ink"
              >
                ✕
              </button>
            )}
          </div>

          <button
            onClick={() => setIsAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            <span>+</span>
            <span>Add Application</span>
          </button>
        </div>
      </div>

      {/* Applications List */}
      {filteredApplications.length === 0 ? (
        <div className="rounded-2xl bg-white py-16 text-center shadow-md shadow-ink/5 space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-sky-soft text-xl">
            📋
          </div>
          <p className="font-display text-lg text-ink">No applications found</p>
          <p className="text-xs text-slate max-w-md mx-auto">
            {searchQuery || selectedStage !== "all"
              ? "Try clearing your search query or switching to the 'All' stage tab."
              : "Track job applications from the Job Board or click '+ Add Application' to record a submission."}
          </p>
          <div className="pt-2">
            <Link
              href="/jobs"
              className="inline-flex items-center gap-1.5 rounded-full bg-sky-soft px-4 py-2 text-xs font-semibold text-sky-deep hover:bg-sky-soft/80 transition-colors"
            >
              Browse Mexico Job Feed →
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredApplications.map((app) => {
            const appliedTime = new Date(app.appliedDate).getTime();
            const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
            const isStale = app.stage === "applied" && appliedTime < sevenDaysAgo;
            const stageStyle = STAGE_COLORS[app.stage] || STAGE_COLORS.applied;
            const isCopied = copiedAppId === app.id;
            const isEditingNotes = editingNotesAppId === app.id;

            return (
              <div
                key={app.id}
                className={`rounded-2xl border bg-white p-5 shadow-sm transition-all hover:shadow-md ${
                  isStale ? "border-amber-300 bg-amber-50/10" : "border-line"
                }`}
              >
                {/* Header Row */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line/50 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-bold text-ink">
                        {app.jobTitle}
                      </h3>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-2xs font-semibold uppercase tracking-wider ${stageStyle.bg} ${stageStyle.text} ${stageStyle.border}`}
                      >
                        {STAGE_LABELS[app.stage]}
                      </span>
                      {isStale && (
                        <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-2xs font-semibold text-amber-900 animate-pulse">
                          ⚠️ Needs Follow-Up (7+ days)
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate mt-0.5">
                      <strong className="text-ink">{app.company}</strong> · {app.location} ·
                      Applied {getDaysAgo(app.appliedDate)}
                    </p>
                  </div>

                  {/* Stage Dropdown Selector */}
                  <div className="flex items-center gap-2">
                    <label className="text-2xs font-semibold uppercase tracking-wider text-slate">
                      Stage:
                    </label>
                    <select
                      value={app.stage}
                      onChange={(e) => handleStageUpdate(app, e.target.value as ApplicationStage)}
                      className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink focus:border-sky-deep focus:outline-none cursor-pointer"
                    >
                      <option value="prospect">Prospect</option>
                      <option value="applied">Applied</option>
                      <option value="screening">Screening</option>
                      <option value="interview">Interview</option>
                      <option value="offer">Offer</option>
                      <option value="rejected">Rejected</option>
                      <option value="withdrawn">Withdrawn</option>
                    </select>
                  </div>
                </div>

                {/* Stale Follow-Up Banner */}
                {isStale && (
                  <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <div className="flex items-center gap-2">
                      <span>⏰</span>
                      <span>
                        Applied over 7 days ago ({new Date(app.appliedDate).toLocaleDateString()}). Consider sending a recruiter check-in!
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleCopyOutreach(app)}
                        className="rounded-full bg-amber-800 px-3 py-1 text-2xs font-semibold text-white hover:bg-amber-900 transition-colors"
                      >
                        {isCopied ? "Copied Message!" : "Copy Recruiter Msg"}
                      </button>
                      <button
                        onClick={() => handleMarkFollowedUp(app)}
                        className="rounded-full border border-amber-400 bg-white px-3 py-1 text-2xs font-medium text-amber-900 hover:bg-amber-100 transition-colors"
                      >
                        Mark Followed Up
                      </button>
                    </div>
                  </div>
                )}

                {/* Body Details: CV & Notes */}
                <div className="mt-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs text-slate">
                  <div className="flex flex-wrap items-center gap-4">
                    {app.resumeProfileName && (
                      <span className="flex items-center gap-1.5">
                        <span>📄 Profile used:</span>
                        <strong className="text-ink">{app.resumeProfileName}</strong>
                      </span>
                    )}

                    {app.lastFollowUpDate && (
                      <span className="flex items-center gap-1">
                        <span>✓ Last follow-up:</span>
                        <span>{getDaysAgo(app.lastFollowUpDate)}</span>
                      </span>
                    )}
                  </div>

                  {/* Actions: Outreach & Notes */}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleCopyOutreach(app)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-sky-soft bg-sky-soft/40 px-3 py-1 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft"
                      title="Copy concise LinkedIn outreach message (≤200 chars)"
                    >
                      <span>💬</span>
                      <span>{isCopied ? "Copied!" : "LinkedIn Outreach (≤200c)"}</span>
                    </button>

                    <button
                      onClick={() => {
                        if (isEditingNotes) {
                          setEditingNotesAppId(null);
                        } else {
                          setEditingNotesAppId(app.id);
                          setNotesText(app.notes || "");
                        }
                      }}
                      className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-slate hover:text-ink hover:bg-surface-raised transition-colors"
                    >
                      {app.notes ? "📝 Edit Notes" : "+ Add Note"}
                    </button>

                    <button
                      onClick={() => handleDelete(app.id)}
                      className="rounded-full p-1 text-slate/60 hover:text-rose-600 transition-colors"
                      title="Delete application"
                    >
                      🗑️
                    </button>
                  </div>
                </div>

                {/* Notes Display / Inline Editor */}
                {app.notes && !isEditingNotes && (
                  <div className="mt-3 rounded-xl bg-surface p-3 text-xs text-ink/90 border border-line/60">
                    <p className="font-semibold text-2xs uppercase tracking-wider text-slate mb-1">
                      Notes:
                    </p>
                    <p className="whitespace-pre-wrap">{app.notes}</p>
                  </div>
                )}

                {isEditingNotes && (
                  <div className="mt-3 space-y-2 rounded-xl border border-sky-deep/30 bg-sky-soft/10 p-3">
                    <textarea
                      value={notesText}
                      onChange={(e) => setNotesText(e.target.value)}
                      placeholder="Add recruiter contact, interview questions, or follow-up notes..."
                      className="w-full h-20 rounded-lg border border-line bg-white p-2.5 text-xs text-ink focus:border-sky-deep focus:outline-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setEditingNotesAppId(null)}
                        className="rounded-full border border-line px-3 py-1 text-xs text-slate hover:bg-surface"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => handleSaveNotes(app)}
                        className="rounded-full bg-sky-deep px-4 py-1 text-xs font-semibold text-white hover:opacity-90"
                      >
                        Save Note
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Manual Application Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl space-y-4 border border-line">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="font-display text-lg font-bold text-ink">Add Application Record</h3>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="text-slate hover:text-ink text-sm font-semibold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateApplication} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate mb-1">Job Title *</label>
                <input
                  type="text"
                  required
                  value={newJobTitle}
                  onChange={(e) => setNewJobTitle(e.target.value)}
                  placeholder="e.g. Senior Aerodynamics Engineer"
                  className="w-full rounded-xl border border-line p-2.5 text-ink focus:border-sky-deep focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate mb-1">Company *</label>
                  <input
                    type="text"
                    required
                    value={newCompany}
                    onChange={(e) => setNewCompany(e.target.value)}
                    placeholder="e.g. Safran Aerospace"
                    className="w-full rounded-xl border border-line p-2.5 text-ink focus:border-sky-deep focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate mb-1">Location</label>
                  <input
                    type="text"
                    value={newLocation}
                    onChange={(e) => setNewLocation(e.target.value)}
                    placeholder="e.g. Querétaro, MX"
                    className="w-full rounded-xl border border-line p-2.5 text-ink focus:border-sky-deep focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate mb-1">Initial Stage</label>
                  <select
                    value={newStage}
                    onChange={(e) => setNewStage(e.target.value as ApplicationStage)}
                    className="w-full rounded-xl border border-line p-2.5 text-ink focus:border-sky-deep focus:outline-none"
                  >
                    <option value="prospect">Prospect</option>
                    <option value="applied">Applied</option>
                    <option value="screening">Screening</option>
                    <option value="interview">Interview</option>
                    <option value="offer">Offer</option>
                    <option value="rejected">Rejected</option>
                    <option value="withdrawn">Withdrawn</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate mb-1">Target Resume Profile</label>
                  <select
                    value={newProfileId}
                    onChange={(e) => setNewProfileId(e.target.value)}
                    className="w-full rounded-xl border border-line p-2.5 text-ink focus:border-sky-deep focus:outline-none"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.targetRole})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate mb-1">Notes (Optional)</label>
                <textarea
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Recruiter contact, referral info, salary target..."
                  className="w-full h-20 rounded-xl border border-line p-2.5 text-ink focus:border-sky-deep focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-line">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="rounded-full border border-line px-4 py-2 text-slate hover:bg-surface"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-full bg-sky-deep px-5 py-2 font-semibold text-white shadow-sm hover:opacity-90"
                >
                  Create Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
