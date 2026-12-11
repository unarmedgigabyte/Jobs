"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  extractRoleOptionsFromResume,
  mergeCareerMemories,
  type CareerMemoryRecord,
} from "@/lib/career-memory-types";
import type {
  CloudResumeProfile,
  JobPosting,
  StructuredResumeContent,
} from "@/lib/types";
import type { CandidateDashboardContext } from "@/lib/dashboard-jobs";
import { findCareerMemoryCoveredKeywords } from "@/lib/tailoring-potential";
import {
  areAllMissingKeywordsSelected,
  toggleAllMissingKeywords,
} from "@/lib/llm/tailoring-engine";
import { computeHarnessDiagnosticsSnapshot } from "@/lib/llm/tailoring-harness/ats-diagnostics";
import type {
  BulletVerificationWarning,
  TailoringDepth,
  TailoringHarnessUsage,
} from "@/lib/llm/tailoring-harness/types";
import {
  projectLanguagesForResume,
  resolveStructuredResumeContent,
  type LanguageProficiencyEntry,
  type ResumeLanguageEntry,
} from "@/lib/structured-resume";
import {
  buildCvPdfExport,
  syncPaperToStructured,
  syncStructuredToPaper,
} from "@/lib/cv-workspace";
import {
  MAX_RESUME_PROFILES,
  ResumeProfileApiError,
  fetchResumeProfiles,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import { useByokStatus } from "@/lib/llm/byok-client";
import { enrichKeywordsWithLlmClient } from "@/lib/llm/keyword-enrichment";
import { LlmClientError } from "@/lib/llm/client";
import {
  TAILORABLE_SECTIONS,
  TAILORABLE_SECTION_META,
  TAILORING_PROGRESS_STAGES,
  TWEAK_PROGRESS_STAGES,
  commitUseTailoredCv,
  formatLlmConnectionBadge,
  getProgressStageMessage,
  planUseTailoredCv,
  runTailoringHarnessClient,
  type TailorableSectionKey,
  type TailoringChatMessage,
  type TailoringProgressStage,
} from "@/lib/llm/tailoring-drawer-session";
import { MatchScoreDial } from "@/components/jobs/MatchScoreDial";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";
import { WebAiPromptModal, type WebAiTailoredResumeImportResult } from "@/components/ai/WebAiPromptModal";
import { CareerInterviewModal } from "@/components/memory/CareerInterviewModal";
import { GuidedQuestionCardsModal } from "@/components/memory/GuidedQuestionCardsModal";
import { detectUnquantifiedBullets } from "@/lib/career-interview-types";
import { PaperResumeCanvas } from "./PaperResumeCanvas";
import { StructuredResumeForm } from "./StructuredResumeForm";

export interface TailoringSessionDrawerProps {
  isOpen: boolean;
  job: JobPosting | null;
  profiles: CloudResumeProfile[];
  activeProfile: CloudResumeProfile | null;
  careerMemories?: CareerMemoryRecord[];
  candidate?: CandidateDashboardContext | null;
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  onClose: () => void;
  onProfilesUpdated?: (payload: ResumeProfilesPayload) => void;
  onCareerMemoriesUpdated?: (memories: CareerMemoryRecord[]) => void;
}

const QUICK_TWEAK_PROMPTS = [
  "Make experience bullets more concise and impact-driven",
  "Emphasize measurable business outcomes without inventing metrics",
  "Tighten the professional summary to 2 crisp sentences",
] as const;

const SCORE_DEBOUNCE_MS = 220;

function makeMessageId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function useStagedProgress(
  active: boolean,
  stages: readonly TailoringProgressStage[]
): string {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (!active) {
      setStepIndex(0);
      return;
    }

    setStepIndex(0);
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let i = 1; i < stages.length; i += 1) {
      const stage = stages[i];
      timers.push(
        setTimeout(() => {
          setStepIndex(i);
        }, stage.delayMs)
      );
    }

    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
    };
  }, [active, stages]);

  return getProgressStageMessage(stages, stepIndex);
}

/**
 * Isolated memoized input for Stage 1 Optional Focus Note so keystrokes never
 * re-render the Keyword Checklist, section toggles, or MatchScoreDial.
 */
const FocusNoteInput = memo(function FocusNoteInput({
  resetKey,
  onValueChange,
}: {
  resetKey: string;
  onValueChange: (val: string) => void;
}) {
  const [value, setValue] = useState("");

  useEffect(() => {
    setValue("");
    onValueChange("");
  }, [resetKey, onValueChange]);

  return (
    <section className="rounded-2xl border border-line bg-white p-5 shadow-xs">
      <label
        htmlFor="tailoring-drawer-focus"
        className="block text-xs font-bold uppercase tracking-wider text-ink"
      >
        Optional Focus Note
      </label>
      <input
        id="tailoring-drawer-focus"
        type="text"
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          setValue(next);
          onValueChange(next);
        }}
        placeholder="e.g. Highlight Mexico fintech SQL pipelines and executive dashboards"
        className="mt-2 w-full rounded-xl border border-line bg-surface-raised/40 px-3.5 py-2.5 text-xs text-ink placeholder:text-slate/70 focus:border-sky-deep focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-soft"
      />
    </section>
  );
});

/**
 * Isolated memoized input for Stage 2 editable CV Name so keystrokes never
 * trigger Match Score recalculation or re-render the document preview.
 */
const CvTitleInput = memo(function CvTitleInput({
  initialValue,
  onValueChange,
}: {
  initialValue: string;
  onValueChange: (val: string) => void;
}) {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    setValue(initialValue);
    onValueChange(initialValue);
  }, [initialValue, onValueChange]);

  return (
    <div className="min-w-[200px] flex-1">
      <label
        htmlFor="tailoring-cv-title"
        className="block text-[10px] font-semibold uppercase tracking-wider text-slate"
      >
        CV Name
      </label>
      <input
        id="tailoring-cv-title"
        aria-label="Editable CV name"
        type="text"
        value={value}
        onChange={(e) => {
          const next = e.target.value;
          setValue(next);
          onValueChange(next);
        }}
        placeholder="Tailored Resume Name"
        className="mt-0.5 w-full rounded-lg border border-transparent bg-surface-raised/40 px-2.5 py-1 text-sm font-bold text-ink transition-colors hover:border-line focus:border-sky-deep focus:bg-white focus:outline-none"
      />
    </div>
  );
});

/**
 * Isolated memoized composer for Stage 2 AI Tweak Chat so typing never
 * re-renders the resume preview, structured form, or score dials.
 */
const TweakChatComposer = memo(function TweakChatComposer({
  resetKey,
  disabled,
  errorMessage,
  showByokCtaInError,
  onOpenLlmModal,
  onSend,
}: {
  resetKey: string;
  disabled: boolean;
  errorMessage: string | null;
  showByokCtaInError: boolean;
  onOpenLlmModal: () => void;
  onSend: (instruction: string) => void;
}) {
  const [draft, setDraft] = useState("");

  useEffect(() => {
    setDraft("");
  }, [resetKey]);

  const submitDraft = () => {
    const trimmed = draft.trim();
    if (!trimmed || disabled) return;
    setDraft("");
    onSend(trimmed);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitDraft();
    }
  };

  return (
    <div className="shrink-0 space-y-2 border-t border-line bg-white p-4">
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800"
        >
          <span>{errorMessage}</span>
          {showByokCtaInError && (
            <button
              type="button"
              onClick={onOpenLlmModal}
              className="shrink-0 font-semibold underline"
            >
              Connect AI
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {QUICK_TWEAK_PROMPTS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={disabled}
            onClick={() => onSend(chip)}
            className="rounded-full border border-line bg-surface-raised/60 px-2.5 py-1 text-[11px] font-medium text-slate transition-colors hover:border-sky-deep/35 hover:bg-sky-soft/40 hover:text-sky-deep disabled:opacity-50"
          >
            {chip}
          </button>
        ))}
      </div>

      <div className="flex items-end gap-2">
        <textarea
          rows={2}
          aria-label="AI Tweak Chat instruction"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          placeholder="Ask AI to refine bullets, tighten summary, or reorder skills…"
          className="min-h-[44px] flex-1 resize-none rounded-xl border border-line bg-surface-raised/40 px-3 py-2 text-xs text-ink placeholder:text-slate/70 focus:border-sky-deep focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-soft disabled:opacity-50"
        />
        <button
          type="button"
          disabled={disabled || !draft.trim()}
          onClick={submitDraft}
          className="shrink-0 rounded-xl bg-sky-deep px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
        >
          Send
        </button>
      </div>
    </div>
  );
});

const DocumentEditorPane = memo(function DocumentEditorPane({
  editorView,
  tailoredMarkdown,
  tailoredStructured,
  candidateLanguages,
  projectedLanguages,
  onPaperEdit,
  onStructuredEdit,
}: {
  editorView: "paper" | "structured";
  tailoredMarkdown: string;
  tailoredStructured: StructuredResumeContent | null;
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  projectedLanguages?: readonly ResumeLanguageEntry[];
  onPaperEdit: (nextMarkdown: string) => void;
  onStructuredEdit: (nextStructured: StructuredResumeContent) => void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
      {editorView === "paper" ? (
        <div className="space-y-3">
          <p className="text-center text-xs text-slate">
            Click any heading, line, or bullet directly on the page to edit — your Match Score
            updates live.
          </p>
          <PaperResumeCanvas
            content={tailoredMarkdown}
            projectedLanguages={projectedLanguages}
            onChange={onPaperEdit}
          />
        </div>
      ) : (
        <div className="mx-auto max-w-2xl">
          {tailoredStructured && (
            <StructuredResumeForm
              value={tailoredStructured}
              onChange={onStructuredEdit}
              candidateLanguages={candidateLanguages}
              compact={true}
            />
          )}
        </div>
      )}
    </div>
  );
});

const EMPTY_CAREER_MEMORIES: CareerMemoryRecord[] = [];

export function TailoringSessionDrawer({
  isOpen,
  job,
  profiles,
  activeProfile,
  careerMemories = EMPTY_CAREER_MEMORIES,
  candidate = null,
  candidateLanguages,
  onClose,
  onProfilesUpdated,
  onCareerMemoriesUpdated,
}: TailoringSessionDrawerProps) {
  const {
    status: byokStatus,
    isConfigured: isByokConfigured,
    isLoaded: isByokLoaded,
  } = useByokStatus({ enabled: isOpen });

  const llmBadge = useMemo(
    () => formatLlmConnectionBadge(byokStatus),
    [byokStatus]
  );

  const [stage, setStage] = useState<"configure" | "generated">("configure");
  const [tailoringDepth, setTailoringDepth] = useState<TailoringDepth>("quick");
  const [onePageTarget, setOnePageTarget] = useState(true);
  const [selectedBaseProfileId, setSelectedBaseProfileId] = useState<string>("");
  const [selectedKeywords, setSelectedKeywords] = useState<string[]>([]);
  const [selectedSections, setSelectedSections] = useState<TailorableSectionKey[]>([
    ...TAILORABLE_SECTIONS,
  ]);
  const [harnessUsage, setHarnessUsage] = useState<TailoringHarnessUsage | null>(
    null
  );
  const [verificationWarnings, setVerificationWarnings] = useState<
    BulletVerificationWarning[]
  >([]);
  const [lockedFieldWarnings, setLockedFieldWarnings] = useState<string[]>([]);
  const [beforeKeywordCoverageFixed, setBeforeKeywordCoverageFixed] =
    useState<number>(0);
  const [beforeWritingScoreFixed, setBeforeWritingScoreFixed] = useState<
    number | null
  >(null);

  // Ref-isolated text inputs (zero parent re-renders while typing)
  const focusNotesRef = useRef("");
  const cvTitleRef = useRef("");
  const [initialCvTitle, setInitialCvTitle] = useState("");
  const [sessionResetKey, setSessionResetKey] = useState("init");

  // Stage 2 document & chat state
  const [tailoredStructured, setTailoredStructured] =
    useState<StructuredResumeContent | null>(null);
  const [tailoredMarkdown, setTailoredMarkdown] = useState("");
  const [scoreDocInput, setScoreDocInput] = useState<{
    structured: StructuredResumeContent;
    markdown: string;
  } | null>(null);
  const [beforeScoreFixed, setBeforeScoreFixed] = useState<number>(0);
  const [beforeMissingFixed, setBeforeMissingFixed] = useState<string[]>([]);
  const [editorView, setEditorView] = useState<"paper" | "structured">("paper");
  const [chatMessages, setChatMessages] = useState<TailoringChatMessage[]>([]);

  // Async & modal state
  const [isGenerating, setIsGenerating] = useState(false);
  const [isTweaking, setIsTweaking] = useState(false);
  const [isApplyingCv, setIsApplyingCv] = useState(false);
  const [enrichedKeywords, setEnrichedKeywords] = useState<string[]>([]);
  const [isEnrichingKeywords, setIsEnrichingKeywords] = useState(false);
  const [enrichNotice, setEnrichNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showByokCtaInError, setShowByokCtaInError] = useState(false);
  const [isByokModalOpen, setIsByokModalOpen] = useState(false);
  const [isWebAiModalOpen, setIsWebAiModalOpen] = useState(false);
  const [isGuidedCardsOpen, setIsGuidedCardsOpen] = useState(false);
  const [isCareerInterviewOpen, setIsCareerInterviewOpen] = useState(false);
  const [liveCareerMemories, setLiveCareerMemories] =
    useState<CareerMemoryRecord[]>(careerMemories);

  useEffect(() => {
    setLiveCareerMemories(careerMemories);
  }, [careerMemories]);

  const handleInterviewMemoriesChanged = useCallback(
    (changedMemories: CareerMemoryRecord[]) => {
      if (changedMemories.length === 0) return;
      const next = mergeCareerMemories(liveCareerMemories, changedMemories);
      setLiveCareerMemories(next);
      onCareerMemoriesUpdated?.(next);
    },
    [liveCareerMemories, onCareerMemoriesUpdated]
  );

  // 5-CV Override Picker & apply success banner
  const [showOverridePicker, setShowOverridePicker] = useState(false);
  const [overrideTargetId, setOverrideTargetId] = useState<string>("");
  const [applySuccessMessage, setApplySuccessMessage] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const scoreDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const generatingStageLabel = useStagedProgress(
    isGenerating,
    TAILORING_PROGRESS_STAGES
  );
  const tweakingStageLabel = useStagedProgress(isTweaking, TWEAK_PROGRESS_STAGES);

  const handleFocusNoteChange = useCallback((val: string) => {
    focusNotesRef.current = val;
  }, []);

  const handleCvTitleChange = useCallback((val: string) => {
    cvTitleRef.current = val;
  }, []);

  const openLlmModal = useCallback(() => {
    setIsByokModalOpen(true);
  }, []);

  // Resolve currently selected base Resume Profile
  const baseProfile = useMemo(() => {
    if (profiles.length === 0) return null;
    return (
      profiles.find((p) => p.id === selectedBaseProfileId) ??
      activeProfile ??
      profiles.find((p) => p.isActive) ??
      profiles[0]
    );
  }, [profiles, selectedBaseProfileId, activeProfile]);

  const baseStructured = useMemo(() => {
    if (!baseProfile) return null;
    return resolveStructuredResumeContent({
      content: baseProfile.content,
      structuredContent: baseProfile.structuredContent,
      parsedSkills: baseProfile.parsedSkills,
    });
  }, [baseProfile]);

  const baseMarkdown = useMemo(() => {
    if (!baseProfile || !baseStructured) return "";
    return baseProfile.content?.trim() || syncStructuredToPaper(baseStructured);
  }, [baseProfile, baseStructured]);

  const scoringOptions = useMemo(
    () => ({
      candidateCitizenship: candidate?.primaryCitizenship,
      secondaryCitizenship: candidate?.secondaryCitizenship,
    }),
    [candidate?.primaryCitizenship, candidate?.secondaryCitizenship]
  );

  // Cleanup any pending score debounce timer on unmount
  useEffect(() => {
    return () => {
      if (scoreDebounceRef.current) {
        clearTimeout(scoreDebounceRef.current);
      }
    };
  }, []);

  // Reset session cleanly whenever drawer opens for a (possibly new) Job Posting
  useEffect(() => {
    if (!isOpen || !job) return;
    const defaultProfileId =
      activeProfile?.id ??
      profiles.find((p) => p.isActive)?.id ??
      profiles[0]?.id ??
      "";
    if (scoreDebounceRef.current) {
      clearTimeout(scoreDebounceRef.current);
      scoreDebounceRef.current = null;
    }
    focusNotesRef.current = "";
    cvTitleRef.current = "";
    setInitialCvTitle("");
    setSessionResetKey(`${job.id}_${Date.now()}`);
    setStage("configure");
    setTailoringDepth("quick");
    setOnePageTarget(true);
    setSelectedBaseProfileId(defaultProfileId);
    setSelectedKeywords([]);
    setSelectedSections([...TAILORABLE_SECTIONS]);
    setTailoredStructured(null);
    setTailoredMarkdown("");
    setScoreDocInput(null);
    setHarnessUsage(null);
    setVerificationWarnings([]);
    setLockedFieldWarnings([]);
    setEditorView("paper");
    setChatMessages([]);
    setEnrichedKeywords([]);
    setIsEnrichingKeywords(false);
    setEnrichNotice(null);
    setErrorMessage(null);
    setShowByokCtaInError(false);
    setShowOverridePicker(false);
    setOverrideTargetId(defaultProfileId);
    setApplySuccessMessage(null);
    // Intentionally reset only on drawer open or job switch (not on profile list mutations)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, job?.id]);

  // Reset ticked keywords when switching base Resume Profile during Configure stage
  const handleBaseProfileChange = (nextId: string) => {
    setSelectedBaseProfileId(nextId);
    setSelectedKeywords([]);
    setErrorMessage(null);
  };

  // Lock background body scroll while drawer is open without disturbing JobBoard list scrollTop
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  // Escape key closes drawer (unless a modal is open on top)
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !isByokModalOpen &&
        !isCareerInterviewOpen &&
        !isWebAiModalOpen &&
        !isGuidedCardsOpen
      ) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isOpen,
    isByokModalOpen,
    isCareerInterviewOpen,
    isWebAiModalOpen,
    isGuidedCardsOpen,
    onClose,
  ]);

  // Scroll AI Tweak Chat to latest turn
  useEffect(() => {
    if (stage === "generated" && chatMessages.length > 0) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [stage, chatMessages.length]);

  // Live Before snapshot (Configure stage) — includes $0-LLM Writing & Keyword diagnostics
  // plus optional grounded AI-enriched keywords when the user triggers enrichment.
  const beforeDiagnostics = useMemo(() => {
    if (!job || !baseProfile || !baseStructured) return null;
    return computeHarnessDiagnosticsSnapshot({
      structured: baseStructured,
      markdown: baseMarkdown,
      profileMeta: baseProfile,
      job,
      scoringOptions,
      extraKeywords: enrichedKeywords,
    });
  }, [job, baseProfile, baseStructured, baseMarkdown, scoringOptions, enrichedKeywords]);

  const beforeSnapshot = useMemo(() => {
    if (!beforeDiagnostics) return null;
    return {
      score: beforeDiagnostics.matchScore,
      breakdown: beforeDiagnostics.breakdown,
      checklist: beforeDiagnostics.checklist,
    };
  }, [beforeDiagnostics]);

  const careerMemoryCoveredSet = useMemo(() => {
    if (!beforeDiagnostics || liveCareerMemories.length === 0) {
      return new Set<string>();
    }
    const { coveredSkills } = findCareerMemoryCoveredKeywords(
      beforeDiagnostics.checklist.missingKeywords,
      liveCareerMemories
    );
    return new Set(coveredSkills.map((s) => s.toLowerCase()));
  }, [beforeDiagnostics, liveCareerMemories]);

  // Debounced After snapshot (Generated stage — immediate on AI turn, debounced on manual typing)
  const afterDiagnostics = useMemo(() => {
    if (!job || !baseProfile || !scoreDocInput) return null;
    return computeHarnessDiagnosticsSnapshot({
      structured: scoreDocInput.structured,
      markdown: scoreDocInput.markdown,
      profileMeta: {
        id: baseProfile.id,
        name: baseProfile.name,
        targetRole: job.title || baseProfile.targetRole,
      },
      job,
      scoringOptions,
      extraKeywords: enrichedKeywords,
    });
  }, [job, baseProfile, scoreDocInput, scoringOptions, enrichedKeywords]);

  const afterSnapshot = useMemo(() => {
    if (!afterDiagnostics) return null;
    return {
      score: afterDiagnostics.matchScore,
      breakdown: afterDiagnostics.breakdown,
      checklist: afterDiagnostics.checklist,
    };
  }, [afterDiagnostics]);

  const scheduleDebouncedScoreUpdate = useCallback(
    (structured: StructuredResumeContent, markdown: string) => {
      if (scoreDebounceRef.current) {
        clearTimeout(scoreDebounceRef.current);
      }
      scoreDebounceRef.current = setTimeout(() => {
        scoreDebounceRef.current = null;
        setScoreDocInput({ structured, markdown });
      }, SCORE_DEBOUNCE_MS);
    },
    []
  );

  const flushImmediateScoreUpdate = useCallback(
    (structured: StructuredResumeContent, markdown: string) => {
      if (scoreDebounceRef.current) {
        clearTimeout(scoreDebounceRef.current);
        scoreDebounceRef.current = null;
      }
      setScoreDocInput({ structured, markdown });
    },
    []
  );

  const scoreDelta = useMemo(() => {
    if (!afterSnapshot) return 0;
    return afterSnapshot.score - beforeScoreFixed;
  }, [afterSnapshot, beforeScoreFixed]);

  const newlyCoveredKeywords = useMemo(() => {
    if (!afterSnapshot) return [];
    const remainingSet = new Set(
      afterSnapshot.checklist.missingKeywords.map((k) => k.toLowerCase())
    );
    return beforeMissingFixed.filter((kw) => !remainingSet.has(kw.toLowerCase()));
  }, [afterSnapshot, beforeMissingFixed]);

  const toggleKeyword = (keyword: string) => {
    setSelectedKeywords((prev) =>
      prev.includes(keyword)
        ? prev.filter((k) => k !== keyword)
        : [...prev, keyword]
    );
  };

  const toggleSection = (section: TailorableSectionKey) => {
    setSelectedSections((prev) =>
      prev.includes(section)
        ? prev.filter((s) => s !== section)
        : [...prev, section]
    );
  };

  const handleLlmError = useCallback((err: unknown, fallbackMessage: string) => {
    if (err instanceof LlmClientError) {
      setErrorMessage(err.message);
      setShowByokCtaInError(err.status === 422 || err.status === 401);
      return;
    }
    setErrorMessage(err instanceof Error ? err.message : fallbackMessage);
    setShowByokCtaInError(false);
  }, []);

  const handleEnrichKeywordsWithAi = async () => {
    if (!job || !isByokConfigured || isEnrichingKeywords) return;
    setIsEnrichingKeywords(true);
    setEnrichNotice(null);
    try {
      const res = await enrichKeywordsWithLlmClient({ job });
      if (res.usedLlm && res.enrichedKeywords.length > 0) {
        setEnrichedKeywords(res.enrichedKeywords);
        setEnrichNotice(
          `Added ${res.enrichedKeywords.length} grounded JD ${
            res.enrichedKeywords.length === 1 ? "keyword" : "keywords"
          } via AI Connection.`
        );
      } else {
        setEnrichNotice("Deterministic Keyword Checklist already covers this Job Posting.");
      }
    } catch (err) {
      setEnrichNotice(
        err instanceof Error
          ? err.message
          : "AI keyword enrichment unavailable; deterministic keywords remain active."
      );
    } finally {
      setIsEnrichingKeywords(false);
    }
  };

  const handleWebAiTailoredResumeImported = useCallback(
    (imported: WebAiTailoredResumeImportResult) => {
      if (!job || !baseProfile || !beforeDiagnostics) return;

      if (imported.profiles && imported.profiles.length > 0) {
        onProfilesUpdated?.({
          profiles: imported.profiles,
          activeProfileId: imported.activeProfileId ?? null,
          maxProfiles: MAX_RESUME_PROFILES,
        });
      }

      const plan = planUseTailoredCv({ profiles, baseProfile, job });
      setBeforeScoreFixed(beforeDiagnostics.matchScore);
      setBeforeKeywordCoverageFixed(beforeDiagnostics.keywordCoveragePct);
      setBeforeWritingScoreFixed(beforeDiagnostics.writingReport.score);
      setBeforeMissingFixed(beforeDiagnostics.checklist.missingKeywords);
      setHarnessUsage(null);
      setVerificationWarnings([]);
      setLockedFieldWarnings([]);
      cvTitleRef.current = plan.defaultCvTitle;
      setInitialCvTitle(plan.defaultCvTitle);
      setOverrideTargetId(plan.defaultOverrideProfileId ?? baseProfile.id);
      setTailoredStructured(imported.structuredContent);
      setTailoredMarkdown(
        imported.markdown || syncStructuredToPaper(imported.structuredContent)
      );
      flushImmediateScoreUpdate(
        imported.structuredContent,
        imported.markdown || syncStructuredToPaper(imported.structuredContent)
      );
      setEditorView("paper");
      setChatMessages([
        {
          id: makeMessageId("assistant"),
          role: "assistant",
          content:
            imported.assistantReply ||
            "Imported your Web AI tailored Resume Profile. Review the live Match Score, edit directly on the Paper Preview, download your ATS Vector PDF, or save it as your Active Resume.",
          createdAt: new Date().toISOString(),
        },
      ]);
      if (imported.savedProfile) {
        setApplySuccessMessage(
          `Saved "${imported.savedProfile.name}" as your Active Resume.`
        );
      }
      setIsWebAiModalOpen(false);
      setStage("generated");
    },
    [
      job,
      baseProfile,
      beforeDiagnostics,
      profiles,
      flushImmediateScoreUpdate,
      onProfilesUpdated,
    ]
  );

  const handleGenerateResume = async () => {
    if (!job || !baseProfile || !baseStructured || !beforeSnapshot) return;

    if (!isByokConfigured) {
      setErrorMessage(
        "Connect to your LLM (Claude, OpenAI, or Google Gemini) to run Tailoring Sessions."
      );
      setShowByokCtaInError(true);
      setIsByokModalOpen(true);
      return;
    }

    if (selectedSections.length === 0) {
      setErrorMessage("Select at least one section to tailor before generating.");
      setShowByokCtaInError(false);
      return;
    }

    setIsGenerating(true);
    setErrorMessage(null);
    setShowByokCtaInError(false);
    setApplySuccessMessage(null);
    setShowOverridePicker(false);

    try {
      const result = await runTailoringHarnessClient({
        mode: tailoringDepth,
        baseProfile,
        baseStructured,
        job,
        selectedKeywords,
        selectedSections,
        additionalNotes: focusNotesRef.current.trim() || undefined,
        scoringOptions,
        onePageTarget,
      });

      const plan = planUseTailoredCv({ profiles, baseProfile, job });

      setBeforeScoreFixed(result.beforeDiagnostics.matchScore);
      setBeforeKeywordCoverageFixed(result.beforeDiagnostics.keywordCoveragePct);
      setBeforeWritingScoreFixed(result.beforeDiagnostics.writingReport.score);
      setBeforeMissingFixed(result.beforeDiagnostics.checklist.missingKeywords);
      setHarnessUsage(result.usage);
      setVerificationWarnings(result.verification.bulletWarnings);
      setLockedFieldWarnings(result.verification.lockedFieldViolations);
      cvTitleRef.current = plan.defaultCvTitle;
      setInitialCvTitle(plan.defaultCvTitle);
      setOverrideTargetId(plan.defaultOverrideProfileId ?? baseProfile.id);
      setTailoredStructured(result.structuredContent);
      setTailoredMarkdown(result.content);
      flushImmediateScoreUpdate(result.structuredContent, result.content);
      setEditorView("paper");
      setChatMessages([
        {
          id: makeMessageId("assistant"),
          role: "assistant",
          content: result.assistantReply,
          createdAt: new Date().toISOString(),
          updatedSections: result.modifiedSections,
          scoreAfter: result.afterDiagnostics.matchScore,
        },
      ]);
      setStage("generated");
    } catch (err) {
      handleLlmError(err, "Failed to generate tailored resume.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSendTweak = useCallback(
    async (rawInstruction: string) => {
      const instruction = rawInstruction.trim();
      if (!instruction || !job || !baseProfile || !tailoredStructured) return;

      if (!isByokConfigured) {
        setErrorMessage(
          "Connect to your LLM to send AI Tweak Chat instructions."
        );
        setShowByokCtaInError(true);
        setIsByokModalOpen(true);
        return;
      }

      if (selectedSections.length === 0) {
        setErrorMessage(
          "Enable at least one editable section above before asking AI to tweak your CV."
        );
        setShowByokCtaInError(false);
        return;
      }

      const userMsg: TailoringChatMessage = {
        id: makeMessageId("user"),
        role: "user",
        content: instruction,
        createdAt: new Date().toISOString(),
      };

      const nextHistory = [...chatMessages, userMsg];
      setChatMessages(nextHistory);
      setIsTweaking(true);
      setErrorMessage(null);
      setShowByokCtaInError(false);
      setApplySuccessMessage(null);

      try {
        const result = await runTailoringHarnessClient({
          mode: "quick",
          baseProfile: {
            ...baseProfile,
            content: tailoredMarkdown,
            parsedSkills: tailoredStructured.skills,
          },
          baseStructured: tailoredStructured,
          job,
          selectedKeywords,
          selectedSections,
          tweakHistory: chatMessages,
          tweakInstruction: instruction,
          scoringOptions,
          onePageTarget,
        });

        setHarnessUsage((prev) =>
          prev
            ? {
                ...result.usage,
                turnsUsed: prev.turnsUsed + result.usage.turnsUsed,
                repairTurnsUsed: prev.repairTurnsUsed + result.usage.repairTurnsUsed,
                promptTokens: prev.promptTokens + result.usage.promptTokens,
                completionTokens:
                  prev.completionTokens + result.usage.completionTokens,
                totalTokens: prev.totalTokens + result.usage.totalTokens,
                cacheReadTokens:
                  prev.cacheReadTokens + result.usage.cacheReadTokens,
                cacheCreationTokens:
                  prev.cacheCreationTokens + result.usage.cacheCreationTokens,
              }
            : result.usage
        );
        setVerificationWarnings(result.verification.bulletWarnings);
        setLockedFieldWarnings(result.verification.lockedFieldViolations);
        setTailoredStructured(result.structuredContent);
        setTailoredMarkdown(result.content);
        flushImmediateScoreUpdate(result.structuredContent, result.content);
        setChatMessages([
          ...nextHistory,
          {
            id: makeMessageId("assistant"),
            role: "assistant",
            content: result.assistantReply,
            createdAt: new Date().toISOString(),
            updatedSections: result.modifiedSections,
            scoreAfter: result.afterDiagnostics.matchScore,
          },
        ]);
      } catch (err) {
        handleLlmError(err, "Failed to apply AI tweak.");
      } finally {
        setIsTweaking(false);
      }
    },
    [
      job,
      baseProfile,
      tailoredStructured,
      tailoredMarkdown,
      isByokConfigured,
      selectedSections,
      selectedKeywords,
      chatMessages,
      scoringOptions,
      onePageTarget,
      flushImmediateScoreUpdate,
      handleLlmError,
    ]
  );

  // Live bidirectional manual edits with debounced Match Score evaluation
  const handlePaperEdit = useCallback(
    (nextMarkdown: string) => {
      setTailoredMarkdown(nextMarkdown);
      setTailoredStructured((prev) => {
        const nextStructured = syncPaperToStructured(nextMarkdown, prev ?? undefined);
        scheduleDebouncedScoreUpdate(nextStructured, nextMarkdown);
        return nextStructured;
      });
      setApplySuccessMessage(null);
    },
    [scheduleDebouncedScoreUpdate]
  );

  const handleStructuredEdit = useCallback(
    (nextStructured: StructuredResumeContent) => {
      const nextMarkdown = syncStructuredToPaper(nextStructured);
      setTailoredStructured(nextStructured);
      setTailoredMarkdown(nextMarkdown);
      scheduleDebouncedScoreUpdate(nextStructured, nextMarkdown);
      setApplySuccessMessage(null);
    },
    [scheduleDebouncedScoreUpdate]
  );

  const projectedLanguages = useMemo(
    () =>
      candidateLanguages && candidateLanguages.length > 0
        ? projectLanguagesForResume(candidateLanguages)
        : projectLanguagesForResume(tailoredStructured?.languages ?? []),
    [candidateLanguages, tailoredStructured?.languages]
  );

  const handleDownloadPdf = () => {
    if (!job || !baseProfile || !tailoredStructured) return;
    const effectiveTitle = cvTitleRef.current.trim() || baseProfile.name;
    const { doc, fileName } = buildCvPdfExport(
      {
        name: effectiveTitle,
        targetRole: job.title || baseProfile.targetRole,
        content: tailoredMarkdown,
        structuredContent: tailoredStructured,
        parsedSkills: tailoredStructured.skills,
        styleProfile: baseProfile.styleProfile ?? undefined,
      },
      {
        candidateName:
          tailoredStructured.contact.fullName.trim() ||
          effectiveTitle ||
          baseProfile.name,
        company: job.company,
        jobTitle: job.title || baseProfile.targetRole,
        templateFormat: job.company ? "name-company-role" : "name-role",
        candidateLanguages,
        onePageTarget,
      }
    );
    doc.save(fileName);
  };

  const executeCommitUseCv = async (overrideProfileId?: string) => {
    if (!job || !baseProfile || !tailoredStructured) return;
    setIsApplyingCv(true);
    setErrorMessage(null);
    setShowByokCtaInError(false);

    try {
      const response = await commitUseTailoredCv({
        name: cvTitleRef.current.trim() || baseProfile.name,
        targetRole: job.title || baseProfile.targetRole,
        structuredContent: tailoredStructured,
        content: tailoredMarkdown,
        overrideProfileId,
      });

      onProfilesUpdated?.({
        profiles: response.profiles,
        activeProfileId: response.activeProfileId,
        maxProfiles: response.maxProfiles,
      });

      setShowOverridePicker(false);
      setApplySuccessMessage(
        `Saved "${response.profile.name}" as your Active Resume and synced career fields to your Candidate Profile.`
      );

      if (job.url && typeof window !== "undefined") {
        window.open(job.url, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      if (
        err instanceof ResumeProfileApiError &&
        (err.status === 409 || err.code === "RESUME_PROFILE_LIMIT_REACHED")
      ) {
        const refreshed = await fetchResumeProfiles().catch(() => null);
        if (refreshed) {
          onProfilesUpdated?.(refreshed);
        }
        setOverrideTargetId(baseProfile.id);
        setShowOverridePicker(true);
        setErrorMessage(
          `All ${MAX_RESUME_PROFILES}/${MAX_RESUME_PROFILES} Resume Profile slots are full. Choose which saved CV slot to replace below.`
        );
      } else {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Failed to save and activate tailored Resume Profile."
        );
      }
    } finally {
      setIsApplyingCv(false);
    }
  };

  const handleUseThisCvClick = () => {
    if (!job || !baseProfile) return;
    const plan = planUseTailoredCv({ profiles, baseProfile, job });
    if (plan.needsOverridePicker) {
      setOverrideTargetId(plan.defaultOverrideProfileId ?? baseProfile.id);
      setShowOverridePicker(true);
      setErrorMessage(null);
      return;
    }
    void executeCommitUseCv();
  };

  return (
    <>
      <AnimatePresence>
        {isOpen && job && (
          <div
            className="fixed inset-0 z-40 flex justify-end"
            role="dialog"
            aria-modal="true"
            aria-label={`Tailoring Session for ${job.title} at ${job.company}`}
          >
            {/* Lightweight Translucent Scrim (no full-viewport backdrop-blur repaints) */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={onClose}
              className="fixed inset-0 bg-ink/40"
              aria-hidden="true"
            />

            {/* Right-Hand Slide-Over Drawer Panel */}
            <motion.aside
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", stiffness: 320, damping: 32 }}
              className={`relative z-10 flex h-full w-full flex-col bg-[#F8FBFE] shadow-2xl shadow-ink/25 transition-[max-width] duration-300 ease-out ${
                stage === "generated"
                  ? "max-w-[96vw] xl:max-w-[1360px]"
                  : "max-w-[680px]"
              }`}
            >
              {/* Top Drawer Header */}
              <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-5 py-4 sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                  {stage === "generated" && (
                    <button
                      type="button"
                      onClick={() => {
                        setStage("configure");
                        setShowOverridePicker(false);
                        setErrorMessage(null);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-surface-raised/60 px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/40"
                    >
                      ← Configure
                    </button>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex rounded-full bg-sky-soft px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                        Tailoring Session
                      </span>
                      <span className="text-[11px] font-medium text-slate">
                        {stage === "configure"
                          ? "Step 1 of 2 · Configure"
                          : "Step 2 of 2 · Refine & Apply"}
                      </span>
                    </div>
                    <h2 className="mt-0.5 truncate font-display text-base font-bold text-ink sm:text-lg">
                      {job.title}
                      <span className="font-normal text-slate"> · {job.company}</span>
                    </h2>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsCareerInterviewOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/30 bg-sky-soft/60 px-3.5 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft"
                  >
                    <span>Deepen with Career Interview</span>
                  </button>

                  <button
                    type="button"
                    onClick={openLlmModal}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      llmBadge.isConnected
                        ? "border-emerald-200 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100/80"
                        : "border-sky-deep/30 bg-sky-soft/60 text-sky-deep hover:bg-sky-soft"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        llmBadge.isConnected ? "bg-emerald-500" : "bg-sky-deep"
                      }`}
                    />
                    <span>{llmBadge.label}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close Tailoring Session drawer"
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-white text-slate transition-colors hover:border-ink/25 hover:bg-surface-raised hover:text-ink"
                  >
                    ✕
                  </button>
                </div>
              </header>

              {/* Drawer Main Body */}
              {!baseProfile || !baseStructured || !beforeSnapshot ? (
                <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                  <div className="max-w-md rounded-2xl border border-line bg-white p-6 shadow-sm">
                    <h3 className="font-display text-lg font-bold text-ink">
                      Add a Resume Profile first
                    </h3>
                    <p className="mt-2 text-sm text-slate">
                      Upload a `.pdf` or `.docx` CV in the CV workspace to unlock Match
                      Scores and section-scoped AI Tailoring Sessions.
                    </p>
                    <Link
                      href="/cv-customizer"
                      onClick={onClose}
                      className="mt-5 inline-flex items-center justify-center rounded-full bg-sky-deep px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky"
                    >
                      Go to CV workspace →
                    </Link>
                  </div>
                </div>
              ) : stage === "configure" ? (
                /* =========================================================
                   STAGE 1: CONFIGURE
                   ========================================================= */
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
                    {/* Match Score & Base Resume Profile Selector Card */}
                    <section className="rounded-2xl border border-line bg-white p-5 shadow-xs">
                      <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                        <div className="flex items-center gap-4">
                          <MatchScoreDial
                            score={beforeSnapshot.score}
                            size="lg"
                            hasResume={true}
                          />
                          <div className="sm:hidden">
                            <p className="text-xs font-semibold uppercase tracking-wider text-slate">
                              Current Match Score
                            </p>
                            <p className="mt-0.5 text-xs text-slate">
                              {beforeSnapshot.checklist.presentKeywords.length} matched ·{" "}
                              {beforeSnapshot.checklist.missingKeywords.length} missing
                            </p>
                          </div>
                        </div>

                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor="tailoring-drawer-base-cv"
                              className="text-xs font-semibold uppercase tracking-wider text-slate"
                            >
                              Base Resume Profile
                            </label>
                            <span className="text-[11px] font-medium text-slate">
                              {profiles.length} / {MAX_RESUME_PROFILES} slots used
                            </span>
                          </div>
                          <select
                            id="tailoring-drawer-base-cv"
                            value={baseProfile.id}
                            onChange={(e) => handleBaseProfileChange(e.target.value)}
                            className="w-full rounded-xl border border-line bg-surface-raised/50 px-3.5 py-2.5 text-sm font-semibold text-ink transition-colors focus:border-sky-deep focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-soft"
                          >
                            {profiles.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                                {p.targetRole ? ` — ${p.targetRole}` : ""}
                                {p.isActive ? " (Active)" : ""}
                              </option>
                            ))}
                          </select>
                          <p className="hidden text-xs text-slate sm:block">
                            {beforeSnapshot.checklist.presentKeywords.length} required keywords
                            already covered · {beforeSnapshot.checklist.missingKeywords.length}{" "}
                            missing from this Resume Profile.
                          </p>
                        </div>
                      </div>

                      {/* Always-On $0-LLM Deterministic Pre-Flight Diagnostics */}
                      {beforeDiagnostics && (
                        <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-line/70 pt-4 sm:grid-cols-3">
                          <div className="rounded-xl border border-line bg-[#F8FBFE] px-3 py-2.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate">
                              JD Keyword Coverage
                            </span>
                            <span className="mt-0.5 block font-display text-base font-bold text-ink tabular-nums">
                              {beforeDiagnostics.keywordCoveragePct}%
                            </span>
                            <span className="text-[11px] text-slate">
                              {beforeDiagnostics.checklist.presentKeywords.length} /{" "}
                              {beforeDiagnostics.checklist.allKeywords.length} terms
                            </span>
                          </div>

                          <div className="rounded-xl border border-line bg-[#F8FBFE] px-3 py-2.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate">
                              Writing &amp; Impact Quality
                            </span>
                            <span className="mt-0.5 block font-display text-base font-bold text-ink tabular-nums">
                              {beforeDiagnostics.writingReport.score ?? "—"}
                              {beforeDiagnostics.writingReport.score !== null ? " / 100" : ""}
                            </span>
                            <span className="text-[11px] text-slate">
                              {beforeDiagnostics.writingReport.findings.length === 0
                                ? "Clean bullets & strong verbs"
                                : `${beforeDiagnostics.writingReport.findings.length} rule ${
                                    beforeDiagnostics.writingReport.findings.length === 1
                                      ? "finding"
                                      : "findings"
                                  }`}
                            </span>
                          </div>

                          <div className="rounded-xl border border-line bg-[#F8FBFE] px-3 py-2.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate">
                              Verified Career Memory
                            </span>
                            <span className="mt-0.5 block font-display text-base font-bold text-ink tabular-nums">
                              {liveCareerMemories.filter((m) => m.status === "verified").length} ready
                            </span>
                            <span className="text-[11px] text-slate">
                              {careerMemoryCoveredSet.size > 0
                                ? `Covers ${careerMemoryCoveredSet.size} missing ${
                                    careerMemoryCoveredSet.size === 1 ? "skill" : "skills"
                                  }`
                                : "Grounded facts & metrics"}
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Inline Deepen with Career Interview CTA when weak/unquantified bullets exist */}
                      {beforeDiagnostics &&
                        beforeDiagnostics.writingReport.interviewCandidatePaths.length > 0 && (
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-deep/20 bg-sky-soft/35 px-3.5 py-2.5 text-xs">
                            <span className="text-ink/90">
                              <strong className="text-sky-deep">
                                {beforeDiagnostics.writingReport.interviewCandidatePaths.length}{" "}
                                {beforeDiagnostics.writingReport.interviewCandidatePaths.length === 1
                                  ? "bullet lacks"
                                  : "bullets lack"}{" "}
                                concrete metrics or strong verbs.
                              </strong>{" "}
                              Capture verified outcomes before tailoring.
                            </span>
                            <button
                              type="button"
                              onClick={() => setIsCareerInterviewOpen(true)}
                              className="shrink-0 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-sky-deep shadow-2xs ring-1 ring-sky-deep/25 transition-colors hover:bg-sky-deep hover:text-white"
                            >
                              Deepen with Career Interview →
                            </button>
                          </div>
                        )}
                    </section>

                    {/* Tailoring Depth Selector: Quick Rewrite (maxTurns=1) vs Deep Tailor (maxTurns<=4) */}
                    <section className="space-y-2.5 rounded-2xl border border-line bg-white p-5 shadow-xs">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                          Tailoring Harness Depth
                        </h3>
                        <span className="text-[11px] text-slate">
                          Locked fields &amp; fact gate always on
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => setTailoringDepth("quick")}
                          className={`rounded-xl border p-3.5 text-left transition-all ${
                            tailoringDepth === "quick"
                              ? "border-sky-deep bg-sky-soft/40 ring-1 ring-sky-deep/20"
                              : "border-line bg-surface-raised/35 hover:border-ink/20"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-ink">
                              Quick Rewrite
                            </span>
                            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-sky-deep">
                              1 turn · Fast
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-slate">
                            Single grounded pass using Active Resume, top verified Career Memory,
                            and ticked keywords.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setTailoringDepth("deep")}
                          className={`rounded-xl border p-3.5 text-left transition-all ${
                            tailoringDepth === "deep"
                              ? "border-sky-deep bg-sky-soft/40 ring-1 ring-sky-deep/20"
                              : "border-line bg-surface-raised/35 hover:border-ink/20"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-ink">
                              Deep Tailor
                            </span>
                            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                              Up to 4 turns · Self-repair
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-slate">
                            Gap plan + XYZ/CAR bullet restructuring citing verified Career Memory +
                            max 1 automatic critic self-repair turn.
                          </p>
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-3 rounded-xl border border-line/80 bg-surface-raised/35 px-3.5 py-2.5">
                        <div>
                          <span className="text-xs font-semibold text-ink">
                            Make 1 Page
                          </span>
                          <p className="text-[11px] text-slate">
                            Keep tailored bullets concise and fit the exported PDF onto a single page.
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={onePageTarget}
                          aria-label="Make 1 Page"
                          onClick={() => setOnePageTarget((prev) => !prev)}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                            onePageTarget ? "bg-sky-deep" : "bg-slate/30"
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                              onePageTarget ? "translate-x-[18px]" : "translate-x-1"
                            }`}
                          />
                        </button>
                      </div>
                    </section>

                    {/* Missing Keyword Checklist (Truthful Opt-In) */}
                    <section className="space-y-4 rounded-2xl border border-line bg-white p-5 shadow-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                            Keyword Checklist
                          </h3>
                          <p className="mt-0.5 text-xs text-slate">
                            Tick only skills you genuinely have. Unchecked keywords are never
                            sent to AI or fabricated.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {isByokConfigured && (
                            <button
                              type="button"
                              disabled={isEnrichingKeywords}
                              onClick={() => void handleEnrichKeywordsWithAi()}
                              className="inline-flex items-center gap-1 rounded-full border border-sky-deep/30 bg-sky-soft/50 px-2.5 py-1 text-[11px] font-semibold text-sky-deep transition-colors hover:bg-sky-soft disabled:opacity-50"
                            >
                              {isEnrichingKeywords
                                ? "Enriching…"
                                : enrichedKeywords.length > 0
                                  ? `AI-enriched (+${enrichedKeywords.length})`
                                  : "Enrich with AI"}
                            </button>
                          )}
                          {selectedKeywords.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSelectedKeywords([])}
                              className="text-xs font-semibold text-sky-deep hover:underline"
                            >
                              Clear ({selectedKeywords.length})
                            </button>
                          )}
                        </div>
                      </div>

                      {enrichNotice && (
                        <p className="text-[11px] font-medium text-sky-deep">
                          {enrichNotice}
                        </p>
                      )}

                      {beforeSnapshot.checklist.presentKeywords.length > 0 && (
                        <div>
                          <p className="text-[11px] font-semibold text-emerald-700">
                            ✓ Already in Resume ({beforeSnapshot.checklist.presentKeywords.length})
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {beforeSnapshot.checklist.presentKeywords.map((kw) => (
                              <span
                                key={kw}
                                className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800"
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-[11px] font-semibold text-amber-900">
                            Missing Keywords to Add ({beforeSnapshot.checklist.missingKeywords.length}) —{" "}
                            <span className="text-sky-deep">{selectedKeywords.length} ticked</span>
                          </p>
                          <div className="flex flex-wrap items-center gap-3">
                            {beforeSnapshot.checklist.missingKeywords.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedKeywords((prev) =>
                                    toggleAllMissingKeywords(
                                      beforeSnapshot.checklist.missingKeywords,
                                      prev
                                    )
                                  )
                                }
                                className="text-[11px] font-semibold text-sky-deep hover:underline"
                              >
                                {areAllMissingKeywordsSelected(
                                  beforeSnapshot.checklist.missingKeywords,
                                  selectedKeywords
                                )
                                  ? "Clear All"
                                  : "Select All"}
                              </button>
                            )}
                            {careerMemoryCoveredSet.size > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const memoryBacked =
                                    beforeSnapshot.checklist.missingKeywords.filter((kw) =>
                                      careerMemoryCoveredSet.has(kw.toLowerCase())
                                    );
                                  setSelectedKeywords((prev) =>
                                    Array.from(new Set([...prev, ...memoryBacked]))
                                  );
                                }}
                                className="text-[11px] font-semibold text-sky-deep hover:underline"
                              >
                                Select {careerMemoryCoveredSet.size} from Career Memory
                              </button>
                            )}
                          </div>
                        </div>
                        {beforeSnapshot.checklist.missingKeywords.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {beforeSnapshot.checklist.missingKeywords.map((kw) => {
                              const checked = selectedKeywords.includes(kw);
                              const inCareerMemory = careerMemoryCoveredSet.has(
                                kw.toLowerCase()
                              );
                              return (
                                <label
                                  key={kw}
                                  title={
                                    inCareerMemory
                                      ? "Suggested from your verified Career Memory"
                                      : undefined
                                  }
                                  className={`inline-flex cursor-pointer select-none items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all ${
                                    checked
                                      ? "border-sky-deep bg-sky-soft text-sky-deep shadow-2xs"
                                      : inCareerMemory
                                        ? "border-sky-deep/40 bg-sky-soft/45 text-sky-deep hover:border-sky-deep hover:bg-sky-soft/70"
                                        : "border-amber-200 bg-amber-50/40 text-ink hover:border-sky-deep/45 hover:bg-white"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleKeyword(kw)}
                                    className="h-3.5 w-3.5 rounded border-line accent-sky-deep"
                                  />
                                  <span>{kw}</span>
                                  {inCareerMemory && (
                                    <span className="rounded-full bg-white/90 px-1.5 py-0.2 text-[10px] font-semibold text-sky-deep">
                                      Memory
                                    </span>
                                  )}
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="mt-1.5 text-xs text-emerald-700">
                            Your selected Resume Profile already covers every extracted keyword
                            from this Job Posting.
                          </p>
                        )}
                      </div>
                    </section>

                    {/* Section Rewrite Checkboxes */}
                    <section className="space-y-3 rounded-2xl border border-line bg-white p-5 shadow-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                            Sections AI May Rewrite
                          </h3>
                          <p className="mt-0.5 text-xs text-slate">
                            Unticked sections, Contact, and Education stay 100% verbatim.
                          </p>
                        </div>
                        <span className="rounded-full bg-surface-raised px-2.5 py-0.5 text-[11px] font-semibold text-slate">
                          {selectedSections.length} of {TAILORABLE_SECTIONS.length} selected
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {TAILORABLE_SECTION_META.map((sec) => {
                          const checked = selectedSections.includes(sec.key);
                          return (
                            <label
                              key={sec.key}
                              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition-all ${
                                checked
                                  ? "border-sky-deep/45 bg-sky-soft/35"
                                  : "border-line bg-surface-raised/35 hover:border-ink/20"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSection(sec.key)}
                                className="mt-0.5 h-4 w-4 rounded border-line accent-sky-deep"
                              />
                              <div className="min-w-0">
                                <span className="block text-xs font-semibold text-ink">
                                  {sec.label}
                                </span>
                                <span className="mt-0.5 block text-[11px] leading-snug text-slate">
                                  {sec.description}
                                </span>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </section>

                    {/* Isolated Optional Focus Note */}
                    <FocusNoteInput
                      resetKey={sessionResetKey}
                      onValueChange={handleFocusNoteChange}
                    />

                    {/* Dual-Path Tailoring Choice: Use Web AI Prompt ($0) vs Connect API Key */}
                    <section
                      aria-label="Choose tailoring path"
                      className="rounded-2xl border border-sky-deep/25 bg-white p-5 shadow-xs space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                          Choose How to Tailor
                        </h3>
                        <span className="text-[11px] font-medium text-slate">
                          $0 Web AI or in-app Tailoring Harness
                        </span>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="flex flex-col justify-between rounded-2xl border border-emerald-200 bg-emerald-50/45 p-4">
                          <div>
                            <span className="inline-block rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 border border-emerald-200">
                              Free · Zero API Key
                            </span>
                            <p className="mt-1.5 text-sm font-bold text-ink">
                              Use Web AI Prompt ($0)
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-slate">
                              Generate a single-chat prompt with your Active Resume, full Job Posting, selected Keyword Checklist, and top-{tailoringDepth === "deep" ? 6 : 3} verified Career Memory cards for Gemini, ChatGPT, or Claude, then paste back JSON.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setIsWebAiModalOpen(true)}
                            className="mt-3 w-full rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700"
                          >
                            Use Web AI Prompt ($0)
                          </button>
                        </div>

                        <div className="flex flex-col justify-between rounded-2xl border border-sky-deep/25 bg-sky-soft/35 p-4">
                          <div>
                            <span className="inline-block rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep border border-sky-deep/20">
                              {isByokConfigured ? "Connected · In-App Harness" : "Direct API Key"}
                            </span>
                            <p className="mt-1.5 text-sm font-bold text-ink">
                              Connect API Key
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-slate">
                              {isByokConfigured
                                ? "Your encrypted AI Connection is active for the in-app Tailoring Harness, critic self-repair, and AI Tweak Chat."
                                : "Paste a Google Gemini, Anthropic, or OpenAI API key once to run the full in-app Tailoring Harness and AI Tweak Chat."}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={openLlmModal}
                            className="mt-3 w-full rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky"
                          >
                            {isByokConfigured ? "Connect API Key · Manage" : "Connect API Key"}
                          </button>
                        </div>
                      </div>
                    </section>

                    {/* Inline Missing AI Connection CTA */}
                    {isByokLoaded && !isByokConfigured && (
                      <div className="flex flex-col gap-3 rounded-2xl border border-sky-deep/25 bg-sky-soft/35 p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-ink">
                            Connect AI to start in-app AI tailoring
                          </p>
                          <p className="mt-0.5 text-xs text-slate">
                            Paste a direct Google Gemini, Anthropic, or OpenAI API key once —
                            auto-detected, verified live, and encrypted server-side.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={openLlmModal}
                          className="shrink-0 rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky"
                        >
                          Connect AI
                        </button>
                      </div>
                    )}

                    {/* Staged Non-Streaming Progress Banner */}
                    {isGenerating && (
                      <div
                        role="status"
                        className="flex items-center gap-3 rounded-2xl border border-sky-deep/25 bg-sky-soft/40 px-4 py-3 text-xs font-medium text-sky-deep"
                      >
                        <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-sky-deep border-t-transparent" />
                        <span>{generatingStageLabel}</span>
                      </div>
                    )}

                    {/* Error Alert */}
                    {errorMessage && (
                      <div
                        role="alert"
                        className="flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
                      >
                        <span>{errorMessage}</span>
                        {showByokCtaInError && (
                          <button
                            type="button"
                            onClick={openLlmModal}
                            className="shrink-0 font-semibold underline hover:text-rose-950"
                          >
                            Connect AI
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Sticky Stage 1 Footer */}
                  <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-white px-5 py-4 sm:px-6">
                    <div className="text-xs text-slate">
                      {isGenerating ? (
                        <span className="font-medium text-sky-deep">
                          {generatingStageLabel}
                        </span>
                      ) : selectedKeywords.length > 0 ? (
                        <>
                          Weaving{" "}
                          <strong className="text-ink">
                            {selectedKeywords.length} verified{" "}
                            {selectedKeywords.length === 1 ? "keyword" : "keywords"}
                          </strong>{" "}
                          into{" "}
                          <strong className="text-ink">
                            {selectedSections.length}{" "}
                            {selectedSections.length === 1 ? "section" : "sections"}
                          </strong>
                        </>
                      ) : (
                        <>
                          Optimizing{" "}
                          <strong className="text-ink">
                            {selectedSections.length}{" "}
                            {selectedSections.length === 1 ? "section" : "sections"}
                          </strong>{" "}
                          with existing skills only
                        </>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={
                        isGenerating ||
                        selectedSections.length === 0 ||
                        !isByokConfigured
                      }
                      onClick={() => void handleGenerateResume()}
                      className="inline-flex items-center justify-center gap-2 rounded-full bg-sky-deep px-6 py-2.5 text-sm font-semibold text-white shadow-sm shadow-sky-deep/20 transition-all hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isGenerating ? (
                        <>
                          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                          <span>Generating…</span>
                        </>
                      ) : (
                        <span>Generate Resume</span>
                      )}
                    </button>
                  </footer>
                </div>
              ) : (
                /* =========================================================
                   STAGE 2: GENERATED TWO-COLUMN SPLIT VIEW
                   ========================================================= */
                <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
                  {/* LEFT COLUMN: Before → After Match Score + AI Tweak Chat */}
                  <section
                    aria-label="Match Score delta and AI Tweak Chat"
                    className="flex min-h-0 flex-col border-b border-line bg-white lg:w-[400px] lg:shrink-0 lg:border-b-0 lg:border-r xl:w-[430px]"
                  >
                    {/* Before → After Score Comparison Card */}
                    <div className="shrink-0 space-y-3 border-b border-line p-5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate">
                          Match Score Improvement
                        </h3>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                            scoreDelta > 0
                              ? "bg-emerald-100 text-emerald-800"
                              : scoreDelta < 0
                                ? "bg-rose-100 text-rose-700"
                                : "bg-surface-raised text-slate"
                          }`}
                        >
                          {scoreDelta > 0
                            ? `+${scoreDelta}% boost`
                            : scoreDelta < 0
                              ? `${scoreDelta}%`
                              : "No change"}
                        </span>
                      </div>

                      <div className="flex items-center justify-around rounded-2xl border border-line bg-[#F8FBFE] px-4 py-3">
                        <MatchScoreDial
                          score={beforeScoreFixed}
                          size="md"
                          hasResume={true}
                          label="Before"
                        />
                        <div className="flex flex-col items-center gap-0.5 text-slate">
                          <span className="text-lg font-bold text-emerald-600" aria-hidden="true">
                            →
                          </span>
                          <span className="text-[10px] font-semibold uppercase tracking-wider">
                            Live
                          </span>
                        </div>
                        <MatchScoreDial
                          score={afterSnapshot?.score ?? beforeScoreFixed}
                          size="md"
                          hasResume={true}
                          label="After"
                          delta={scoreDelta}
                        />
                      </div>

                      {/* Before → After JD Keyword Coverage & Writing Quality + BYOK Turn/Token Readout */}
                      {afterDiagnostics && (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="rounded-xl border border-line bg-[#F8FBFE] px-3 py-2">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate">
                              JD Coverage
                            </span>
                            <span className="mt-0.5 block text-xs font-bold text-ink tabular-nums">
                              {beforeKeywordCoverageFixed}% → {afterDiagnostics.keywordCoveragePct}%
                            </span>
                          </div>
                          <div className="rounded-xl border border-line bg-[#F8FBFE] px-3 py-2">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate">
                              Writing Quality
                            </span>
                            <span className="mt-0.5 block text-xs font-bold text-ink tabular-nums">
                              {beforeWritingScoreFixed ?? "—"} →{" "}
                              {afterDiagnostics.writingReport.score ?? "—"}/100
                            </span>
                          </div>
                        </div>
                      )}

                      {harnessUsage && (
                        <div
                          aria-label="Tailoring Harness usage readout"
                          className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold text-slate"
                        >
                          <span className="rounded-full bg-sky-soft/75 px-2 py-0.5 text-sky-deep">
                            {harnessUsage.mode === "deep" ? "Deep Tailor" : "Quick Rewrite"}
                          </span>
                          <span className="rounded-full bg-surface-raised px-2 py-0.5 tabular-nums">
                            {harnessUsage.turnsUsed}/{harnessUsage.maxTurns} turns
                          </span>
                          {harnessUsage.repairTurnsUsed > 0 && (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">
                              {harnessUsage.repairTurnsUsed} auto-repair
                            </span>
                          )}
                          <span className="rounded-full bg-surface-raised px-2 py-0.5 tabular-nums">
                            {harnessUsage.totalTokens.toLocaleString()} tokens
                          </span>
                          {harnessUsage.cacheReadTokens > 0 && (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 tabular-nums">
                              {harnessUsage.cacheReadTokens.toLocaleString()} cached
                            </span>
                          )}
                        </div>
                      )}

                      {/* Inline Verification Warning Badges */}
                      {(verificationWarnings.length > 0 || lockedFieldWarnings.length > 0) && (
                        <div
                          role="status"
                          className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50/80 p-3 text-[11px] text-amber-950"
                        >
                          <p className="font-bold">
                            Verification Gate Notices (
                            {verificationWarnings.length + lockedFieldWarnings.length})
                          </p>
                          <ul className="space-y-1">
                            {lockedFieldWarnings.slice(0, 3).map((msg, idx) => (
                              <li key={`lock-${idx}`} className="leading-snug">
                                • <span className="font-semibold">Locked field preserved:</span>{" "}
                                {msg}
                              </li>
                            ))}
                            {verificationWarnings.slice(0, 4).map((w, idx) => (
                              <li key={`warn-${idx}`} className="leading-snug">
                                •{" "}
                                <span className="font-mono text-[10px] font-semibold">
                                  {w.path}
                                </span>
                                : {w.reasons[0]}
                                {w.reverted ? " (reverted to safe original)" : ""}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Newly Covered & Remaining Missing Keywords */}
                      {newlyCoveredKeywords.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-emerald-700">
                            Added:
                          </span>
                          {newlyCoveredKeywords.map((kw) => (
                            <span
                              key={kw}
                              className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800"
                            >
                              ✓ {kw}
                            </span>
                          ))}
                        </div>
                      )}

                      {afterSnapshot && (
                        <div className="space-y-1">
                          <span className="text-[11px] font-semibold text-slate">
                            Remaining missing keywords (
                            {afterSnapshot.checklist.missingKeywords.length})
                          </span>
                          {afterSnapshot.checklist.missingKeywords.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {afterSnapshot.checklist.missingKeywords.map((kw) => (
                                <span
                                  key={kw}
                                  className="rounded-full border border-amber-200 bg-amber-50/70 px-2 py-0.5 text-[11px] font-medium text-amber-900"
                                >
                                  {kw}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs font-medium text-emerald-700">
                              All extracted job keywords are covered!
                            </p>
                          )}
                        </div>
                      )}

                      {/* Editable section toggles for AI Tweak Chat */}
                      <div className="pt-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate">
                          AI-editable sections in chat
                        </span>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {TAILORABLE_SECTION_META.map((sec) => {
                            const active = selectedSections.includes(sec.key);
                            return (
                              <button
                                key={sec.key}
                                type="button"
                                onClick={() => toggleSection(sec.key)}
                                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                                  active
                                    ? "border-sky-deep/35 bg-sky-soft text-sky-deep"
                                    : "border-line bg-surface-raised/60 text-slate line-through opacity-70 hover:opacity-100"
                                }`}
                                title={
                                  active
                                    ? `AI can edit ${sec.label} (click to lock)`
                                    : `${sec.label} is locked verbatim (click to unlock)`
                                }
                              >
                                {sec.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Interactive AI Tweak Chat */}
                    <div className="flex min-h-[260px] flex-1 flex-col overflow-hidden">
                      <div className="flex items-center justify-between border-b border-line/70 px-5 py-2.5">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                          AI Tweak Chat
                        </h3>
                        <span className="text-[11px] text-slate">
                          Updates preview &amp; score live
                        </span>
                      </div>

                      {/* Message List */}
                      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
                        {chatMessages.map((msg) => (
                          <div
                            key={msg.id}
                            className={`flex flex-col ${
                              msg.role === "user" ? "items-end" : "items-start"
                            }`}
                          >
                            <div
                              className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                                msg.role === "user"
                                  ? "rounded-br-sm bg-sky-deep text-white"
                                  : "rounded-bl-sm border border-line bg-surface-raised/65 text-ink"
                              }`}
                            >
                              <p className="whitespace-pre-line">{msg.content}</p>
                              {msg.role === "assistant" &&
                                (msg.updatedSections?.length ||
                                  typeof msg.scoreAfter === "number") && (
                                  <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-1.5 text-[10px] font-semibold text-slate">
                                    {msg.updatedSections &&
                                      msg.updatedSections.length > 0 && (
                                        <span className="rounded-full bg-white px-2 py-0.5 text-sky-deep">
                                          Updated: {msg.updatedSections.join(", ")}
                                        </span>
                                      )}
                                    {typeof msg.scoreAfter === "number" && (
                                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800">
                                        Score: {msg.scoreAfter}%
                                      </span>
                                    )}
                                  </div>
                                )}
                            </div>
                          </div>
                        ))}

                        {isTweaking && (
                          <div
                            role="status"
                            className="flex items-center gap-2 rounded-2xl border border-line bg-surface-raised/65 px-3.5 py-2.5 text-xs text-slate"
                          >
                            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-sky-deep border-t-transparent" />
                            <span>{tweakingStageLabel}</span>
                          </div>
                        )}
                        <div ref={chatEndRef} />
                      </div>

                      {/* Isolated Composer (typing never re-renders drawer or preview) */}
                      <TweakChatComposer
                        resetKey={sessionResetKey}
                        disabled={isTweaking || !isByokConfigured}
                        errorMessage={
                          isByokLoaded && !isByokConfigured
                            ? "Connect AI to continue AI Tweak Chat."
                            : errorMessage
                        }
                        showByokCtaInError={
                          showByokCtaInError || (isByokLoaded && !isByokConfigured)
                        }
                        onOpenLlmModal={openLlmModal}
                        onSend={(instruction) => void handleSendTweak(instruction)}
                      />
                    </div>
                  </section>

                  {/* RIGHT COLUMN: Editable CV Name, Actions, Override Picker, Paper/Structured Live Preview */}
                  <section
                    aria-label="Tailored CV editor and preview"
                    className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#F3F8FC]"
                  >
                    {/* Right Toolbar: Editable Title + View Toggle + Download PDF + Use this CV */}
                    <div className="shrink-0 space-y-3 border-b border-line bg-white px-5 py-3.5 sm:px-6">
                      <div className="flex flex-wrap items-center gap-3">
                        <CvTitleInput
                          initialValue={initialCvTitle}
                          onValueChange={handleCvTitleChange}
                        />

                        {/* Paper / Structured Toggle */}
                        <div
                          role="tablist"
                          aria-label="Resume edit mode"
                          className="inline-flex rounded-full border border-line bg-surface-raised/60 p-0.5"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={editorView === "paper"}
                            onClick={() => setEditorView("paper")}
                            className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                              editorView === "paper"
                                ? "bg-white text-sky-deep shadow-2xs"
                                : "text-slate hover:text-ink"
                            }`}
                          >
                            Paper Preview
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={editorView === "structured"}
                            onClick={() => setEditorView("structured")}
                            className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                              editorView === "structured"
                                ? "bg-white text-sky-deep shadow-2xs"
                                : "text-slate hover:text-ink"
                            }`}
                          >
                            Structured Fields
                          </button>
                        </div>

                        {/* Primary Actions */}
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={onePageTarget}
                            aria-label="Make 1 Page"
                            onClick={() => setOnePageTarget((prev) => !prev)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                              onePageTarget
                                ? "border-sky-deep/40 bg-sky-soft/50 text-sky-deep"
                                : "border-line bg-white text-slate hover:text-ink"
                            }`}
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                onePageTarget ? "bg-sky-deep" : "bg-slate/40"
                              }`}
                            />
                            Make 1 Page
                          </button>

                          <button
                            type="button"
                            onClick={handleDownloadPdf}
                            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink shadow-2xs transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/35"
                          >
                            <svg
                              viewBox="0 0 16 16"
                              fill="none"
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            >
                              <path
                                d="M8 2.5v7.5m0 0 2.75-2.75M8 10 5.25 7.25M3 12.5h10"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                            Download PDF
                          </button>

                          <button
                            type="button"
                            disabled={isApplyingCv}
                            onClick={handleUseThisCvClick}
                            className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-emerald-600/20 transition-all hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {isApplyingCv ? (
                              <>
                                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                                <span>Saving &amp; Syncing…</span>
                              </>
                            ) : (
                              <span>Use this CV for this job</span>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Inline 5-CV Override Picker (when at 5/5 slots) */}
                      {showOverridePicker && (
                        <div className="rounded-2xl border border-amber-300 bg-amber-50/75 p-4 space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <h4 className="text-xs font-bold text-amber-950">
                                5 of 5 Resume Profile slots in use — choose a slot to replace
                              </h4>
                              <p className="mt-0.5 text-[11px] text-amber-900/90">
                                Your tailored CV will replace the chosen slot, become your Active
                                Resume, sync career fields to your Candidate Profile, and open
                                the employer posting.
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {profiles.map((slot) => {
                              const isSelected = overrideTargetId === slot.id;
                              const isBase = slot.id === baseProfile.id;
                              return (
                                <label
                                  key={slot.id}
                                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border bg-white p-3 text-xs transition-all ${
                                    isSelected
                                      ? "border-sky-deep ring-2 ring-sky-soft"
                                      : "border-line hover:border-sky-deep/40"
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name="tailoring-override-slot"
                                    value={slot.id}
                                    checked={isSelected}
                                    onChange={() => setOverrideTargetId(slot.id)}
                                    className="mt-0.5 accent-sky-deep"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="truncate font-semibold text-ink">
                                        {slot.name}
                                      </span>
                                      {isBase && (
                                        <span className="rounded-full bg-sky-soft px-1.5 py-0.5 text-[10px] font-semibold text-sky-deep">
                                          Base CV
                                        </span>
                                      )}
                                      {slot.isActive && (
                                        <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                          Active
                                        </span>
                                      )}
                                    </div>
                                    <p className="mt-0.5 truncate text-[11px] text-slate">
                                      {slot.targetRole || "Resume Profile"}
                                    </p>
                                  </div>
                                </label>
                              );
                            })}
                          </div>

                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setShowOverridePicker(false)}
                              className="rounded-full border border-line bg-white px-4 py-1.5 text-xs font-semibold text-slate hover:text-ink"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isApplyingCv || !overrideTargetId}
                              onClick={() => void executeCommitUseCv(overrideTargetId)}
                              className="rounded-full bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {isApplyingCv
                                ? "Replacing & Syncing…"
                                : "Replace Selected Slot & Apply"}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Success Confirmation Banner */}
                      {applySuccessMessage && (
                        <div
                          role="status"
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800"
                        >
                          <span>✓ {applySuccessMessage}</span>
                          {job.url && (
                            <a
                              href={job.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-semibold underline hover:text-emerald-950"
                            >
                              Open original employer post ↗
                            </a>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Memoized Scrollable Live Document Area */}
                    <DocumentEditorPane
                      editorView={editorView}
                      tailoredMarkdown={tailoredMarkdown}
                      tailoredStructured={tailoredStructured}
                      candidateLanguages={candidateLanguages}
                      projectedLanguages={projectedLanguages}
                      onPaperEdit={handlePaperEdit}
                      onStructuredEdit={handleStructuredEdit}
                    />
                  </section>
                </div>
              )}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Lazily mounted, viewport-portaled Connect to your LLM modal */}
      {isByokModalOpen && (
        <LLMSettingsModal
          isOpen={true}
          onClose={() => setIsByokModalOpen(false)}
        />
      )}

      {/* $0 Use Web AI Prompt & Paste-Back Importer modal */}
      {isWebAiModalOpen && job && baseProfile && (
        <WebAiPromptModal
          isOpen={true}
          mode="tailor"
          initialDepth={tailoringDepth}
          activeResume={{
            id: baseProfile.id,
            name: baseProfile.name,
            targetRole: baseProfile.targetRole,
            content: baseMarkdown,
            structuredContent: baseStructured,
            parsedSkills: baseProfile.parsedSkills,
          }}
          job={job}
          selectedKeywords={selectedKeywords}
          presentKeywords={beforeSnapshot?.checklist.presentKeywords ?? []}
          missingKeywords={beforeSnapshot?.checklist.missingKeywords ?? []}
          selectedSections={selectedSections}
          careerMemories={liveCareerMemories}
          additionalNotes={focusNotesRef.current}
          onePageTarget={onePageTarget}
          resumeApplyBehavior="editor"
          onClose={() => setIsWebAiModalOpen(false)}
          onOpenGuidedCards={() => {
            setIsWebAiModalOpen(false);
            setIsGuidedCardsOpen(true);
          }}
          onMemoriesImported={handleInterviewMemoriesChanged}
          onTailoredResumeImported={handleWebAiTailoredResumeImported}
        />
      )}

      {/* $0 Built-In Guided Question Cards modal */}
      {isGuidedCardsOpen && (
        <GuidedQuestionCardsModal
          open={true}
          onClose={() => setIsGuidedCardsOpen(false)}
          roleOptions={extractRoleOptionsFromResume(
            baseProfile
              ? { content: baseMarkdown, structuredContent: baseStructured }
              : null
          )}
          onMemoryCreated={(saved) => handleInterviewMemoriesChanged([saved])}
        />
      )}

      {/* Job-contextual Career Interview modal */}
      {isCareerInterviewOpen && job && (
        <CareerInterviewModal
          open={true}
          onClose={() => setIsCareerInterviewOpen(false)}
          activeResume={
            baseProfile
              ? {
                  id: baseProfile.id,
                  name: baseProfile.name,
                  targetRole: baseProfile.targetRole,
                  content: baseMarkdown,
                  structuredContent: baseStructured,
                  parsedSkills: baseProfile.parsedSkills,
                }
              : null
          }
          careerMemories={liveCareerMemories}
          roleOptions={extractRoleOptionsFromResume(
            baseProfile
              ? { content: baseMarkdown, structuredContent: baseStructured }
              : null
          )}
          onMemoriesChanged={handleInterviewMemoriesChanged}
          jobContext={{
            jobPostingId: job.id,
            jobTitle: job.title,
            jobCompany: job.company,
            jobDescription: job.description,
            missingKeywords:
              selectedKeywords.length > 0
                ? selectedKeywords
                : beforeSnapshot?.checklist.missingKeywords ?? [],
            unquantifiedBullets: detectUnquantifiedBullets(baseStructured, 5),
          }}
        />
      )}
    </>
  );
}
