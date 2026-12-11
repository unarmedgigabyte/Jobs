"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { FIELD, SELECT_FIELD } from "@/lib/field-styles";
import { useByokStatus } from "@/lib/llm/byok-client";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";
import { WebAiPromptModal } from "@/components/ai/WebAiPromptModal";
import { GuidedQuestionCardsModal } from "./GuidedQuestionCardsModal";
import type { WebAiActiveResumeInput } from "@/lib/web-ai-prompt";
import type {
  CareerMemoryRecord,
  LinkedRoleOption,
  VerifiedMetric,
} from "@/lib/career-memory-types";
import {
  CAREER_INTERVIEW_PHASE_LABELS,
  COMMON_INTERVIEW_PROMPTS,
  type CareerInterviewFocusKind,
  type CareerInterviewPhase,
  type CareerInterviewSessionRecord,
} from "@/lib/career-interview-types";

export interface CareerInterviewJobContext {
  jobPostingId: string;
  jobTitle: string;
  jobCompany: string;
  jobDescription?: string;
  missingKeywords?: string[];
  unquantifiedBullets?: string[];
}

export interface CareerInterviewModalProps {
  open: boolean;
  onClose: () => void;
  roleOptions?: LinkedRoleOption[];
  activeResumeName?: string | null;
  activeResume?: (WebAiActiveResumeInput & { id?: string }) | null;
  careerMemories?: readonly CareerMemoryRecord[];
  jobContext?: CareerInterviewJobContext | null;
  initialSessionId?: string | null;
  initialSession?: CareerInterviewSessionRecord | null;
  initialDraftMemories?: CareerMemoryRecord[];
  existingSessions?: CareerInterviewSessionRecord[];
  onSessionChanged?: (session: CareerInterviewSessionRecord) => void;
  onMemoriesChanged?: (memories: CareerMemoryRecord[]) => void;
}

type StandaloneScopeType = "resume_role" | "new_project" | "common_prompt";

const CORE_PHASES: readonly CareerInterviewPhase[] = [
  "scope",
  "technical_decisions",
  "measurable_outcomes",
];

const EMPTY_ROLE_OPTIONS: LinkedRoleOption[] = [];
const EMPTY_DRAFT_MEMORIES: CareerMemoryRecord[] = [];
const EMPTY_SESSIONS: CareerInterviewSessionRecord[] = [];

function getPhaseIndex(phase: CareerInterviewPhase): number {
  if (phase === "wrap_up") return 3;
  return CORE_PHASES.indexOf(phase);
}

interface InlineEditDraft {
  title: string;
  linkedRole: string;
  linkedCompany: string;
  context: string;
  actionsAndDecisions: string;
  questionPrompt: string;
  answer: string;
  skillsText: string;
  verifiedMetrics: VerifiedMetric[];
}

function buildEditDraft(memory: CareerMemoryRecord): InlineEditDraft {
  return {
    title: memory.title ?? "",
    linkedRole: memory.linkedRole ?? "",
    linkedCompany: memory.linkedCompany ?? "",
    context: memory.context ?? "",
    actionsAndDecisions: memory.actionsAndDecisions ?? "",
    questionPrompt: memory.questionPrompt ?? "",
    answer: memory.answer ?? "",
    skillsText: memory.skills.join(", "),
    verifiedMetrics:
      memory.verifiedMetrics.length > 0
        ? memory.verifiedMetrics.map((m) => ({
            value: m.value,
            label: m.label,
            timeframe: m.timeframe ?? "",
          }))
        : [],
  };
}

function DraftMemoryReviewCard({
  memory,
  busy,
  onSaveEdit,
  onToggleVerify,
}: {
  memory: CareerMemoryRecord;
  busy: boolean;
  onSaveEdit: (
    memoryId: string,
    payload: Record<string, unknown>
  ) => Promise<boolean>;
  onToggleVerify: (memory: CareerMemoryRecord) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [draft, setDraft] = useState<InlineEditDraft>(() =>
    buildEditDraft(memory)
  );

  const isDraft = memory.status === "draft";

  const startEdit = () => {
    setDraft(buildEditDraft(memory));
    setEditError(null);
    setEditing(true);
  };

  const addMetricRow = () => {
    setDraft((prev) => ({
      ...prev,
      verifiedMetrics: [
        ...prev.verifiedMetrics,
        { value: "", label: "", timeframe: "" },
      ],
    }));
  };

  const updateMetricRow = (
    idx: number,
    field: keyof VerifiedMetric,
    val: string
  ) => {
    setDraft((prev) => ({
      ...prev,
      verifiedMetrics: prev.verifiedMetrics.map((row, i) =>
        i === idx ? { ...row, [field]: val } : row
      ),
    }));
  };

  const removeMetricRow = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      verifiedMetrics: prev.verifiedMetrics.filter((_, i) => i !== idx),
    }));
  };

  const handleSave = async () => {
    setEditError(null);
    const cleanedMetrics = draft.verifiedMetrics
      .map((m) => ({
        value: m.value.trim(),
        label: m.label.trim(),
        ...(m.timeframe?.trim() ? { timeframe: m.timeframe.trim() } : {}),
      }))
      .filter((m) => m.value || m.label);

    for (const m of cleanedMetrics) {
      if (!m.value || !m.label) {
        setEditError("Each metric needs both a value and a label.");
        return;
      }
    }

    const skills = draft.skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const payload: Record<string, unknown> =
      memory.kind === "experience_story"
        ? {
            kind: "experience_story",
            title: draft.title.trim(),
            linkedRole: draft.linkedRole.trim() || null,
            linkedCompany: draft.linkedCompany.trim() || null,
            context: draft.context.trim() || null,
            actionsAndDecisions: draft.actionsAndDecisions.trim() || null,
            verifiedMetrics: cleanedMetrics,
            skills,
          }
        : {
            kind: "reusable_answer",
            questionPrompt: draft.questionPrompt.trim(),
            answer: draft.answer.trim(),
            linkedRole: draft.linkedRole.trim() || null,
            linkedCompany: draft.linkedCompany.trim() || null,
            verifiedMetrics: cleanedMetrics,
            skills,
          };

    setSaving(true);
    const ok = await onSaveEdit(memory.id, payload);
    setSaving(false);
    if (ok) {
      setEditing(false);
    } else {
      setEditError("Could not save changes. Check required fields.");
    }
  };

  return (
    <article
      className={`rounded-2xl border p-4 shadow-2xs transition-colors ${
        isDraft
          ? "border-amber-200 bg-amber-50/30"
          : "border-emerald-200 bg-emerald-50/20"
      }`}
    >
      {/* Top badges */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-sky-soft px-2 py-0.5 text-[10px] font-semibold text-sky-deep">
            {memory.kind === "experience_story"
              ? "Experience Story"
              : "Reusable Answer"}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              isDraft
                ? "bg-amber-100 text-amber-800"
                : "bg-emerald-100 text-emerald-800"
            }`}
          >
            {isDraft ? "Draft" : "Verified"}
          </span>
        </div>
        <span className="text-[10px] font-medium text-slate">
          Career Interview
        </span>
      </div>

      {editing ? (
        <div className="mt-3 space-y-2.5 text-xs">
          {memory.kind === "experience_story" ? (
            <>
              <div>
                <label className="mb-1 block font-semibold text-ink">
                  Title
                </label>
                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, title: e.target.value }))
                  }
                  className={FIELD}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block font-semibold text-ink">
                    Role
                  </label>
                  <input
                    type="text"
                    value={draft.linkedRole}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        linkedRole: e.target.value,
                      }))
                    }
                    className={FIELD}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-ink">
                    Company
                  </label>
                  <input
                    type="text"
                    value={draft.linkedCompany}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        linkedCompany: e.target.value,
                      }))
                    }
                    className={FIELD}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-ink">
                  Context
                </label>
                <textarea
                  rows={2}
                  value={draft.context}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, context: e.target.value }))
                  }
                  className={FIELD}
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-ink">
                  Actions &amp; Decisions
                </label>
                <textarea
                  rows={2}
                  value={draft.actionsAndDecisions}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      actionsAndDecisions: e.target.value,
                    }))
                  }
                  className={FIELD}
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="mb-1 block font-semibold text-ink">
                  Question Prompt
                </label>
                <input
                  type="text"
                  value={draft.questionPrompt}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      questionPrompt: e.target.value,
                    }))
                  }
                  className={FIELD}
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-ink">
                  Answer
                </label>
                <textarea
                  rows={3}
                  value={draft.answer}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, answer: e.target.value }))
                  }
                  className={FIELD}
                />
              </div>
            </>
          )}

          {/* Inline Verified Metrics Editor */}
          <div className="space-y-1.5 rounded-xl border border-line bg-white p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-ink">
                Verified Metrics
              </span>
              <button
                type="button"
                onClick={addMetricRow}
                className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-sky-deep hover:bg-sky-soft/40"
              >
                + Metric
              </button>
            </div>
            {draft.verifiedMetrics.length === 0 ? (
              <p className="text-[11px] text-slate">
                No metrics yet. Add verified numbers only.
              </p>
            ) : (
              draft.verifiedMetrics.map((m, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-[72px_1fr_72px_24px] items-center gap-1.5"
                >
                  <input
                    type="text"
                    placeholder="42%"
                    aria-label={`Metric ${idx + 1} value`}
                    value={m.value}
                    onChange={(e) =>
                      updateMetricRow(idx, "value", e.target.value)
                    }
                    className="rounded-lg border border-line bg-white px-2 py-1 text-xs text-ink focus:border-sky-deep focus:outline-none"
                  />
                  <input
                    type="text"
                    placeholder="cost reduction"
                    aria-label={`Metric ${idx + 1} label`}
                    value={m.label}
                    onChange={(e) =>
                      updateMetricRow(idx, "label", e.target.value)
                    }
                    className="rounded-lg border border-line bg-white px-2 py-1 text-xs text-ink focus:border-sky-deep focus:outline-none"
                  />
                  <input
                    type="text"
                    placeholder="Q3 2025"
                    aria-label={`Metric ${idx + 1} timeframe`}
                    value={m.timeframe ?? ""}
                    onChange={(e) =>
                      updateMetricRow(idx, "timeframe", e.target.value)
                    }
                    className="rounded-lg border border-line bg-white px-2 py-1 text-xs text-ink focus:border-sky-deep focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => removeMetricRow(idx)}
                    aria-label={`Remove metric ${idx + 1}`}
                    className="text-slate hover:text-red-600"
                  >
                    ✕
                  </button>
                </div>
              ))
            )}
          </div>

          <div>
            <label className="mb-1 block font-semibold text-ink">
              Skills (comma-separated)
            </label>
            <input
              type="text"
              value={draft.skillsText}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, skillsText: e.target.value }))
              }
              className={FIELD}
            />
          </div>

          {editError && (
            <p className="text-[11px] font-medium text-red-700">{editError}</p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={saving}
              className="rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-slate hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="rounded-full bg-sky-deep px-3.5 py-1 text-xs font-semibold text-white hover:bg-sky disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save Changes"}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-2.5 space-y-2">
          <div>
            <h4 className="font-display text-sm font-bold text-ink">
              {memory.kind === "experience_story"
                ? memory.title
                : memory.questionPrompt}
            </h4>
            {(memory.linkedRole || memory.linkedCompany) && (
              <p className="mt-0.5 text-[11px] font-medium text-sky-deep">
                {[memory.linkedRole, memory.linkedCompany]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </div>

          {memory.kind === "experience_story" ? (
            <div className="space-y-1 text-xs leading-relaxed text-slate">
              {memory.context && (
                <p>
                  <span className="font-semibold text-ink">Context: </span>
                  {memory.context}
                </p>
              )}
              {memory.actionsAndDecisions && (
                <p>
                  <span className="font-semibold text-ink">Decisions: </span>
                  {memory.actionsAndDecisions}
                </p>
              )}
            </div>
          ) : (
            <p className="whitespace-pre-line text-xs leading-relaxed text-slate">
              {memory.answer}
            </p>
          )}

          {memory.verifiedMetrics.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {memory.verifiedMetrics.map((metric, idx) => (
                <span
                  key={`${metric.value}-${metric.label}-${idx}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-deep/15 bg-white px-2 py-0.5 text-[11px] text-ink"
                >
                  <strong className="font-semibold text-sky-deep">
                    {metric.value}
                  </strong>
                  <span>{metric.label}</span>
                  {metric.timeframe && (
                    <span className="text-[10px] text-slate">
                      ({metric.timeframe})
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}

          {memory.skills.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {memory.skills.map((skill) => (
                <span
                  key={skill}
                  className="rounded-full border border-line bg-white px-2 py-0.5 text-[10px] font-medium text-slate"
                >
                  {skill}
                </span>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-2.5">
            <button
              type="button"
              onClick={() => void onToggleVerify(memory)}
              disabled={busy}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-60 ${
                isDraft
                  ? "bg-sky-deep text-white hover:bg-sky"
                  : "border border-line bg-white text-slate hover:text-ink"
              }`}
            >
              {isDraft ? "Verify" : "Unverify"}
            </button>
            <button
              type="button"
              onClick={startEdit}
              disabled={busy}
              className="rounded-full border border-line bg-white px-3 py-1 text-xs font-semibold text-ink hover:bg-surface-raised disabled:opacity-60"
            >
              Edit
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

export function CareerInterviewModal({
  open,
  onClose,
  roleOptions = EMPTY_ROLE_OPTIONS,
  activeResumeName = null,
  activeResume = null,
  careerMemories = EMPTY_DRAFT_MEMORIES,
  jobContext = null,
  initialSessionId = null,
  initialSession = null,
  initialDraftMemories = EMPTY_DRAFT_MEMORIES,
  existingSessions = EMPTY_SESSIONS,
  onSessionChanged,
  onMemoriesChanged,
}: CareerInterviewModalProps) {
  const {
    status: byokStatus,
    isConfigured: isByokConfigured,
    isLoaded: byokLoaded,
  } = useByokStatus();
  const [byokModalOpen, setByokModalOpen] = useState(false);
  const [webAiModalOpen, setWebAiModalOpen] = useState(false);
  const [guidedCardsModalOpen, setGuidedCardsModalOpen] = useState(false);

  // Active session state
  const [session, setSession] = useState<CareerInterviewSessionRecord | null>(
    initialSession
  );
  const [draftMemories, setDraftMemories] =
    useState<CareerMemoryRecord[]>(initialDraftMemories);
  const [resumableSessions, setResumableSessions] =
    useState<CareerInterviewSessionRecord[]>(existingSessions);

  // Launcher form state (Standalone mode)
  const [scopeType, setScopeType] = useState<StandaloneScopeType>(
    roleOptions.length > 0 ? "resume_role" : "new_project"
  );
  const [selectedRoleKey, setSelectedRoleKey] = useState<string>(
    roleOptions[0]?.label ?? ""
  );
  const [customProjectTitle, setCustomProjectTitle] = useState("");
  const [customCompany, setCustomCompany] = useState("");
  const [customRole, setCustomRole] = useState("");
  const [selectedPrompt, setSelectedPrompt] = useState<string>(
    COMMON_INTERVIEW_PROMPTS[0]
  );
  const [customPrompt, setCustomPrompt] = useState("");

  // Chat & loading states
  const [answerDraft, setAnswerDraft] = useState("");
  const [loadingSession, setLoadingSession] = useState(false);
  const [starting, setStarting] = useState(false);
  const [sendingTurn, setSendingTurn] = useState(false);
  const [optimisticUserMessage, setOptimisticUserMessage] = useState<string | null>(
    null
  );
  const [streamingAssistantText, setStreamingAssistantText] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [batchVerifying, setBatchVerifying] = useState(false);
  const [busyMemoryIds, setBusyMemoryIds] = useState<Set<string>>(
    () => new Set()
  );
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [showByokCta, setShowByokCta] = useState(false);
  const [infoBanner, setInfoBanner] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const initialDraftMemoriesRef = useRef(initialDraftMemories);
  initialDraftMemoriesRef.current = initialDraftMemories;

  // Sync external initialSession when provided
  useEffect(() => {
    if (!open) return;
    setErrorBanner(null);
    setInfoBanner(null);
    setShowByokCta(false);

    if (initialSession) {
      setSession(initialSession);
      setDraftMemories(initialDraftMemoriesRef.current);
      return;
    }

    if (initialSessionId) {
      setLoadingSession(true);
      fetch(`/api/career-interview/sessions/${encodeURIComponent(initialSessionId)}`)
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.session) {
            throw new Error(
              typeof data.error === "string"
                ? data.error
                : "Could not load Career Interview session."
            );
          }
          setSession(data.session as CareerInterviewSessionRecord);
          setDraftMemories((data.draftMemories ?? []) as CareerMemoryRecord[]);
        })
        .catch((err) => {
          setErrorBanner(
            err instanceof Error
              ? err.message
              : "Failed to load Career Interview session."
          );
        })
        .finally(() => setLoadingSession(false));
      return;
    }

    // No pre-selected session: reset to launcher and refresh resumable sessions
    setSession(null);
    setDraftMemories(EMPTY_DRAFT_MEMORIES);

    const query = jobContext?.jobPostingId
      ? `?jobPostingId=${encodeURIComponent(jobContext.jobPostingId)}`
      : "";
    fetch(`/api/career-interview/sessions${query}`)
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (Array.isArray(data.sessions)) {
          setResumableSessions(data.sessions as CareerInterviewSessionRecord[]);
        }
      })
      .catch(() => {
        // Keep passed existingSessions on transient failure
      });
  }, [
    open,
    initialSession,
    initialSessionId,
    jobContext?.jobPostingId,
  ]);

  useEffect(() => {
    if (existingSessions.length > 0) {
      setResumableSessions(existingSessions);
    }
  }, [existingSessions]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [session?.messages.length, optimisticUserMessage, streamingAssistantText]);

  const unverifiedDraftIds = useMemo(
    () => draftMemories.filter((m) => m.status === "draft").map((m) => m.id),
    [draftMemories]
  );

  const verifiedCount = draftMemories.length - unverifiedDraftIds.length;

  const openResumableList = useMemo(
    () => resumableSessions.filter((s) => s.status !== "completed"),
    [resumableSessions]
  );

  const loadSessionById = useCallback(async (id: string) => {
    setLoadingSession(true);
    setErrorBanner(null);
    setShowByokCta(false);
    try {
      const res = await fetch(
        `/api/career-interview/sessions/${encodeURIComponent(id)}`
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.session) {
        setErrorBanner(
          typeof data.error === "string"
            ? data.error
            : "Could not load session."
        );
        return;
      }
      const loaded = data.session as CareerInterviewSessionRecord;
      const loadedDrafts = (data.draftMemories ?? []) as CareerMemoryRecord[];
      setSession(loaded);
      setDraftMemories(loadedDrafts);
      onSessionChanged?.(loaded);
    } catch {
      setErrorBanner("Network error loading Career Interview session.");
    } finally {
      setLoadingSession(false);
    }
  }, [onSessionChanged]);

  const handleStartSession = async () => {
    if (!isByokConfigured) {
      setShowByokCta(true);
      setErrorBanner(
        "Connect an AI provider before starting a Career Interview."
      );
      return;
    }

    setStarting(true);
    setErrorBanner(null);
    setShowByokCta(false);

    try {
      let body: Record<string, unknown>;

      if (jobContext) {
        body = {
          mode: "job_contextual",
          focusKind: "experience_story",
          jobPostingId: jobContext.jobPostingId,
          jobTitle: jobContext.jobTitle,
          jobCompany: jobContext.jobCompany,
          targetRoleOrProject: `${jobContext.jobTitle} — ${jobContext.jobCompany}`,
          missingKeywords: jobContext.missingKeywords ?? [],
          unquantifiedBullets: jobContext.unquantifiedBullets ?? [],
        };
      } else if (scopeType === "resume_role") {
        const chosen =
          roleOptions.find((r) => r.label === selectedRoleKey) ??
          roleOptions[0];
        body = {
          mode: "standalone",
          focusKind: "experience_story" as CareerInterviewFocusKind,
          targetRoleOrProject:
            customProjectTitle.trim() ||
            chosen?.label ||
            "Active Resume Role Deep Dive",
          linkedCompany: chosen?.company || null,
          linkedRole: chosen?.role || null,
        };
      } else if (scopeType === "new_project") {
        body = {
          mode: "standalone",
          focusKind: "experience_story" as CareerInterviewFocusKind,
          targetRoleOrProject:
            customProjectTitle.trim() || "New Project Story",
          linkedCompany: customCompany.trim() || null,
          linkedRole: customRole.trim() || null,
        };
      } else {
        const promptText = customPrompt.trim() || selectedPrompt;
        body = {
          mode: "standalone",
          focusKind: "reusable_answer" as CareerInterviewFocusKind,
          targetRoleOrProject: promptText,
        };
      }

      const res = await fetch("/api/career-interview/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.session) {
        if (res.status === 422) {
          setShowByokCta(true);
        }
        setErrorBanner(
          typeof data.error === "string"
            ? data.error
            : "Could not start Career Interview session."
        );
        return;
      }

      const created = data.session as CareerInterviewSessionRecord;
      const createdDrafts = (data.draftMemories ?? []) as CareerMemoryRecord[];
      setSession(created);
      setDraftMemories(createdDrafts);
      setResumableSessions((prev) => [
        created,
        ...prev.filter((s) => s.id !== created.id),
      ]);
      onSessionChanged?.(created);
    } catch {
      setErrorBanner("Network error while starting Career Interview.");
    } finally {
      setStarting(false);
    }
  };

  const handleSendTurn = async (overrideMessage?: string) => {
    if (!session || sendingTurn) return;
    const trimmed = (overrideMessage ?? answerDraft).trim();
    if (!trimmed) return;

    const priorDraft = answerDraft;
    if (overrideMessage === undefined) {
      setAnswerDraft("");
    }
    setSendingTurn(true);
    setOptimisticUserMessage(trimmed);
    setStreamingAssistantText("");
    setErrorBanner(null);
    setInfoBanner(null);
    setShowByokCta(false);

    const applyTurnResult = (data: Record<string, unknown>) => {
      const updatedSession = data.session as CareerInterviewSessionRecord;
      const updatedDrafts = (data.draftMemories ?? []) as CareerMemoryRecord[];
      const newlyExtracted = (data.newlyExtractedMemories ??
        []) as CareerMemoryRecord[];

      setSession(updatedSession);
      setDraftMemories(updatedDrafts);
      onSessionChanged?.(updatedSession);
      if (newlyExtracted.length > 0) {
        onMemoriesChanged?.(updatedDrafts);
        setInfoBanner(
          `Captured ${newlyExtracted.length} new Draft Career ${
            newlyExtracted.length === 1 ? "Memory" : "Memories"
          } for review.`
        );
      }
    };

    try {
      const res = await fetch(
        `/api/career-interview/sessions/${encodeURIComponent(session.id)}/turn?stream=1`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify({ message: trimmed, stream: true }),
        }
      );

      const contentType = res.headers.get("Content-Type") ?? "";
      if (res.ok && contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let receivedDone = false;

        const processBlock = (block: string) => {
          const trimmedBlock = block.trim();
          if (!trimmedBlock) return;
          let eventName = "message";
          const dataLines: string[] = [];
          for (const line of trimmedBlock.split(/\r?\n/)) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) return;
          let parsed: Record<string, unknown> = {};
          try {
            parsed = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
          } catch {
            return;
          }

          if (eventName === "token" && typeof parsed.text === "string") {
            setStreamingAssistantText((prev) => prev + parsed.text);
          } else if (eventName === "done" && parsed.session) {
            receivedDone = true;
            applyTurnResult(parsed);
          } else if (eventName === "error") {
            if (parsed.status === 422) {
              setShowByokCta(true);
            }
            setErrorBanner(
              typeof parsed.error === "string"
                ? parsed.error
                : "Could not complete interview turn."
            );
            if (overrideMessage === undefined) {
              setAnswerDraft(priorDraft);
            }
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? "";
          for (const block of blocks) {
            processBlock(block);
          }
        }
        if (buffer.trim()) {
          processBlock(buffer);
        }
        if (!receivedDone && !errorBanner) {
          // Stream closed without done event; keep any error if already set
        }
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.session) {
        if (res.status === 422) {
          setShowByokCta(true);
        }
        setErrorBanner(
          typeof data.error === "string"
            ? data.error
            : "Could not complete interview turn."
        );
        if (overrideMessage === undefined) {
          setAnswerDraft(priorDraft);
        }
        return;
      }

      applyTurnResult(data as Record<string, unknown>);
    } catch {
      setErrorBanner("Network error while sending interview reply.");
      if (overrideMessage === undefined) {
        setAnswerDraft(priorDraft);
      }
    } finally {
      setSendingTurn(false);
      setOptimisticUserMessage(null);
      setStreamingAssistantText("");
    }
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSendTurn();
    }
  };

  const handleUpdateSessionStatus = async (
    nextStatus: "active" | "paused" | "completed",
    closeAfter = false
  ) => {
    if (!session) return;
    setUpdatingStatus(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/career-interview/sessions/${encodeURIComponent(session.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.session) {
        setErrorBanner(
          typeof data.error === "string"
            ? data.error
            : "Could not update session status."
        );
        return;
      }
      const updated = data.session as CareerInterviewSessionRecord;
      setSession(updated);
      onSessionChanged?.(updated);
      if (closeAfter) {
        onClose();
      }
    } catch {
      setErrorBanner("Network error updating session status.");
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleSaveInlineEdit = async (
    memoryId: string,
    payload: Record<string, unknown>
  ): Promise<boolean> => {
    setBusyMemoryIds((prev) => new Set(prev).add(memoryId));
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/career-memories/${encodeURIComponent(memoryId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.memory) {
        setErrorBanner(
          typeof data.error === "string"
            ? data.error
            : "Could not save Career Memory edits."
        );
        return false;
      }
      const updated = data.memory as CareerMemoryRecord;
      const nextList = draftMemories.map((m) =>
        m.id === updated.id ? updated : m
      );
      setDraftMemories(nextList);
      onMemoriesChanged?.(nextList);
      return true;
    } catch {
      setErrorBanner("Network error saving Career Memory edits.");
      return false;
    } finally {
      setBusyMemoryIds((prev) => {
        const next = new Set(prev);
        next.delete(memoryId);
        return next;
      });
    }
  };

  const handleToggleVerifyCard = async (memory: CareerMemoryRecord) => {
    const nextStatus = memory.status === "verified" ? "draft" : "verified";
    setBusyMemoryIds((prev) => new Set(prev).add(memory.id));
    setErrorBanner(null);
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
        setErrorBanner(
          typeof data.error === "string"
            ? data.error
            : "Could not update verification status."
        );
        return;
      }
      const updated = data.memory as CareerMemoryRecord;
      const nextList = draftMemories.map((m) =>
        m.id === updated.id ? updated : m
      );
      setDraftMemories(nextList);
      onMemoriesChanged?.(nextList);
    } catch {
      setErrorBanner("Network error verifying Career Memory.");
    } finally {
      setBusyMemoryIds((prev) => {
        const next = new Set(prev);
        next.delete(memory.id);
        return next;
      });
    }
  };

  const handleVerifyAllDrafts = async () => {
    if (unverifiedDraftIds.length === 0) return;
    setBatchVerifying(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/career-memories/verify-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: unverifiedDraftIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.memories)) {
        setErrorBanner(
          typeof data.error === "string"
            ? data.error
            : "Could not verify all drafts."
        );
        return;
      }
      const updatedById = new Map<string, CareerMemoryRecord>(
        (data.memories as CareerMemoryRecord[]).map((m) => [m.id, m])
      );
      const nextList = draftMemories.map((m) => updatedById.get(m.id) ?? m);
      setDraftMemories(nextList);
      onMemoriesChanged?.(nextList);
      setInfoBanner(
        `Verified ${data.verifiedCount ?? unverifiedDraftIds.length} Career ${
          (data.verifiedCount ?? unverifiedDraftIds.length) === 1
            ? "Memory"
            : "Memories"
        }.`
      );
    } catch {
      setErrorBanner("Network error verifying drafts.");
    } finally {
      setBatchVerifying(false);
    }
  };

  if (!open) return null;

  const phaseIdx = session ? getPhaseIndex(session.currentPhase) : 0;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-3 backdrop-blur-xs sm:p-5"
        role="dialog"
        aria-modal="true"
        aria-label="Career Interview"
      >
        <div className="flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-line bg-[#F8FBFE] shadow-2xl">
          {/* Top Modal Header */}
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-5 py-3.5 sm:px-6">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-sky-soft px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                  Career Interview · Burble
                </span>
                {session && (
                  <span className="rounded-full border border-line bg-surface-raised px-2 py-0.5 text-[10px] font-semibold text-slate">
                    {session.mode === "job_contextual"
                      ? "Job-Contextual"
                      : "Standalone"}
                  </span>
                )}
                {session && session.tokenUsage.totalTokens > 0 && (
                  <span className="text-[11px] font-medium text-slate">
                    {session.tokenUsage.totalTokens} tokens ·{" "}
                    {session.tokenUsage.turns}{" "}
                    {session.tokenUsage.turns === 1 ? "turn" : "turns"}
                  </span>
                )}
              </div>
              <h2 className="mt-0.5 truncate font-display text-base font-bold text-ink sm:text-lg">
                {session?.targetRoleOrProject ||
                  (jobContext
                    ? `Deepen for ${jobContext.jobTitle} — ${jobContext.jobCompany}`
                    : "Start a Structured Career Interview")}
              </h2>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setByokModalOpen(true)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  byokStatus.configured
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    : "border-sky-deep/30 bg-sky-soft/60 text-sky-deep hover:bg-sky-soft"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    byokStatus.configured ? "bg-emerald-500" : "bg-sky-deep"
                  }`}
                />
                <span>
                  {isByokConfigured && byokStatus.activeProvider
                    ? `AI · ${byokStatus.activeProvider}`
                    : byokLoaded
                      ? "Connect AI"
                      : "AI Connection"}
                </span>
              </button>

              {session && session.status !== "completed" && (
                <>
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() => void handleUpdateSessionStatus("paused", true)}
                    className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-raised disabled:opacity-50"
                  >
                    Pause &amp; Close
                  </button>
                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={() =>
                      void handleUpdateSessionStatus("completed", false)
                    }
                    className="rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-50"
                  >
                    Finish
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={onClose}
                aria-label="Close Career Interview"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-white text-slate transition-colors hover:border-ink/25 hover:bg-surface-raised hover:text-ink"
              >
                ✕
              </button>
            </div>
          </header>

          {/* Body */}
          {loadingSession ? (
            <div className="flex flex-1 items-center justify-center p-10 text-sm text-slate">
              Loading Career Interview session…
            </div>
          ) : !session ? (
            /* ============================================================
               LAUNCHER / SETUP VIEW (Standalone or Job-Contextual)
               ============================================================ */
            <div className="flex-1 overflow-y-auto p-6">
              <div className="mx-auto max-w-3xl space-y-6">
                {errorBanner && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                  >
                    <span>{errorBanner}</span>
                    {showByokCta && (
                      <button
                        type="button"
                        onClick={() => setByokModalOpen(true)}
                        className="rounded-full bg-sky-deep px-3 py-1 text-xs font-semibold text-white hover:bg-sky"
                      >
                        Connect AI
                      </button>
                    )}
                  </div>
                )}

                {/* Dual-Path Choice: Use Web AI Prompt ($0) vs Connect API Key + Guided Question Cards */}
                <section
                  aria-label="Choose Career Interview path"
                  className="rounded-3xl border border-sky-deep/25 bg-white p-5 shadow-xs space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                      Choose How to Run Your Career Interview
                    </h3>
                    <button
                      type="button"
                      onClick={() => setGuidedCardsModalOpen(true)}
                      className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100"
                    >
                      $0 Built-In Guided Question Cards →
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col justify-between rounded-2xl border border-emerald-200 bg-emerald-50/45 p-4">
                      <div>
                        <span className="inline-block rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                          Free · Zero API Key
                        </span>
                        <p className="mt-1.5 text-sm font-bold text-ink">
                          Use Web AI Prompt ($0)
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-slate">
                          Copy a grounded single-chat prompt for Gemini, ChatGPT, or Claude with your Active Resume and top-K verified Career Memory cards, then paste back structured JSON.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWebAiModalOpen(true)}
                        className="mt-3 w-full rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700"
                      >
                        Use Web AI Prompt ($0)
                      </button>
                    </div>

                    <div className="flex flex-col justify-between rounded-2xl border border-sky-deep/25 bg-sky-soft/35 p-4">
                      <div>
                        <span className="inline-block rounded-full border border-sky-deep/20 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                          {isByokConfigured ? "Connected · Live Burble" : "Direct API Key"}
                        </span>
                        <p className="mt-1.5 text-sm font-bold text-ink">
                          Connect API Key
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-slate">
                          {isByokConfigured
                            ? "Your AI Connection is active — start a live in-app Burble Career Interview below with instant Draft Career Memory capture."
                            : "Connect a direct Google Gemini, Anthropic, or OpenAI API key to run the live interactive Burble Career Interview inside FlowFRU."}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setByokModalOpen(true)}
                        className="mt-3 w-full rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky"
                      >
                        {isByokConfigured ? "Connect API Key · Manage" : "Connect API Key"}
                      </button>
                    </div>
                  </div>
                </section>

                {byokLoaded && !isByokConfigured && (
                  <div
                    role="status"
                    className="flex flex-col gap-3 rounded-2xl border border-sky-deep/25 bg-sky-soft/35 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-ink">
                        Connect AI to start a Career Interview
                      </p>
                      <p className="mt-0.5 text-xs text-slate">
                        Paste a direct Google Gemini, Anthropic, or OpenAI API key once to power your interactive Career Interview.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setByokModalOpen(true)}
                      className="shrink-0 rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky"
                    >
                      Connect AI
                    </button>
                  </div>
                )}

                {jobContext ? (
                  <section className="space-y-4 rounded-3xl border border-line bg-white p-6 shadow-xs">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wider text-sky-deep">
                        Job-Contextual Career Interview
                      </span>
                      <h3 className="mt-1 font-display text-lg font-bold text-ink">
                        {jobContext.jobTitle} · {jobContext.jobCompany}
                      </h3>
                      <p className="mt-1 text-sm text-slate">
                        Burble asks one focused question per turn with guided
                        options walking Scope → Technical Decisions → Measurable
                        Outcomes to capture verified evidence for your tailored
                        CV.
                      </p>
                    </div>

                    {jobContext.missingKeywords &&
                      jobContext.missingKeywords.length > 0 && (
                        <div>
                          <div className="text-xs font-semibold text-ink">
                            Keyword Checklist Gaps to Probe
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {jobContext.missingKeywords.slice(0, 10).map((kw) => (
                              <span
                                key={kw}
                                className="rounded-full border border-sky-deep/20 bg-sky-soft/60 px-2.5 py-0.5 text-xs font-medium text-sky-deep"
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                    {jobContext.unquantifiedBullets &&
                      jobContext.unquantifiedBullets.length > 0 && (
                        <div>
                          <div className="text-xs font-semibold text-ink">
                            Unquantified Active Resume Bullets
                          </div>
                          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs text-slate">
                            {jobContext.unquantifiedBullets
                              .slice(0, 4)
                              .map((b, i) => (
                                <li key={i}>{b}</li>
                              ))}
                          </ul>
                        </div>
                      )}

                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => void handleStartSession()}
                        disabled={starting || !isByokConfigured}
                        className="rounded-full bg-sky-deep px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {starting
                          ? "Starting Interview…"
                          : "Start Job-Focused Career Interview"}
                      </button>
                    </div>
                  </section>
                ) : (
                  <section className="space-y-5 rounded-3xl border border-line bg-white p-6 shadow-xs">
                    <div>
                      <h3 className="font-display text-lg font-bold text-ink">
                        Choose what to deepen
                      </h3>
                      <p className="mt-1 text-sm text-slate">
                        Pick a role from your Active Resume, a new project, or a
                        common application prompt. Burble asks one focused
                        question at a time with guided options and saves drafts
                        to review as you go.
                      </p>
                    </div>

                    {/* Scope selector tabs */}
                    <div
                      role="group"
                      aria-label="Interview scope mode"
                      className="flex flex-wrap gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => setScopeType("resume_role")}
                        className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
                          scopeType === "resume_role"
                            ? "bg-sky-deep text-white"
                            : "border border-line bg-surface-raised text-ink hover:bg-white"
                        }`}
                      >
                        Role from Active Resume
                      </button>
                      <button
                        type="button"
                        onClick={() => setScopeType("new_project")}
                        className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
                          scopeType === "new_project"
                            ? "bg-sky-deep text-white"
                            : "border border-line bg-surface-raised text-ink hover:bg-white"
                        }`}
                      >
                        New Project
                      </button>
                      <button
                        type="button"
                        onClick={() => setScopeType("common_prompt")}
                        className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
                          scopeType === "common_prompt"
                            ? "bg-sky-deep text-white"
                            : "border border-line bg-surface-raised text-ink hover:bg-white"
                        }`}
                      >
                        Common Application Prompt
                      </button>
                    </div>

                    {scopeType === "resume_role" && (
                      <div className="space-y-3">
                        {roleOptions.length > 0 ? (
                          <div>
                            <label
                              htmlFor="interview-role-select"
                              className="mb-1.5 block text-xs font-semibold text-ink"
                            >
                              Select Role{" "}
                              {activeResumeName ? `(${activeResumeName})` : ""}
                            </label>
                            <select
                              id="interview-role-select"
                              value={selectedRoleKey}
                              onChange={(e) =>
                                setSelectedRoleKey(e.target.value)
                              }
                              className={SELECT_FIELD}
                            >
                              {roleOptions.map((opt) => (
                                <option key={opt.label} value={opt.label}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <p className="rounded-xl border border-line bg-surface-raised/60 px-3.5 py-2.5 text-xs text-slate">
                            No roles parsed from an Active Resume yet. Enter a
                            project or role name below, or switch to New
                            Project.
                          </p>
                        )}
                        <div>
                          <label
                            htmlFor="interview-role-focus"
                            className="mb-1.5 block text-xs font-semibold text-ink"
                          >
                            Specific Project or Initiative (optional)
                          </label>
                          <input
                            id="interview-role-focus"
                            type="text"
                            value={customProjectTitle}
                            onChange={(e) =>
                              setCustomProjectTitle(e.target.value)
                            }
                            placeholder="e.g. Payments Warehouse Migration or Real-Time Fraud Alerts"
                            className={FIELD}
                          />
                        </div>
                      </div>
                    )}

                    {scopeType === "new_project" && (
                      <div className="space-y-3">
                        <div>
                          <label
                            htmlFor="interview-project-title"
                            className="mb-1.5 block text-xs font-semibold text-ink"
                          >
                            Project Name
                          </label>
                          <input
                            id="interview-project-title"
                            type="text"
                            value={customProjectTitle}
                            onChange={(e) =>
                              setCustomProjectTitle(e.target.value)
                            }
                            placeholder="e.g. Self-serve dbt Metrics Layer"
                            className={FIELD}
                          />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label
                              htmlFor="interview-project-role"
                              className="mb-1.5 block text-xs font-semibold text-ink"
                            >
                              Role (optional)
                            </label>
                            <input
                              id="interview-project-role"
                              type="text"
                              value={customRole}
                              onChange={(e) => setCustomRole(e.target.value)}
                              placeholder="e.g. Lead Analytics Engineer"
                              className={FIELD}
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="interview-project-company"
                              className="mb-1.5 block text-xs font-semibold text-ink"
                            >
                              Company (optional)
                            </label>
                            <input
                              id="interview-project-company"
                              type="text"
                              value={customCompany}
                              onChange={(e) => setCustomCompany(e.target.value)}
                              placeholder="e.g. Kueski"
                              className={FIELD}
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {scopeType === "common_prompt" && (
                      <div className="space-y-3">
                        <div className="space-y-2">
                          {COMMON_INTERVIEW_PROMPTS.map((promptText) => (
                            <label
                              key={promptText}
                              className={`flex cursor-pointer items-start gap-2.5 rounded-2xl border p-3 text-xs transition-colors ${
                                selectedPrompt === promptText && !customPrompt
                                  ? "border-sky-deep bg-sky-soft/40 text-ink"
                                  : "border-line bg-white text-slate hover:border-sky-deep/40"
                              }`}
                            >
                              <input
                                type="radio"
                                name="common-prompt"
                                checked={
                                  selectedPrompt === promptText && !customPrompt
                                }
                                onChange={() => {
                                  setSelectedPrompt(promptText);
                                  setCustomPrompt("");
                                }}
                                className="mt-0.5 accent-sky-deep"
                              />
                              <span className="font-medium text-ink">
                                {promptText}
                              </span>
                            </label>
                          ))}
                        </div>
                        <div>
                          <label
                            htmlFor="interview-custom-prompt"
                            className="mb-1.5 block text-xs font-semibold text-ink"
                          >
                            Or enter a custom application question
                          </label>
                          <input
                            id="interview-custom-prompt"
                            type="text"
                            value={customPrompt}
                            onChange={(e) => setCustomPrompt(e.target.value)}
                            placeholder="e.g. Why do you want to work on developer infrastructure?"
                            className={FIELD}
                          />
                        </div>
                      </div>
                    )}

                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => void handleStartSession()}
                        disabled={starting || !isByokConfigured}
                        className="rounded-full bg-sky-deep px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {starting
                          ? "Starting Interview…"
                          : "Start Career Interview"}
                      </button>
                    </div>
                  </section>
                )}

                {/* Resumable sessions list */}
                {openResumableList.length > 0 && (
                  <section className="space-y-3 rounded-3xl border border-line bg-white p-5 shadow-xs">
                    <h4 className="font-display text-sm font-bold text-ink">
                      Resume Interview ({openResumableList.length})
                    </h4>
                    <div className="space-y-2">
                      {openResumableList.slice(0, 5).map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-raised/50 px-4 py-3"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-ink">
                              {item.targetRoleOrProject || "Career Interview"}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  item.status === "paused"
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-sky-soft text-sky-deep"
                                }`}
                              >
                                {item.status === "paused" ? "Paused" : "Active"}
                              </span>
                              <span>
                                Phase:{" "}
                                {CAREER_INTERVIEW_PHASE_LABELS[item.currentPhase]}
                              </span>
                              <span>
                                {item.draftMemoryIds.length}{" "}
                                {item.draftMemoryIds.length === 1
                                  ? "card"
                                  : "cards"}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void loadSessionById(item.id)}
                            className="rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky"
                          >
                            Resume Interview
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          ) : (
            /* ============================================================
               ACTIVE SPLIT-LAYOUT INTERVIEW + LIVE DRAFT REVIEW PANEL
               ============================================================ */
            <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1.15fr_0.85fr]">
              {/* Left Column: Structured 1-Question Interview Chat */}
              <div className="flex min-h-0 flex-col border-b border-line bg-white lg:border-b-0 lg:border-r">
                {/* Phase Progress Stepper */}
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface-raised/60 px-5 py-2.5 text-xs">
                  {CORE_PHASES.map((phase, idx) => {
                    const isCurrent = session.currentPhase === phase;
                    const isDone = phaseIdx > idx;
                    return (
                      <div key={phase} className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            isCurrent
                              ? "bg-sky-deep text-white"
                              : isDone
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-white text-slate border border-line"
                          }`}
                        >
                          <span>{idx + 1}.</span>
                          <span>{CAREER_INTERVIEW_PHASE_LABELS[phase]}</span>
                        </span>
                        {idx < CORE_PHASES.length - 1 && (
                          <span className="text-slate/60" aria-hidden="true">
                            →
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Paused / Completed Status Banner */}
                {session.status === "paused" && (
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-900">
                    <span>
                      Session paused. Reply below or resume to continue.
                    </span>
                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => void handleUpdateSessionStatus("active")}
                      className="rounded-full bg-amber-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-800"
                    >
                      Resume
                    </button>
                  </div>
                )}

                {session.status === "completed" && (
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-emerald-200 bg-emerald-50 px-5 py-2 text-xs text-emerald-900">
                    <span>
                      Interview completed. Review or verify your Draft Career
                      Memories on the right.
                    </span>
                    <button
                      type="button"
                      disabled={updatingStatus}
                      onClick={() => void handleUpdateSessionStatus("active")}
                      className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                    >
                      Reopen
                    </button>
                  </div>
                )}

                {/* Chat Transcript */}
                <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
                  {session.messages.map((msg, idx) => {
                    const isAssistant = msg.role === "assistant";
                    const isLatestAssistant =
                      isAssistant && idx === session.messages.length - 1;
                    const showInteractiveChoices =
                      isLatestAssistant &&
                      !sendingTurn &&
                      session.status !== "completed" &&
                      isByokConfigured;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${
                          isAssistant ? "items-start" : "items-end"
                        }`}
                      >
                        <div
                          className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                            isAssistant
                              ? "border border-line bg-[#F8FBFE] text-ink"
                              : "bg-sky-deep text-white"
                          }`}
                        >
                          {isAssistant && (
                            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-sky-deep text-[9px] font-extrabold text-white">
                                B
                              </span>
                              <span>
                                Burble
                                {msg.phase
                                  ? ` · ${CAREER_INTERVIEW_PHASE_LABELS[msg.phase]}`
                                  : ""}
                              </span>
                            </div>
                          )}
                          <p className="whitespace-pre-line">{msg.content}</p>
                          {isAssistant &&
                            msg.emittedMemoryIds &&
                            msg.emittedMemoryIds.length > 0 && (
                              <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                                +{msg.emittedMemoryIds.length} Draft Captured
                              </div>
                            )}
                        </div>

                        {showInteractiveChoices &&
                          (msg.recommendedAnswer ||
                            (msg.options && msg.options.length > 0)) && (
                            <div className="mt-2.5 w-full max-w-[88%] space-y-2">
                              {msg.recommendedAnswer && (
                                <div className="rounded-2xl border border-sky-deep/25 bg-sky-soft/35 p-3">
                                  <div className="mb-1 flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                                      Recommended answer
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setAnswerDraft(
                                          msg.recommendedAnswer ?? ""
                                        )
                                      }
                                      className="text-[11px] font-semibold text-sky-deep underline-offset-2 hover:underline"
                                    >
                                      Customize
                                    </button>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleSendTurn(
                                        msg.recommendedAnswer ?? ""
                                      )
                                    }
                                    className="w-full text-left text-xs leading-relaxed text-ink transition-colors hover:text-sky-deep"
                                  >
                                    {msg.recommendedAnswer}
                                  </button>
                                </div>
                              )}

                              {msg.options && msg.options.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {msg.options.slice(0, 4).map((opt) => (
                                    <button
                                      key={opt}
                                      type="button"
                                      onClick={() => void handleSendTurn(opt)}
                                      className="rounded-full border border-line bg-white px-3 py-1.5 text-left text-xs font-medium text-ink shadow-2xs transition-colors hover:border-sky-deep hover:bg-sky-soft/40 hover:text-sky-deep"
                                    >
                                      {opt}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                      </div>
                    );
                  })}

                  {optimisticUserMessage && (
                    <div className="flex flex-col items-end">
                      <div className="max-w-[88%] rounded-2xl bg-sky-deep px-4 py-3 text-sm leading-relaxed text-white">
                        <p className="whitespace-pre-line">
                          {optimisticUserMessage}
                        </p>
                      </div>
                    </div>
                  )}

                  {sendingTurn && (
                    <div className="flex flex-col items-start">
                      <div className="max-w-[88%] rounded-2xl border border-line bg-[#F8FBFE] px-4 py-3 text-sm leading-relaxed text-ink">
                        <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                          <span
                            aria-hidden="true"
                            className={`inline-flex h-4 w-4 items-center justify-center rounded-full bg-sky-deep text-[9px] font-extrabold text-white ${
                              streamingAssistantText ? "" : "animate-pulse"
                            }`}
                          >
                            B
                          </span>
                          <span>Burble</span>
                        </div>
                        {streamingAssistantText ? (
                          <p className="whitespace-pre-line">
                            {streamingAssistantText}
                            <span
                              aria-hidden="true"
                              className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-sky-deep align-middle"
                            />
                          </p>
                        ) : (
                          <div
                            role="status"
                            aria-live="polite"
                            className="flex items-center gap-2 text-xs font-medium text-slate"
                          >
                            <span
                              aria-hidden="true"
                              className="inline-flex items-center gap-1"
                            >
                              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-sky-deep" />
                              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-sky-deep [animation-delay:150ms]" />
                              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-sky-deep [animation-delay:300ms]" />
                            </span>
                            <span>Burble is thinking…</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div ref={chatEndRef} />
                </div>

                {/* Error & Status Alerts */}
                {(errorBanner || infoBanner) && (
                  <div className="shrink-0 space-y-1.5 border-t border-line px-5 py-2.5">
                    {errorBanner && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                      >
                        <span>{errorBanner}</span>
                        {showByokCta && (
                          <button
                            type="button"
                            onClick={() => setByokModalOpen(true)}
                            className="rounded-full bg-sky-deep px-3 py-1 text-[11px] font-semibold text-white hover:bg-sky"
                          >
                            Connect AI
                          </button>
                        )}
                      </div>
                    )}
                    {infoBanner && (
                      <div
                        role="status"
                        className="rounded-xl border border-sky-deep/20 bg-sky-soft/60 px-3 py-1.5 text-xs font-medium text-sky-deep"
                      >
                        {infoBanner}
                      </div>
                    )}
                  </div>
                )}

                {/* Single-Question Reply Composer */}
                <div className="shrink-0 border-t border-line bg-white p-4">
                  <div className="flex items-end gap-2.5">
                    <textarea
                      rows={2}
                      value={answerDraft}
                      onChange={(e) => setAnswerDraft(e.target.value)}
                      onKeyDown={handleComposerKeyDown}
                      disabled={
                        sendingTurn ||
                        session.status === "completed" ||
                        !isByokConfigured
                      }
                      aria-label="Your interview answer"
                      placeholder={
                        session.status === "completed"
                          ? "Session completed. Click Reopen above to continue."
                          : !isByokConfigured
                            ? "Connect AI above to continue this interview."
                            : "Answer concisely with concrete scope, decisions, or numbers… (Enter to send)"
                      }
                      className="min-h-[54px] flex-1 resize-none rounded-2xl border border-line bg-surface-raised/50 px-3.5 py-2.5 text-sm text-ink placeholder:text-slate/70 focus:border-sky-deep focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-soft disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSendTurn()}
                      disabled={
                        sendingTurn ||
                        session.status === "completed" ||
                        !isByokConfigured ||
                        !answerDraft.trim()
                      }
                      className="inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-sky-deep px-5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {sendingTurn ? "Thinking…" : "Send"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Right Column: Live Draft Career Memory Review Panel */}
              <aside className="flex min-h-0 flex-col bg-[#F8FBFE]">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-white px-5 py-3">
                  <div>
                    <h3 className="font-display text-sm font-bold text-ink">
                      Draft Career Memory
                    </h3>
                    <p className="text-[11px] text-slate">
                      {unverifiedDraftIds.length} draft · {verifiedCount}{" "}
                      verified
                    </p>
                  </div>

                  {unverifiedDraftIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleVerifyAllDrafts()}
                      disabled={batchVerifying}
                      className="rounded-full bg-sky-deep px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-sky disabled:opacity-60"
                    >
                      {batchVerifying
                        ? "Verifying…"
                        : `Verify All (${unverifiedDraftIds.length})`}
                    </button>
                  )}
                </div>

                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
                  {draftMemories.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-line bg-white/80 p-6 text-center">
                      <p className="text-sm font-semibold text-ink">
                        Live Draft Review Panel
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate">
                        As you share concrete scope, technical trade-offs, and
                        metrics, structured Draft Career Memory cards appear
                        here automatically. Nothing becomes verified ground
                        truth until you edit or approve it.
                      </p>
                    </div>
                  ) : (
                    draftMemories.map((memory) => (
                      <DraftMemoryReviewCard
                        key={memory.id}
                        memory={memory}
                        busy={busyMemoryIds.has(memory.id) || batchVerifying}
                        onSaveEdit={handleSaveInlineEdit}
                        onToggleVerify={handleToggleVerifyCard}
                      />
                    ))
                  )}
                </div>
              </aside>
            </div>
          )}
        </div>
      </div>

      {byokModalOpen && (
        <LLMSettingsModal
          isOpen={true}
          onClose={() => setByokModalOpen(false)}
        />
      )}

      {webAiModalOpen && (
        <WebAiPromptModal
          isOpen={true}
          mode={jobContext ? "tailor" : "interview"}
          activeResume={
            activeResume ?? (activeResumeName ? { name: activeResumeName } : null)
          }
          job={
            jobContext
              ? {
                  id: jobContext.jobPostingId,
                  title: jobContext.jobTitle,
                  company: jobContext.jobCompany,
                  description: jobContext.jobDescription ?? "",
                  requiredSkills: jobContext.missingKeywords ?? [],
                }
              : null
          }
          selectedKeywords={jobContext?.missingKeywords ?? []}
          missingKeywords={jobContext?.missingKeywords ?? []}
          careerMemories={careerMemories}
          focusTopic={
            jobContext
              ? `${jobContext.jobTitle} — ${jobContext.jobCompany}`
              : scopeType === "resume_role"
                ? customProjectTitle.trim() || selectedRoleKey || "Active Resume Role Deep Dive"
                : scopeType === "new_project"
                  ? customProjectTitle.trim() || "New Project Story"
                  : customPrompt.trim() || selectedPrompt
          }
          resumeApplyBehavior="save"
          onClose={() => setWebAiModalOpen(false)}
          onOpenGuidedCards={() => {
            setWebAiModalOpen(false);
            setGuidedCardsModalOpen(true);
          }}
          onMemoriesImported={(saved) => {
            if (saved.length > 0) {
              setDraftMemories((prev) => [...saved, ...prev]);
              onMemoriesChanged?.(saved);
              setInfoBanner(
                `Imported ${saved.length} Career ${
                  saved.length === 1 ? "Memory card" : "Memory cards"
                } from Web AI.`
              );
            }
          }}
        />
      )}

      {guidedCardsModalOpen && (
        <GuidedQuestionCardsModal
          open={true}
          onClose={() => setGuidedCardsModalOpen(false)}
          roleOptions={roleOptions}
          onMemoryCreated={(saved) => {
            setDraftMemories((prev) => [saved, ...prev]);
            onMemoriesChanged?.([saved]);
            setInfoBanner(
              `Saved verified Career Memory card "${
                saved.title ?? saved.questionPrompt ?? "Card"
              }".`
            );
          }}
        />
      )}
    </>
  );
}
