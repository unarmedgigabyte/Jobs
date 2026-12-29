"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import type {
  CloudResumeProfile,
  CvDiffEntry,
  JobPosting,
  ResumeProfile,
  StructuredResumeContent,
} from "@/lib/types";
import {
  mergeParsedLanguageProficiencies,
  TARGET_ROLE_OPTIONS,
} from "@/lib/structured-inputs";
import { BilingualCombobox } from "@/components/forms";
import {
  MAX_RESUME_PROFILES,
  RESUME_PROFILES_CHANGED_EVENT,
  ResumeProfileApiError,
  buildResumePdfDownloadUrl,
  createCloudResumeProfile,
  deleteCloudResumeProfile,
  fetchResumeProfiles,
  setActiveCloudResumeProfile,
  syncCloudResumeProfileToProfile,
  updateCloudResumeProfile,
  uploadCloudResumeOriginal,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import {
  buildParsedCvCreatePayload,
  type ParsedCvCreatePayload,
} from "@/lib/cv-workspace";
import {
  clearProfileAutosaveState,
  createCvAutosaveGuardState,
  hasPendingOrInFlightSave,
  markLocalProfileEdit,
  markSaveFlushFinished,
  markSaveFlushStarted,
  reconcileServerProfilesPayload,
} from "@/lib/cv-editor-state";
import type { PdfStyleProfile } from "@/lib/pdf/style-dna";
import {
  resolveStructuredResumeContent,
  type LanguageProficiencyEntry,
} from "@/lib/structured-resume";
import { syncStructuredToPaper } from "@/lib/cv-workspace";
import { useByokStatus } from "@/lib/llm/byok-client";
import { CvManagementTable } from "./CvManagementTable";
import { CvSlotReplacementModal } from "./CvSlotReplacementModal";
import { CvSplitEditor } from "./CvSplitEditor";
import { PdfReviewAndApplyView } from "./PdfReviewAndApplyView";
import { TailoringSessionWorkspace } from "./TailoringSessionWorkspace";
import { resolveTailoredReviewDiffEntries } from "@/lib/tailored-cv-diff";

export interface ResumeProfileManagerProps {
  initialProfiles?: CloudResumeProfile[];
  initialActiveProfileId?: string | null;
  initialSelectedProfileId?: string;
  initialBaseProfileId?: string;
  initialJobId?: string;
  initialReviewMode?: boolean;
  diffEntries?: CvDiffEntry[];
  jobTitle?: string;
  targetJob?: JobPosting;
  candidateLanguages?: readonly LanguageProficiencyEntry[];
}

type WorkspaceView = "table" | "editor" | "tailor" | "review";

interface PendingSavePayload {
  id: string;
  name?: string;
  targetRole?: string;
  content?: string;
  structuredContent?: StructuredResumeContent;
  styleProfile?: PdfStyleProfile | null;
}

const AUTOSAVE_DELAY_MS = 500;

export function ResumeProfileManager({
  initialProfiles,
  initialActiveProfileId = null,
  initialSelectedProfileId,
  initialBaseProfileId,
  initialJobId,
  initialReviewMode = false,
  diffEntries = [],
  jobTitle,
  targetJob,
  candidateLanguages,
}: ResumeProfileManagerProps) {
  const { isConfigured: isByokConfigured } = useByokStatus({
    enabled: initialReviewMode,
  });
  const [profiles, setProfiles] = useState<CloudResumeProfile[]>(initialProfiles ?? []);
  const [localCandidateLanguages, setLocalCandidateLanguages] = useState<
    LanguageProficiencyEntry[]
  >(() => [...(candidateLanguages ?? [])]);

  useEffect(() => {
    if (candidateLanguages) {
      setLocalCandidateLanguages([...candidateLanguages]);
    }
  }, [candidateLanguages]);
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

  const [viewMode, setViewMode] = useState<WorkspaceView>(() => {
    if (
      initialReviewMode &&
      ((initialSelectedProfileId &&
        (initialProfiles ?? []).some((p) => p.id === initialSelectedProfileId)) ||
        (initialProfiles ?? []).length > 0)
    ) {
      return "review";
    }
    if (initialJobId || targetJob) return "tailor";
    if (
      initialSelectedProfileId &&
      (initialProfiles ?? []).some((p) => p.id === initialSelectedProfileId)
    ) {
      return "editor";
    }
    return "table";
  });

  const [isLoading, setIsLoading] = useState<boolean>(initialProfiles === undefined);
  const [isSaving, setIsSaving] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [syncingProfileId, setSyncingProfileId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<PendingSavePayload | null>(null);
  const autosaveGuardRef = useRef(createCvAutosaveGuardState());

  // Create New Blank CV Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileTargetRole, setNewProfileTargetRole] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);

  // 5-Slot Replacement Picker Modal
  const [pendingReplacement, setPendingReplacement] = useState<{
    createPayload: ParsedCvCreatePayload | {
      name: string;
      targetRole: string;
      isActive: boolean;
    };
    styleProfile?: PdfStyleProfile | null;
    originalPdfFile?: File;
    sourceFileName?: string;
    languageProficiencies?: LanguageProficiencyEntry[];
  } | null>(null);
  const [selectedReplaceSlotId, setSelectedReplaceSlotId] = useState<string>("");
  const [replaceError, setReplaceError] = useState<string | null>(null);

  useEffect(() => {
    const handleExternalProfilesChange = (event: Event) => {
      const detail = (event as CustomEvent<ResumeProfilesPayload>).detail;
      if (!detail || !Array.isArray(detail.profiles)) return;
      setProfiles((prev) => {
        const reconciled = reconcileServerProfilesPayload({
          localProfiles: prev,
          serverProfiles: detail.profiles,
          guard: autosaveGuardRef.current,
          meta: detail.meta,
        });
        return reconciled.profiles;
      });
      setActiveProfileId(detail.activeProfileId);
      setSelectedProfileId((prev) => {
        if (prev && detail.profiles.some((p) => p.id === prev)) return prev;
        return detail.activeProfileId ?? detail.profiles[0]?.id ?? null;
      });
    };

    window.addEventListener(
      RESUME_PROFILES_CHANGED_EVENT,
      handleExternalProfilesChange
    );
    return () => {
      window.removeEventListener(
        RESUME_PROFILES_CHANGED_EVENT,
        handleExternalProfilesChange
      );
    };
  }, []);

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

    const patch: {
      name?: string;
      targetRole?: string;
      content?: string;
      structuredContent?: StructuredResumeContent;
      styleProfile?: PdfStyleProfile | null;
    } = {};

    if (pending.name !== undefined && pending.name.trim()) {
      patch.name = pending.name.trim();
    }
    if (pending.targetRole !== undefined) {
      patch.targetRole = pending.targetRole.trim();
    }
    if (pending.structuredContent !== undefined) {
      patch.structuredContent = pending.structuredContent;
    }
    if (pending.content !== undefined) {
      patch.content = pending.content;
    }
    if (pending.styleProfile !== undefined) {
      patch.styleProfile = pending.styleProfile;
    }

    if (Object.keys(patch).length === 0) {
      autosaveGuardRef.current.pendingIds.delete(pending.id);
      setIsSaving(hasPendingOrInFlightSave(autosaveGuardRef.current));
      return;
    }

    const sentRevision = markSaveFlushStarted(autosaveGuardRef.current, pending.id);
    setIsSaving(true);
    try {
      const payload = await updateCloudResumeProfile(pending.id, patch, {
        meta: {
          source: "autosave",
          profileId: pending.id,
          revision: sentRevision,
        },
      });
      setProfiles((prev) => {
        const reconciled = reconcileServerProfilesPayload({
          localProfiles: prev,
          serverProfiles: payload.profiles,
          guard: autosaveGuardRef.current,
          responseFor: { profileId: pending.id, revision: sentRevision },
        });
        return reconciled.profiles;
      });
      setActiveProfileId(payload.activeProfileId);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : "Failed to save Resume Profile changes to the cloud."
      );
    } finally {
      markSaveFlushFinished(autosaveGuardRef.current, pending.id, sentRevision);
      setIsSaving(hasPendingOrInFlightSave(autosaveGuardRef.current));
    }
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const pending = pendingSaveRef.current;
      if (pending) {
        pendingSaveRef.current = null;
        const patch: {
          name?: string;
          targetRole?: string;
          content?: string;
          structuredContent?: StructuredResumeContent;
          styleProfile?: PdfStyleProfile | null;
        } = {};
        if (pending.name?.trim()) patch.name = pending.name.trim();
        if (pending.targetRole !== undefined) patch.targetRole = pending.targetRole.trim();
        if (pending.structuredContent !== undefined) {
          patch.structuredContent = pending.structuredContent;
        }
        if (pending.content !== undefined) patch.content = pending.content;
        if (pending.styleProfile !== undefined) {
          patch.styleProfile = pending.styleProfile;
        }
        if (Object.keys(patch).length > 0) {
          void updateCloudResumeProfile(pending.id, patch).catch(() => {});
        }
      }
    };
  }, []);

  const queueAutosave = useCallback(
    (id: string, patch: Omit<PendingSavePayload, "id">) => {
      markLocalProfileEdit(autosaveGuardRef.current, id);
      const existing = pendingSaveRef.current;
      if (existing && existing.id === id) {
        pendingSaveRef.current = { ...existing, ...patch };
      } else {
        if (existing) {
          void flushPendingSave();
        }
        pendingSaveRef.current = { id, ...patch };
      }
      setIsSaving(true);

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        void flushPendingSave();
      }, AUTOSAVE_DELAY_MS);
    },
    [flushPendingSave]
  );

  const selectedProfile =
    profiles.find((p) => p.id === selectedProfileId) ??
    profiles.find((p) => p.id === activeProfileId) ??
    profiles[0] ??
    null;

  const handleOpenEditor = async (id: string) => {
    await flushPendingSave();
    setSelectedProfileId(id);
    setViewMode("editor");
    setErrorBanner(null);
    setStatusBanner(null);
  };

  const handleBackToTable = async () => {
    await flushPendingSave();
    setViewMode("table");
  };

  const handleTitleChange = (nextName: string) => {
    if (!selectedProfile) return;
    const id = selectedProfile.id;
    setProfiles((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, name: nextName, updatedAt: new Date().toISOString() } : p
      )
    );
    queueAutosave(id, { name: nextName });
  };

  const handleTargetRoleChange = (nextRole: string) => {
    if (!selectedProfile) return;
    const id = selectedProfile.id;
    setProfiles((prev) =>
      prev.map((p) =>
        p.id === id
          ? { ...p, targetRole: nextRole, updatedAt: new Date().toISOString() }
          : p
      )
    );
    queueAutosave(id, { targetRole: nextRole });
  };

  const handleDocumentChange = (update: {
    structuredContent: StructuredResumeContent;
    content: string;
  }) => {
    if (!selectedProfile) return;
    const id = selectedProfile.id;
    setProfiles((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              structuredContent: update.structuredContent,
              content: update.content,
              parsedSkills: update.structuredContent.skills,
              updatedAt: new Date().toISOString(),
            }
          : p
      )
    );
    queueAutosave(id, {
      structuredContent: update.structuredContent,
      content: update.content,
    });
  };

  const handleStyleProfileChange = (nextStyle: PdfStyleProfile) => {
    if (!selectedProfile) return;
    const id = selectedProfile.id;
    setProfiles((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              styleProfile: nextStyle,
              updatedAt: new Date().toISOString(),
            }
          : p
      )
    );
    queueAutosave(id, { styleProfile: nextStyle });
  };

  const handleUseAsPrimary = async (id: string) => {
    await flushPendingSave();
    setIsMutating(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const payload = await setActiveCloudResumeProfile(id);
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setStatusBanner(
        `"${payload.profile.name}" is now your Active Resume for job Match Scores.`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to update Active Resume."
      );
    } finally {
      setIsMutating(false);
    }
  };

  const handleUpdateToProfile = async (id: string) => {
    await flushPendingSave();
    setSyncingProfileId(id);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const target = profiles.find((p) => p.id === id);
      await syncCloudResumeProfileToProfile(id);
      setStatusBanner(
        `Synced career details from "${target?.name ?? "Resume Profile"}" to your Candidate Profile (contact details, Citizenship, Apply Scope, and EEO unchanged).`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : "Failed to sync Resume Profile to Candidate Profile."
      );
    } finally {
      setSyncingProfileId(null);
    }
  };

  const handleExportPdf = (profile: CloudResumeProfile) => {
    const url = buildResumePdfDownloadUrl(profile.id, {
      jobTitle: profile.targetRole,
    });
    const link = document.createElement("a");
    link.href = url;
    link.download = `${profile.name}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleDeleteProfile = async (profile: CloudResumeProfile) => {
    if (pendingSaveRef.current?.id === profile.id) {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingSaveRef.current = null;
    }
    clearProfileAutosaveState(autosaveGuardRef.current, profile.id);

    setIsMutating(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const wasActive = activeProfileId === profile.id || profile.isActive;
      const payload = await deleteCloudResumeProfile(profile.id);
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setSelectedProfileId(payload.activeProfileId ?? payload.profiles[0]?.id ?? null);

      if (payload.profiles.length === 0) {
        setViewMode("table");
        setStatusBanner(`Deleted "${profile.name}". You have no remaining Resume Profiles.`);
      } else if (wasActive && payload.activeProfileId) {
        const promoted = payload.profiles.find((p) => p.id === payload.activeProfileId);
        setStatusBanner(
          `Deleted "${profile.name}" and automatically promoted "${promoted?.name ?? "next CV"}" as your Active Resume.`
        );
      } else {
        setStatusBanner(`Deleted Resume Profile "${profile.name}".`);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to delete Resume Profile."
      );
    } finally {
      setIsMutating(false);
    }
  };

  const syncParsedLanguagesToProfile = async (
    parsedLanguages: LanguageProficiencyEntry[] | undefined
  ) => {
    if (!Array.isArray(parsedLanguages) || parsedLanguages.length === 0) return;
    const optimisticallyMerged = mergeParsedLanguageProficiencies(
      localCandidateLanguages,
      parsedLanguages
    );
    setLocalCandidateLanguages(optimisticallyMerged);

    try {
      const langRes = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          languageProficiencies: parsedLanguages,
        }),
      });
      if (langRes.ok) {
        const langPayload = (await langRes.json().catch(() => null)) as {
          languageProficiencies?: LanguageProficiencyEntry[];
        } | null;
        if (Array.isArray(langPayload?.languageProficiencies)) {
          setLocalCandidateLanguages(langPayload.languageProficiencies);
        }
      }
    } catch {
      // Keep optimistic local merge so preview renders Language (General) immediately
    }
  };

  const openSlotReplacementPicker = (
    pending: NonNullable<typeof pendingReplacement>
  ) => {
    const defaultSlot =
      profiles.find((p) => p.id !== activeProfileId && !p.isActive)?.id ??
      profiles[0]?.id ??
      "";
    setSelectedReplaceSlotId(defaultSlot);
    setReplaceError(null);
    setPendingReplacement(pending);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    await flushPendingSave();
    setErrorBanner(null);
    setStatusBanner(null);

    if (file.size === 0) {
      setErrorBanner("Uploaded resume file is empty. Please upload a valid .pdf or .docx file.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const lowerName = file.name.trim().toLowerCase();
    if (!lowerName.endsWith(".pdf") && !lowerName.endsWith(".docx")) {
      setErrorBanner("Unsupported file format. Please upload a .pdf or .docx resume.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append("resume", file);
      const res = await fetch("/api/cv/parse", { method: "POST", body: formData });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || typeof data !== "object" || typeof data.error === "string") {
        throw new Error(
          typeof data?.error === "string" && data.error.trim()
            ? data.error
            : `Failed to parse uploaded resume (HTTP ${res.status}).`
        );
      }

      const createPayload = buildParsedCvCreatePayload(data, file.name, profiles.length);
      const styleProfile = (data.styleProfile as PdfStyleProfile | undefined) ?? null;
      const originalPdfFile =
        lowerName.endsWith(".pdf") || lowerName.endsWith(".docx") ? file : undefined;

      if (profiles.length >= MAX_RESUME_PROFILES) {
        openSlotReplacementPicker({
          createPayload,
          styleProfile,
          originalPdfFile,
          sourceFileName: file.name,
          languageProficiencies: Array.isArray(data.languageProficiencies)
            ? (data.languageProficiencies as LanguageProficiencyEntry[])
            : undefined,
        });
        return;
      }

      let saved = await createCloudResumeProfile({
        ...createPayload,
        styleProfile,
        hasUserEdits: false,
      });

      if (originalPdfFile) {
        try {
          saved = await uploadCloudResumeOriginal(saved.profile.id, originalPdfFile);
        } catch {
          // Keep parsed Resume Profile if Storage upload fails transiently
        }
      }

      await syncParsedLanguagesToProfile(data.languageProficiencies);

      setProfiles(saved.profiles);
      setActiveProfileId(saved.activeProfileId);
      setSelectedProfileId(saved.profile.id);
      setViewMode("editor");
      setStatusBanner(
        `Parsed "${file.name}" into structured sections and saved "${saved.profile.name}".`
      );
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

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;

    await flushPendingSave();

    const createPayload = {
      name: newProfileName.trim(),
      targetRole: newProfileTargetRole.trim() || "Data & Tech Specialist",
      isActive: profiles.length === 0,
    };

    if (profiles.length >= MAX_RESUME_PROFILES) {
      setIsCreateOpen(false);
      setNewProfileName("");
      setNewProfileTargetRole("");
      openSlotReplacementPicker({ createPayload });
      return;
    }

    setIsMutating(true);
    setCreateError(null);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const payload = await createCloudResumeProfile(createPayload);
      setProfiles(payload.profiles);
      setActiveProfileId(payload.activeProfileId);
      setSelectedProfileId(payload.profile.id);
      setIsCreateOpen(false);
      setNewProfileName("");
      setNewProfileTargetRole("");
      setViewMode("editor");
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

  const handleConfirmSlotReplacement = async () => {
    if (!pendingReplacement || !selectedReplaceSlotId) return;

    setIsMutating(true);
    setReplaceError(null);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      let saved = await createCloudResumeProfile({
        ...pendingReplacement.createPayload,
        overrideProfileId: selectedReplaceSlotId,
        styleProfile: pendingReplacement.styleProfile ?? null,
        hasUserEdits: false,
      });

      if (pendingReplacement.originalPdfFile) {
        try {
          saved = await uploadCloudResumeOriginal(
            saved.profile.id,
            pendingReplacement.originalPdfFile
          );
        } catch {
          // Keep replaced Resume Profile if Storage upload fails transiently
        }
      }

      await syncParsedLanguagesToProfile(pendingReplacement.languageProficiencies);

      setProfiles(saved.profiles);
      setActiveProfileId(saved.activeProfileId);
      setSelectedProfileId(saved.profile.id);
      const sourceLabel = pendingReplacement.sourceFileName
        ? ` from "${pendingReplacement.sourceFileName}"`
        : "";
      setPendingReplacement(null);
      setViewMode("editor");
      setStatusBanner(
        `Replaced slot with "${saved.profile.name}"${sourceLabel}.`
      );
    } catch (err) {
      const message =
        err instanceof ResumeProfileApiError || err instanceof Error
          ? err.message
          : "Failed to replace Resume Profile slot.";
      setReplaceError(message);
      setErrorBanner(message);
    } finally {
      setIsMutating(false);
    }
  };

  const handleTailorProfileUpdated = async (updated: ResumeProfile) => {
    clearProfileAutosaveState(autosaveGuardRef.current, updated.id);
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

  return (
    <div className="space-y-6">
      {/* Shared Hidden File Upload Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx"
        className="hidden"
        onChange={handleFileUpload}
      />

      {/* Error Banner */}
      {errorBanner && (
        <div
          role="alert"
          className="no-print flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="font-semibold text-rose-600 hover:text-rose-900"
            aria-label="Dismiss error"
          >
            ✕
          </button>
        </div>
      )}

      {/* Status Banner */}
      {statusBanner && !errorBanner && (
        <div
          role="status"
          className="no-print flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800"
        >
          <span>{statusBanner}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="font-semibold text-emerald-700 hover:text-emerald-950"
            aria-label="Dismiss status"
          >
            ✕
          </button>
        </div>
      )}

      {/* Target Job Context Strip if navigated with ?jobId=... */}
      {targetJob && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky/30 bg-sky-soft/45 px-5 py-3.5">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-deep">
              Targeting Role
            </span>
            <p className="text-sm font-semibold text-ink">
              {targetJob.title} ·{" "}
              <span className="font-normal text-slate">{targetJob.company}</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            {viewMode === "tailor" ? (
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-raised"
              >
                View CV Table
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setViewMode("tailor")}
                className="rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-sky-deep/90"
              >
                Open Tailoring Session →
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main View Switcher */}
      {isLoading ? (
        <div className="rounded-3xl border border-line bg-white p-12 text-center text-sm text-slate shadow-md shadow-ink/5">
          Loading your cloud Resume Profiles…
        </div>
      ) : viewMode === "review" && selectedProfile ? (
        <div className="overflow-hidden rounded-3xl border border-line bg-white shadow-sm">
          <PdfReviewAndApplyView
            profile={selectedProfile}
            job={
              targetJob ??
              (jobTitle
                ? { title: jobTitle }
                : null)
            }
            tailoredStructured={resolveStructuredResumeContent(
              {
                content: selectedProfile.content,
                structuredContent: selectedProfile.structuredContent,
                parsedSkills: selectedProfile.parsedSkills,
              },
              { preserveDrafts: true }
            )}
            tailoredMarkdown={selectedProfile.content}
            diffEntries={
              diffEntries.length > 0
                ? diffEntries
                : resolveTailoredReviewDiffEntries({
                    profiles,
                    selectedProfileId: selectedProfile.id,
                    baseProfileId: initialBaseProfileId,
                    activeProfileId,
                  })
            }
            styleProfile={selectedProfile.styleProfile ?? null}
            candidateLanguages={localCandidateLanguages}
            isPrimary={
              activeProfileId !== null
                ? selectedProfile.id === activeProfileId
                : Boolean(selectedProfile.isActive)
            }
            isSaving={isSaving}
            isMakingPrimary={isMutating}
            isUpdatingProfile={syncingProfileId === selectedProfile.id}
            isAiConnected={isByokConfigured}
            showBackButton={true}
            onBack={() => void handleBackToTable()}
            onCvTitleChange={handleTitleChange}
            onStructuredChange={(nextStructured) =>
              handleDocumentChange({
                structuredContent: nextStructured,
                content: syncStructuredToPaper(nextStructured),
              })
            }
            onMakePrimary={() => void handleUseAsPrimary(selectedProfile.id)}
            onUpdateToProfile={() => void handleUpdateToProfile(selectedProfile.id)}
            onDownloadPdf={(options) => {
              const url = buildResumePdfDownloadUrl(selectedProfile.id, {
                templateFormat: options.templateFormat,
                candidateName: options.candidateName,
                company: targetJob?.company,
                jobTitle: targetJob?.title || selectedProfile.targetRole,
                fileName: options.fileName,
                headingStyle: selectedProfile.styleProfile?.headingStyle,
                spacingDensity: selectedProfile.styleProfile?.spacingDensity,
              });
              const link = document.createElement("a");
              link.href = url;
              link.download = options.resolvedFileName;
              document.body.appendChild(link);
              link.click();
              link.remove();
            }}
          />
        </div>
      ) : viewMode === "tailor" && selectedProfile ? (
        <div className="no-print space-y-4">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-raised"
            >
              ← Back to CV
            </button>
            <button
              type="button"
              onClick={() => setViewMode("editor")}
              className="rounded-full border border-sky-deep/30 bg-sky-soft/60 px-3.5 py-1.5 text-xs font-semibold text-sky-deep hover:bg-sky-deep hover:text-white"
            >
              Open Structured Split Editor
            </button>
          </div>
          <TailoringSessionWorkspace
            job={
              targetJob ?? {
                title: jobTitle || selectedProfile.targetRole,
                company: "Target Company",
                description: `Target Role: ${jobTitle || selectedProfile.targetRole}`,
                requiredSkills: [],
              }
            }
            activeProfile={selectedProfile}
            initialProfileId={selectedProfile.id}
            initialDiffEntries={diffEntries}
            profiles={profiles}
            candidateLanguages={localCandidateLanguages}
            onProfileSaved={(updated) => void handleTailorProfileUpdated(updated)}
          />
        </div>
      ) : viewMode === "editor" && selectedProfile ? (
        <CvSplitEditor
          profile={selectedProfile}
          isPrimary={
            activeProfileId !== null
              ? selectedProfile.id === activeProfileId
              : Boolean(selectedProfile.isActive)
          }
          isSaving={isSaving}
          isMutating={isMutating}
          isSyncingProfile={syncingProfileId === selectedProfile.id}
          diffEntries={diffEntries}
          candidateLanguages={localCandidateLanguages}
          onBack={() => void handleBackToTable()}
          onTitleChange={handleTitleChange}
          onTargetRoleChange={handleTargetRoleChange}
          onDocumentChange={handleDocumentChange}
          onStyleProfileChange={handleStyleProfileChange}
          onSetPrimary={(id) => void handleUseAsPrimary(id)}
          onSyncToProfile={(id) => void handleUpdateToProfile(id)}
          onOpenTailor={targetJob ? () => setViewMode("tailor") : undefined}
          tailorLabel={targetJob ? `Tailor for ${targetJob.company}` : undefined}
        />
      ) : (
        <CvManagementTable
          profiles={profiles}
          activeProfileId={activeProfileId}
          isMutating={isMutating}
          isUploading={isUploading}
          syncingProfileId={syncingProfileId}
          onEdit={(id) => void handleOpenEditor(id)}
          onUseAsPrimary={(id) => void handleUseAsPrimary(id)}
          onUpdateToProfile={(id) => void handleUpdateToProfile(id)}
          onExportPdf={handleExportPdf}
          onDelete={(profile) => void handleDeleteProfile(profile)}
          onTriggerUpload={() => fileInputRef.current?.click()}
          onOpenNewModal={() => {
            setCreateError(null);
            setIsCreateOpen(true);
          }}
        />
      )}

      {/* Create Blank Resume Profile Modal */}
      {isCreateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-cv-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-3xl border border-line bg-white p-6 shadow-2xl">
            <h3 id="create-cv-title" className="font-display text-xl font-semibold text-ink">
              Create New Resume Profile
            </h3>
            <p className="mt-1 text-xs text-slate">
              Store up to {MAX_RESUME_PROFILES} structured Resume Profiles tailored for different roles.
            </p>
            {createError && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                {createError}
              </div>
            )}
            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate">
                  Resume Name
                </label>
                <input
                  type="text"
                  required
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  placeholder="e.g. Senior Data Analyst — CDMX"
                  className="w-full rounded-xl border border-ink/15 px-3.5 py-2.5 text-sm text-ink focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
                />
              </div>
              <div>
                <BilingualCombobox
                  id="create-cv-target-role"
                  label="Target Role"
                  value={newProfileTargetRole}
                  onChange={setNewProfileTargetRole}
                  options={TARGET_ROLE_OPTIONS}
                  placeholder="e.g. Analytics Engineer"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="rounded-full border border-line px-4 py-2 text-xs font-semibold text-slate transition-colors hover:bg-surface-raised hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isMutating}
                  className="rounded-full bg-sky-deep px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-deep/90 disabled:opacity-50"
                >
                  {isMutating ? "Creating…" : "Create & Edit"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* 5-Slot Replacement Picker Modal */}
      {pendingReplacement && (
        <CvSlotReplacementModal
          profiles={profiles}
          activeProfileId={activeProfileId}
          pendingTitle={pendingReplacement.createPayload.name}
          selectedSlotId={selectedReplaceSlotId}
          isSubmitting={isMutating}
          error={replaceError}
          onSelectSlot={setSelectedReplaceSlotId}
          onConfirm={() => void handleConfirmSlotReplacement()}
          onCancel={() => {
            setPendingReplacement(null);
            setReplaceError(null);
          }}
        />
      )}
    </div>
  );
}
