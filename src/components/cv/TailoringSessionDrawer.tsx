"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import type {
  CloudResumeProfile,
  JobPosting,
  StructuredResumeContent,
} from "@/lib/types";
import type { CandidateDashboardContext } from "@/lib/dashboard-jobs";
import { resolveStructuredResumeContent } from "@/lib/structured-resume";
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
import { LlmClientError } from "@/lib/llm/client";
import {
  TAILORABLE_SECTIONS,
  TAILORABLE_SECTION_META,
  commitUseTailoredCv,
  evaluateTailoredResumeScore,
  planUseTailoredCv,
  runStructuredTailoring,
  runTweakChatTurn,
  type TailorableSectionKey,
  type TailoringChatMessage,
} from "@/lib/llm/tailoring-drawer-session";
import { MatchScoreDial } from "@/components/jobs/MatchScoreDial";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";
import { PaperResumeCanvas } from "./PaperResumeCanvas";
import { StructuredResumeForm } from "./StructuredResumeForm";

export interface TailoringSessionDrawerProps {
  isOpen: boolean;
  job: JobPosting | null;
  profiles: CloudResumeProfile[];
  activeProfile: CloudResumeProfile | null;
  candidate?: CandidateDashboardContext | null;
  onClose: () => void;
  onProfilesUpdated?: (payload: ResumeProfilesPayload) => void;
}

const QUICK_TWEAK_PROMPTS = [
  "Make experience bullets more concise and impact-driven",
  "Emphasize measurable business outcomes without inventing metrics",
  "Tighten the professional summary to 2 crisp sentences",
] as const;

function makeMessageId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function TailoringSessionDrawer({
  isOpen,
  job,
  profiles,
  activeProfile,
  candidate = null,
  onClose,
  onProfilesUpdated,
}: TailoringSessionDrawerProps) {
  const { status: byokStatus, isConfigured: isByokConfigured, isLoaded: isByokLoaded } =
    useByokStatus();

  const [stage, setStage] = useState<"configure" | "generated">("configure");
  const [selectedBaseProfileId, setSelectedBaseProfileId] = useState<string>("");
  const [selectedKeywords, setSelectedKeywords] = useState<string[]>([]);
  const [selectedSections, setSelectedSections] = useState<TailorableSectionKey[]>([
    ...TAILORABLE_SECTIONS,
  ]);
  const [focusNotes, setFocusNotes] = useState("");

  // Stage 2 document & chat state
  const [cvTitle, setCvTitle] = useState("");
  const [tailoredStructured, setTailoredStructured] =
    useState<StructuredResumeContent | null>(null);
  const [tailoredMarkdown, setTailoredMarkdown] = useState("");
  const [beforeScoreFixed, setBeforeScoreFixed] = useState<number>(0);
  const [beforeMissingFixed, setBeforeMissingFixed] = useState<string[]>([]);
  const [editorView, setEditorView] = useState<"paper" | "structured">("paper");
  const [chatMessages, setChatMessages] = useState<TailoringChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");

  // Async & modal state
  const [isGenerating, setIsGenerating] = useState(false);
  const [isTweaking, setIsTweaking] = useState(false);
  const [isApplyingCv, setIsApplyingCv] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showByokCtaInError, setShowByokCtaInError] = useState(false);
  const [isByokModalOpen, setIsByokModalOpen] = useState(false);

  // 5-CV Override Picker & apply success banner
  const [showOverridePicker, setShowOverridePicker] = useState(false);
  const [overrideTargetId, setOverrideTargetId] = useState<string>("");
  const [applySuccessMessage, setApplySuccessMessage] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);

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

  // Reset session cleanly whenever drawer opens for a (possibly new) Job Posting
  useEffect(() => {
    if (!isOpen || !job) return;
    const defaultProfileId =
      activeProfile?.id ??
      profiles.find((p) => p.isActive)?.id ??
      profiles[0]?.id ??
      "";
    setStage("configure");
    setSelectedBaseProfileId(defaultProfileId);
    setSelectedKeywords([]);
    setSelectedSections([...TAILORABLE_SECTIONS]);
    setFocusNotes("");
    setCvTitle("");
    setTailoredStructured(null);
    setTailoredMarkdown("");
    setEditorView("paper");
    setChatMessages([]);
    setChatDraft("");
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

  // Escape key closes drawer (unless BYOK settings modal is open on top)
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

  // Scroll AI Tweak Chat to latest turn
  useEffect(() => {
    if (stage === "generated" && chatMessages.length > 0) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [stage, chatMessages.length]);

  // Live Before snapshot (Configure stage)
  const beforeSnapshot = useMemo(() => {
    if (!job || !baseProfile || !baseStructured) return null;
    return evaluateTailoredResumeScore(
      baseStructured,
      baseMarkdown,
      baseProfile,
      job,
      scoringOptions
    );
  }, [job, baseProfile, baseStructured, baseMarkdown, scoringOptions]);

  // Live After snapshot (Generated stage — updates immediately on AI turn OR manual edit!)
  const afterSnapshot = useMemo(() => {
    if (!job || !baseProfile || !tailoredStructured) return null;
    return evaluateTailoredResumeScore(
      tailoredStructured,
      tailoredMarkdown,
      {
        id: baseProfile.id,
        name: cvTitle.trim() || baseProfile.name,
        targetRole: job.title || baseProfile.targetRole,
      },
      job,
      scoringOptions
    );
  }, [job, baseProfile, tailoredStructured, tailoredMarkdown, cvTitle, scoringOptions]);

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

  const handleLlmError = (err: unknown, fallbackMessage: string) => {
    if (err instanceof LlmClientError) {
      setErrorMessage(err.message);
      setShowByokCtaInError(err.status === 422 || err.status === 401);
      return;
    }
    setErrorMessage(err instanceof Error ? err.message : fallbackMessage);
    setShowByokCtaInError(false);
  };

  const handleGenerateResume = async () => {
    if (!job || !baseProfile || !baseStructured || !beforeSnapshot) return;

    if (!isByokConfigured) {
      setErrorMessage(
        "Configure your encrypted BYOK Key (Anthropic, OpenAI, or Google Gemini) to run Tailoring Sessions."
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
      const result = await runStructuredTailoring({
        baseProfile,
        baseStructured,
        job,
        selectedKeywords,
        selectedSections,
        additionalNotes: focusNotes.trim() || undefined,
      });

      const plan = planUseTailoredCv({ profiles, baseProfile, job });
      const initialAfter = evaluateTailoredResumeScore(
        result.structuredContent,
        result.content,
        {
          id: baseProfile.id,
          name: plan.defaultCvTitle,
          targetRole: job.title || baseProfile.targetRole,
        },
        job,
        scoringOptions
      );

      setBeforeScoreFixed(beforeSnapshot.score);
      setBeforeMissingFixed(beforeSnapshot.checklist.missingKeywords);
      setCvTitle(plan.defaultCvTitle);
      setOverrideTargetId(plan.defaultOverrideProfileId ?? baseProfile.id);
      setTailoredStructured(result.structuredContent);
      setTailoredMarkdown(result.content);
      setEditorView("paper");
      setChatMessages([
        {
          id: makeMessageId("assistant"),
          role: "assistant",
          content: result.assistantReply,
          createdAt: new Date().toISOString(),
          updatedSections: result.modifiedSections,
          scoreAfter: initialAfter.score,
        },
      ]);
      setStage("generated");
    } catch (err) {
      handleLlmError(err, "Failed to generate tailored resume.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSendTweak = async (explicitInstruction?: string) => {
    const instruction = (explicitInstruction ?? chatDraft).trim();
    if (!instruction || !job || !baseProfile || !tailoredStructured) return;

    if (!isByokConfigured) {
      setErrorMessage(
        "Configure your encrypted BYOK Key to send AI Tweak Chat instructions."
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
    setChatDraft("");
    setIsTweaking(true);
    setErrorMessage(null);
    setShowByokCtaInError(false);
    setApplySuccessMessage(null);

    try {
      const result = await runTweakChatTurn({
        currentStructured: tailoredStructured,
        currentContent: tailoredMarkdown,
        baseProfile,
        job,
        selectedKeywords,
        selectedSections,
        history: chatMessages,
        instruction,
      });

      const updatedScore = evaluateTailoredResumeScore(
        result.structuredContent,
        result.content,
        {
          id: baseProfile.id,
          name: cvTitle.trim() || baseProfile.name,
          targetRole: job.title || baseProfile.targetRole,
        },
        job,
        scoringOptions
      );

      setTailoredStructured(result.structuredContent);
      setTailoredMarkdown(result.content);
      setChatMessages([
        ...nextHistory,
        {
          id: makeMessageId("assistant"),
          role: "assistant",
          content: result.assistantReply,
          createdAt: new Date().toISOString(),
          updatedSections: result.modifiedSections,
          scoreAfter: updatedScore.score,
        },
      ]);
    } catch (err) {
      handleLlmError(err, "Failed to apply AI tweak.");
    } finally {
      setIsTweaking(false);
    }
  };

  const handleChatKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isTweaking && chatDraft.trim()) {
        void handleSendTweak();
      }
    }
  };

  // Live bidirectional manual edits (immediately recalculating Match Score!)
  const handlePaperEdit = useCallback(
    (nextMarkdown: string) => {
      setTailoredMarkdown(nextMarkdown);
      setTailoredStructured((prev) =>
        syncPaperToStructured(nextMarkdown, prev ?? undefined)
      );
      setApplySuccessMessage(null);
    },
    []
  );

  const handleStructuredEdit = useCallback((nextStructured: StructuredResumeContent) => {
    setTailoredStructured(nextStructured);
    setTailoredMarkdown(syncStructuredToPaper(nextStructured));
    setApplySuccessMessage(null);
  }, []);

  const handleDownloadPdf = () => {
    if (!job || !baseProfile || !tailoredStructured) return;
    const { doc, fileName } = buildCvPdfExport(
      {
        name: cvTitle.trim() || baseProfile.name,
        targetRole: job.title || baseProfile.targetRole,
        content: tailoredMarkdown,
        structuredContent: tailoredStructured,
        parsedSkills: tailoredStructured.skills,
      },
      {
        candidateName:
          tailoredStructured.contact.fullName.trim() ||
          cvTitle.trim() ||
          baseProfile.name,
        company: job.company,
        jobTitle: job.title || baseProfile.targetRole,
        templateFormat: job.company ? "name-company-role" : "name-role",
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
        name: cvTitle.trim() || baseProfile.name,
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
        // Refresh profiles in case another tab filled slot 5/5 and surface inline override picker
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
            {/* Dimmed Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={onClose}
              className="fixed inset-0 bg-ink/35 backdrop-blur-[2px]"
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
                        {stage === "configure" ? "Step 1 of 2 · Configure" : "Step 2 of 2 · Refine & Apply"}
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
                    onClick={() => setIsByokModalOpen(true)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      isByokConfigured
                        ? "border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100/70"
                        : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isByokConfigured ? "bg-emerald-500" : "bg-amber-500"
                      }`}
                    />
                    {isByokConfigured && byokStatus.activeProvider
                      ? `BYOK · ${byokStatus.activeProvider}`
                      : "Set up BYOK Key"}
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
                        <p className="text-[11px] font-semibold text-amber-900">
                          Missing Keywords to Add ({beforeSnapshot.checklist.missingKeywords.length}) —{" "}
                          <span className="text-sky-deep">{selectedKeywords.length} ticked</span>
                        </p>
                        {beforeSnapshot.checklist.missingKeywords.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {beforeSnapshot.checklist.missingKeywords.map((kw) => {
                              const checked = selectedKeywords.includes(kw);
                              return (
                                <label
                                  key={kw}
                                  className={`inline-flex cursor-pointer select-none items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all ${
                                    checked
                                      ? "border-sky-deep bg-sky-soft text-sky-deep shadow-2xs"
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

                    {/* Optional Focus Note */}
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
                        value={focusNotes}
                        onChange={(e) => setFocusNotes(e.target.value)}
                        placeholder="e.g. Highlight Mexico fintech SQL pipelines and executive dashboards"
                        className="mt-2 w-full rounded-xl border border-line bg-surface-raised/40 px-3.5 py-2.5 text-xs text-ink placeholder:text-slate/70 focus:border-sky-deep focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-soft"
                      />
                    </section>

                    {/* Inline Missing BYOK CTA */}
                    {isByokLoaded && !isByokConfigured && (
                      <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-amber-950">
                            Encrypted BYOK Key required for AI tailoring
                          </p>
                          <p className="mt-0.5 text-xs text-amber-900/85">
                            Add your Anthropic, OpenAI, or Google Gemini key once — encrypted
                            server-side in Supabase, never exposed in the browser.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsByokModalOpen(true)}
                          className="shrink-0 rounded-full bg-amber-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-950"
                        >
                          Configure BYOK Key
                        </button>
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
                            onClick={() => setIsByokModalOpen(true)}
                            className="shrink-0 font-semibold underline hover:text-rose-950"
                          >
                            Open BYOK Settings
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Sticky Stage 1 Footer */}
                  <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-white px-5 py-4 sm:px-6">
                    <div className="text-xs text-slate">
                      {selectedKeywords.length > 0 ? (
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
                      disabled={isGenerating || selectedSections.length === 0}
                      onClick={() => void handleGenerateResume()}
                      className="inline-flex items-center justify-center gap-2 rounded-full bg-sky-deep px-6 py-2.5 text-sm font-semibold text-white shadow-sm shadow-sky-deep/20 transition-all hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isGenerating ? (
                        <>
                          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                          <span>Generating Resume…</span>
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
                          <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface-raised/65 px-3.5 py-2.5 text-xs text-slate">
                            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-sky-deep border-t-transparent" />
                            <span>Applying AI tweak to unlocked sections…</span>
                          </div>
                        )}
                        <div ref={chatEndRef} />
                      </div>

                      {/* Quick Tweak Chips + Input Composer */}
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
                                onClick={() => setIsByokModalOpen(true)}
                                className="shrink-0 font-semibold underline"
                              >
                                BYOK Settings
                              </button>
                            )}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-1.5">
                          {QUICK_TWEAK_PROMPTS.map((chip) => (
                            <button
                              key={chip}
                              type="button"
                              disabled={isTweaking}
                              onClick={() => void handleSendTweak(chip)}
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
                            value={chatDraft}
                            onChange={(e) => setChatDraft(e.target.value)}
                            onKeyDown={handleChatKeyDown}
                            disabled={isTweaking}
                            placeholder="Ask AI to refine bullets, tighten summary, or reorder skills…"
                            className="min-h-[44px] flex-1 resize-none rounded-xl border border-line bg-surface-raised/40 px-3 py-2 text-xs text-ink placeholder:text-slate/70 focus:border-sky-deep focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-soft disabled:opacity-50"
                          />
                          <button
                            type="button"
                            disabled={isTweaking || !chatDraft.trim()}
                            onClick={() => void handleSendTweak()}
                            className="shrink-0 rounded-xl bg-sky-deep px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Send
                          </button>
                        </div>
                      </div>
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
                            value={cvTitle}
                            onChange={(e) => setCvTitle(e.target.value)}
                            placeholder="Tailored Resume Name"
                            className="mt-0.5 w-full rounded-lg border border-transparent bg-surface-raised/40 px-2.5 py-1 text-sm font-bold text-ink transition-colors hover:border-line focus:border-sky-deep focus:bg-white focus:outline-none"
                          />
                        </div>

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

                    {/* Scrollable Live Document Area */}
                    <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
                      {editorView === "paper" ? (
                        <div className="space-y-3">
                          <p className="text-center text-xs text-slate">
                            Click any heading, line, or bullet directly on the page to edit —
                            your Match Score updates immediately.
                          </p>
                          <PaperResumeCanvas
                            content={tailoredMarkdown}
                            onChange={handlePaperEdit}
                          />
                        </div>
                      ) : (
                        <div className="mx-auto max-w-2xl">
                          {tailoredStructured && (
                            <StructuredResumeForm
                              value={tailoredStructured}
                              onChange={handleStructuredEdit}
                              compact={true}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              )}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Encrypted BYOK Key Settings Modal (z-50 mounts cleanly above z-40 drawer) */}
      <LLMSettingsModal
        isOpen={isByokModalOpen}
        onClose={() => setIsByokModalOpen(false)}
      />
    </>
  );
}
