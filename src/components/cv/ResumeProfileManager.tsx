"use client";

import React, { useState, useEffect, useTransition, useCallback } from "react";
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
import { MarkdownEditor } from "./MarkdownEditor";
import { MarkdownRenderer } from "./MarkdownRenderer";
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
  const [viewMode, setViewMode] = useState<"split" | "edit" | "preview" | "tailor">(
    initialJobId || targetJob ? "tailor" : "split"
  );
  const [isSaving, setIsSaving] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState(false);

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
    setNewProfileName("");
    setNewProfileTargetRole("");
    setIsCreateOpen(false);
    if (viewMode === "tailor" && !initialJobId) setViewMode("split");
  };

  // Open edit metadata modal
  const openEditModal = () => {
    setEditProfileName(activeProfile.name);
    setEditProfileTargetRole(activeProfile.targetRole);
    setIsEditModalOpen(true);
  };

  // Save edited profile metadata
  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProfileName.trim()) return;

    const updated: ResumeProfile = {
      ...activeProfile,
      name: editProfileName.trim(),
      targetRole: editProfileTargetRole.trim(),
      updatedAt: new Date().toISOString(),
    };

    saveResumeProfile(updated);
    setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setIsEditModalOpen(false);
  };

  // Duplicate active profile, capped at five saved profiles.
  const handleDuplicate = () => {
    if (profiles.length >= 5) return;
    const duplicated = duplicateResumeProfile(activeProfile.id);
    if (duplicated) {
      setProfiles(getResumeProfiles().slice(0, 5));
      setActiveIdState(duplicated.id);
    }
  };

  const handleSaveAsMaster = () => {
    if (profiles.length >= 5) return;
    const master = createResumeProfile({
      name: `${activeProfile.name} (Master)`,
      targetRole: activeProfile.targetRole,
      content: activeProfile.content,
    });
    setProfiles(getResumeProfiles().slice(0, 5));
    setActiveIdState(master.id);
  };

  // Delete active profile
  const handleDelete = () => {
    if (profiles.length <= 1) {
      alert("You must keep at least one profile.");
      return;
    }

    if (
      window.confirm(
        `Are you sure you want to delete "${activeProfile.name}"? This action cannot be undone.`
      )
    ) {
      deleteResumeProfile(activeProfile.id);
      const remaining = getResumeProfiles();
      setProfiles(remaining);
      setActiveIdState(remaining[0].id);
    }
  };

  // Export to markdown
  const handleExport = () => {
    exportProfileAsMarkdown(activeProfile);
  };

  // Print friendly view
  const handlePrint = () => {
    window.print();
  };

  // Copy raw markdown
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
                <option key={profile.id} value={profile.id}>{profile.name}</option>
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
            <button
              type="button"
              onClick={handleSaveAsMaster}
              disabled={profiles.length >= 5}
              className="rounded-lg bg-sky-deep px-3 py-1.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              Save as Master Profile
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
              {copyFeedback ? "Copied!" : "Copy MD"}
            </button>
            <button
              type="button"
              onClick={handleExport}
              className="rounded-lg border border-sky-deep/30 bg-sky-soft px-3 py-1.5 text-xs font-medium text-sky-deep transition-colors hover:bg-sky-soft/80"
            >
              Export .md
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
            >
              Print / PDF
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
          </div>
          <div>Last saved: {formattedDate}</div>
        </div>
      </div>

      {/* View Mode Toggle Controls */}
      <div className="no-print flex items-center justify-between">
        <div className="flex items-center gap-1 rounded-xl border border-line bg-white p-1 text-xs shadow-sm">
          <button
            type="button"
            onClick={() => setViewMode("split")}
            className={`rounded-lg px-3 py-1 font-medium transition-colors ${
              viewMode === "split" ? "bg-ink text-white" : "text-slate hover:text-ink"
            }`}
          >
            Split View
          </button>
          <button
            type="button"
            onClick={() => setViewMode("edit")}
            className={`rounded-lg px-3 py-1 font-medium transition-colors ${
              viewMode === "edit" ? "bg-ink text-white" : "text-slate hover:text-ink"
            }`}
          >
            Editor Only
          </button>
          <button
            type="button"
            onClick={() => setViewMode("preview")}
            className={`rounded-lg px-3 py-1 font-medium transition-colors ${
              viewMode === "preview" ? "bg-ink text-white" : "text-slate hover:text-ink"
            }`}
          >
            Preview Only
          </button>
          <button
            type="button"
            onClick={() => setViewMode("tailor")}
            className={`rounded-lg px-3 py-1 font-medium transition-colors ${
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
            : "Edits are stored locally in your browser"}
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
        <>
          <PdfExportBar profile={activeProfile} jobTitle={jobTitle || activeProfile.targetRole} />
          <div
          className={`grid gap-6 ${
            viewMode === "split"
              ? "grid-cols-1 lg:grid-cols-2"
              : "grid-cols-1"
          }`}
        >
          {/* Editor Column */}
          {(viewMode === "split" || viewMode === "edit") && (
            <div className="no-print flex flex-col">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate">
                Markdown Source
              </div>
              <MarkdownEditor
                value={activeProfile.content}
                onChange={handleContentChange}
                isSaving={isSaving}
              />
            </div>
          )}

          {/* Live Preview Column */}
          {(viewMode === "split" || viewMode === "preview") && (
            <div className="print-only-container flex flex-col">
              <div className="no-print mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate">
                <span>Live Document Preview</span>
                <span className="text-[11px] font-normal lowercase text-slate">
                  Formatted for export &amp; print
                </span>
              </div>
              <div className="min-h-[500px] flex-1 rounded-2xl border border-line bg-white p-6 shadow-sm md:p-8">
                <PaperResumeCanvas
                  content={activeProfile.content}
                  diffEntries={diffEntries}
                  onChange={handleContentChange}
                />
              </div>
            </div>
          )}
          </div>
        </>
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
                  className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-sky-deep focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink">Target Role</label>
                <input
                  type="text"
                  placeholder="e.g. Senior Frontend Engineer"
                  value={newProfileTargetRole}
                  onChange={(e) => setNewProfileTargetRole(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-sky-deep focus:outline-none"
                />
              </div>

              <div className="mt-6 flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="rounded-full border border-line px-4 py-2 text-xs font-medium text-slate hover:bg-surface-raised"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-full bg-sky-deep px-5 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90"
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
            <p className="mt-1 text-xs text-slate">
              Update the name and target role metadata for this profile.
            </p>

            <form onSubmit={handleEditSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-ink">Profile Name</label>
                <input
                  type="text"
                  required
                  value={editProfileName}
                  onChange={(e) => setEditProfileName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-sky-deep focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink">Target Role</label>
                <input
                  type="text"
                  value={editProfileTargetRole}
                  onChange={(e) => setEditProfileTargetRole(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm text-ink focus:border-sky-deep focus:outline-none"
                />
              </div>

              <div className="mt-6 flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="rounded-full border border-line px-4 py-2 text-xs font-medium text-slate hover:bg-surface-raised"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-full bg-ink px-5 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90"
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
