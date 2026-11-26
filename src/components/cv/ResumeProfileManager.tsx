"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import type { CloudResumeProfile, CvDiffEntry, JobPosting, ResumeProfile } from "@/lib/types";
import {
  MAX_RESUME_PROFILES,
  ResumeProfileApiError,
  createCloudResumeProfile,
  deleteCloudResumeProfile,
  duplicateCloudResumeProfile,
  exportProfileAsMarkdown,
  fetchResumeProfiles,
  setActiveCloudResumeProfile,
  updateCloudResumeProfile,
} from "@/lib/resume-profiles-client";
import { CvOptimizerPreview } from "./CvOptimizerPreview";
import { PaperResumeCanvas } from "./PaperResumeCanvas";
import { PdfExportBar } from "./PdfExportBar";

interface ResumeProfileManagerProps {
  initialProfiles?: CloudResumeProfile[];
  initialActiveProfileId?: string | null;
  initialSelectedProfileId?: string;
  initialJobId?: string;
  diffEntries?: CvDiffEntry[];
  jobTitle?: string;
  targetJob?: JobPosting;
}

const AUTOSAVE_DELAY_MS = 500;

function formatParsedResumeMarkdown(data: {
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  skills?: string[];
  workHistory?: string[];
  education?: string[];
  rawText?: string;
}): string {
  const contactParts = [
    data.email ? `**Email:** ${data.email}` : "",
    data.phone ? `**Phone:** ${data.phone}` : "",
    data.location ? `**Location:** ${data.location}` : "",
  ].filter(Boolean);

  const lines: string[] = [`# ${data.fullName || "Candidate Name"}`];
  if (contactParts.length > 0) {
    lines.push(contactParts.join(" | "));
  }
  lines.push("", "---", "", "## Professional Summary");
  lines.push(
    data.summary ||
      "Professional focused on measurable delivery and technical impact."
  );

  lines.push("", "---", "", "## Technical Skills");
  if (Array.isArray(data.skills) && data.skills.length > 0) {
    lines.push(`- **Key Skills:** ${data.skills.join(", ")}`);
  } else {
    lines.push("- Add your core tools, languages, and methodologies");
  }

  lines.push("", "---", "", "## Professional Experience");
  if (Array.isArray(data.workHistory) && data.workHistory.length > 0) {
    data.workHistory.forEach((item: string) => {
      lines.push(item.startsWith("-") ? item : `- ${item}`);
    });
  } else if (data.rawText?.trim()) {
    lines.push(data.rawText.trim());
  } else {
    lines.push("- Add your role title, company, dates, and measurable impact.");
  }

  if (Array.isArray(data.education) && data.education.length > 0) {
    lines.push("", "---", "", "## Education");
    data.education.forEach((item: string) => {
      lines.push(item.startsWith("-") ? item : `- ${item}`);
    });
  }

  return lines.join("\n");
}

export function ResumeProfileManager({
  initialProfiles,
  initialActiveProfileId = null,
  initialSelectedProfileId,
  initialJobId,
  diffEntries = [],
  jobTitle,
  targetJob,
}: ResumeProfileManagerProps) {
  const [profiles, setProfiles] = useState<CloudResumeProfile[]>(initialProfiles ?? []);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(
    initialActiveProfileId ??
      initialProfiles?.find((profile) => profile.isActive)?.id ??
      initialProfiles?.[0]?.id ??
      null
  );
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(() => {
    const list = initialProfiles ?? [];
    if (initialSelectedProfileId && list.some((p) => p.id === initialSelectedProfileId)) {
      return initialSelectedProfileId;
    }
    return (
      initialActiveProfileId ??
      list.find((p) => p.isActive)?.id ??
      list[0]?.id ??
      null
    );
  });
  const [isLoading, setIsLoading] = useState<boolean>(initialProfiles === undefined);
  const [viewMode, setViewMode] = useState<"preview" | "tailor">(
    initialJobId || targetJob ? "tailor" : "preview"
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Pending debounced save tracking
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{ id: string; content: string } | null>(null);

  // Modal states
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileTargetRole, setNewProfileTargetRole] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [editProfileName, setEditProfileName] = useState("");
  const [editProfileTargetRole, setEditProfileTargetRole] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  // Load from Supabase API if initialProfiles was not passed from a server component
  useEffect(() => {
    if (initialProfiles !== undefined) return;
    let cancelled = false;
    setIsLoading(true);
    fetchResumeProfiles()
      .then((payload) => {
        if (cancelled) return;
        setProfiles(payload.profiles);
        setActiveProfileId(payload.activeProfileId);
        setSelectedProfileId((prev) => {
          if (prev && payload.profiles.some((p) => p.id === prev)) return prev;
          return payload.activeProfileId ?? payload.profiles[0]?.id ?? null;
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to load Resume Profiles."
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialProfiles]);

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;

    setIsSaving(true);
    try {
      const payload = await updateCloudResumeProfile(pending.id, {
        content: pending.content,
      });
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : "Failed to save Resume Profile changes to the cloud."
      );
    } finally {
      setIsSaving(false);
    }
  }, []);

  // Flush any pending content edits on unmount so rapid navigation preserves changes
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const pending = pendingSaveRef.current;
      if (pending) {
        pendingSaveRef.current = null;
        void updateCloudResumeProfile(pending.id, { content: pending.content }).catch(
          () => {}
        );
      }
    };
  }, []);

  const selectedProfile =
    profiles.find((p) => p.id === selectedProfileId) ??
    profiles.find((p) => p.id === activeProfileId) ??
    profiles[0] ??
    null;

  const isSelectedActive = Boolean(
    selectedProfile && activeProfileId === selectedProfile.id
  );
  const atProfileCap = profiles.length >= MAX_RESUME_PROFILES;

  // Debounced cloud auto-save for inline paper-canvas edits
  const handleContentChange = useCallback(
    (newContent: string) => {
      if (!selectedProfile) return;
      const targetId = selectedProfile.id;

      setProfiles((prev) =>
        prev.map((p) =>
          p.id === targetId
            ? { ...p, content: newContent, updatedAt: new Date().toISOString() }
            : p
        )
      );

      pendingSaveRef.current = { id: targetId, content: newContent };
      setIsSaving(true);

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        void flushPendingSave();
      }, AUTOSAVE_DELAY_MS);
    },
    [selectedProfile, flushPendingSave]
  );

  // Switch which Resume Profile is open in the editor
  const handleSelectProfile = async (id: string) => {
    await flushPendingSave();
    setSelectedProfileId(id);
    setErrorBanner(null);
    setStatusBanner(null);
  };

  // Mark currently viewed Resume Profile as the Active Resume in Supabase
  const handleMarkActive = async (id: string) => {
    await flushPendingSave();
    setIsMutating(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const payload = await setActiveCloudResumeProfile(id);
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setSelectedProfileId(payload.profile.id);
      setStatusBanner(`"${payload.profile.name}" is now your Active Resume for dashboard Match Scores.`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to update Active Resume."
      );
    } finally {
      setIsMutating(false);
    }
  };

  // Upload and parse a PDF/DOCX resume file into the selected (or first) cloud Resume Profile
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    await flushPendingSave();
    setIsUploading(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const formData = new FormData();
      formData.append("resume", file);
      const res = await fetch("/api/cv/parse", { method: "POST", body: formData });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : "Failed to parse uploaded resume."
        );
      }

      const generatedContent = formatParsedResumeMarkdown(data);
      const extractedSkills = Array.isArray(data.skills)
        ? (data.skills as string[])
        : undefined;

      if (selectedProfile) {
        const payload = await updateCloudResumeProfile(selectedProfile.id, {
          content: generatedContent,
          parsedSkills: extractedSkills,
        });
        setProfiles(payload.profiles);
        setActiveProfileId(payload.activeProfileId);
        setStatusBanner(`Parsed "${file.name}" and updated "${payload.profile.name}".`);
      } else {
        const defaultName = data.fullName
          ? `${data.fullName} Resume`
          : file.name.replace(/\.(pdf|docx)$/i, "") || "Primary Resume";
        const payload = await createCloudResumeProfile({
          name: defaultName,
          targetRole: "Data & Tech Specialist",
          content: generatedContent,
          parsedSkills: extractedSkills,
          isActive: true,
        });
        setProfiles(payload.profiles);
        setActiveProfileId(payload.activeProfileId);
        setSelectedProfileId(payload.profile.id);
        setStatusBanner(`Parsed "${file.name}" and created your Active Resume.`);
      }
      setViewMode("preview");
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : "Failed to parse uploaded resume. Please try a valid .pdf or .docx file."
      );
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // Create new Resume Profile
  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;

    await flushPendingSave();
    setIsMutating(true);
    setCreateError(null);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const payload = await createCloudResumeProfile({
        name: newProfileName.trim(),
        targetRole: newProfileTargetRole.trim() || "Data & Tech Specialist",
        isActive: profiles.length === 0,
      });
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setSelectedProfileId(payload.profile.id);
      setIsCreateOpen(false);
      setNewProfileName("");
      setNewProfileTargetRole("");
      setStatusBanner(`Created Resume Profile "${payload.profile.name}".`);
    } catch (err) {
      const message =
        err instanceof ResumeProfileApiError || err instanceof Error
          ? err.message
          : "Failed to create Resume Profile.";
      setCreateError(message);
      setErrorBanner(message);
    } finally {
      setIsMutating(false);
    }
  };

  // Rename / Edit Details modal
  const openEditModal = () => {
    if (!selectedProfile) return;
    setEditProfileName(selectedProfile.name);
    setEditProfileTargetRole(selectedProfile.targetRole);
    setEditError(null);
    setIsEditModalOpen(true);
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfile || !editProfileName.trim()) return;

    await flushPendingSave();
    setIsMutating(true);
    setEditError(null);
    setErrorBanner(null);
    try {
      const payload = await updateCloudResumeProfile(selectedProfile.id, {
        name: editProfileName.trim(),
        targetRole: editProfileTargetRole.trim() || "Data & Tech Specialist",
      });
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setIsEditModalOpen(false);
      setStatusBanner(`Updated "${payload.profile.name}".`);
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : "Failed to update Resume Profile."
      );
    } finally {
      setIsMutating(false);
    }
  };

  // Duplicate Resume Profile (hits DB trigger at 5 profiles -> HTTP 409 actionable error)
  const handleDuplicate = async () => {
    if (!selectedProfile) return;

    await flushPendingSave();
    setIsMutating(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const payload = await duplicateCloudResumeProfile(selectedProfile.id);
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setSelectedProfileId(payload.profile.id);
      setStatusBanner(`Duplicated as "${payload.profile.name}".`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to duplicate Resume Profile."
      );
    } finally {
      setIsMutating(false);
    }
  };

  // Delete Resume Profile (promotes remaining Resume Profile if deleting Active Resume)
  const handleDelete = async () => {
    if (!selectedProfile) return;
    if (
      !confirm(
        `Delete Resume Profile "${selectedProfile.name}"? This action cannot be undone.`
      )
    ) {
      return;
    }

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveRef.current = null;

    setIsMutating(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const payload = await deleteCloudResumeProfile(selectedProfile.id);
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setSelectedProfileId(payload.activeProfileId ?? payload.profiles[0]?.id ?? null);
      setStatusBanner(`Deleted Resume Profile "${selectedProfile.name}".`);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to delete Resume Profile."
      );
    } finally {
      setIsMutating(false);
    }
  };

  const handleExport = () => {
    if (!selectedProfile) return;
    exportProfileAsMarkdown(selectedProfile);
  };

  const handleCopyMarkdown = async () => {
    if (!selectedProfile) return;
    try {
      await navigator.clipboard.writeText(selectedProfile.content);
      setCopyFeedback(true);
      setTimeout(() => setCopyFeedback(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleTailorProfileUpdated = async (updated: ResumeProfile) => {
    try {
      const payload = await fetchResumeProfiles();
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setSelectedProfileId(updated.id);
    } catch {
      setProfiles((prev) =>
        prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
      );
    }
  };

  const formattedDate = selectedProfile
    ? new Date(selectedProfile.updatedAt).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  return (
    <div className="space-y-6">
      {/* Hidden File Upload Input shared across toolbar and empty state */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx"
        className="hidden"
        onChange={handleFileUpload}
      />

      {/* Actionable Error Banner (including 5-profile cap 409 errors) */}
      {errorBanner && (
        <div
          role="alert"
          className="no-print flex items-start justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-red-600 hover:text-red-900 font-semibold"
            aria-label="Dismiss error"
          >
            ✕
          </button>
        </div>
      )}

      {/* Status Confirmation Banner */}
      {statusBanner && !errorBanner && (
        <div
          role="status"
          className="no-print flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800"
        >
          <span>{statusBanner}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-emerald-700 hover:text-emerald-950 font-semibold"
            aria-label="Dismiss status"
          >
            ✕
          </button>
        </div>
      )}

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
                {targetJob.title} ·{" "}
                <span className="text-slate font-normal">{targetJob.company}</span>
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

      {isLoading ? (
        <div className="rounded-2xl bg-white p-10 text-center text-sm text-slate shadow-md shadow-ink/5">
          Loading your cloud Resume Profiles…
        </div>
      ) : !selectedProfile ? (
        /* Empty State: zero Resume Profiles in Supabase */
        <div className="rounded-2xl border border-line bg-white p-10 text-center shadow-md shadow-ink/5 space-y-4">
          <h2 className="font-display text-xl text-ink">No Resume Profiles yet</h2>
          <p className="mx-auto max-w-md text-sm text-slate">
            Create your first cloud Resume Profile or upload an existing PDF or DOCX CV.
            You can store up to {MAX_RESUME_PROFILES} role-specific Resume Profiles synced across all your devices.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setIsCreateOpen(true);
              }}
              className="rounded-full bg-sky-deep px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:opacity-95"
            >
              + Create Resume Profile
            </button>
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="rounded-full border border-sky-deep/40 bg-sky-soft px-5 py-2.5 text-xs font-semibold text-sky-deep hover:bg-sky-deep hover:text-white transition-colors"
            >
              {isUploading ? "Uploading & Parsing…" : "Upload & Parse CV (.pdf / .docx)"}
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Top Profile Selection & Management Bar */}
          <div className="no-print rounded-2xl bg-white p-5 shadow-md shadow-ink/5 md:p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              {/* Profile Switcher Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-slate">
                  Resume Profile:
                </span>
                <select
                  aria-label="Resume Profile"
                  value={selectedProfile.id}
                  onChange={(event) => void handleSelectProfile(event.target.value)}
                  className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink"
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                      {profile.id === activeProfileId ? " (Active Resume)" : ""}
                    </option>
                  ))}
                </select>

                <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-medium text-slate border border-line">
                  {profiles.length} / {MAX_RESUME_PROFILES}
                </span>

                {isSelectedActive ? (
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                    Active Resume
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isMutating}
                    onClick={() => void handleMarkActive(selectedProfile.id)}
                    className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-50"
                  >
                    Set as Active Resume
                  </button>
                )}

                <button
                  type="button"
                  disabled={isMutating}
                  onClick={() => {
                    setCreateError(null);
                    setIsCreateOpen(true);
                  }}
                  className="flex items-center gap-1 rounded-full border border-dashed border-sky-deep/40 px-3 py-1.5 text-xs font-medium text-sky-deep transition-colors hover:border-sky-deep hover:bg-sky-soft/50 disabled:opacity-50"
                >
                  + New Profile
                </button>
              </div>

              {/* Actions & Export Toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isUploading || isMutating}
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg bg-sky-soft border border-sky-deep/40 px-3 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white disabled:opacity-50"
                >
                  {isUploading ? "Uploading & Parsing…" : "Upload & Parse CV"}
                </button>

                <button
                  type="button"
                  disabled={isMutating}
                  onClick={openEditModal}
                  className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink"
                  title="Rename Resume Profile & edit Target Role"
                >
                  Rename / Details
                </button>
                <button
                  type="button"
                  disabled={isMutating}
                  onClick={() => void handleDuplicate()}
                  className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink disabled:opacity-50"
                  title="Duplicate this Resume Profile"
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  disabled={isMutating}
                  onClick={() => void handleDelete()}
                  className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
                  title="Delete this Resume Profile"
                >
                  Delete
                </button>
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
                  Export .md
                </button>
              </div>
            </div>

            {atProfileCap && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                You are using all {MAX_RESUME_PROFILES} Resume Profile slots. Delete or edit an existing Resume Profile if you want to create another variant.
              </p>
            )}

            {/* Active Profile Info Strip */}
            <div className="mt-4 flex flex-wrap items-center justify-between border-t border-line pt-3 text-xs text-slate">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ink">{selectedProfile.name}</span>
                <span>·</span>
                <span className="rounded-full bg-sky-soft px-2 py-0.5 text-sky-deep">
                  Target: {selectedProfile.targetRole}
                </span>
                {isSaving && (
                  <span className="text-amber-600 font-medium ml-2">
                    Saving to cloud…
                  </span>
                )}
              </div>
              <div>Synced: {formattedDate}</div>
            </div>
          </div>

          {/* View Mode Toggle Controls */}
          <div className="no-print flex flex-wrap items-center justify-between gap-2">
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
                ? "Interactive ATS keyword alignment & diff editor"
                : "Click directly on any text or bullet point on the paper canvas to edit in place"}
            </div>
          </div>

          {/* Main Content Area */}
          {viewMode === "tailor" ? (
            <div className="no-print">
              <CvOptimizerPreview
                diffEntries={diffEntries}
                jobTitle={targetJob?.title || jobTitle || selectedProfile.targetRole}
                company={targetJob?.company || "Target Company"}
                jobDescription={targetJob?.description}
                keySkillsMatched={targetJob?.keySkillsMatched}
                keySkillsMissing={targetJob?.keySkillsMissing}
                targetJob={targetJob}
                activeProfile={selectedProfile}
                resumeText={selectedProfile.content}
                onProfileUpdated={(updated) => {
                  void handleTailorProfileUpdated(updated);
                }}
              />
            </div>
          ) : (
            <div className="space-y-4">
              <PdfExportBar
                profile={selectedProfile}
                jobTitle={jobTitle || selectedProfile.targetRole}
              />
              <div className="print-only-container flex justify-center py-4">
                <PaperResumeCanvas
                  content={selectedProfile.content}
                  diffEntries={diffEntries}
                  onChange={handleContentChange}
                />
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal: Create New Resume Profile */}
      {isCreateOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="font-display text-xl text-ink">Create New Resume Profile</h3>
            <p className="mt-1 text-xs text-slate">
              Save up to {MAX_RESUME_PROFILES} role-specific Resume Profiles in your cloud library ({profiles.length} / {MAX_RESUME_PROFILES} used).
            </p>

            {createError && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
              >
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-ink">Profile Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Data Analyst CV"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-sky-deep"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink">Target Role</label>
                <input
                  type="text"
                  placeholder="e.g. Senior Data Analyst / Analytics Engineer"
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
                  disabled={isMutating}
                  className="rounded-lg bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
                >
                  {isMutating ? "Creating…" : "Create Profile"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Profile Details */}
      {isEditModalOpen && selectedProfile && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="font-display text-xl text-ink">Edit Resume Profile Details</h3>
            {editError && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
              >
                {editError}
              </div>
            )}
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
                  disabled={isMutating}
                  className="rounded-lg bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
                >
                  {isMutating ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
