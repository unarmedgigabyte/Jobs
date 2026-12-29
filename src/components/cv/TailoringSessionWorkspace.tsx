"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CloudResumeProfile,
  CvDiffEntry,
  JobPosting,
  ResumeProfile,
  StructuredResumeContent,
} from "@/lib/types";
import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import { evaluateUnifiedJobMatch } from "@/lib/scoring";
import {
  addCustomKeywordToSelection,
  areAllMissingKeywordsSelected,
  toggleAllMissingKeywords,
} from "@/lib/llm/tailoring-engine";
import {
  MAX_RESUME_PROFILES,
  ResumeProfileApiError,
  fetchResumeProfiles,
  setActiveCloudResumeProfile,
  syncCloudResumeProfileToProfile,
  updateCloudResumeProfile,
} from "@/lib/resume-profiles-client";
import { useByokStatus } from "@/lib/llm/byok-client";
import {
  TAILORABLE_SECTIONS,
  TAILORING_PROGRESS_STAGES,
  TWEAK_PROGRESS_STAGES,
  commitUseTailoredCv,
  formatLlmConnectionBadge,
  getProgressStageMessage,
  planUseTailoredCv,
  runTailoringHarnessClient,
  type TailorableSectionKey,
  type TailoringChatMessage,
} from "@/lib/llm/tailoring-drawer-session";
import {
  buildWebAiSingleChatPrompt,
  parseAndValidateWebAiImport,
  readSavedWebAiProvider,
  saveWebAiProvider,
  WebAiImportValidationError,
  type WebAiProviderId,
} from "@/lib/web-ai-prompt";
import { launchWebAiPrompt } from "@/lib/extension-connect-handoff";
import {
  resolveStructuredResumeContent,
  type LanguageProficiencyEntry,
} from "@/lib/structured-resume";
import { buildCvPdfExport, syncStructuredToPaper } from "@/lib/cv-workspace";
import { computeTailoredDiffEntries } from "@/lib/tailored-cv-diff";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";
import { KeywordChecklistGroups } from "./KeywordChecklistGroups";
import { PdfReviewAndApplyView } from "./PdfReviewAndApplyView";
import type { PdfExportDownloadOptions } from "./PdfExportBar";

export interface TailoringSessionWorkspaceProps {
  job: Partial<JobPosting>;
  profiles?: CloudResumeProfile[];
  activeProfile?: ResumeProfile | null;
  careerMemories?: CareerMemoryRecord[];
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  initialProfileId?: string;
  initialDiffEntries?: CvDiffEntry[];
  onProfileSaved?: (updatedProfile: CloudResumeProfile) => void;
  onClose?: () => void;
  showCloseButton?: boolean;
}

function makeMessageId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function TailoringSessionWorkspace({
  job,
  profiles: propProfiles,
  activeProfile: propActiveProfile,
  careerMemories = [],
  candidateLanguages,
  initialProfileId,
  initialDiffEntries = [],
  onProfileSaved,
  onClose,
  showCloseButton = false,
}: TailoringSessionWorkspaceProps) {
  const [profiles, setProfiles] = useState<CloudResumeProfile[]>(propProfiles ?? []);
  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    initialProfileId ?? propActiveProfile?.id ?? propProfiles?.[0]?.id ?? ""
  );
  const [stage, setStage] = useState<"setup" | "review">(
    initialDiffEntries.length > 0 ? "review" : "setup"
  );
  const [selectedKeywords, setSelectedKeywords] = useState<string[]>([]);
  const [customKeywords, setCustomKeywords] = useState<string[]>([]);
  const [focusNotes, setFocusNotes] = useState("");
  const [onePageTarget, setOnePageTarget] = useState(true);

  // Web AI prompt + direct inline JSON paste state
  const [webAiProvider, setWebAiProvider] = useState<WebAiProviderId>("gemini");
  const [promptCopiedNotice, setPromptCopiedNotice] = useState<string | null>(null);
  const [showInlinePasteBox, setShowInlinePasteBox] = useState(false);
  const [inlinePasteRaw, setInlinePasteRaw] = useState("");
  const [inlinePasteError, setInlinePasteError] = useState<string | null>(null);
  const [isImportingPaste, setIsImportingPaste] = useState(false);
  const [inlinePasteNeedsSlotPicker, setInlinePasteNeedsSlotPicker] = useState(false);

  // Stage 2 PDF Review & Apply state
  const [tailoredStructured, setTailoredStructured] =
    useState<StructuredResumeContent | null>(null);
  const [tailoredMarkdown, setTailoredMarkdown] = useState("");
  const [diffEntries, setDiffEntries] = useState<CvDiffEntry[]>(initialDiffEntries);
  const [savedProfileId, setSavedProfileId] = useState<string | null>(null);
  const [savedProfileIsPrimary, setSavedProfileIsPrimary] = useState(false);
  const [cvTitle, setCvTitle] = useState("");
  const cvTitleRef = useRef("");
  const [selectedSections, setSelectedSections] = useState<TailorableSectionKey[]>([
    ...TAILORABLE_SECTIONS,
  ]);
  const [chatMessages, setChatMessages] = useState<TailoringChatMessage[]>([]);
  const [showOverridePicker, setShowOverridePicker] = useState(false);
  const [overrideTargetId, setOverrideTargetId] = useState("");

  // Async & status flags
  const [isTailoring, setIsTailoring] = useState(false);
  const [isTweaking, setIsTweaking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isMakingPrimary, setIsMakingPrimary] = useState(false);
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const editAutosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { status: byokStatus, isConfigured: isByokConfigured } = useByokStatus();
  const llmBadge = useMemo(
    () => formatLlmConnectionBadge(byokStatus),
    [byokStatus]
  );
  const [progressStep, setProgressStep] = useState(0);
  const [tweakProgressStep, setTweakProgressStep] = useState(0);

  useEffect(() => {
    setWebAiProvider(readSavedWebAiProvider());
  }, []);

  useEffect(() => {
    if (!isTailoring) {
      setProgressStep(0);
      return;
    }
    setProgressStep(0);
    const timers = TAILORING_PROGRESS_STAGES.slice(1).map((s, idx) =>
      setTimeout(() => setProgressStep(idx + 1), s.delayMs)
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [isTailoring]);

  useEffect(() => {
    if (!isTweaking) {
      setTweakProgressStep(0);
      return;
    }
    setTweakProgressStep(0);
    const timers = TWEAK_PROGRESS_STAGES.slice(1).map((s, idx) =>
      setTimeout(() => setTweakProgressStep(idx + 1), s.delayMs)
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [isTweaking]);

  useEffect(() => {
    return () => {
      if (editAutosaveTimerRef.current) {
        clearTimeout(editAutosaveTimerRef.current);
      }
    };
  }, []);

  // Keep profiles synchronized with props or fetch from Supabase API
  useEffect(() => {
    if (propProfiles) {
      setProfiles(propProfiles);
      setSelectedProfileId((prev) => {
        if (prev && propProfiles.some((p) => p.id === prev)) return prev;
        return (
          initialProfileId ??
          propActiveProfile?.id ??
          propProfiles.find((p) => p.isActive)?.id ??
          propProfiles[0]?.id ??
          ""
        );
      });
      return;
    }

    let cancelled = false;
    fetchResumeProfiles()
      .then((payload) => {
        if (cancelled) return;
        setProfiles(payload.profiles);
        setSelectedProfileId((prev) => {
          if (prev && payload.profiles.some((p) => p.id === prev)) return prev;
          return (
            initialProfileId ??
            propActiveProfile?.id ??
            payload.activeProfileId ??
            payload.profiles[0]?.id ??
            ""
          );
        });
      })
      .catch(() => {
        // Handled cleanly if unauthenticated or unavailable
      });

    return () => {
      cancelled = true;
    };
  }, [propProfiles, propActiveProfile?.id, initialProfileId]);

  const currentProfile: ResumeProfile | null = useMemo(() => {
    if (profiles.length > 0) {
      return (
        profiles.find((p) => p.id === selectedProfileId) ??
        (propActiveProfile
          ? profiles.find((p) => p.id === propActiveProfile.id)
          : undefined) ??
        profiles[0]
      );
    }
    return propActiveProfile ?? null;
  }, [profiles, selectedProfileId, propActiveProfile]);

  const baseStructured = useMemo(() => {
    if (!currentProfile) return null;
    const cloud = currentProfile as CloudResumeProfile;
    return resolveStructuredResumeContent({
      content: currentProfile.content,
      structuredContent: cloud.structuredContent,
      parsedSkills: currentProfile.parsedSkills,
    });
  }, [currentProfile]);

  const unifiedMatch = useMemo(() => {
    if (!currentProfile) return null;
    return evaluateUnifiedJobMatch(currentProfile, job);
  }, [currentProfile, job]);

  const checklist = useMemo(() => {
    if (!unifiedMatch) {
      return {
        allKeywords: [],
        presentKeywords: [],
        missingKeywords: [],
        requiredPresentKeywords: [],
        requiredMissingKeywords: [],
        preferredPresentKeywords: [],
        preferredMissingKeywords: [],
        coverageScore: 0,
      };
    }
    return unifiedMatch.checklist;
  }, [unifiedMatch]);

  const allMissingSelectableKeywords = useMemo(() => {
    if (customKeywords.length === 0) return checklist.missingKeywords;
    const seen = new Set(checklist.missingKeywords.map((kw) => kw.toLowerCase()));
    return [
      ...checklist.missingKeywords,
      ...customKeywords.filter((kw) => !seen.has(kw.toLowerCase())),
    ];
  }, [checklist.missingKeywords, customKeywords]);

  // Reset checklist and transient status when job or base profile changes
  useEffect(() => {
    setSelectedKeywords([]);
    setCustomKeywords([]);
    setError(null);
    setStatusMessage(null);
    setInlinePasteError(null);
    setInlinePasteNeedsSlotPicker(false);
    setShowOverridePicker(false);
    if (initialDiffEntries.length > 0) {
      setDiffEntries(initialDiffEntries);
      setStage("review");
    } else {
      setStage("setup");
      setDiffEntries([]);
      setTailoredStructured(null);
      setTailoredMarkdown("");
      setSavedProfileId(null);
      setSavedProfileIsPrimary(false);
      setChatMessages([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProfile?.id, job.id, job.title, job.company]);

  const activeReviewStructured = tailoredStructured ?? baseStructured;
  const activeReviewMarkdown =
    tailoredMarkdown ||
    (activeReviewStructured ? syncStructuredToPaper(activeReviewStructured) : currentProfile?.content ?? "");

  const handleProfileChange = async (profileId: string) => {
    setSelectedProfileId(profileId);
    try {
      const payload = await setActiveCloudResumeProfile(profileId);
      setProfiles(payload.profiles);
    } catch {
      // Switching view locally still works if activation fails transiently
    }
  };

  const handleToggleKeyword = (keyword: string) => {
    setSelectedKeywords((prev) =>
      prev.includes(keyword)
        ? prev.filter((k) => k !== keyword)
        : [...prev, keyword]
    );
  };

  const handlePromptYourAi = async () => {
    if (!currentProfile || !baseStructured) return;
    setPromptCopiedNotice(null);
    setInlinePasteError(null);

    try {
      const promptBundle = buildWebAiSingleChatPrompt({
        mode: "tailor",
        depth: "quick",
        activeResume: {
          name: currentProfile.name,
          targetRole: currentProfile.targetRole,
          content: currentProfile.content,
          structuredContent: baseStructured,
          parsedSkills: currentProfile.parsedSkills,
        },
        job,
        selectedKeywords,
        presentKeywords: checklist.presentKeywords,
        missingKeywords: checklist.missingKeywords,
        selectedSections: [...TAILORABLE_SECTIONS],
        careerMemories,
        additionalNotes: focusNotes.trim() || undefined,
        onePageTarget,
      });

      const launchResult = await launchWebAiPrompt({
        targetWindow: window,
        providerId: webAiProvider,
        prompt: promptBundle.prompt,
        depth: "quick",
        baseProfileId: currentProfile.id,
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
      setError(
        err instanceof Error
          ? err.message
          : "Could not launch Web AI prompt."
      );
    }
  };

  const handleImportInlinePaste = async (explicitOverrideProfileId?: string) => {
    if (!currentProfile || !baseStructured) return;
    setInlinePasteError(null);
    setError(null);

    let validated;
    try {
      validated = parseAndValidateWebAiImport(inlinePasteRaw, {
        baseStructured,
        selectedSections: [...TAILORABLE_SECTIONS],
        selectedKeywords,
        job,
        verifiedMemories: careerMemories,
        onePageTarget,
      });
    } catch (err) {
      setInlinePasteError(
        err instanceof WebAiImportValidationError || err instanceof Error
          ? err.message
          : "Could not validate the pasted Web AI JSON."
      );
      return;
    }

    const plan = planUseTailoredCv({
      profiles,
      baseProfile: currentProfile,
      job,
    });
    const hasResume = Boolean(validated.tailoredResume);

    if (hasResume && plan.needsOverridePicker && !explicitOverrideProfileId) {
      setOverrideTargetId(plan.defaultOverrideProfileId ?? currentProfile.id);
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
              targetRole: job.title || currentProfile.targetRole || "",
              setActive: true,
              syncToProfile: true,
            }
          : {
              mode: "create" as const,
              name: plan.defaultCvTitle,
              targetRole: job.title || currentProfile.targetRole || "",
              setActive: true,
              syncToProfile: true,
            }
        : { mode: "none" as const };

      const res = await fetch("/api/web-ai/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawOutput: inlinePasteRaw,
          baseProfileId: currentProfile.id,
          baseStructured,
          selectedSections: [...TAILORABLE_SECTIONS],
          selectedKeywords,
          job,
          onePageTarget,
          saveMemories: true,
          memoryStatus: "verified",
          applyResume,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === "RESUME_PROFILE_LIMIT_REACHED") {
        const refreshed = await fetchResumeProfiles().catch(() => null);
        if (refreshed) setProfiles(refreshed.profiles);
        setOverrideTargetId(currentProfile.id);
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

      const savedProfile = (data.savedProfile ?? null) as CloudResumeProfile | null;
      const updatedProfiles = data.profiles as CloudResumeProfile[] | undefined;
      const nextActiveId = data.activeProfileId as string | null | undefined;
      if (updatedProfiles && updatedProfiles.length > 0) {
        setProfiles(updatedProfiles);
      }
      if (savedProfile) {
        setSelectedProfileId(savedProfile.id);
        onProfileSaved?.(savedProfile);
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
        const nextTitle = savedProfile?.name || plan.defaultCvTitle;
        cvTitleRef.current = nextTitle;
        setCvTitle(nextTitle);
        setSavedProfileId(savedProfile?.id ?? null);
        setSavedProfileIsPrimary(
          Boolean(
            savedProfile &&
              (savedProfile.isActive || savedProfile.id === nextActiveId)
          )
        );
        setTailoredStructured(importedStructured);
        setTailoredMarkdown(importedMarkdown);
        setDiffEntries(computeTailoredDiffEntries(baseStructured, importedStructured));
        setChatMessages([
          {
            id: makeMessageId("assistant"),
            role: "assistant",
            content:
              (typeof data.assistantReply === "string" && data.assistantReply) ||
              validated.assistantReply ||
              "Saved your tailored Resume Profile.",
            createdAt: new Date().toISOString(),
          },
        ]);
        if (savedProfile) {
          setStatusMessage(
            `Saved "${savedProfile.name}" and synced career fields to your Candidate Profile.`
          );
        }
        setStage("review");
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

  const executeCommitDraft = async (
    explicitOverrideProfileId?: string,
    overrideDoc?: { structured: StructuredResumeContent; markdown: string; title?: string }
  ) => {
    const docStructured = overrideDoc?.structured ?? activeReviewStructured;
    const docMarkdown = overrideDoc?.markdown ?? activeReviewMarkdown;
    if (!currentProfile || !docStructured) return null;

    setIsSaving(true);
    setError(null);
    try {
      const plan = planUseTailoredCv({
        profiles,
        baseProfile: currentProfile,
        job,
      });
      const response = await commitUseTailoredCv({
        name: (overrideDoc?.title ?? cvTitleRef.current).trim() || plan.defaultCvTitle,
        targetRole: job.title || currentProfile.targetRole,
        structuredContent: docStructured,
        content: docMarkdown,
        overrideProfileId: explicitOverrideProfileId,
      });
      setProfiles(response.profiles);
      setSelectedProfileId(response.profile.id);
      setSavedProfileId(response.profile.id);
      setSavedProfileIsPrimary(
        response.activeProfileId === response.profile.id ||
          Boolean(response.profile.isActive)
      );
      setShowOverridePicker(false);
      setStatusMessage(
        `Saved "${response.profile.name}" as your Active Resume and synced career fields to your Candidate Profile.`
      );
      onProfileSaved?.(response.profile);
      return response.profile;
    } catch (err) {
      if (
        err instanceof ResumeProfileApiError &&
        (err.status === 409 || err.code === "RESUME_PROFILE_LIMIT_REACHED")
      ) {
        const refreshed = await fetchResumeProfiles().catch(() => null);
        if (refreshed) setProfiles(refreshed.profiles);
        setOverrideTargetId(currentProfile.id);
        setShowOverridePicker(true);
        setError(
          `All ${MAX_RESUME_PROFILES}/${MAX_RESUME_PROFILES} Resume Profile slots are full. Choose which saved CV slot to replace below.`
        );
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to save tailored Resume Profile."
        );
      }
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  const handleRunTailoring = async () => {
    if (!currentProfile || !baseStructured) return;
    if (!isByokConfigured) {
      setIsSettingsOpen(true);
      return;
    }

    setIsTailoring(true);
    setError(null);
    setStatusMessage(null);
    setShowOverridePicker(false);

    try {
      const result = await runTailoringHarnessClient({
        mode: "quick",
        baseProfile: currentProfile,
        baseStructured,
        job,
        selectedKeywords,
        selectedSections,
        additionalNotes: focusNotes.trim() || undefined,
        onePageTarget,
      });

      const plan = planUseTailoredCv({
        profiles,
        baseProfile: currentProfile,
        job,
      });
      const nextTitle = plan.defaultCvTitle;
      cvTitleRef.current = nextTitle;
      setCvTitle(nextTitle);
      setTailoredStructured(result.structuredContent);
      setTailoredMarkdown(result.content);
      setDiffEntries(
        computeTailoredDiffEntries(baseStructured, result.structuredContent)
      );
      setChatMessages([
        {
          id: makeMessageId("assistant"),
          role: "assistant",
          content: result.assistantReply,
          createdAt: new Date().toISOString(),
        },
      ]);

      // Direct save when < 5 slots; prompt slot picker only when 5/5 slots are full
      if (!plan.needsOverridePicker) {
        await executeCommitDraft(undefined, {
          structured: result.structuredContent,
          markdown: result.content,
          title: nextTitle,
        });
      } else {
        setSavedProfileId(null);
        setSavedProfileIsPrimary(false);
        setOverrideTargetId(plan.defaultOverrideProfileId ?? currentProfile.id);
        setShowOverridePicker(true);
      }

      setStage("review");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to run AI Tailoring Session."
      );
    } finally {
      setIsTailoring(false);
    }
  };

  const handleStructuredChange = useCallback(
    (nextStructured: StructuredResumeContent) => {
      const nextMd = syncStructuredToPaper(nextStructured);
      setTailoredStructured(nextStructured);
      setTailoredMarkdown(nextMd);
      if (baseStructured) {
        setDiffEntries(computeTailoredDiffEntries(baseStructured, nextStructured));
      }

      if (savedProfileId) {
        if (editAutosaveTimerRef.current) {
          clearTimeout(editAutosaveTimerRef.current);
        }
        const targetId = savedProfileId;
        editAutosaveTimerRef.current = setTimeout(() => {
          setIsSaving(true);
          updateCloudResumeProfile(targetId, {
            name: cvTitleRef.current.trim() || undefined,
            content: nextMd,
            structuredContent: nextStructured,
            parsedSkills: [...nextStructured.skills],
          })
            .then((res) => {
              setProfiles(res.profiles);
              onProfileSaved?.(res.profile);
            })
            .catch(() => {
              // Silent autosave failure; explicit save buttons remain available
            })
            .finally(() => setIsSaving(false));
        }, 650);
      }
    },
    [baseStructured, savedProfileId, onProfileSaved]
  );

  const ensureTailoredProfileCommitted = async (): Promise<boolean> => {
    if (savedProfileId) return true;
    if (!currentProfile) return false;
    const plan = planUseTailoredCv({
      profiles,
      baseProfile: currentProfile,
      job,
    });
    if (plan.needsOverridePicker) {
      setOverrideTargetId(plan.defaultOverrideProfileId ?? currentProfile.id);
      setShowOverridePicker(true);
      return false;
    }
    await executeCommitDraft();
    return false;
  };

  const handleMakePrimaryClick = async () => {
    if (!currentProfile || !activeReviewStructured) return;
    setError(null);
    if (!(await ensureTailoredProfileCommitted()) || !savedProfileId) {
      return;
    }
    setIsMakingPrimary(true);
    try {
      const res = await setActiveCloudResumeProfile(savedProfileId);
      setProfiles(res.profiles);
      setSavedProfileIsPrimary(true);
      setStatusMessage(`"${res.profile.name}" is now your Active Resume.`);
      onProfileSaved?.(res.profile);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to set Active Resume."
      );
    } finally {
      setIsMakingPrimary(false);
    }
  };

  const handleUpdateToProfileClick = async () => {
    if (!currentProfile || !activeReviewStructured) return;
    setError(null);
    if (!(await ensureTailoredProfileCommitted()) || !savedProfileId) {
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
        content: activeReviewMarkdown,
        structuredContent: activeReviewStructured,
        parsedSkills: [...activeReviewStructured.skills],
      });
      setProfiles(updated.profiles);
      await syncCloudResumeProfileToProfile(savedProfileId);
      setStatusMessage(
        `Updated career fields from "${updated.profile.name}" to your Candidate Profile.`
      );
      onProfileSaved?.(updated.profile);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to sync Resume Profile to Candidate Profile."
      );
    } finally {
      setIsUpdatingProfile(false);
    }
  };

  const handleSendTweak = useCallback(
    async (instruction: string) => {
      if (!currentProfile || !baseStructured || !activeReviewStructured) return;
      if (!isByokConfigured) {
        setIsSettingsOpen(true);
        return;
      }
      if (selectedSections.length === 0) {
        setError("Select at least one section for AI Tweak Chat to edit.");
        return;
      }

      const userMsg: TailoringChatMessage = {
        id: makeMessageId("user"),
        role: "user",
        content: instruction,
        createdAt: new Date().toISOString(),
      };
      setChatMessages((prev) => [...prev, userMsg]);
      setIsTweaking(true);
      setError(null);

      try {
        const result = await runTailoringHarnessClient({
          mode: "quick",
          baseProfile: {
            ...currentProfile,
            content: activeReviewMarkdown,
            parsedSkills: activeReviewStructured.skills,
          },
          baseStructured: activeReviewStructured,
          job,
          selectedKeywords,
          selectedSections,
          tweakHistory: chatMessages,
          tweakInstruction: instruction,
          onePageTarget,
        });

        setTailoredStructured(result.structuredContent);
        setTailoredMarkdown(result.content);
        setDiffEntries(
          computeTailoredDiffEntries(baseStructured, result.structuredContent)
        );
        setChatMessages((prev) => [
          ...prev,
          {
            id: makeMessageId("assistant"),
            role: "assistant",
            content: result.assistantReply,
            createdAt: new Date().toISOString(),
          },
        ]);

        if (savedProfileId) {
          const updated = await updateCloudResumeProfile(savedProfileId, {
            name: cvTitleRef.current.trim() || undefined,
            content: result.content,
            structuredContent: result.structuredContent,
            parsedSkills: [...result.structuredContent.skills],
          });
          setProfiles(updated.profiles);
          onProfileSaved?.(updated.profile);
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Failed to apply AI tweak instruction."
        );
      } finally {
        setIsTweaking(false);
      }
    },
    [
      currentProfile,
      baseStructured,
      activeReviewStructured,
      isByokConfigured,
      selectedSections,
      job,
      selectedKeywords,
      chatMessages,
      onePageTarget,
      savedProfileId,
      onProfileSaved,
    ]
  );

  const handleDownloadPdf = (options: PdfExportDownloadOptions) => {
    if (!currentProfile || !activeReviewStructured) return;
    const cloudProfile = currentProfile as CloudResumeProfile;
    const { doc, fileName } = buildCvPdfExport(
      {
        name: cvTitleRef.current.trim() || currentProfile.name,
        targetRole: job.title || currentProfile.targetRole,
        content: activeReviewMarkdown,
        structuredContent: activeReviewStructured,
        parsedSkills: activeReviewStructured.skills,
        styleProfile: cloudProfile.styleProfile ?? undefined,
      },
      {
        candidateName:
          options.candidateName ||
          activeReviewStructured.contact.fullName.trim() ||
          currentProfile.name,
        company: job.company,
        jobTitle: job.title || currentProfile.targetRole,
        templateFormat: options.templateFormat,
        fileName: options.fileName,
        candidateLanguages,
        onePageTarget,
      }
    );
    doc.save(fileName);
  };

  if (!currentProfile || !baseStructured) {
    return (
      <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate shadow-md shadow-ink/5">
        Create or upload a Resume Profile first to start a Tailoring Session for this Job Posting.
      </div>
    );
  }

  const reviewProfile: ResumeProfile = {
    ...currentProfile,
    id: savedProfileId ?? currentProfile.id,
    name: cvTitle || currentProfile.name,
    targetRole: job.title || currentProfile.targetRole,
    content: activeReviewMarkdown,
    structuredContent: activeReviewStructured ?? baseStructured,
    parsedSkills: activeReviewStructured?.skills ?? currentProfile.parsedSkills,
    isActive: savedProfileIsPrimary || Boolean(currentProfile.isActive),
  };

  const slotPickerSlot = showOverridePicker ? (
    <div className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50/80 p-4">
      <div>
        <p className="text-xs font-bold text-amber-950">
          All {MAX_RESUME_PROFILES}/{MAX_RESUME_PROFILES} Resume Profile slots are full
        </p>
        <p className="mt-0.5 text-[11px] text-amber-900">
          Choose which existing Resume Profile slot to replace with your tailored CV:
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Choose Resume Profile slot to replace"
          value={overrideTargetId}
          onChange={(e) => setOverrideTargetId(e.target.value)}
          className="min-w-[200px] flex-1 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-medium text-ink focus:border-sky-deep focus:outline-none"
        >
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} {p.isActive ? "(Active Resume)" : ""}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={isSaving || !overrideTargetId}
          onClick={() => void executeCommitDraft(overrideTargetId)}
          className="rounded-full bg-amber-900 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-950 disabled:opacity-50"
        >
          {isSaving ? "Saving…" : "Replace Selected Slot"}
        </button>
      </div>
    </div>
  ) : null;

  return (
    <>
      {stage === "review" && activeReviewStructured ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-md shadow-ink/5">
          <PdfReviewAndApplyView
            profile={reviewProfile}
            job={job}
            tailoredStructured={activeReviewStructured}
            tailoredMarkdown={activeReviewMarkdown}
            diffEntries={diffEntries}
            styleProfile={(currentProfile as CloudResumeProfile).styleProfile ?? null}
            candidateLanguages={candidateLanguages}
            isPrimary={savedProfileIsPrimary || Boolean(currentProfile.isActive)}
            isSaving={isSaving}
            isMakingPrimary={isMakingPrimary}
            isUpdatingProfile={isUpdatingProfile}
            statusMessage={statusMessage}
            errorMessage={error}
            isAiConnected={isByokConfigured}
            chatMessages={chatMessages}
            selectedSections={selectedSections}
            isTweaking={isTweaking}
            tweakingStageLabel={getProgressStageMessage(
              TWEAK_PROGRESS_STAGES,
              tweakProgressStep
            )}
            onePageTarget={onePageTarget}
            showBackButton={true}
            onBack={() => setStage("setup")}
            onCvTitleChange={(next) => {
              cvTitleRef.current = next;
              setCvTitle(next);
            }}
            onStructuredChange={handleStructuredChange}
            onMakePrimary={() => void handleMakePrimaryClick()}
            onUpdateToProfile={() => void handleUpdateToProfileClick()}
            onDownloadPdf={handleDownloadPdf}
            onToggleSection={(section) =>
              setSelectedSections((prev) =>
                prev.includes(section)
                  ? prev.filter((s) => s !== section)
                  : [...prev, section]
              )
            }
            onSendTweak={(instruction) => void handleSendTweak(instruction)}
            slotPickerSlot={slotPickerSlot}
          />
        </div>
      ) : (
        <div className="flex flex-col rounded-2xl bg-white shadow-md shadow-ink/5">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-5 md:px-8">
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-soft font-semibold text-sky-deep">
                ✨
              </span>
              <div>
                <h2 className="font-display text-xl text-ink">
                  Tailor Resume {job.title ? `for ${job.title}` : ""}
                </h2>
                <p className="text-xs text-slate">
                  {job.company || "Target Company"}
                  {job.location ? ` · ${job.location}` : ""} · Grounded strictly in your verified experience
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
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

              {showCloseButton && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-full p-2 text-slate transition-colors hover:bg-surface-raised hover:text-ink"
                  aria-label="Close Tailoring Session"
                >
                  <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              )}
            </div>
          </div>

          {/* Step 1 Body */}
          <div className="space-y-6 p-6 md:p-8">
            {/* Base Resume Profile selector */}
            {profiles.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="tailoring-profile-select"
                    className="text-xs font-semibold uppercase tracking-wider text-slate"
                  >
                    Base Resume Profile:
                  </label>
                  <select
                    id="tailoring-profile-select"
                    value={currentProfile.id}
                    onChange={(e) => void handleProfileChange(e.target.value)}
                    className="rounded-xl border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink shadow-sm focus:border-sky-deep focus:outline-none"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.targetRole})
                      </option>
                    ))}
                  </select>
                </div>
                <span className="text-xs text-slate">
                  {profiles.length} / {MAX_RESUME_PROFILES} Resume Profiles used
                </span>
              </div>
            )}

            {/* Interactive Keyword Checklist */}
            <div className="space-y-4 rounded-2xl border border-line bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                    Keyword Checklist
                  </h3>
                  <p className="mt-0.5 text-xs text-slate">
                    Tick only skills and tools you genuinely have. Unchecked keywords are never sent to AI or fabricated.
                  </p>
                </div>
                <span className="rounded-full border border-line bg-white px-3 py-1 text-xs font-semibold text-sky-deep">
                  {checklist.coverageScore}% baseline coverage
                </span>
              </div>

              <div>
                <span className="text-xs font-semibold text-emerald-700">
                  ✓ Already in Resume ({checklist.presentKeywords.length})
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {checklist.presentKeywords.length > 0 ? (
                    checklist.presentKeywords.map((kw) => (
                      <span
                        key={kw}
                        className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800"
                      >
                        {kw}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs italic text-slate">
                      No direct catalog keywords detected in your base Resume Profile yet.
                    </span>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-amber-800">
                    Keyword Checklist ({allMissingSelectableKeywords.length}) —{" "}
                    <span className="text-sky-deep">
                      {selectedKeywords.length} ticked
                    </span>
                  </span>
                  <div className="flex items-center gap-3">
                    {allMissingSelectableKeywords.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedKeywords((prev) =>
                            toggleAllMissingKeywords(allMissingSelectableKeywords, prev)
                          )
                        }
                        className="text-xs font-semibold text-sky-deep hover:underline"
                      >
                        {areAllMissingKeywordsSelected(
                          allMissingSelectableKeywords,
                          selectedKeywords
                        )
                          ? "Clear All"
                          : "Select All"}
                      </button>
                    )}
                    {selectedKeywords.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedKeywords([])}
                        className="text-xs text-slate underline hover:text-ink"
                      >
                        Clear selection
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-2 space-y-2">
                  {allMissingSelectableKeywords.length === 0 && (
                    <p className="text-xs italic text-emerald-700">
                      Your Resume Profile already covers all extracted keywords for this Job Posting.
                    </p>
                  )}
                  <KeywordChecklistGroups
                    requiredMissingKeywords={
                      checklist.requiredMissingKeywords ?? checklist.missingKeywords
                    }
                    preferredMissingKeywords={
                      checklist.preferredMissingKeywords ?? []
                    }
                    customKeywords={customKeywords}
                    selectedKeywords={selectedKeywords}
                    onToggleKeyword={handleToggleKeyword}
                    onAddCustomKeyword={(rawKeyword) => {
                      const result = addCustomKeywordToSelection({
                        rawKeyword,
                        customKeywords,
                        existingMissingKeywords: checklist.missingKeywords,
                        existingPresentKeywords: checklist.presentKeywords,
                        selectedKeywords,
                      });
                      if (!result) return;
                      setCustomKeywords(result.customKeywords);
                      setSelectedKeywords(result.selectedKeywords);
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Make 1 Page Toggle */}
            <div className="flex items-center justify-between gap-3 rounded-xl border border-line/80 bg-surface-raised/35 px-4 py-2.5">
              <div>
                <span className="text-xs font-semibold text-ink">Make 1 Page</span>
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

            {/* Streamlined Dual-Path Launcher: Prompt Your AI + Inline JSON Paste vs Connect API Key */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
                <div>
                  <span className="text-sm font-bold text-ink">
                    Prompt Your AI
                  </span>
                  <p className="mt-0.5 text-xs text-slate">
                    Launch a grounded prompt in Gemini, ChatGPT, or Claude and save straight to PDF Review &amp; Apply.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Web AI provider"
                    value={webAiProvider}
                    onChange={(e) => {
                      const next = e.target.value as WebAiProviderId;
                      setWebAiProvider(next);
                      saveWebAiProvider(undefined, next);
                    }}
                    className="rounded-xl border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-medium text-ink focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="gemini">Gemini</option>
                    <option value="chatgpt">ChatGPT</option>
                    <option value="claude">Claude</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void handlePromptYourAi()}
                    className="rounded-full bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700"
                  >
                    Prompt Your AI
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowInlinePasteBox((prev) => !prev)}
                    className="text-xs font-semibold text-emerald-800 underline hover:text-emerald-950"
                  >
                    {showInlinePasteBox ? "Hide JSON box" : "Paste AI JSON"}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsSettingsOpen(true)}
                className="flex flex-col items-start justify-between rounded-2xl border border-sky-deep/25 bg-sky-soft/35 p-4 text-left transition-colors hover:bg-sky-soft/55"
              >
                <div>
                  <span className="rounded-full border border-sky-deep/20 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                    {isByokConfigured ? "Connected · In-App Harness" : "Direct API Key"}
                  </span>
                  <span className="mt-1.5 block text-sm font-bold text-ink">
                    Connect API Key
                  </span>
                  <span className="mt-0.5 block text-xs text-slate">
                    Use your Gemini, Anthropic, or OpenAI key for the in-app Tailoring Harness and AI Tweak Chat.
                  </span>
                </div>
              </button>
            </div>

            {promptCopiedNotice && (
              <div
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900"
              >
                {promptCopiedNotice}
              </div>
            )}

            {/* Inline Web AI JSON Paste-Back Box (Direct Save -> PDF Review & Apply) */}
            {showInlinePasteBox && (
              <div className="space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/35 p-4">
                <div>
                  <label
                    htmlFor="ws-inline-web-ai-json"
                    className="block text-xs font-semibold text-ink"
                  >
                    Paste Web AI JSON Response
                  </label>
                  <p className="mt-0.5 text-[11px] text-slate">
                    Saves your tailored Resume Profile, syncs career fields, and opens editable PDF Review &amp; Apply directly.
                  </p>
                </div>
                <textarea
                  id="ws-inline-web-ai-json"
                  rows={5}
                  value={inlinePasteRaw}
                  onChange={(e) => {
                    setInlinePasteRaw(e.target.value);
                    setInlinePasteError(null);
                  }}
                  placeholder='Paste the closing JSON block from Gemini, ChatGPT, or Claude here…'
                  className="w-full rounded-xl border border-line bg-white p-3 text-xs text-ink focus:border-emerald-500 focus:outline-none"
                />
                {inlinePasteError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
                  >
                    {inlinePasteError}
                  </div>
                )}
                {inlinePasteNeedsSlotPicker ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
                    <span className="w-full text-xs font-semibold text-amber-950">
                      All {MAX_RESUME_PROFILES}/{MAX_RESUME_PROFILES} Resume Profile slots are full. Choose which slot to overwrite:
                    </span>
                    <select
                      aria-label="Select Resume Profile slot to overwrite"
                      value={overrideTargetId}
                      onChange={(e) => setOverrideTargetId(e.target.value)}
                      className="min-w-[180px] flex-1 rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs text-ink"
                    >
                      {profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} {p.isActive ? "(Active Resume)" : ""}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={isImportingPaste || !overrideTargetId}
                      onClick={() => void handleImportInlinePaste(overrideTargetId)}
                      className="rounded-full bg-amber-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-950 disabled:opacity-50"
                    >
                      {isImportingPaste ? "Saving…" : "Overwrite & Open PDF Review"}
                    </button>
                  </div>
                ) : (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={isImportingPaste || !inlinePasteRaw.trim()}
                      onClick={() => void handleImportInlinePaste()}
                      className="rounded-full bg-emerald-600 px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {isImportingPaste
                        ? "Saving Tailored CV…"
                        : "Save & Open PDF Review →"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Focus Note + In-App Tailor Resume Action Bar */}
            <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-raised/60 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="tailoring-focus-notes"
                  className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate"
                >
                  Optional Focus Note
                </label>
                <input
                  id="tailoring-focus-notes"
                  type="text"
                  value={focusNotes}
                  onChange={(e) => setFocusNotes(e.target.value)}
                  placeholder="e.g. Emphasize SQL pipeline reliability and stakeholder dashboards"
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs text-ink outline-none focus:border-sky-deep"
                />
              </div>

              <button
                type="button"
                onClick={() => void handleRunTailoring()}
                disabled={isTailoring || !isByokConfigured}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-sky-deep px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 sm:mt-4"
              >
                {isTailoring ? (
                  <>
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    <span>
                      {getProgressStageMessage(TAILORING_PROGRESS_STAGES, progressStep)}
                    </span>
                  </>
                ) : (
                  <span>Tailor Resume</span>
                )}
              </button>
              {!isByokConfigured && (
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen(true)}
                  className="inline-flex shrink-0 items-center justify-center rounded-full border border-sky-deep/30 bg-sky-soft/60 px-4 py-2.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft sm:mt-4"
                >
                  Connect AI
                </button>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen(true)}
                  className="shrink-0 font-semibold underline hover:text-rose-950"
                >
                  Connect AI
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {isSettingsOpen && (
        <LLMSettingsModal
          isOpen={true}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}
    </>
  );
}

export interface TailoringSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  job: Partial<JobPosting>;
  profiles?: CloudResumeProfile[];
  careerMemories?: CareerMemoryRecord[];
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  initialProfileId?: string;
  onProfileSaved?: (profile: CloudResumeProfile) => void;
}

export function TailoringSessionModal({
  isOpen,
  onClose,
  job,
  profiles,
  careerMemories = [],
  candidateLanguages,
  initialProfileId,
  onProfileSaved,
}: TailoringSessionModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="relative max-h-[94vh] w-full max-w-5xl overflow-y-auto rounded-3xl bg-white shadow-2xl shadow-ink/20"
        onClick={(e) => e.stopPropagation()}
      >
        <TailoringSessionWorkspace
          job={job}
          profiles={profiles}
          careerMemories={careerMemories}
          candidateLanguages={candidateLanguages}
          initialProfileId={initialProfileId}
          onProfileSaved={onProfileSaved}
          onClose={onClose}
          showCloseButton
        />
      </div>
    </div>
  );
}
