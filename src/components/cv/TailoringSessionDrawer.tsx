"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  mergeCareerMemories,
  type CareerMemoryRecord,
} from "@/lib/career-memory-types";
import type {
  CloudResumeProfile,
  CvDiffEntry,
  JobPosting,
  StructuredResumeContent,
} from "@/lib/types";
import type { CandidateDashboardContext } from "@/lib/dashboard-jobs";
import { findCareerMemoryCoveredKeywords } from "@/lib/tailoring-potential";
import {
  addCustomKeywordToSelection,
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
  resolveStructuredResumeContent,
  type LanguageProficiencyEntry,
} from "@/lib/structured-resume";
import { syncStructuredToPaper } from "@/lib/cv-workspace";
import {
  MAX_RESUME_PROFILES,
  ResumeProfileApiError,
  fetchResumeProfiles,
  setActiveCloudResumeProfile,
  syncCloudResumeProfileToProfile,
  updateCloudResumeProfile,
  type ResumeProfilesPayload,
} from "@/lib/resume-profiles-client";
import { useByokStatus } from "@/lib/llm/byok-client";
import { enrichKeywordsWithLlmClient } from "@/lib/llm/keyword-enrichment";
import { LlmClientError } from "@/lib/llm/client";
import {
  TAILORABLE_SECTIONS,
  TAILORING_PROGRESS_STAGES,
  TWEAK_PROGRESS_STAGES,
  commitUseTailoredCv,
  getProgressStageMessage,
  planUseTailoredCv,
  runTailoringHarnessClient,
  type TailorableSectionKey,
  type TailoringChatMessage,
  type TailoringProgressStage,
} from "@/lib/llm/tailoring-drawer-session";
import {
  buildWebAiSingleChatPrompt,
  canLaunchPromptYourAi,
  parseAndValidateWebAiImport,
  readSavedWebAiProvider,
  saveWebAiProvider,
  WEB_AI_PROVIDER_LINKS,
  WebAiImportValidationError,
  type WebAiProviderId,
} from "@/lib/web-ai-prompt";
import { launchWebAiPrompt } from "@/lib/extension-connect-handoff";
import { MatchScoreDial } from "@/components/jobs/MatchScoreDial";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";
import { KeywordChecklistGroups } from "./KeywordChecklistGroups";
import {
  PdfReviewAndApplyView,
  computeTailoredDiffEntries,
} from "./PdfReviewAndApplyView";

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

const SCORE_DEBOUNCE_MS = 220;
const REVIEW_AUTOSAVE_DEBOUNCE_MS = 600;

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
  const { isConfigured: isByokConfigured } = useByokStatus({ enabled: isOpen });

  const [stage, setStage] = useState<"configure" | "generated">("configure");
  const [tailoringDepth, setTailoringDepth] = useState<TailoringDepth | null>(null);
  const onePageTarget = true;
  const [selectedBaseProfileId, setSelectedBaseProfileId] = useState<string>("");
  const [selectedKeywords, setSelectedKeywords] = useState<string[]>([]);
  const [customKeywords, setCustomKeywords] = useState<string[]>([]);
  const [noneOfTheseApply, setNoneOfTheseApply] = useState(false);
  const [webAiProvider, setWebAiProvider] = useState<WebAiProviderId>(() =>
    readSavedWebAiProvider()
  );
  const [isLaunchingPrompt, setIsLaunchingPrompt] = useState(false);
  const [promptCopiedNotice, setPromptCopiedNotice] = useState<string | null>(null);
  const [showInlinePasteBox, setShowInlinePasteBox] = useState(false);
  const [inlinePasteRaw, setInlinePasteRaw] = useState("");
  const [inlinePasteError, setInlinePasteError] = useState<string | null>(null);
  const [isImportingPaste, setIsImportingPaste] = useState(false);
  const [inlinePasteNeedsSlotPicker, setInlinePasteNeedsSlotPicker] = useState(false);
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
  const cvTitleRef = useRef("");
  const [initialCvTitle, setInitialCvTitle] = useState("");
  const [sessionResetKey, setSessionResetKey] = useState("init");

  // Stage 2 document & chat state
  const [tailoredStructured, setTailoredStructured] =
    useState<StructuredResumeContent | null>(null);
  const [tailoredMarkdown, setTailoredMarkdown] = useState("");
  const [savedProfileId, setSavedProfileId] = useState<string | null>(null);
  const [savedProfileIsPrimary, setSavedProfileIsPrimary] = useState(false);
  const [diffEntries, setDiffEntries] = useState<CvDiffEntry[]>([]);
  const [scoreDocInput, setScoreDocInput] = useState<{
    structured: StructuredResumeContent;
    markdown: string;
  } | null>(null);
  const [beforeScoreFixed, setBeforeScoreFixed] = useState<number>(0);
  const [beforeMissingFixed, setBeforeMissingFixed] = useState<string[]>([]);
  const [chatMessages, setChatMessages] = useState<TailoringChatMessage[]>([]);

  // Async & modal state
  const [isGenerating, setIsGenerating] = useState(false);
  const [isTweaking, setIsTweaking] = useState(false);
  const [isApplyingCv, setIsApplyingCv] = useState(false);
  const [isMakingPrimary, setIsMakingPrimary] = useState(false);
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);
  const [isAutoSavingEdit, setIsAutoSavingEdit] = useState(false);
  const [enrichedKeywords, setEnrichedKeywords] = useState<string[]>([]);
  const [isEnrichingKeywords, setIsEnrichingKeywords] = useState(false);
  const [enrichNotice, setEnrichNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showByokCtaInError, setShowByokCtaInError] = useState(false);
  const [isByokModalOpen, setIsByokModalOpen] = useState(false);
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

  const scoreDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editAutosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const generatingStageLabel = useStagedProgress(
    isGenerating,
    TAILORING_PROGRESS_STAGES
  );
  const tweakingStageLabel = useStagedProgress(isTweaking, TWEAK_PROGRESS_STAGES);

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

  // Cleanup any pending debounce timers on unmount
  useEffect(() => {
    return () => {
      if (scoreDebounceRef.current) {
        clearTimeout(scoreDebounceRef.current);
      }
      if (editAutosaveTimerRef.current) {
        clearTimeout(editAutosaveTimerRef.current);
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
    if (editAutosaveTimerRef.current) {
      clearTimeout(editAutosaveTimerRef.current);
      editAutosaveTimerRef.current = null;
    }
    cvTitleRef.current = "";
    setInitialCvTitle("");
    setSessionResetKey(`${job.id}_${Date.now()}`);
    setStage("configure");
    setTailoringDepth(null);
    setSelectedBaseProfileId(defaultProfileId);
    setSelectedKeywords([]);
    setCustomKeywords([]);
    setNoneOfTheseApply(false);
    setPromptCopiedNotice(null);
    setShowInlinePasteBox(false);
    setInlinePasteRaw("");
    setInlinePasteError(null);
    setInlinePasteNeedsSlotPicker(false);
    setSelectedSections([...TAILORABLE_SECTIONS]);
    setTailoredStructured(null);
    setTailoredMarkdown("");
    setSavedProfileId(null);
    setSavedProfileIsPrimary(false);
    setDiffEntries([]);
    setScoreDocInput(null);
    setHarnessUsage(null);
    setVerificationWarnings([]);
    setLockedFieldWarnings([]);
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
    setCustomKeywords([]);
    setNoneOfTheseApply(false);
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
      if (e.key === "Escape" && !isByokModalOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isByokModalOpen, onClose]);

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
    setNoneOfTheseApply(false);
    setSelectedKeywords((prev) =>
      prev.includes(keyword)
        ? prev.filter((k) => k !== keyword)
        : [...prev, keyword]
    );
  };

  const handleAddCustomKeyword = (rawKeyword: string) => {
    if (!beforeSnapshot) return;
    const result = addCustomKeywordToSelection({
      rawKeyword,
      customKeywords,
      existingMissingKeywords: beforeSnapshot.checklist.missingKeywords,
      existingPresentKeywords: beforeSnapshot.checklist.presentKeywords,
      selectedKeywords,
    });
    if (!result) return;
    setNoneOfTheseApply(false);
    setCustomKeywords(result.customKeywords);
    setSelectedKeywords(result.selectedKeywords);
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

  const allMissingSelectableKeywords = useMemo(() => {
    const baseMissing = beforeSnapshot?.checklist.missingKeywords ?? [];
    if (customKeywords.length === 0) return baseMissing;
    const seen = new Set(baseMissing.map((kw) => kw.toLowerCase()));
    return [
      ...baseMissing,
      ...customKeywords.filter((kw) => !seen.has(kw.toLowerCase())),
    ];
  }, [beforeSnapshot, customKeywords]);

  const missingKeywordsCount = allMissingSelectableKeywords.length;

  const isPromptYourAiReady = canLaunchPromptYourAi({
    depth: tailoringDepth,
    missingKeywordsCount,
    selectedKeywordsCount: selectedKeywords.length,
    noneOfTheseApply,
  });

  const handleWebAiProviderChange = (nextProvider: WebAiProviderId) => {
    setWebAiProvider(nextProvider);
    saveWebAiProvider(undefined, nextProvider);
  };

  const handlePromptYourAi = async () => {
    if (
      !job ||
      !baseProfile ||
      !baseStructured ||
      !beforeSnapshot ||
      !tailoringDepth ||
      !isPromptYourAiReady ||
      isLaunchingPrompt
    ) {
      return;
    }

    setIsLaunchingPrompt(true);
    setErrorMessage(null);
    setInlinePasteError(null);

    try {
      const built = buildWebAiSingleChatPrompt({
        mode: "tailor",
        depth: tailoringDepth,
        activeResume: {
          name: baseProfile.name,
          targetRole: baseProfile.targetRole,
          content: baseMarkdown,
          structuredContent: baseStructured,
          parsedSkills: baseProfile.parsedSkills,
        },
        job,
        selectedKeywords,
        presentKeywords: beforeSnapshot.checklist.presentKeywords,
        missingKeywords: beforeSnapshot.checklist.missingKeywords,
        selectedSections: [...TAILORABLE_SECTIONS],
        careerMemories: liveCareerMemories,
        onePageTarget: true,
      });

      const launchResult = await launchWebAiPrompt({
        targetWindow: window,
        providerId: webAiProvider,
        prompt: built.prompt,
        depth: tailoringDepth,
        baseProfileId: baseProfile.id,
        selectedKeywords,
        job: {
          id: job.id,
          title: job.title,
          company: job.company,
          ...(job.url ? { url: job.url } : {}),
        },
      });

      setPromptCopiedNotice("Prompt copied to clipboard");
      if (launchResult.showInlinePasteFallback) {
        setShowInlinePasteBox(true);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Could not launch Web AI prompt."
      );
    } finally {
      setIsLaunchingPrompt(false);
    }
  };

  const handleInlinePasteImport = async (explicitOverrideProfileId?: string) => {
    if (!job || !baseProfile || !baseStructured || !beforeDiagnostics) return;

    setInlinePasteError(null);
    setErrorMessage(null);

    let validated;
    try {
      validated = parseAndValidateWebAiImport(inlinePasteRaw, {
        baseStructured,
        selectedSections: [...TAILORABLE_SECTIONS],
        selectedKeywords,
        job,
        verifiedMemories: liveCareerMemories,
        onePageTarget: true,
      });
    } catch (err) {
      setInlinePasteError(
        err instanceof WebAiImportValidationError || err instanceof Error
          ? err.message
          : "Could not validate the pasted Web AI JSON."
      );
      return;
    }

    const plan = planUseTailoredCv({ profiles, baseProfile, job });
    const hasResume = Boolean(validated.tailoredResume);

    if (hasResume && plan.needsOverridePicker && !explicitOverrideProfileId) {
      setOverrideTargetId(plan.defaultOverrideProfileId ?? baseProfile.id);
      setInlinePasteNeedsSlotPicker(true);
      return;
    }

    setIsImportingPaste(true);
    try {
      const applyResume = hasResume
        ? explicitOverrideProfileId
          ? {
              mode: "override" as const,
              profileId: explicitOverrideProfileId,
              name: plan.defaultCvTitle,
              targetRole: job.title || baseProfile.targetRole || "",
              setActive: true,
              syncToProfile: true,
            }
          : {
              mode: "create" as const,
              name: plan.defaultCvTitle,
              targetRole: job.title || baseProfile.targetRole || "",
              setActive: true,
              syncToProfile: true,
            }
        : { mode: "none" as const };

      const res = await fetch("/api/web-ai/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawOutput: inlinePasteRaw,
          baseProfileId: baseProfile.id,
          baseStructured,
          selectedSections: [...TAILORABLE_SECTIONS],
          selectedKeywords,
          job,
          onePageTarget: true,
          saveMemories: true,
          memoryStatus: "verified",
          applyResume,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === "RESUME_PROFILE_LIMIT_REACHED") {
        const refreshed = await fetchResumeProfiles().catch(() => null);
        if (refreshed) {
          onProfilesUpdated?.(refreshed);
        }
        setOverrideTargetId(baseProfile.id);
        setInlinePasteNeedsSlotPicker(true);
        setInlinePasteError(
          `All ${MAX_RESUME_PROFILES}/${MAX_RESUME_PROFILES} Resume Profile slots are full. Choose a slot to replace below.`
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "Failed to save Web AI output."
        );
      }

      const savedMemories = (data.savedMemories ?? []) as CareerMemoryRecord[];
      if (savedMemories.length > 0) {
        handleInterviewMemoriesChanged(savedMemories);
      }

      const savedProfile = (data.savedProfile ?? null) as CloudResumeProfile | null;
      const updatedProfiles = data.profiles as CloudResumeProfile[] | undefined;
      const activeProfileId = data.activeProfileId as string | null | undefined;

      if (updatedProfiles && updatedProfiles.length > 0) {
        onProfilesUpdated?.({
          profiles: updatedProfiles,
          activeProfileId: activeProfileId ?? null,
          maxProfiles: MAX_RESUME_PROFILES,
        });
      }

      const importedStructured =
        (data.tailoredResume as StructuredResumeContent | null) ??
        validated.tailoredResume;
      const importedMarkdown =
        (typeof data.tailoredMarkdown === "string" && data.tailoredMarkdown) ||
        validated.tailoredMarkdown ||
        (importedStructured ? syncStructuredToPaper(importedStructured) : "");

      setInlinePasteRaw("");
      setInlinePasteNeedsSlotPicker(false);
      setShowInlinePasteBox(false);

      if (importedStructured) {
        setBeforeScoreFixed(beforeDiagnostics.matchScore);
        setBeforeKeywordCoverageFixed(beforeDiagnostics.keywordCoveragePct);
        setBeforeWritingScoreFixed(beforeDiagnostics.writingReport.score);
        setBeforeMissingFixed(beforeDiagnostics.checklist.missingKeywords);
        setHarnessUsage(null);
        setVerificationWarnings([]);
        setLockedFieldWarnings(
          Array.isArray(data.lockedFieldViolations)
            ? (data.lockedFieldViolations as string[])
            : validated.lockedFieldViolations
        );
        cvTitleRef.current = savedProfile?.name || plan.defaultCvTitle;
        setInitialCvTitle(savedProfile?.name || plan.defaultCvTitle);
        setSavedProfileId(savedProfile?.id ?? null);
        setSavedProfileIsPrimary(
          Boolean(
            savedProfile &&
              (savedProfile.isActive || savedProfile.id === activeProfileId)
          )
        );
        setDiffEntries(
          computeTailoredDiffEntries(baseStructured, importedStructured)
        );
        setOverrideTargetId(plan.defaultOverrideProfileId ?? baseProfile.id);
        setTailoredStructured(importedStructured);
        setTailoredMarkdown(importedMarkdown);
        flushImmediateScoreUpdate(importedStructured, importedMarkdown);
        setChatMessages([
          {
            id: makeMessageId("assistant"),
            role: "assistant",
            content:
              (typeof data.assistantReply === "string" && data.assistantReply) ||
              validated.assistantReply ||
              "Saved your tailored Resume Profile with locked contact details and read-only qualifications re-attached.",
            createdAt: new Date().toISOString(),
          },
        ]);
        if (savedProfile) {
          setApplySuccessMessage(
            `Saved "${savedProfile.name}" and synced career fields to your Candidate Profile.`
          );
        }
        setStage("generated");
      } else if (savedMemories.length > 0) {
        setPromptCopiedNotice(
          `Saved ${savedMemories.length} verified Career ${
            savedMemories.length === 1 ? "Memory card" : "Memory cards"
          }.`
        );
      }
    } catch (err) {
      setInlinePasteError(
        err instanceof Error
          ? err.message
          : "Could not import and save Web AI JSON."
      );
    } finally {
      setIsImportingPaste(false);
    }
  };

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

    setIsGenerating(true);
    setErrorMessage(null);
    setShowByokCtaInError(false);
    setApplySuccessMessage(null);
    setShowOverridePicker(false);

    try {
      const result = await runTailoringHarnessClient({
        mode: tailoringDepth ?? "quick",
        baseProfile,
        baseStructured,
        job,
        selectedKeywords,
        selectedSections: [...TAILORABLE_SECTIONS],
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
      setSavedProfileId(null);
      setSavedProfileIsPrimary(false);
      setDiffEntries(
        computeTailoredDiffEntries(baseStructured, result.structuredContent)
      );
      setOverrideTargetId(plan.defaultOverrideProfileId ?? baseProfile.id);
      setTailoredStructured(result.structuredContent);
      setTailoredMarkdown(result.content);
      flushImmediateScoreUpdate(result.structuredContent, result.content);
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

  // Live inline PDF & structured form edits with debounced Match Score + DB autosave
  const handleStructuredEdit = useCallback(
    (nextStructured: StructuredResumeContent) => {
      const nextMarkdown = syncStructuredToPaper(nextStructured);
      setTailoredStructured(nextStructured);
      setTailoredMarkdown(nextMarkdown);
      scheduleDebouncedScoreUpdate(nextStructured, nextMarkdown);
      setApplySuccessMessage(null);

      if (savedProfileId) {
        if (editAutosaveTimerRef.current) {
          clearTimeout(editAutosaveTimerRef.current);
        }
        setIsAutoSavingEdit(true);
        const targetId = savedProfileId;
        editAutosaveTimerRef.current = setTimeout(() => {
          editAutosaveTimerRef.current = null;
          void updateCloudResumeProfile(targetId, {
            name: cvTitleRef.current.trim() || undefined,
            content: nextMarkdown,
            structuredContent: nextStructured,
            parsedSkills: [...nextStructured.skills],
          })
            .then((res) => {
              onProfilesUpdated?.({
                profiles: res.profiles,
                activeProfileId: res.activeProfileId,
                maxProfiles: res.maxProfiles,
              });
            })
            .catch(() => {
              // Keep local draft intact; candidate can retry via Update to Profile
            })
            .finally(() => {
              setIsAutoSavingEdit(false);
            });
        }, REVIEW_AUTOSAVE_DEBOUNCE_MS);
      }
    },
    [savedProfileId, scheduleDebouncedScoreUpdate, onProfilesUpdated]
  );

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

      setSavedProfileId(response.profile.id);
      setSavedProfileIsPrimary(
        response.activeProfileId === response.profile.id ||
          Boolean(response.profile.isActive)
      );
      setShowOverridePicker(false);
      setApplySuccessMessage(
        `Saved "${response.profile.name}" as your Active Resume and synced career fields to your Candidate Profile.`
      );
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

  const handleMakePrimaryClick = async () => {
    if (!job || !baseProfile || !tailoredStructured) return;
    setErrorMessage(null);

    if (!savedProfileId) {
      const plan = planUseTailoredCv({ profiles, baseProfile, job });
      if (plan.needsOverridePicker) {
        setOverrideTargetId(plan.defaultOverrideProfileId ?? baseProfile.id);
        setShowOverridePicker(true);
        return;
      }
      await executeCommitUseCv();
      return;
    }

    setIsMakingPrimary(true);
    try {
      const res = await setActiveCloudResumeProfile(savedProfileId);
      onProfilesUpdated?.({
        profiles: res.profiles,
        activeProfileId: res.activeProfileId,
        maxProfiles: res.maxProfiles,
      });
      setSavedProfileIsPrimary(true);
      setApplySuccessMessage(
        `"${res.profile.name}" is now your Primary (Active Resume).`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to set Primary Resume Profile."
      );
    } finally {
      setIsMakingPrimary(false);
    }
  };

  const handleUpdateToProfileClick = async () => {
    if (!job || !baseProfile || !tailoredStructured) return;
    setErrorMessage(null);

    if (!savedProfileId) {
      const plan = planUseTailoredCv({ profiles, baseProfile, job });
      if (plan.needsOverridePicker) {
        setOverrideTargetId(plan.defaultOverrideProfileId ?? baseProfile.id);
        setShowOverridePicker(true);
        return;
      }
      await executeCommitUseCv();
      return;
    }

    setIsUpdatingProfile(true);
    try {
      if (editAutosaveTimerRef.current) {
        clearTimeout(editAutosaveTimerRef.current);
        editAutosaveTimerRef.current = null;
      }
      const updated = await updateCloudResumeProfile(savedProfileId, {
        name: cvTitleRef.current.trim() || undefined,
        content: tailoredMarkdown,
        structuredContent: tailoredStructured,
        parsedSkills: [...tailoredStructured.skills],
      });
      onProfilesUpdated?.({
        profiles: updated.profiles,
        activeProfileId: updated.activeProfileId,
        maxProfiles: updated.maxProfiles,
      });
      await syncCloudResumeProfileToProfile(savedProfileId);
      setApplySuccessMessage(
        `Updated career fields from "${updated.profile.name}" to your Candidate Profile.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Failed to sync Resume Profile to Candidate Profile."
      );
    } finally {
      setIsUpdatingProfile(false);
    }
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
                          : "Step 2 of 2 · PDF Review & Apply"}
                      </span>
                    </div>
                    <h2 className="mt-0.5 truncate font-display text-base font-bold text-ink sm:text-lg">
                      {job.title}
                      <span className="font-normal text-slate"> · {job.company}</span>
                    </h2>
                  </div>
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
                            Missing Keywords to Add ({allMissingSelectableKeywords.length}) —{" "}
                            <span className="text-sky-deep">{selectedKeywords.length} ticked</span>
                          </p>
                          <div className="flex flex-wrap items-center gap-3">
                            {allMissingSelectableKeywords.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setNoneOfTheseApply(false);
                                  setSelectedKeywords((prev) =>
                                    toggleAllMissingKeywords(
                                      allMissingSelectableKeywords,
                                      prev
                                    )
                                  );
                                }}
                                className="text-[11px] font-semibold text-sky-deep hover:underline"
                              >
                                {areAllMissingKeywordsSelected(
                                  allMissingSelectableKeywords,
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
                                  setNoneOfTheseApply(false);
                                  const memoryBacked =
                                    allMissingSelectableKeywords.filter((kw) =>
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
                        <div className="mt-2 space-y-2.5">
                          {allMissingSelectableKeywords.length === 0 && (
                            <p className="text-xs text-emerald-700">
                              Your selected Resume Profile already covers every extracted keyword
                              from this Job Posting.
                            </p>
                          )}
                          <KeywordChecklistGroups
                            requiredMissingKeywords={
                              beforeSnapshot.checklist.requiredMissingKeywords ??
                              beforeSnapshot.checklist.missingKeywords
                            }
                            preferredMissingKeywords={
                              beforeSnapshot.checklist.preferredMissingKeywords ?? []
                            }
                            customKeywords={customKeywords}
                            selectedKeywords={selectedKeywords}
                            careerMemoryCoveredSet={careerMemoryCoveredSet}
                            onToggleKeyword={toggleKeyword}
                            onAddCustomKeyword={handleAddCustomKeyword}
                          />
                          {allMissingSelectableKeywords.length > 0 && (
                            <label className="inline-flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-slate hover:text-ink">
                              <input
                                type="checkbox"
                                checked={noneOfTheseApply}
                                onChange={(e) => {
                                  const next = e.target.checked;
                                  setNoneOfTheseApply(next);
                                  if (next) {
                                    setSelectedKeywords([]);
                                  }
                                }}
                                className="h-3.5 w-3.5 rounded border-line accent-sky-deep"
                              />
                              <span>None of these apply</span>
                            </label>
                          )}
                        </div>
                      </div>
                    </section>

                    {/* Tailoring Depth Selector: starts unselected (Quick Rewrite vs Deep Tailor) */}
                    <section className="space-y-2.5 rounded-2xl border border-line bg-white p-5 shadow-xs">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                          Tailoring Depth
                        </h3>
                        <span className="text-[11px] text-slate">
                          Locked fields &amp; fact gate always on
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          aria-pressed={tailoringDepth === "quick"}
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
                              Single reply · Fast
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-slate">
                            Direct one-shot rewrite grounded in your Resume Profile, verified
                            Career Memory, and ticked keywords.
                          </p>
                        </button>

                        <button
                          type="button"
                          aria-pressed={tailoringDepth === "deep"}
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
                              Recruiter grill
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-slate">
                            Interactive senior-recruiter interview probing weak bullets and
                            gaps one question at a time before generating.
                          </p>
                        </button>
                      </div>
                    </section>

                    {/* Two-Button Tailoring Actions: Prompt Your AI + Provider Dropdown vs Connect API Key */}
                    <section
                      aria-label="Choose tailoring path"
                      className="space-y-3 rounded-2xl border border-sky-deep/25 bg-white p-5 shadow-xs"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/45 p-4">
                          <div>
                            <p className="text-sm font-bold text-ink">
                              Prompt Your AI
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-slate">
                              Copy a clean, PII-free tailoring prompt and launch your chosen
                              Web AI chat directly.
                            </p>
                          </div>

                          <div className="space-y-2">
                            <button
                              type="button"
                              disabled={!isPromptYourAiReady || isLaunchingPrompt}
                              onClick={() => void handlePromptYourAi()}
                              className="w-full rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {isLaunchingPrompt ? "Launching…" : "Prompt Your AI"}
                            </button>

                            <div>
                              <label
                                htmlFor="tailoring-web-ai-provider"
                                className="sr-only"
                              >
                                Web AI Provider
                              </label>
                              <select
                                id="tailoring-web-ai-provider"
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

                            {!isPromptYourAiReady && (
                              <p className="text-[11px] leading-snug text-slate">
                                Choose a tailoring depth and tick applicable keywords
                                {missingKeywordsCount > 0
                                  ? ' (or check "None of these apply")'
                                  : ""}{" "}
                                to enable.
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-sky-deep/25 bg-sky-soft/35 p-4">
                          <div>
                            <p className="text-sm font-bold text-ink">
                              Connect API Key
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-slate">
                              {isByokConfigured
                                ? "Your encrypted AI Connection is active for the in-app Tailoring Harness and AI Tweak Chat."
                                : "Paste a Google Gemini, Anthropic, or OpenAI API key to run the in-app Tailoring Harness."}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={openLlmModal}
                            className="w-full rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky"
                          >
                            {isByokConfigured ? "Manage API Key" : "Connect API Key"}
                          </button>
                        </div>
                      </div>

                      {promptCopiedNotice && (
                        <div
                          role="status"
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800"
                        >
                          <span>✓ {promptCopiedNotice}</span>
                          {!showInlinePasteBox && (
                            <button
                              type="button"
                              onClick={() => setShowInlinePasteBox(true)}
                              className="text-[11px] font-semibold underline hover:text-emerald-950"
                            >
                              Paste JSON manually
                            </button>
                          )}
                        </div>
                      )}

                      {/* Direct Inline JSON Paste Fallback Box (shown when Browser Extension is absent) */}
                      {showInlinePasteBox && (
                        <div className="space-y-3 rounded-2xl border border-line bg-[#F8FBFE] p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <label
                                htmlFor="tailoring-inline-paste-json"
                                className="block text-xs font-bold uppercase tracking-wider text-ink"
                              >
                                Paste Web AI JSON Output
                              </label>
                              <p className="mt-0.5 text-[11px] text-slate">
                                Paste the closing JSON block from your Web AI reply. Personal
                                contact info, education, certifications, and languages are
                                re-attached locally.
                              </p>
                            </div>
                          </div>

                          <textarea
                            id="tailoring-inline-paste-json"
                            rows={5}
                            value={inlinePasteRaw}
                            onChange={(e) => {
                              setInlinePasteRaw(e.target.value);
                              setInlinePasteError(null);
                            }}
                            placeholder='Paste ```json { "newCareerMemories": [...], "tailoredResume": {...} } ``` here…'
                            className="w-full rounded-xl border border-line bg-white p-3 font-mono text-xs text-ink placeholder:text-slate/70 focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
                          />

                          {inlinePasteNeedsSlotPicker && (
                            <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/80 p-3">
                              <p className="text-xs font-bold text-amber-950">
                                All {MAX_RESUME_PROFILES}/{MAX_RESUME_PROFILES} Resume Profile
                                slots are full — choose a slot to replace:
                              </p>
                              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                {profiles.map((slot) => (
                                  <label
                                    key={slot.id}
                                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-white px-2.5 py-2 text-xs"
                                  >
                                    <input
                                      type="radio"
                                      name="inline-paste-override-slot"
                                      value={slot.id}
                                      checked={overrideTargetId === slot.id}
                                      onChange={() => setOverrideTargetId(slot.id)}
                                      className="accent-sky-deep"
                                    />
                                    <span className="truncate font-semibold text-ink">
                                      {slot.name}
                                    </span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          )}

                          {inlinePasteError && (
                            <div
                              role="alert"
                              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
                            >
                              {inlinePasteError}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {inlinePasteNeedsSlotPicker ? (
                              <button
                                type="button"
                                disabled={
                                  isImportingPaste ||
                                  !inlinePasteRaw.trim() ||
                                  !overrideTargetId
                                }
                                onClick={() =>
                                  void handleInlinePasteImport(overrideTargetId)
                                }
                                className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {isImportingPaste
                                  ? "Saving…"
                                  : "Replace Selected Slot & Save"}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isImportingPaste || !inlinePasteRaw.trim()}
                                onClick={() => void handleInlinePasteImport()}
                                className="rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {isImportingPaste
                                  ? "Importing & Saving…"
                                  : "Save Tailored CV & Memories"}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </section>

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
                            Connect API Key
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Sticky Stage 1 Footer — ONLY renders when an AI Connection API key is configured */}
                  {isByokConfigured && (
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
                            into your tailored Resume Profile
                          </>
                        ) : (
                          <>Optimizing your Resume Profile with existing skills only</>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={isGenerating}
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
                  )}
                </div>
              ) : tailoredStructured ? (
                /* =========================================================
                   STAGE 2: EDITABLE PDF REVIEW & APPLY VIEW
                   ========================================================= */
                <PdfReviewAndApplyView
                  profile={{
                    id: savedProfileId ?? baseProfile.id,
                    name: initialCvTitle || baseProfile.name,
                    targetRole: job.title || baseProfile.targetRole,
                    content: tailoredMarkdown,
                    structuredContent: tailoredStructured,
                    parsedSkills: tailoredStructured.skills,
                    updatedAt: new Date().toISOString(),
                    styleProfile: baseProfile.styleProfile ?? null,
                  }}
                  job={job}
                  tailoredStructured={tailoredStructured}
                  tailoredMarkdown={tailoredMarkdown}
                  diffEntries={diffEntries}
                  styleProfile={baseProfile.styleProfile ?? null}
                  candidateLanguages={candidateLanguages}
                  isPrimary={savedProfileIsPrimary}
                  isSaving={isAutoSavingEdit}
                  isMakingPrimary={isMakingPrimary || isApplyingCv}
                  isUpdatingProfile={isUpdatingProfile || isApplyingCv}
                  statusMessage={applySuccessMessage}
                  errorMessage={errorMessage}
                  scoreSummary={{
                    beforeScore: beforeScoreFixed,
                    afterScore: afterSnapshot?.score ?? beforeScoreFixed,
                    scoreDelta,
                    beforeKeywordCoveragePct: beforeKeywordCoverageFixed,
                    afterKeywordCoveragePct: afterDiagnostics?.keywordCoveragePct,
                    beforeWritingScore: beforeWritingScoreFixed,
                    afterWritingScore: afterDiagnostics?.writingReport.score ?? null,
                    newlyCoveredKeywords,
                    remainingMissingKeywords:
                      afterSnapshot?.checklist.missingKeywords,
                    harnessUsage,
                    verificationWarnings,
                    lockedFieldWarnings,
                  }}
                  isAiConnected={isByokConfigured}
                  chatMessages={chatMessages}
                  selectedSections={selectedSections}
                  isTweaking={isTweaking}
                  tweakingStageLabel={tweakingStageLabel}
                  sessionResetKey={sessionResetKey}
                  onePageTarget={onePageTarget}
                  onCvTitleChange={handleCvTitleChange}
                  onStructuredChange={handleStructuredEdit}
                  onMakePrimary={() => void handleMakePrimaryClick()}
                  onUpdateToProfile={() => void handleUpdateToProfileClick()}
                  onToggleSection={toggleSection}
                  onSendTweak={(instruction) => void handleSendTweak(instruction)}
                  slotPickerSlot={
                    showOverridePicker ? (
                      <div className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50/75 p-4">
                        <div>
                          <h4 className="text-xs font-bold text-amber-950">
                            5 of 5 Resume Profile slots in use — choose a slot to replace
                          </h4>
                          <p className="mt-0.5 text-[11px] text-amber-900/90">
                            Your tailored CV will replace the chosen slot and sync career
                            fields to your Candidate Profile.
                          </p>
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
                              : "Replace Selected Slot & Save"}
                          </button>
                        </div>
                      </div>
                    ) : null
                  }
                />
              ) : null}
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
    </>
  );
}
