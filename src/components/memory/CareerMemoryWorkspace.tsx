"use client";

import { useEffect, useMemo, useState } from "react";
import { FIELD, SELECT_FIELD } from "@/lib/field-styles";
import {
  filterCareerMemories,
  getMemoryExtraNotes,
  getMemoryMetrics,
  getMemorySummary,
  groupExperienceStoriesByRole,
  mergeCareerMemories,
  type CareerMemoryProvenance,
  type CareerMemoryRecord,
  type CareerMemoryStatus,
  type LinkedRoleOption,
} from "@/lib/career-memory-types";
import {
  CareerMemoryModal,
  type CareerMemoryFormValues,
} from "./CareerMemoryModal";
import { CareerInterviewModal } from "./CareerInterviewModal";
import { WebAiPromptModal } from "@/components/ai/WebAiPromptModal";
import {
  parseExtensionCaptureHash,
  serializeExtensionCaptureForImporter,
  type ExtensionWebAiCapturePayload,
  type WebAiActiveResumeInput,
} from "@/lib/web-ai-prompt";
import {
  CAREER_INTERVIEW_PHASE_LABELS,
  type CareerInterviewSessionRecord,
} from "@/lib/career-interview-types";
import type { CloudResumeProfile } from "@/lib/types";

export interface ExtensionReviewBannerState {
  active: boolean;
  sourceProvider?: string | null;
  captureTooLarge?: boolean;
}

export interface CareerMemoryWorkspaceProps {
  initialMemories: CareerMemoryRecord[];
  initialInterviewSessions?: CareerInterviewSessionRecord[];
  resumeProfiles?: CloudResumeProfile[];
  roleOptions: LinkedRoleOption[];
  activeResumeName?: string | null;
  activeResume?: (WebAiActiveResumeInput & { id?: string }) | null;
  initialLoadError?: string | null;
  initialExtensionReview?: ExtensionReviewBannerState | null;
  initialExtensionCaptureHash?: string | null;
  defaultExpandedIds?: readonly string[];
}

const PROVENANCE_LABELS: Record<CareerMemoryProvenance, string> = {
  manual: "Manual",
  career_interview: "Career Interview",
  autofill_learned: "Autofill Learned",
};

const EMPTY_SESSIONS: CareerInterviewSessionRecord[] = [];
const EMPTY_PROFILES: CloudResumeProfile[] = [];
const EMPTY_EXPANDED_IDS: readonly string[] = [];

export function CareerMemoryWorkspace({
  initialMemories,
  initialInterviewSessions = EMPTY_SESSIONS,
  resumeProfiles = EMPTY_PROFILES,
  roleOptions,
  activeResumeName = null,
  activeResume = null,
  initialLoadError = null,
  initialExtensionReview = null,
  initialExtensionCaptureHash = null,
  defaultExpandedIds = EMPTY_EXPANDED_IDS,
}: CareerMemoryWorkspaceProps) {
  const initialParsedCapture = useMemo<ExtensionWebAiCapturePayload | null>(
    () => parseExtensionCaptureHash(initialExtensionCaptureHash),
    [initialExtensionCaptureHash]
  );

  const [memories, setMemories] = useState<CareerMemoryRecord[]>(initialMemories);
  const [interviewSessions, setInterviewSessions] = useState<
    CareerInterviewSessionRecord[]
  >(initialInterviewSessions);
  const [interviewModalOpen, setInterviewModalOpen] = useState(false);
  const [extensionReview, setExtensionReview] =
    useState<ExtensionReviewBannerState | null>(
      initialExtensionReview?.active ? initialExtensionReview : null
    );
  const [capturedTailoredPayload, setCapturedTailoredPayload] =
    useState<ExtensionWebAiCapturePayload | null>(
      initialParsedCapture?.tailoredResume ? initialParsedCapture : null
    );
  const [extensionImportRaw, setExtensionImportRaw] = useState<string>(() =>
    initialParsedCapture?.tailoredResume
      ? serializeExtensionCaptureForImporter(initialParsedCapture)
      : ""
  );
  const [extensionImporterOpen, setExtensionImporterOpen] = useState<boolean>(
    Boolean(initialParsedCapture?.tailoredResume)
  );
  const [activeInterviewSessionId, setActiveInterviewSessionId] = useState<
    string | null
  >(null);
  const [statusFilter, setStatusFilter] = useState<"all" | CareerMemoryStatus>(
    initialExtensionReview?.active ? "draft" : "all"
  );
  const [skillFilter, setSkillFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");

  const [expandedStoryIds, setExpandedStoryIds] = useState<Set<string>>(
    () => new Set(defaultExpandedIds)
  );
  const [selectedDraftIds, setSelectedDraftIds] = useState<Set<string>>(
    () => new Set()
  );

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMemory, setEditingMemory] = useState<CareerMemoryRecord | null>(
    null
  );
  const [modalSaving, setModalSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Action loading states
  const [togglingIds, setTogglingIds] = useState<Set<string>>(() => new Set());
  const [batchVerifying, setBatchVerifying] = useState(false);
  const [confirmDeleteMemory, setConfirmDeleteMemory] =
    useState<CareerMemoryRecord | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(
    initialLoadError
  );
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const isExtensionReview = params.get("review") === "extension";
    const sourceProvider = params.get("source")?.trim() || null;
    const captureTooLarge =
      params.get("captureTooLarge") === "1" ||
      params.get("captureTooLarge") === "true";

    if (isExtensionReview) {
      setExtensionReview({
        active: true,
        sourceProvider,
        captureTooLarge,
      });
      setStatusFilter("draft");
    }

    const rawHash = window.location.hash;
    if (rawHash) {
      const parsed = parseExtensionCaptureHash(rawHash);
      if (parsed) {
        if (typeof window.history?.replaceState === "function") {
          window.history.replaceState(
            null,
            "",
            `${window.location.pathname}${window.location.search}`
          );
        }
        if (!isExtensionReview) {
          setExtensionReview({
            active: true,
            sourceProvider: parsed.sourceProvider,
            captureTooLarge: false,
          });
        }
        if (parsed.tailoredResume) {
          setCapturedTailoredPayload(parsed);
          setExtensionImportRaw(serializeExtensionCaptureForImporter(parsed));
          setExtensionImporterOpen(true);
        }
      }
    }
  }, []);

  const allSkills = useMemo(() => {
    const map = new Map<string, string>();
    for (const memory of memories) {
      for (const skill of memory.skills) {
        const key = skill.trim().toLowerCase();
        if (key && !map.has(key)) {
          map.set(key, skill.trim());
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [memories]);

  const counts = useMemo(() => {
    let verified = 0;
    let draft = 0;
    for (const m of memories) {
      if (m.status === "verified") verified++;
      else draft++;
    }
    return { total: memories.length, verified, draft };
  }, [memories]);

  const filteredMemories = useMemo(
    () =>
      filterCareerMemories(memories, {
        status: statusFilter === "all" ? undefined : statusFilter,
        skill: skillFilter || undefined,
        search: searchQuery || undefined,
      }),
    [memories, statusFilter, skillFilter, searchQuery]
  );

  const groupedStories = useMemo(
    () => groupExperienceStoriesByRole(filteredMemories),
    [filteredMemories]
  );

  const allDraftIds = useMemo(
    () => memories.filter((m) => m.status === "draft").map((m) => m.id),
    [memories]
  );

  const activeSelectedDraftIds = useMemo(
    () => allDraftIds.filter((id) => selectedDraftIds.has(id)),
    [allDraftIds, selectedDraftIds]
  );

  const openCreateModal = () => {
    setEditingMemory(null);
    setModalError(null);
    setModalOpen(true);
  };

  const openCareerInterview = (sessionId: string | null = null) => {
    setActiveInterviewSessionId(sessionId);
    setInterviewModalOpen(true);
  };

  const handleInterviewSessionChanged = (
    updatedSession: CareerInterviewSessionRecord
  ) => {
    setInterviewSessions((prev) => {
      const exists = prev.some((s) => s.id === updatedSession.id);
      if (exists) {
        return prev.map((s) =>
          s.id === updatedSession.id ? updatedSession : s
        );
      }
      return [updatedSession, ...prev];
    });
  };

  const handleInterviewMemoriesChanged = (
    changedMemories: CareerMemoryRecord[]
  ) => {
    if (changedMemories.length === 0) return;
    setMemories((prev) => mergeCareerMemories(prev, changedMemories));
  };

  const resumableInterviewSessions = useMemo(
    () => interviewSessions.filter((s) => s.status !== "completed"),
    [interviewSessions]
  );

  const openEditModal = (memory: CareerMemoryRecord) => {
    setEditingMemory(memory);
    setModalError(null);
    setModalOpen(true);
  };

  const toggleStoryExpanded = (id: string) => {
    setExpandedStoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleModalSubmit = async (values: CareerMemoryFormValues) => {
    setModalSaving(true);
    setModalError(null);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const isEdit = Boolean(editingMemory);
      const endpoint = isEdit
        ? `/api/career-memories/${encodeURIComponent(editingMemory!.id)}`
        : "/api/career-memories";
      const res = await fetch(endpoint, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...values,
          provenance: editingMemory?.provenance ?? "manual",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.memory) {
        setModalError(
          typeof data.error === "string"
            ? data.error
            : "Could not save Experience Story."
        );
        return;
      }

      const savedMemory = data.memory as CareerMemoryRecord;
      setMemories((prev) =>
        isEdit
          ? prev.map((item) => (item.id === savedMemory.id ? savedMemory : item))
          : [savedMemory, ...prev]
      );
      setModalOpen(false);
      setEditingMemory(null);
      setBannerSuccess(
        isEdit ? "Experience Story updated." : "Experience Story saved."
      );
    } catch {
      setModalError("Network error while saving Experience Story.");
    } finally {
      setModalSaving(false);
    }
  };

  const handleToggleVerify = async (memory: CareerMemoryRecord) => {
    const nextStatus: CareerMemoryStatus =
      memory.status === "verified" ? "draft" : "verified";
    setBannerError(null);
    setBannerSuccess(null);
    setTogglingIds((prev) => new Set(prev).add(memory.id));

    try {
      const res = await fetch(
        `/api/career-memories/${encodeURIComponent(memory.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.memory) {
        setBannerError(
          typeof data.error === "string"
            ? data.error
            : "Could not update verification status."
        );
        return;
      }

      const updated = data.memory as CareerMemoryRecord;
      setMemories((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      if (updated.status === "verified") {
        setSelectedDraftIds((prev) => {
          const next = new Set(prev);
          next.delete(updated.id);
          return next;
        });
      }
    } catch {
      setBannerError("Network error while updating verification status.");
    } finally {
      setTogglingIds((prev) => {
        const next = new Set(prev);
        next.delete(memory.id);
        return next;
      });
    }
  };

  const handleBatchVerify = async (idsToVerify: string[]) => {
    if (idsToVerify.length === 0) return;
    setBatchVerifying(true);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await fetch("/api/career-memories/verify-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: idsToVerify }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.memories)) {
        setBannerError(
          typeof data.error === "string"
            ? data.error
            : "Could not verify selected Drafts."
        );
        return;
      }

      const updatedById = new Map<string, CareerMemoryRecord>(
        (data.memories as CareerMemoryRecord[]).map((m) => [m.id, m])
      );
      setMemories((prev) =>
        prev.map((item) => updatedById.get(item.id) ?? item)
      );
      setSelectedDraftIds((prev) => {
        const next = new Set(prev);
        for (const id of idsToVerify) next.delete(id);
        return next;
      });
      setBannerSuccess(
        `Verified ${data.verifiedCount ?? idsToVerify.length} Experience ${
          (data.verifiedCount ?? idsToVerify.length) === 1 ? "Story" : "Stories"
        }.`
      );
    } catch {
      setBannerError("Network error while verifying drafts.");
    } finally {
      setBatchVerifying(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteMemory) return;
    const targetId = confirmDeleteMemory.id;
    setDeletingId(targetId);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await fetch(
        `/api/career-memories/${encodeURIComponent(targetId)}`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBannerError(
          typeof data.error === "string"
            ? data.error
            : "Could not delete Experience Story."
        );
        return;
      }

      setMemories((prev) => prev.filter((item) => item.id !== targetId));
      setSelectedDraftIds((prev) => {
        const next = new Set(prev);
        next.delete(targetId);
        return next;
      });
      setConfirmDeleteMemory(null);
      setBannerSuccess("Experience Story deleted.");
    } catch {
      setBannerError("Network error while deleting Experience Story.");
    } finally {
      setDeletingId(null);
    }
  };

  const toggleDraftSelection = (id: string) => {
    setSelectedDraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      {/* Header: Title + Primary Actions inline on the same top row */}
      <div className="space-y-1.5">
        <div
          data-testid="career-memory-header-row"
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            Career Memory
          </h1>

          <div className="flex flex-wrap items-center gap-2.5">
            {activeSelectedDraftIds.length > 0 && (
              <button
                type="button"
                onClick={() => handleBatchVerify(activeSelectedDraftIds)}
                disabled={batchVerifying}
                aria-busy={batchVerifying || undefined}
                className="inline-flex items-center gap-2 rounded-full border border-sky-deep/30 bg-sky-soft px-4 py-2 text-sm font-semibold text-sky-deep transition-colors hover:bg-sky-soft/80 disabled:opacity-60"
              >
                {batchVerifying
                  ? "Verifying…"
                  : `Verify Selected (${activeSelectedDraftIds.length})`}
              </button>
            )}

            {allDraftIds.length > 0 && (
              <button
                type="button"
                onClick={() => handleBatchVerify(allDraftIds)}
                disabled={batchVerifying}
                aria-busy={batchVerifying || undefined}
                className="inline-flex items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800 transition-colors hover:bg-amber-100 disabled:opacity-60"
              >
                {batchVerifying && (
                  <span
                    aria-hidden="true"
                    className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-amber-800/30 border-t-amber-800"
                  />
                )}
                {batchVerifying
                  ? "Verifying…"
                  : `Verify All Drafts (${allDraftIds.length})`}
              </button>
            )}

            <button
              type="button"
              onClick={() => openCareerInterview(null)}
              className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/30 bg-sky-soft/70 px-4 py-2.5 text-sm font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft"
            >
              <span>Start Career Interview</span>
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-full bg-sky-deep px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky"
            >
              <span>+</span>
              <span>Add Memory</span>
            </button>
          </div>
        </div>

        <p className="max-w-2xl text-sm text-slate">
          Persistent, verified Experience Stories stored independently of your 5
          Resume Profiles — ready to ground every Tailoring Session.
        </p>
      </div>

      {/* Browser Extension Web AI Capture Review Banner */}
      {extensionReview?.active && (
        <section
          data-testid="extension-review-banner"
          aria-label="Browser Extension capture review"
          className="rounded-3xl border border-amber-300 bg-amber-50/80 p-4 shadow-2xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
                  Browser Extension Capture
                </span>
                {extensionReview.sourceProvider && (
                  <span className="text-xs font-semibold text-amber-900">
                    Source: {extensionReview.sourceProvider}
                  </span>
                )}
              </div>
              <h2 className="font-display text-sm font-bold text-ink">
                Review {counts.draft} draft Career Memory{" "}
                {counts.draft === 1 ? "story" : "stories"} before verifying
              </h2>
              <p className="text-xs text-slate">
                Extension captures land as Draft stories so you can verify them
                before they ground future Tailoring Sessions
                {capturedTailoredPayload?.tailoredResume
                  ? " and inspect your captured tailored Resume Profile updates."
                  : "."}
              </p>
              {extensionReview.captureTooLarge && (
                <p className="text-xs font-semibold text-amber-900">
                  The captured tailored resume exceeded the 16KB link limit —
                  open the Paste-Back Importer and paste the JSON block directly
                  to review and apply resume updates.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {statusFilter !== "draft" && counts.draft > 0 && (
                <button
                  type="button"
                  onClick={() => setStatusFilter("draft")}
                  className="rounded-full border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100"
                >
                  Show Drafts ({counts.draft})
                </button>
              )}
              {(capturedTailoredPayload?.tailoredResume ||
                extensionReview.captureTooLarge) && (
                <button
                  type="button"
                  onClick={() => setExtensionImporterOpen(true)}
                  className="rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-sky"
                >
                  {capturedTailoredPayload?.tailoredResume
                    ? "Review Tailored Resume"
                    : "Open Paste-Back Importer"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setExtensionReview(null)}
                aria-label="Dismiss extension review banner"
                className="rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-slate hover:text-ink"
              >
                Dismiss
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Resumable Career Interviews Strip */}
      {resumableInterviewSessions.length > 0 && (
        <section
          aria-label="Resume Career Interview sessions"
          className="rounded-3xl border border-sky-deep/20 bg-sky-soft/30 p-4 shadow-2xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-bold text-ink">
                Resume Interview ({resumableInterviewSessions.length})
              </h2>
              <p className="text-xs text-slate">
                Pick up right where you left off — your transcript and Draft
                Experience Stories are preserved.
              </p>
            </div>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {resumableInterviewSessions.slice(0, 4).map((sess) => (
              <div
                key={sess.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-ink">
                    {sess.targetRoleOrProject || "Career Interview"}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        sess.status === "paused"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-sky-soft text-sky-deep"
                      }`}
                    >
                      {sess.status === "paused" ? "Paused" : "Active"}
                    </span>
                    <span>
                      {CAREER_INTERVIEW_PHASE_LABELS[sess.currentPhase]}
                    </span>
                    <span>
                      {sess.draftMemoryIds.length}{" "}
                      {sess.draftMemoryIds.length === 1 ? "story" : "stories"}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openCareerInterview(sess.id)}
                  className="shrink-0 rounded-full bg-sky-deep px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky"
                >
                  Resume Interview
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-line bg-white px-4 py-3 shadow-2xs">
          <div className="text-xs font-medium text-slate">
            Experience Stories
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-ink">
            {counts.total}
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-white px-4 py-3 shadow-2xs">
          <div className="text-xs font-medium text-slate">Verified</div>
          <div className="mt-1 font-display text-2xl font-bold text-sky-deep">
            {counts.verified}
          </div>
        </div>
        <div className="rounded-2xl border border-line bg-white px-4 py-3 shadow-2xs">
          <div className="text-xs font-medium text-slate">
            Drafts Needing Review
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-amber-700">
            {counts.draft}
          </div>
        </div>
      </div>

      {bannerError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {bannerError}
        </div>
      )}

      {bannerSuccess && (
        <div
          role="status"
          className="rounded-2xl border border-sky-deep/20 bg-sky-soft/70 px-4 py-3 text-sm font-medium text-sky-deep"
        >
          {bannerSuccess}
        </div>
      )}

      {/* Filters Toolbar */}
      <div className="space-y-3 rounded-3xl border border-line bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Status Filter */}
          <div
            role="group"
            aria-label="Filter by verification status"
            className="inline-flex rounded-full border border-line bg-surface-raised p-1 text-xs font-semibold"
          >
            {(
              [
                { value: "all", label: "All Statuses" },
                { value: "verified", label: "Verified" },
                { value: "draft", label: "Drafts Needing Review" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setStatusFilter(tab.value)}
                className={`rounded-full px-3.5 py-1.5 transition-colors ${
                  statusFilter === tab.value
                    ? "bg-white text-ink shadow-2xs"
                    : "text-slate hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <span className="text-xs text-slate">
            {groupedStories.length}{" "}
            {groupedStories.length === 1 ? "role group" : "role groups"} ·{" "}
            {filteredMemories.length}{" "}
            {filteredMemories.length === 1 ? "story" : "stories"}
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search Career Memories"
            placeholder="Search by title, company, role, summary, metric, notes, or skill…"
            className={FIELD}
          />
          <select
            value={skillFilter}
            onChange={(e) => setSkillFilter(e.target.value)}
            aria-label="Filter by skill"
            className={SELECT_FIELD}
          >
            <option value="">All skills</option>
            {allSkills.map((skill) => (
              <option key={skill} value={skill}>
                {skill}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Role-Grouped Expandable Experience Stories List */}
      {groupedStories.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-line bg-white/80 px-6 py-12 text-center">
          <h2 className="font-display text-lg font-bold text-ink">
            {memories.length === 0
              ? "Build your Career Memory"
              : "No Experience Stories match these filters"}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate">
            {memories.length === 0
              ? "Add your key Experience Stories with verified 1-line metrics and fit notes once so FlowFRU can ground every Tailoring Session."
              : "Try clearing your search query or switching the status or skill filters."}
          </p>
          <div className="mt-5 flex justify-center gap-2.5">
            {memories.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("all");
                  setSkillFilter("");
                  setSearchQuery("");
                }}
                className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-surface-raised"
              >
                Clear filters
              </button>
            )}
            <button
              type="button"
              onClick={openCreateModal}
              className="rounded-full bg-sky-deep px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky"
            >
              + Add Memory
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6" data-testid="experience-stories-role-list">
          {groupedStories.map((group) => (
            <section
              key={group.key}
              aria-label={`Experience Stories for ${group.label}`}
              className="space-y-2.5"
            >
              {/* Role Group Header */}
              <div className="flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-base font-bold text-ink">
                    {group.label}
                  </h2>
                  {group.isCrossCareer && (
                    <span className="rounded-full border border-sky-deep/20 bg-sky-soft/60 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-deep">
                      General
                    </span>
                  )}
                </div>
                <span className="rounded-full border border-line bg-white px-2.5 py-0.5 text-xs font-semibold text-slate">
                  {group.stories.length}{" "}
                  {group.stories.length === 1 ? "story" : "stories"}
                </span>
              </div>

              {/* Expandable Story Rows */}
              <div className="divide-y divide-line overflow-hidden rounded-3xl border border-line bg-white shadow-sm">
                {group.stories.map((memory) => {
                  const isExpanded = expandedStoryIds.has(memory.id);
                  const isToggling = togglingIds.has(memory.id);
                  const isDraft = memory.status === "draft";
                  const isSelected = selectedDraftIds.has(memory.id);
                  const summaryText = getMemorySummary(memory);
                  const metricLines = getMemoryMetrics(memory);
                  const extraNotesText = getMemoryExtraNotes(memory);

                  return (
                    <article
                      key={memory.id}
                      data-testid={`experience-story-row-${memory.id}`}
                      className={`transition-colors ${
                        isDraft ? "bg-amber-50/20" : "bg-white"
                      }`}
                    >
                      {/* Preview Row (Summary always visible, never collapsed to 1 line) */}
                      <div className="p-5 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            {isDraft && (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleDraftSelection(memory.id)}
                                aria-label={`Select draft ${
                                  memory.title ?? memory.id
                                } for batch verify`}
                                className="mt-1 h-4 w-4 shrink-0 rounded border-line text-sky-deep focus:ring-sky-soft"
                              />
                            )}
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="font-display text-base font-bold text-ink">
                                  {memory.title ?? "Experience Story"}
                                </h3>
                                <span
                                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                    isDraft
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-emerald-50 text-emerald-700"
                                  }`}
                                >
                                  {isDraft ? "Draft" : "Verified"}
                                </span>
                                <span className="text-[11px] font-medium text-slate">
                                  {PROVENANCE_LABELS[memory.provenance]}
                                </span>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => toggleStoryExpanded(memory.id)}
                            aria-expanded={isExpanded}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface-raised/60 px-3 py-1 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/40 hover:text-sky-deep"
                          >
                            <span>{isExpanded ? "Hide details" : "Expand"}</span>
                            <span aria-hidden="true">
                              {isExpanded ? "▴" : "▾"}
                            </span>
                          </button>
                        </div>

                        {!isExpanded ? (
                          <div className="space-y-2.5">
                            {/* Summary visible in full preview (not collapsed to 1 line) */}
                            {summaryText && (
                              <p className="whitespace-pre-line text-sm leading-relaxed text-slate">
                                {summaryText}
                              </p>
                            )}

                            {/* Key 1-line Metrics preview */}
                            {metricLines.length > 0 && (
                              <ul className="flex flex-wrap gap-1.5">
                                {metricLines.map((line, idx) => (
                                  <li
                                    key={`${line}-${idx}`}
                                    className="rounded-xl border border-sky-deep/15 bg-surface-raised px-2.5 py-1 text-xs font-medium text-ink"
                                  >
                                    {line}
                                  </li>
                                ))}
                              </ul>
                            )}

                            {/* Auto-extracted & edited Skills pills */}
                            {memory.skills.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {memory.skills.map((skill) => (
                                  <button
                                    key={skill}
                                    type="button"
                                    onClick={() =>
                                      setSkillFilter((prev) =>
                                        prev.toLowerCase() ===
                                        skill.toLowerCase()
                                          ? ""
                                          : skill
                                      )
                                    }
                                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                                      skillFilter.toLowerCase() ===
                                      skill.toLowerCase()
                                        ? "border-sky-deep bg-sky-deep text-white"
                                        : "border-line bg-white text-slate hover:border-sky-deep/40 hover:text-sky-deep"
                                    }`}
                                  >
                                    {skill}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ) : (
                          /* Expanded View: Strictly Partitioned Summary -> Metrics -> Extra Notes / Fit Angle */
                          <div className="space-y-4 pt-1">
                            {/* 1. Summary */}
                            <div className="space-y-1">
                              <div className="text-[11px] font-bold uppercase tracking-wider text-slate">
                                Summary
                              </div>
                              <p className="whitespace-pre-line text-sm leading-relaxed text-ink">
                                {summaryText || "No summary provided yet."}
                              </p>
                            </div>

                            {/* 2. Metrics */}
                            <div className="space-y-1.5 border-t border-line/70 pt-3">
                              <div className="text-[11px] font-bold uppercase tracking-wider text-slate">
                                Metrics
                              </div>
                              {metricLines.length > 0 ? (
                                <ul className="list-disc space-y-1 pl-5 text-sm text-ink">
                                  {metricLines.map((line, idx) => (
                                    <li key={`${line}-${idx}`}>{line}</li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="text-xs text-slate">
                                  No metrics recorded yet.
                                </p>
                              )}
                            </div>

                            {/* 3. Extra Notes / Fit Angle */}
                            <div className="space-y-1 border-t border-line/70 pt-3">
                              <div className="text-[11px] font-bold uppercase tracking-wider text-slate">
                                Extra Notes / Fit Angle
                              </div>
                              <p className="whitespace-pre-line text-sm leading-relaxed text-slate">
                                {extraNotesText ||
                                  "No extra notes or fit angle added yet."}
                              </p>
                            </div>

                            {/* Skills */}
                            {memory.skills.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 border-t border-line/70 pt-3">
                                {memory.skills.map((skill) => (
                                  <button
                                    key={skill}
                                    type="button"
                                    onClick={() =>
                                      setSkillFilter((prev) =>
                                        prev.toLowerCase() ===
                                        skill.toLowerCase()
                                          ? ""
                                          : skill
                                      )
                                    }
                                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                                      skillFilter.toLowerCase() ===
                                      skill.toLowerCase()
                                        ? "border-sky-deep bg-sky-deep text-white"
                                        : "border-line bg-white text-slate hover:border-sky-deep/40 hover:text-sky-deep"
                                    }`}
                                  >
                                    {skill}
                                  </button>
                                ))}
                              </div>
                            )}

                            {/* Inline Actions */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
                              <button
                                type="button"
                                onClick={() => handleToggleVerify(memory)}
                                disabled={isToggling}
                                aria-busy={isToggling || undefined}
                                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                                  isDraft
                                    ? "bg-sky-deep text-white hover:bg-sky"
                                    : "border border-line bg-white text-slate hover:border-ink/25 hover:text-ink"
                                }`}
                              >
                                {isToggling && (
                                  <span
                                    aria-hidden="true"
                                    className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-current/30 border-t-current"
                                  />
                                )}
                                {isToggling
                                  ? "Updating…"
                                  : isDraft
                                    ? "Verify"
                                    : "Unverify"}
                              </button>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(memory)}
                                  className="rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-raised"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteMemory(memory)}
                                  className="rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-slate transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Browser Extension Web AI Capture Tailored Resume Review Modal */}
      <WebAiPromptModal
        isOpen={extensionImporterOpen}
        mode="tailor"
        initialTab="import"
        initialImportRaw={extensionImportRaw}
        activeResume={activeResume}
        careerMemories={memories}
        resumeApplyBehavior="save"
        onClose={() => setExtensionImporterOpen(false)}
        onMemoriesImported={(saved) => {
          if (saved.length > 0) {
            setMemories((prev) => mergeCareerMemories(prev, saved));
          }
        }}
        onTailoredResumeImported={() => {
          setBannerSuccess(
            "Saved tailored Resume Profile as your Active Resume."
          );
        }}
      />

      {/* Career Interview Modal */}
      <CareerInterviewModal
        open={interviewModalOpen}
        onClose={() => {
          setInterviewModalOpen(false);
          setActiveInterviewSessionId(null);
        }}
        resumeProfiles={resumeProfiles}
        roleOptions={roleOptions}
        activeResumeName={activeResumeName}
        activeResume={activeResume}
        careerMemories={memories}
        initialSessionId={activeInterviewSessionId}
        existingSessions={interviewSessions}
        onSessionChanged={handleInterviewSessionChanged}
        onMemoriesChanged={handleInterviewMemoriesChanged}
      />

      {/* Create / Edit Experience Story Modal */}
      <CareerMemoryModal
        open={modalOpen}
        editingMemory={editingMemory}
        roleOptions={roleOptions}
        activeResumeName={activeResumeName}
        saving={modalSaving}
        error={modalError}
        onClose={() => {
          if (!modalSaving) {
            setModalOpen(false);
            setEditingMemory(null);
          }
        }}
        onSubmit={handleModalSubmit}
      />

      {/* Delete Confirmation Modal */}
      {confirmDeleteMemory && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-memory-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deletingId) {
              setConfirmDeleteMemory(null);
            }
          }}
        >
          <div className="w-full max-w-md rounded-3xl border border-line bg-white p-6 shadow-xl">
            <h2
              id="delete-memory-title"
              className="font-display text-lg font-bold text-ink"
            >
              Delete Experience Story?
            </h2>
            <p className="mt-2 text-sm text-slate">
              This will permanently remove{" "}
              <strong className="text-ink">
                {confirmDeleteMemory.title ?? "this story"}
              </strong>{" "}
              from your Career Memory. Your saved Resume Profiles will not be
              modified.
            </p>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteMemory(null)}
                disabled={Boolean(deletingId)}
                className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-surface-raised disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={Boolean(deletingId)}
                aria-busy={Boolean(deletingId) || undefined}
                className="inline-flex items-center gap-2 rounded-full bg-red-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60"
              >
                {deletingId && (
                  <span
                    aria-hidden="true"
                    className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white"
                  />
                )}
                {deletingId ? "Deleting…" : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
