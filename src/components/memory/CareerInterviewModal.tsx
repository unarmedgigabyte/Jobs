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
import { TechnicalSkillsInput } from "@/components/cv/TechnicalSkillsInput";
import { launchWebAiPrompt } from "@/lib/extension-connect-handoff";
import {
  buildWebAiSingleChatPrompt,
  DEFAULT_WEB_AI_PROVIDER_ID,
  parseAndValidateWebAiImport,
  readSavedWebAiProvider,
  saveWebAiProvider,
  WEB_AI_PROVIDER_LINKS,
  WebAiImportValidationError,
  type WebAiActiveResumeInput,
  type WebAiProviderId,
} from "@/lib/web-ai-prompt";
import {
  CROSS_CAREER_GROUP_LABEL,
  getMemoryExtraNotes,
  getMemoryMetrics,
  getMemorySummary,
  normalizeMemorySkills,
  type CareerMemoryRecord,
  type LinkedRoleOption,
} from "@/lib/career-memory-types";
import {
  CAREER_INTERVIEW_PHASE_LABELS,
  type CareerInterviewPhase,
  type CareerInterviewSessionRecord,
} from "@/lib/career-interview-types";
import type { CloudResumeProfile } from "@/lib/types";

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
  resumeProfiles?: CloudResumeProfile[];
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

const CORE_PHASES: readonly CareerInterviewPhase[] = [
  "scope",
  "technical_decisions",
  "measurable_outcomes",
];

const EMPTY_PROFILES: CloudResumeProfile[] = [];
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
  summary: string;
  metrics: string[];
  extraNotes: string;
  skills: string[];
}

function buildEditDraft(memory: CareerMemoryRecord): InlineEditDraft {
  return {
    title: memory.title ?? "",
    linkedRole: memory.linkedRole ?? "",
    linkedCompany: memory.linkedCompany ?? "",
    summary: getMemorySummary(memory),
    metrics: getMemoryMetrics(memory),
    extraNotes: getMemoryExtraNotes(memory),
    skills: [...memory.skills],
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
  const summaryText = getMemorySummary(memory);
  const metricLines = getMemoryMetrics(memory);
  const extraNotesText = getMemoryExtraNotes(memory);

  const startEdit = () => {
    setDraft(buildEditDraft(memory));
    setEditError(null);
    setEditing(true);
  };

  const addMetricRow = () => {
    setDraft((prev) => ({
      ...prev,
      metrics: [...prev.metrics, ""],
    }));
  };

  const updateMetricRow = (idx: number, val: string) => {
    setDraft((prev) => ({
      ...prev,
      metrics: prev.metrics.map((row, i) => (i === idx ? val : row)),
    }));
  };

  const removeMetricRow = (idx: number) => {
    setDraft((prev) => ({
      ...prev,
      metrics: prev.metrics.filter((_, i) => i !== idx),
    }));
  };

  const handleSave = async () => {
    setEditError(null);
    const cleanTitle = draft.title.trim();
    const cleanSummary = draft.summary.trim();
    const cleanExtraNotes = draft.extraNotes.trim();
    if (!cleanTitle) {
      setEditError("Story title is required.");
      return;
    }
    if (!cleanSummary && !cleanExtraNotes) {
      setEditError("Summary is required.");
      return;
    }

    const cleanedMetrics = draft.metrics
      .map((m) => m.trim().replace(/\s+/g, " "))
      .filter(Boolean);

    const payload: Record<string, unknown> = {
      kind: "experience_story",
      title: cleanTitle,
      linkedRole: draft.linkedRole.trim() || null,
      linkedCompany: draft.linkedCompany.trim() || null,
      summary: cleanSummary || null,
      metrics: cleanedMetrics,
      extraNotes: cleanExtraNotes || null,
      skills: normalizeMemorySkills(draft.skills),
      autoExtractSkills: false,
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
            Experience Story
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
          <div>
            <label className="mb-1 block font-semibold text-ink">Title</label>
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
                Role (optional)
              </label>
              <input
                type="text"
                value={draft.linkedRole}
                placeholder={CROSS_CAREER_GROUP_LABEL}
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
                Company (optional)
              </label>
              <input
                type="text"
                value={draft.linkedCompany}
                placeholder={CROSS_CAREER_GROUP_LABEL}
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

          {/* 1. Summary */}
          <div>
            <label className="mb-1 block font-semibold text-ink">Summary</label>
            <textarea
              rows={3}
              value={draft.summary}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, summary: e.target.value }))
              }
              className={FIELD}
            />
          </div>

          {/* 2. Metrics (1-line strings) */}
          <div className="space-y-1.5 rounded-xl border border-line bg-white p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-ink">
                Metrics
              </span>
              <button
                type="button"
                onClick={addMetricRow}
                className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-sky-deep hover:bg-sky-soft/40"
              >
                + Metric
              </button>
            </div>
            {draft.metrics.length === 0 ? (
              <p className="text-[11px] text-slate">
                No metrics yet. Add verified 1-line outcomes only.
              </p>
            ) : (
              draft.metrics.map((line, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    placeholder="e.g. 42% monthly BigQuery spend reduction"
                    aria-label={`Metric ${idx + 1}`}
                    value={line}
                    onChange={(e) => updateMetricRow(idx, e.target.value)}
                    className="w-full rounded-lg border border-line bg-white px-2 py-1 text-xs text-ink focus:border-sky-deep focus:outline-none"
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

          {/* 3. Extra Notes / Fit Angle */}
          <div>
            <label className="mb-1 block font-semibold text-ink">
              Extra Notes / Fit Angle
            </label>
            <textarea
              rows={2}
              value={draft.extraNotes}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  extraNotes: e.target.value,
                }))
              }
              className={FIELD}
            />
          </div>

          {/* Skills with autocomplete */}
          <div className="space-y-1.5">
            <span className="block font-semibold text-ink">Skills</span>
            <TechnicalSkillsInput
              existingSkills={draft.skills}
              onAddSkills={(nextSkills) =>
                setDraft((prev) => ({
                  ...prev,
                  skills: normalizeMemorySkills(nextSkills),
                }))
              }
              placeholder="Add skill (e.g. BigQuery, dbt, Python)"
            />
            {draft.skills.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {draft.skills.map((skill) => (
                  <span
                    key={skill}
                    className="inline-flex items-center gap-1 rounded-full bg-sky-soft px-2 py-0.5 text-[10px] font-medium text-sky-deep"
                  >
                    {skill}
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          skills: prev.skills.filter((s) => s !== skill),
                        }))
                      }
                      aria-label={`Remove skill ${skill}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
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
              {memory.title ?? memory.questionPrompt ?? "Experience Story"}
            </h4>
            <p className="mt-0.5 text-[11px] font-medium text-sky-deep">
              {memory.linkedRole || memory.linkedCompany
                ? [memory.linkedRole, memory.linkedCompany]
                    .filter(Boolean)
                    .join(" · ")
                : CROSS_CAREER_GROUP_LABEL}
            </p>
          </div>

          {summaryText && (
            <div className="text-xs leading-relaxed text-slate">
              <span className="font-semibold text-ink">Summary: </span>
              {summaryText}
            </div>
          )}

          {metricLines.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-ink">
              {metricLines.map((line, idx) => (
                <li key={`${line}-${idx}`}>{line}</li>
              ))}
            </ul>
          )}

          {extraNotesText && (
            <div className="text-xs leading-relaxed text-slate">
              <span className="font-semibold text-ink">
                Extra Notes / Fit Angle:{" "}
              </span>
              {extraNotesText}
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

interface SelectableBaseResume {
  id: string;
  name: string;
  targetRole: string;
  isActive: boolean;
  content?: string | null;
  structuredContent?: WebAiActiveResumeInput["structuredContent"];
  parsedSkills?: string[] | null;
}

export function CareerInterviewModal({
  open,
  onClose,
  resumeProfiles = EMPTY_PROFILES,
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
  const { isConfigured: isByokConfigured } = useByokStatus();
  const [byokModalOpen, setByokModalOpen] = useState(false);

  // Build selectable Base CV list across saved Resume Profiles
  const selectableProfiles = useMemo<SelectableBaseResume[]>(() => {
    if (resumeProfiles.length > 0) {
      return resumeProfiles.map((p) => ({
        id: p.id,
        name: p.name,
        targetRole: p.targetRole,
        isActive: p.isActive,
        content: p.content,
        structuredContent: p.structuredContent,
        parsedSkills: p.parsedSkills,
      }));
    }
    if (activeResume) {
      return [
        {
          id: activeResume.id ?? "active-resume",
          name: activeResume.name || activeResumeName || "Active Resume",
          targetRole: activeResume.targetRole || "",
          isActive: true,
          content: activeResume.content,
          structuredContent: activeResume.structuredContent,
          parsedSkills: activeResume.parsedSkills,
        },
      ];
    }
    if (activeResumeName) {
      return [
        {
          id: "active-resume",
          name: activeResumeName,
          targetRole: "",
          isActive: true,
        },
      ];
    }
    return [];
  }, [resumeProfiles, activeResume, activeResumeName]);

  const [selectedBaseProfileId, setSelectedBaseProfileId] = useState<string>(
    () =>
      selectableProfiles.find((p) => p.isActive)?.id ??
      selectableProfiles[0]?.id ??
      ""
  );

  useEffect(() => {
    if (selectableProfiles.length === 0) return;
    setSelectedBaseProfileId((prev) => {
      if (prev && selectableProfiles.some((p) => p.id === prev)) return prev;
      return (
        selectableProfiles.find((p) => p.isActive)?.id ??
        selectableProfiles[0].id
      );
    });
  }, [selectableProfiles]);

  const selectedBaseProfile = useMemo(
    () =>
      selectableProfiles.find((p) => p.id === selectedBaseProfileId) ??
      selectableProfiles[0] ??
      null,
    [selectableProfiles, selectedBaseProfileId]
  );

  // Web AI Prompt Your AI launcher + inline JSON paste-back state
  const [webAiProvider, setWebAiProvider] = useState<WebAiProviderId>(
    DEFAULT_WEB_AI_PROVIDER_ID
  );
  const [isLaunchingPrompt, setIsLaunchingPrompt] = useState(false);
  const [promptNotice, setPromptNotice] = useState<string | null>(null);
  const [showInlinePasteBox, setShowInlinePasteBox] = useState(false);
  const [inlinePasteRaw, setInlinePasteRaw] = useState("");
  const [inlinePasteError, setInlinePasteError] = useState<string | null>(null);
  const [isImportingPaste, setIsImportingPaste] = useState(false);

  useEffect(() => {
    setWebAiProvider(readSavedWebAiProvider());
  }, []);

  // Active live AI harness session state (Burble is revealed ONLY once session is active)
  const [session, setSession] = useState<CareerInterviewSessionRecord | null>(
    initialSession
  );
  const [draftMemories, setDraftMemories] =
    useState<CareerMemoryRecord[]>(initialDraftMemories);
  const [resumableSessions, setResumableSessions] =
    useState<CareerInterviewSessionRecord[]>(existingSessions);

  // Live chat states
  const [answerDraft, setAnswerDraft] = useState("");
  const [loadingSession, setLoadingSession] = useState(false);
  const [starting, setStarting] = useState(false);
  const [sendingTurn, setSendingTurn] = useState(false);
  const [optimisticUserMessage, setOptimisticUserMessage] = useState<
    string | null
  >(null);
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
    setPromptNotice(null);
    setInlinePasteError(null);
    setShowByokCta(false);

    if (initialSession) {
      setSession(initialSession);
      setDraftMemories(initialDraftMemoriesRef.current);
      return;
    }

    if (initialSessionId) {
      setLoadingSession(true);
      fetch(
        `/api/career-interview/sessions/${encodeURIComponent(initialSessionId)}`
      )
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
  }, [open, initialSession, initialSessionId, jobContext?.jobPostingId]);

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

  const handleWebAiProviderChange = (nextProvider: WebAiProviderId) => {
    setWebAiProvider(nextProvider);
    saveWebAiProvider(undefined, nextProvider);
  };

  const handlePromptYourAi = async () => {
    if (isLaunchingPrompt) return;

    setIsLaunchingPrompt(true);
    setErrorBanner(null);
    setInlinePasteError(null);
    setPromptNotice(null);

    try {
      const built = buildWebAiSingleChatPrompt({
        mode: "interview",
        depth: "deep",
        activeResume: selectedBaseProfile
          ? {
              name: selectedBaseProfile.name,
              targetRole: selectedBaseProfile.targetRole,
              content: selectedBaseProfile.content,
              structuredContent: selectedBaseProfile.structuredContent,
              parsedSkills: selectedBaseProfile.parsedSkills,
            }
          : null,
        job: jobContext
          ? {
              id: jobContext.jobPostingId,
              title: jobContext.jobTitle,
              company: jobContext.jobCompany,
              description: jobContext.jobDescription ?? "",
              requiredSkills: jobContext.missingKeywords ?? [],
            }
          : null,
        selectedKeywords: jobContext?.missingKeywords ?? [],
        missingKeywords: jobContext?.missingKeywords ?? [],
        careerMemories,
        focusTopic: jobContext
          ? `${jobContext.jobTitle} — ${jobContext.jobCompany}`
          : selectedBaseProfile?.name
            ? `Deepen key Experience Stories from ${selectedBaseProfile.name}`
            : "Deepen key Experience Stories from my career",
      });

      const launchResult = await launchWebAiPrompt({
        targetWindow: window,
        providerId: webAiProvider,
        prompt: built.prompt,
        depth: "deep",
        baseProfileId:
          selectedBaseProfile && selectedBaseProfile.id !== "active-resume"
            ? selectedBaseProfile.id
            : undefined,
        job: jobContext
          ? {
              id: jobContext.jobPostingId,
              title: jobContext.jobTitle,
              company: jobContext.jobCompany,
            }
          : undefined,
      });

      setPromptNotice(
        launchResult.handledByExtension
          ? "Prompt sent to your Web AI tab — click Upload in the Browser Extension when finished to save directly into Career Memory."
          : "Prompt copied to clipboard. When your Web AI outputs the closing JSON block, paste it below to save directly into Career Memory."
      );
      if (launchResult.showInlinePasteFallback) {
        setShowInlinePasteBox(true);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Could not launch Web AI prompt."
      );
    } finally {
      setIsLaunchingPrompt(false);
    }
  };

  const handleInlinePasteImport = async () => {
    setInlinePasteError(null);
    setErrorBanner(null);
    setPromptNotice(null);

    try {
      parseAndValidateWebAiImport(inlinePasteRaw, {
        verifiedMemories: careerMemories,
      });
    } catch (err) {
      setInlinePasteError(
        err instanceof WebAiImportValidationError || err instanceof Error
          ? err.message
          : "Could not validate the pasted Web AI JSON."
      );
      return;
    }

    setIsImportingPaste(true);
    try {
      const res = await fetch("/api/web-ai/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawOutput: inlinePasteRaw,
          baseProfileId:
            selectedBaseProfile && selectedBaseProfile.id !== "active-resume"
              ? selectedBaseProfile.id
              : undefined,
          saveMemories: true,
          memoryStatus: "verified",
          applyResume: { mode: "none" },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "Could not import Experience Stories."
        );
      }
      const savedMemories = (data.savedMemories ?? []) as CareerMemoryRecord[];
      if (savedMemories.length === 0) {
        setInlinePasteError(
          "No Experience Stories were found in the pasted JSON."
        );
        return;
      }
      onMemoriesChanged?.(savedMemories);
      setInlinePasteRaw("");
      setShowInlinePasteBox(false);
      setPromptNotice(
        `Saved ${savedMemories.length} Experience ${
          savedMemories.length === 1 ? "Story" : "Stories"
        } to Career Memory.`
      );
    } catch (err) {
      setInlinePasteError(
        err instanceof Error
          ? err.message
          : "Could not import Experience Stories."
      );
    } finally {
      setIsImportingPaste(false);
    }
  };

  const loadSessionById = useCallback(
    async (id: string) => {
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
    },
    [onSessionChanged]
  );

  const handleStartSession = async () => {
    if (!isByokConfigured) {
      setByokModalOpen(true);
      return;
    }

    setStarting(true);
    setErrorBanner(null);
    setShowByokCta(false);

    try {
      const baseProfileId =
        selectedBaseProfile && selectedBaseProfile.id !== "active-resume"
          ? selectedBaseProfile.id
          : undefined;

      const body: Record<string, unknown> = jobContext
        ? {
            mode: "job_contextual",
            focusKind: "experience_story",
            ...(baseProfileId ? { baseProfileId } : {}),
            jobPostingId: jobContext.jobPostingId,
            jobTitle: jobContext.jobTitle,
            jobCompany: jobContext.jobCompany,
            targetRoleOrProject: `${jobContext.jobTitle} — ${jobContext.jobCompany}`,
            missingKeywords: jobContext.missingKeywords ?? [],
            unquantifiedBullets: jobContext.unquantifiedBullets ?? [],
          }
        : {
            mode: "standalone",
            focusKind: "experience_story",
            ...(baseProfileId ? { baseProfileId } : {}),
            targetRoleOrProject:
              selectedBaseProfile?.targetRole ||
              selectedBaseProfile?.name ||
              "Career Experience Deep Dive",
          };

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
          `Captured ${newlyExtracted.length} new Draft Experience ${
            newlyExtracted.length === 1 ? "Story" : "Stories"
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
            parsed = JSON.parse(dataLines.join("\n")) as Record<
              string,
              unknown
            >;
          } catch {
            return;
          }

          if (eventName === "token" && typeof parsed.text === "string") {
            setStreamingAssistantText((prev) => prev + parsed.text);
          } else if (eventName === "done" && parsed.session) {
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
            : "Could not save Experience Story edits."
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
      setErrorBanner("Network error saving Experience Story edits.");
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
      setErrorBanner("Network error verifying Experience Story.");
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
        `Verified ${data.verifiedCount ?? unverifiedDraftIds.length} Experience ${
          (data.verifiedCount ?? unverifiedDraftIds.length) === 1
            ? "Story"
            : "Stories"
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
        <div
          className={`flex w-full flex-col overflow-hidden rounded-3xl border border-line bg-[#F8FBFE] shadow-2xl ${
            session ? "h-[90vh] max-w-6xl" : "max-h-[90vh] max-w-3xl"
          }`}
        >
          {/* Top Modal Header — Burble badge ONLY revealed inside active live AI harness chat */}
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-5 py-3.5 sm:px-6">
            <div className="min-w-0">
              {session && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-sky-soft px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                    Career Interview · Burble
                  </span>
                  <span className="rounded-full border border-line bg-surface-raised px-2 py-0.5 text-[10px] font-semibold text-slate">
                    {session.mode === "job_contextual"
                      ? "Job-Contextual"
                      : "Standalone"}
                  </span>
                  {session.tokenUsage.totalTokens > 0 && (
                    <span className="text-[11px] font-medium text-slate">
                      {session.tokenUsage.totalTokens} tokens ·{" "}
                      {session.tokenUsage.turns}{" "}
                      {session.tokenUsage.turns === 1 ? "turn" : "turns"}
                    </span>
                  )}
                </div>
              )}
              <h2 className="mt-0.5 truncate font-display text-base font-bold text-ink sm:text-lg">
                {session?.targetRoleOrProject ||
                  (jobContext
                    ? `Career Interview · ${jobContext.jobTitle} — ${jobContext.jobCompany}`
                    : "Start Career Interview")}
              </h2>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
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
               3-CONTROL LAUNCHER MATCHING TAILOR CV
               (1) Base CV Selector Dropdown
               (2) Prompt Your AI + Provider Dropdown + Inline JSON Paste-Back
               (3) Connect API Key (reveals live interview launch when connected)
               ============================================================ */
            <div className="flex-1 overflow-y-auto p-6">
              <div className="space-y-5">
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
                        Connect API Key
                      </button>
                    )}
                  </div>
                )}

                {/* Control 1: Base CV Selector Dropdown across saved Resume Profiles */}
                <section className="rounded-2xl border border-line bg-white p-5 shadow-xs space-y-2">
                  <label
                    htmlFor="interview-base-cv"
                    className="block text-xs font-semibold uppercase tracking-wider text-slate"
                  >
                    Base Resume Profile
                  </label>
                  {selectableProfiles.length > 0 ? (
                    <select
                      id="interview-base-cv"
                      value={selectedBaseProfile?.id ?? ""}
                      onChange={(e) => setSelectedBaseProfileId(e.target.value)}
                      className={SELECT_FIELD}
                    >
                      {selectableProfiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name}
                          {profile.targetRole ? ` — ${profile.targetRole}` : ""}
                          {profile.isActive ? " (Active)" : ""}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="rounded-xl border border-line bg-surface-raised/60 px-3.5 py-2.5 text-xs text-slate">
                      No saved Resume Profiles yet — your interview will focus on
                      general career stories.
                    </p>
                  )}
                </section>

                {/* Controls 2 & 3: Prompt Your AI + Provider Dropdown vs Connect API Key */}
                <section
                  aria-label="Choose Career Interview path"
                  className="space-y-3 rounded-2xl border border-sky-deep/25 bg-white p-5 shadow-xs"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {/* Control 2: Prompt Your AI + Provider Dropdown */}
                    <div className="flex flex-col justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/45 p-4">
                      <div>
                        <p className="text-sm font-bold text-ink">
                          Prompt Your AI
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-slate">
                          Launch a PII-free Career Interview prompt in your Web AI
                          chat, then paste the closing JSON back or auto-upload
                          via the Browser Extension.
                        </p>
                      </div>

                      <div className="space-y-2">
                        <button
                          type="button"
                          disabled={isLaunchingPrompt}
                          onClick={() => void handlePromptYourAi()}
                          className="w-full rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {isLaunchingPrompt ? "Launching…" : "Prompt Your AI"}
                        </button>

                        <div>
                          <label
                            htmlFor="interview-web-ai-provider"
                            className="sr-only"
                          >
                            Web AI Provider
                          </label>
                          <select
                            id="interview-web-ai-provider"
                            aria-label="Web AI Provider"
                            value={webAiProvider}
                            onChange={(e) =>
                              handleWebAiProviderChange(
                                e.target.value as WebAiProviderId
                              )
                            }
                            className="w-full rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
                          >
                            {WEB_AI_PROVIDER_LINKS.map((provider) => (
                              <option key={provider.id} value={provider.id}>
                                {provider.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setShowInlinePasteBox((prev) => !prev)
                          }
                          className="w-full rounded-full border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-50"
                        >
                          {showInlinePasteBox
                            ? "Hide JSON Paste Box"
                            : "Paste Web AI JSON"}
                        </button>
                      </div>
                    </div>

                    {/* Control 3: Connect API Key */}
                    <div className="flex flex-col justify-between gap-3 rounded-2xl border border-sky-deep/25 bg-sky-soft/35 p-4">
                      <div>
                        <p className="text-sm font-bold text-ink">
                          Connect API Key
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-slate">
                          {isByokConfigured
                            ? "Your encrypted AI Connection is active — start a live in-app Career Interview with instant Draft Experience Story capture."
                            : "Paste a Google Gemini, Anthropic, or OpenAI API key to run a live in-app Career Interview inside FlowFRU."}
                        </p>
                      </div>

                      <div className="space-y-2">
                        {isByokConfigured ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleStartSession()}
                              disabled={starting}
                              className="w-full rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {starting
                                ? "Starting Interview…"
                                : jobContext
                                  ? "Start Job-Focused Career Interview"
                                  : "Start Live Career Interview"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setByokModalOpen(true)}
                              className="w-full rounded-full border border-sky-deep/30 bg-white px-4 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft/50"
                            >
                              Manage API Key
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setByokModalOpen(true)}
                            className="w-full rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky"
                          >
                            Connect API Key
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {promptNotice && (
                    <div
                      role="status"
                      className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
                    >
                      {promptNotice}
                    </div>
                  )}

                  {/* Inline JSON Paste-Back Importer */}
                  {showInlinePasteBox && (
                    <div className="space-y-2.5 rounded-2xl border border-line bg-[#F8FBFE] p-4">
                      <div>
                        <label
                          htmlFor="interview-inline-paste"
                          className="block text-xs font-bold text-ink"
                        >
                          Paste Web AI JSON Output
                        </label>
                        <p className="mt-0.5 text-[11px] text-slate">
                          Paste the closing JSON block from Gemini, ChatGPT, or
                          Claude to save captured Experience Stories directly
                          into Career Memory.
                        </p>
                      </div>
                      <textarea
                        id="interview-inline-paste"
                        rows={5}
                        value={inlinePasteRaw}
                        onChange={(e) => setInlinePasteRaw(e.target.value)}
                        placeholder='Paste ```json { "newCareerMemories": [...] } ``` here…'
                        className={`${FIELD} font-mono text-xs`}
                      />
                      {inlinePasteError && (
                        <div
                          role="alert"
                          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
                        >
                          {inlinePasteError}
                        </div>
                      )}
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setShowInlinePasteBox(false);
                            setInlinePasteError(null);
                          }}
                          className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-slate hover:text-ink"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isImportingPaste || !inlinePasteRaw.trim()}
                          onClick={() => void handleInlinePasteImport()}
                          className="rounded-full bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {isImportingPaste
                            ? "Saving…"
                            : "Save to Career Memory"}
                        </button>
                      </div>
                    </div>
                  )}
                </section>

                {/* Resumable live sessions list (shown when AI Connection is active) */}
                {isByokConfigured && openResumableList.length > 0 && (
                  <section className="space-y-3 rounded-2xl border border-line bg-white p-5 shadow-xs">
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
                                {
                                  CAREER_INTERVIEW_PHASE_LABELS[
                                    item.currentPhase
                                  ]
                                }
                              </span>
                              <span>
                                {item.draftMemoryIds.length}{" "}
                                {item.draftMemoryIds.length === 1
                                  ? "story"
                                  : "stories"}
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
               ACTIVE SPLIT-LAYOUT LIVE BURBLE INTERVIEW + DRAFT REVIEW PANEL
               ============================================================ */
            <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1.15fr_0.85fr]">
              {/* Left Column: Structured 1-Question Burble Interview Chat */}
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
                                : "border border-line bg-white text-slate"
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
                      Interview completed. Review or verify your Draft
                      Experience Stories on the right.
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
                            Connect API Key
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
                            ? "Connect API Key to continue this interview."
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
                        As you share concrete scope, decisions, and metrics,
                        structured Draft Experience Stories appear here
                        automatically. Nothing becomes verified ground truth
                        until you edit or approve it.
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
    </>
  );
}
