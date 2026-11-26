"use client";

import React, { useState, useEffect, useTransition, useCallback, useRef } from "react";
import type { ResumeProfile, CvDiffEntry, JobPosting } from "@/lib/types";
import {
  getResumeProfiles,
  getActiveProfileId,
  setActiveProfileId,
  saveResumeProfile,
  createResumeProfile,
  duplicateResumeProfile,
  deleteResumeProfile,
  exportProfileAsMarkdown,
  SAMPLE_PROFILES,
} from "@/lib/resume-storage";
import { CvOptimizerPreview } from "./CvOptimizerPreview";
import { PaperResumeCanvas } from "./PaperResumeCanvas";
import { PdfExportBar } from "./PdfExportBar";

interface ResumeProfileManagerProps {
  initialJobId?: string;
  diffEntries?: CvDiffEntry[];
  jobTitle?: string;
  targetJob?: JobPosting;
}

export function ResumeProfileManager({
  initialJobId,
  diffEntries = [],
  jobTitle,
  targetJob,
}: ResumeProfileManagerProps) {
  const [profiles, setProfiles] = useState<ResumeProfile[]>(SAMPLE_PROFILES);
  const [activeProfileId, setActiveIdState] = useState<string>(SAMPLE_PROFILES[0].id);
  const [viewMode, setViewMode] = useState<"preview" | "tailor">(
    initialJobId || targetJob ? "tailor" : "preview"
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Modal states
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileTargetRole, setNewProfileTargetRole] = useState("");
  const [editProfileName, setEditProfileName] = useState("");
  const [editProfileTargetRole, setEditProfileTargetRole] = useState("");

  const [, startTransition] = useTransition();

  // Load profiles on mount from LocalStorage
  useEffect(() => {
    const loadedProfiles = getResumeProfiles();
    const activeId = getActiveProfileId();
    setProfiles(loadedProfiles);
    setActiveIdState(activeId);
  }, []);

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) || profiles[0] || SAMPLE_PROFILES[0];

  // Debounced auto-save handler for content changes
  const handleContentChange = useCallback(
    (newContent: string) => {
      setIsSaving(true);
      const updated: ResumeProfile = {
        ...activeProfile,
        content: newContent,
        updatedAt: new Date().toISOString(),
      };

      setProfiles((prev) => prev.map((p) => (p.id === activeProfile.id ? updated : p)));
      saveResumeProfile(updated);

      setTimeout(() => {
        setIsSaving(false);
      }, 400);
    },
    [activeProfile]
  );

  // Upload and parse a new resume file
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append("resume", file);
      const res = await fetch("/api/cv/parse", { method: "POST", body: formData });
      if (!res.ok) throw new Error("Failed to parse resume");
      const data = await res.json();

      // Build structured resume document
      const lines: string[] = [
        `# ${data.fullName || "Candidate Name"}`,
        `**Email:** ${data.email || ""} | **Phone:** ${data.phone || ""} | **Location:** ${data.location || ""}`,
        "",
        "---",
        "",
        "## Professional Summary",
        data.summary || "Accomplished professional with a track record of driving impact and technical excellence.",
        "",
        "---",
        "",
        "## Core Competencies",
      ];

      if (Array.isArray(data.skills) && data.skills.length > 0) {
        lines.push(`- **Key Skills:** ${data.skills.join(", ")}`);
      } else {
        lines.push("- Operations Management, Process Optimization, Strategic Planning");
      }

      lines.push("", "---", "", "## Professional Experience");

      if (Array.isArray(data.workHistory) && data.workHistory.length > 0) {
        data.workHistory.forEach((item: string) => {
          lines.push(item.startsWith("-") ? item : `- ${item}`);
        });
      } else {
        lines.push("- Led strategic initiatives improving team velocity and delivery quality.");
      }

      if (Array.isArray(data.education) && data.education.length > 0) {
        lines.push("", "---", "", "## Education");
        data.education.forEach((item: string) => {
          lines.push(item.startsWith("-") ? item : `- ${item}`);
        });
      }

      const generatedContent = lines.join("\n");
      const updated: ResumeProfile = {
        ...activeProfile,
        content: generatedContent,
        updatedAt: new Date().toISOString(),
      };

      setProfiles((prev) => prev.map((p) => (p.id === activeProfile.id ? updated : p)));
      saveResumeProfile(updated);
      setViewMode("preview");
    } catch (err) {
      console.error("Resume upload error:", err);
      alert("Failed to parse uploaded resume. Please try again with a standard PDF.");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // Select a profile
  const handleSelectProfile = (id: string) => {
    setActiveIdState(id);
    setActiveProfileId(id);
  };

  // Create new profile
  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;

    const created = createResumeProfile({
      name: newProfileName,
      targetRole: newProfileTargetRole || "General Role",
    });

    const updatedProfiles = getResumeProfiles();
    setProfiles(updatedProfiles);
    setActiveIdState(created.id);
    setIsCreateOpen(false);
    setNewProfileName("");
    setNewProfileTargetRole("");
  };

  // Edit profile details modal
  const openEditModal = () => {
    setEditProfileName(activeProfile.name);
    setEditProfileTargetRole(activeProfile.targetRole);
    setIsEditModalOpen(true);
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProfileName.trim()) return;

    const updated: ResumeProfile = {
      ...activeProfile,
      name: editProfileName,
      targetRole: editProfileTargetRole || "General Role",
      updatedAt: new Date().toISOString(),
    };

    saveResumeProfile(updated);
    setProfiles(getResumeProfiles());
    setIsEditModalOpen(false);
  };

  // Duplicate profile
  const handleDuplicate = () => {
    const duplicated = duplicateResumeProfile(activeProfile.id);
    if (duplicated) {
      setProfiles(getResumeProfiles());
      setActiveIdState(duplicated.id);
    }
  };

  // Delete profile
  const handleDelete = () => {
    if (profiles.length <= 1) return;
    if (confirm(`Are you sure you want to delete profile "${activeProfile.name}"?`)) {
      deleteResumeProfile(activeProfile.id);
      const remaining = getResumeProfiles();
      setProfiles(remaining);
      setActiveIdState(remaining[0].id);
    }
  };

  // Export as Markdown
  const handleExport = () => {
    exportProfileAsMarkdown(activeProfile);
  };

  // Copy Markdown to clipboard
  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(activeProfile.content);
      setCopyFeedback(true);
      setTimeout(() => setCopyFeedback(false), 2000);
    } catch {
      // Fallback
    }
  };

  const formattedDate = new Date(activeProfile.updatedAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div className="space-y-6">
      {/* Target Job Context Notification if applicable */}
      {targetJob && (
        <div className="rounded-2xl border border-sky/30 bg-sky-soft/40 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-deep text-white text-xs">
              🎯
            </span>
            <div>
              <span className="text-xs font-semibold text-sky-deep uppercase tracking-wider">
                Targeting Role:
              </span>
              <p className="text-sm font-display font-semibold text-ink">
                {targetJob.title} · <span className="text-slate font-normal">{targetJob.company}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setViewMode("tailor")}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold shadow-sm transition-all ${
              viewMode === "tailor"
                ? "bg-sky-deep text-white"
                : "border border-sky-deep/40 bg-white text-sky-deep hover:bg-sky-soft"
            }`}
          >
            {viewMode === "tailor" ? "Active in Tailor View" : "Switch to Tailor View →"}
          </button>
        </div>
      )}

      {/* Top Profile Selection & Management Bar */}
      <div className="no-print rounded-2xl bg-white p-5 shadow-md shadow-ink/5 md:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Profile Switcher Tabs */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-slate">
              Profile:
            </span>
            <select
              aria-label="Resume profile"
              value={activeProfileId}
              onChange={(event) => handleSelectProfile(event.target.value)}
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink"
            >
              {profiles.slice(0, 5).map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setIsCreateOpen(true)}
              disabled={profiles.length >= 5}
              className="flex items-center gap-1 rounded-full border border-dashed border-sky-deep/40 px-3 py-1.5 text-xs font-medium text-sky-deep transition-colors hover:border-sky-deep hover:bg-sky-soft/50"
            >
              + New Profile
            </button>
          </div>

          {/* Actions & Export Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Upload CV button */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.doc,.docx"
              className="hidden"
              onChange={handleFileUpload}
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="rounded-lg bg-sky-soft border border-sky-deep/40 px-3 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
            >
              {isUploading ? "Uploading & Parsing…" : "📄 Upload & Parse CV"}
            </button>

            <button
              type="button"
              onClick={openEditModal}
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink"
              title="Edit Profile Name & Role"
            >
              Edit Details
            </button>
            <button
              type="button"
              onClick={handleDuplicate}
              disabled={profiles.length >= 5}
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              title="Duplicate this profile"
            >
              Duplicate
            </button>
            {profiles.length > 1 && (
              <button
                type="button"
                onClick={handleDelete}
                className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50"
                title="Delete this profile"
              >
                Delete
              </button>
            )}
            <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink"
            >
              {copyFeedback ? "Copied!" : "Copy"}
            </button>
            <button
              type="button"
              onClick={handleExport}
              className="rounded-lg border border-sky-deep/30 bg-sky-soft px-3 py-1.5 text-xs font-medium text-sky-deep transition-colors hover:bg-sky-soft/80"
            >
              Export
            </button>
          </div>
        </div>

        {/* Active Profile Info Strip */}
        <div className="mt-4 flex flex-wrap items-center justify-between border-t border-line pt-3 text-xs text-slate">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-ink">{activeProfile.name}</span>
            <span>·</span>
            <span className="rounded-full bg-sky-soft px-2 py-0.5 text-sky-deep">
              Target: {activeProfile.targetRole}
            </span>
            {isSaving && <span className="text-amber-600 font-medium ml-2">Saving changes…</span>}
          </div>
          <div>Last saved: {formattedDate}</div>
        </div>
      </div>

      {/* View Mode Toggle Controls */}
      <div className="no-print flex items-center justify-between">
        <div className="flex items-center gap-1 rounded-xl border border-line bg-white p-1 text-xs shadow-sm">
          <button
            type="button"
            onClick={() => setViewMode("preview")}
            className={`rounded-lg px-4 py-1.5 font-medium transition-colors ${
              viewMode === "preview" ? "bg-ink text-white" : "text-slate hover:text-ink"
            }`}
          >
            Live Document Editor
          </button>
          <button
            type="button"
            onClick={() => setViewMode("tailor")}
            className={`rounded-lg px-4 py-1.5 font-medium transition-colors ${
              viewMode === "tailor"
                ? "bg-sky-deep text-white"
                : "text-sky-deep hover:bg-sky-soft"
            }`}
          >
            AI Tailor &amp; Alignment {targetJob ? `(${targetJob.company})` : ""}
          </button>
        </div>

        <div className="text-xs text-slate">
          {viewMode === "tailor"
            ? "Interactive ATS keyword alignment & Google XYZ diff engine"
            : "Click directly on any text or bullet point on the paper canvas to edit in place"}
        </div>
      </div>

      {/* Main Content Area */}
      {viewMode === "tailor" ? (
        <div className="no-print">
          <CvOptimizerPreview
            diffEntries={diffEntries}
            jobTitle={targetJob?.title || jobTitle || activeProfile.targetRole}
            company={targetJob?.company || "Target Company"}
            jobDescription={targetJob?.description}
            keySkillsMatched={targetJob?.keySkillsMatched}
            keySkillsMissing={targetJob?.keySkillsMissing}
            targetJob={targetJob}
            activeProfile={activeProfile}
            resumeText={activeProfile.content}
            onProfileUpdated={(updated) => {
              const all = getResumeProfiles();
              setProfiles(all);
              setActiveIdState(updated.id);
            }}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <PdfExportBar profile={activeProfile} jobTitle={jobTitle || activeProfile.targetRole} />
          <div className="print-only-container flex justify-center py-4">
            <PaperResumeCanvas
              content={activeProfile.content}
              diffEntries={diffEntries}
              onChange={handleContentChange}
            />
          </div>
        </div>
      )}

      {/* Modal: Create New Profile */}
      {isCreateOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="font-display text-xl text-ink">Create New Resume Profile</h3>
            <p className="mt-1 text-xs text-slate">
              Add a specialized profile for different role types or industries.
            </p>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-ink">Profile Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Software Engineer CV"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-sky-deep"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">Target Role / Sector</label>
                <input
                  type="text"
                  placeholder="e.g. Senior Aerospace Engineer"
                  value={newProfileTargetRole}
                  onChange={(e) => setNewProfileTargetRole(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-sky-deep"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="rounded-lg px-4 py-2 text-xs font-medium text-slate hover:bg-surface-raised"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95"
                >
                  Create Profile
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Profile Details */}
      {isEditModalOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="font-display text-xl text-ink">Edit Profile Details</h3>
            <form onSubmit={handleEditSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-ink">Profile Name</label>
                <input
                  type="text"
                  required
                  value={editProfileName}
                  onChange={(e) => setEditProfileName(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-sky-deep"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">Target Role</label>
                <input
                  type="text"
                  value={editProfileTargetRole}
                  onChange={(e) => setEditProfileTargetRole(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-sky-deep"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="rounded-lg px-4 py-2 text-xs font-medium text-slate hover:bg-surface-raised"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
