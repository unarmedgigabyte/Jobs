"use client";

import { useEffect, useMemo, useState } from "react";
import { FIELD } from "@/lib/field-styles";
import type {
  CareerMemoryRecord,
  CareerMemoryStatus,
  NormalizedCareerMemoryPayload,
} from "@/lib/career-memory-types";
import {
  resolveStructuredResumeContent,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import type { TailorableSectionKey } from "@/lib/llm/tailoring-drawer-session";
import {
  buildWebAiSingleChatPrompt,
  parseAndValidateWebAiImport,
  WEB_AI_PROVIDER_LINKS,
  WebAiImportValidationError,
  type ParsedWebAiImport,
  type WebAiActiveResumeInput,
  type WebAiPromptDepth,
  type WebAiPromptMode,
} from "@/lib/web-ai-prompt";

export interface WebAiTailoredResumeImportResult {
  structuredContent: StructuredResumeContent;
  markdown: string;
  assistantReply: string | null;
  savedProfile?: CloudResumeProfile | null;
  profiles?: CloudResumeProfile[];
  activeProfileId?: string | null;
}

export interface WebAiPromptModalProps {
  isOpen: boolean;
  mode: WebAiPromptMode;
  initialDepth?: WebAiPromptDepth;
  initialTab?: "prompt" | "import";
  initialImportRaw?: string;
  activeResume?: (WebAiActiveResumeInput & { id?: string }) | null;
  job?: Partial<JobPosting> | null;
  selectedKeywords?: readonly string[];
  presentKeywords?: readonly string[];
  missingKeywords?: readonly string[];
  selectedSections?: readonly TailorableSectionKey[];
  careerMemories?: readonly CareerMemoryRecord[];
  focusTopic?: string | null;
  additionalNotes?: string | null;
  onePageTarget?: boolean;
  /**
   * When `"editor"`, applying a tailored resume loads it into the host
   * Tailoring Session drawer without immediately writing a new slot (user still
   * reviews Match Score, Paper Canvas, PDF, and clicks "Use this CV").
   * When `"save"`, also saves the tailored resume profile via POST /api/web-ai/import.
   */
  resumeApplyBehavior?: "editor" | "save";
  onClose: () => void;
  onOpenGuidedCards?: () => void;
  onMemoriesImported?: (savedMemories: CareerMemoryRecord[]) => void;
  onTailoredResumeImported?: (result: WebAiTailoredResumeImportResult) => void;
}

interface ReviewCardState {
  selected: boolean;
  status: CareerMemoryStatus;
  payload: NormalizedCareerMemoryPayload;
}

const EMPTY_MEMORIES: readonly CareerMemoryRecord[] = [];
const EMPTY_STRINGS: readonly string[] = [];

export function WebAiPromptModal({
  isOpen,
  mode,
  initialDepth = "quick",
  initialTab = "prompt",
  initialImportRaw = "",
  activeResume = null,
  job = null,
  selectedKeywords = EMPTY_STRINGS,
  presentKeywords = EMPTY_STRINGS,
  missingKeywords = EMPTY_STRINGS,
  selectedSections,
  careerMemories = EMPTY_MEMORIES,
  focusTopic = null,
  additionalNotes = null,
  onePageTarget = true,
  resumeApplyBehavior = "editor",
  onClose,
  onOpenGuidedCards,
  onMemoriesImported,
  onTailoredResumeImported,
}: WebAiPromptModalProps) {
  const [activeTab, setActiveTab] = useState<"prompt" | "import">(initialTab);
  const [depth, setDepth] = useState<WebAiPromptDepth>(initialDepth);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const baseStructured = useMemo<StructuredResumeContent | null>(() => {
    if (!activeResume) return null;
    if (activeResume.structuredContent) return activeResume.structuredContent;
    if (activeResume.content?.trim()) {
      return resolveStructuredResumeContent({
        content: activeResume.content,
        parsedSkills: activeResume.parsedSkills ?? undefined,
      });
    }
    return null;
  }, [activeResume]);

  const builtPrompt = useMemo(
    () =>
      buildWebAiSingleChatPrompt({
        mode,
        depth,
        activeResume,
        job,
        selectedKeywords,
        presentKeywords,
        missingKeywords,
        selectedSections,
        careerMemories,
        focusTopic,
        additionalNotes,
        onePageTarget,
      }),
    [
      mode,
      depth,
      activeResume,
      job,
      selectedKeywords,
      presentKeywords,
      missingKeywords,
      selectedSections,
      careerMemories,
      focusTopic,
      additionalNotes,
      onePageTarget,
    ]
  );

  const [pasteInput, setPasteInput] = useState(initialImportRaw);

  const initialParsed = useMemo<ParsedWebAiImport | null>(() => {
    if (!initialImportRaw.trim()) return null;
    try {
      return parseAndValidateWebAiImport(initialImportRaw, {
        baseStructured,
        selectedSections,
        selectedKeywords,
        job,
        verifiedMemories: careerMemories,
        onePageTarget,
      });
    } catch {
      return null;
    }
  }, [
    initialImportRaw,
    baseStructured,
    selectedSections,
    selectedKeywords,
    job,
    careerMemories,
    onePageTarget,
  ]);

  const [parsedImport, setParsedImport] = useState<ParsedWebAiImport | null>(
    initialParsed
  );
  const [reviewCards, setReviewCards] = useState<ReviewCardState[]>(() =>
    (initialParsed?.newCareerMemories ?? []).map((payload) => ({
      selected: true,
      status: "verified",
      payload,
    }))
  );
  const [applyTailoredResume, setApplyTailoredResume] = useState(
    Boolean(initialParsed?.tailoredResume)
  );
  const [saveProfileMode, setSaveProfileMode] = useState<"editor" | "create">(
    resumeApplyBehavior === "save" ? "create" : "editor"
  );
  const [parseError, setParseError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setDepth(initialDepth);
    setSaveProfileMode(resumeApplyBehavior === "save" ? "create" : "editor");
    setCopiedPrompt(false);
    setSaveError(null);
    setSaveSuccess(null);
    if (!initialImportRaw) {
      setPasteInput("");
      setParsedImport(null);
      setReviewCards([]);
      setApplyTailoredResume(false);
      setParseError(null);
    } else {
      setPasteInput(initialImportRaw);
      setParsedImport(initialParsed);
      setReviewCards(
        (initialParsed?.newCareerMemories ?? []).map((payload) => ({
          selected: true,
          status: "verified",
          payload,
        }))
      );
      setApplyTailoredResume(Boolean(initialParsed?.tailoredResume));
      setParseError(null);
    }
  }, [isOpen, initialTab, initialDepth, initialImportRaw, initialParsed, resumeApplyBehavior]);

  if (!isOpen) return null;

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(builtPrompt.prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      setCopiedPrompt(false);
    }
  };

  const handleParseOutput = () => {
    setParseError(null);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const parsed = parseAndValidateWebAiImport(pasteInput, {
        baseStructured,
        selectedSections,
        selectedKeywords,
        job,
        verifiedMemories: careerMemories,
        onePageTarget,
      });
      setParsedImport(parsed);
      setReviewCards(
        parsed.newCareerMemories.map((payload) => ({
          selected: true,
          status: "verified",
          payload,
        }))
      );
      setApplyTailoredResume(Boolean(parsed.tailoredResume));
    } catch (err) {
      setParsedImport(null);
      setReviewCards([]);
      setParseError(
        err instanceof WebAiImportValidationError || err instanceof Error
          ? err.message
          : "Could not validate the pasted Web AI JSON."
      );
    }
  };

  const toggleCardSelected = (index: number) => {
    setReviewCards((prev) =>
      prev.map((item, i) =>
        i === index ? { ...item, selected: !item.selected } : item
      )
    );
  };

  const toggleCardStatus = (index: number) => {
    setReviewCards((prev) =>
      prev.map((item, i) =>
        i === index
          ? {
              ...item,
              status: item.status === "verified" ? "draft" : "verified",
            }
          : item
      )
    );
  };

  const selectedCardCount = reviewCards.filter((c) => c.selected).length;
  const willApplyResume = Boolean(parsedImport?.tailoredResume && applyTailoredResume);

  const handleConfirmImport = async () => {
    if (!parsedImport) return;
    if (selectedCardCount === 0 && !willApplyResume) {
      setSaveError(
        "Select at least one Career Memory card or Resume Profile update to import."
      );
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    setSaveSuccess(null);

    try {
      const chosenMemories = reviewCards
        .filter((c) => c.selected)
        .map((c) => ({
          ...c.payload,
          status: c.status,
        }));

      const shouldPersistResumeNow =
        willApplyResume && saveProfileMode === "create";

      let savedMemories: CareerMemoryRecord[] = [];
      let savedProfile: CloudResumeProfile | null = null;
      let profiles: CloudResumeProfile[] | undefined;
      let activeProfileId: string | null | undefined;

      if (chosenMemories.length > 0 || shouldPersistResumeNow) {
        const res = await fetch("/api/web-ai/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            newCareerMemories: chosenMemories,
            tailoredResume: willApplyResume ? parsedImport.tailoredResume : null,
            assistantReply: parsedImport.assistantReply,
            baseProfileId: activeResume?.id,
            baseStructured,
            selectedSections,
            selectedKeywords,
            job,
            onePageTarget,
            saveMemories: chosenMemories.length > 0,
            applyResume: shouldPersistResumeNow
              ? {
                  mode: "create",
                  name:
                    job?.title && job?.company
                      ? `${job.title} — ${job.company}`
                      : undefined,
                  targetRole: job?.title || activeResume?.targetRole || "",
                  setActive: true,
                  syncToProfile: true,
                }
              : { mode: "none" },
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            typeof data.error === "string"
              ? data.error
              : "Could not save imported Web AI data."
          );
        }

        savedMemories = (data.savedMemories ?? []) as CareerMemoryRecord[];
        savedProfile = (data.savedProfile ?? null) as CloudResumeProfile | null;
        profiles = data.profiles as CloudResumeProfile[] | undefined;
        activeProfileId = data.activeProfileId as string | null | undefined;
      }

      if (savedMemories.length > 0) {
        onMemoriesImported?.(savedMemories);
      }

      if (willApplyResume && parsedImport.tailoredResume) {
        onTailoredResumeImported?.({
          structuredContent: parsedImport.tailoredResume,
          markdown: parsedImport.tailoredMarkdown ?? "",
          assistantReply: parsedImport.assistantReply,
          savedProfile,
          profiles,
          activeProfileId,
        });
      }

      const parts: string[] = [];
      if (savedMemories.length > 0) {
        parts.push(
          `Saved ${savedMemories.length} Career ${
            savedMemories.length === 1 ? "Memory card" : "Memory cards"
          }`
        );
      }
      if (willApplyResume) {
        parts.push(
          shouldPersistResumeNow
            ? "saved tailored Resume Profile as Active Resume"
            : "applied tailored Resume Profile updates"
        );
      }
      setSaveSuccess(`${parts.join(" and ")}.`);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to import Web AI output."
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-3 backdrop-blur-xs sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Use Web AI Prompt ($0)"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-line bg-[#F8FBFE] shadow-2xl">
        {/* Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 border border-emerald-200">
                Use Web AI Prompt ($0)
              </span>
              <span className="text-[11px] font-medium text-slate">
                {mode === "tailor"
                  ? "Single-Chat Interview + Resume Tailoring"
                  : "Single-Chat Career Interview"}
              </span>
            </div>
            <h2 className="mt-0.5 truncate font-display text-base font-bold text-ink sm:text-lg">
              {job?.title
                ? `${job.title}${job.company ? ` · ${job.company}` : ""}`
                : focusTopic || "Zero-API Web AI Prompt & Paste-Back Importer"}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {onOpenGuidedCards && (
              <button
                type="button"
                onClick={onOpenGuidedCards}
                className="rounded-full border border-line bg-surface-raised px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:text-sky-deep"
              >
                Guided Question Cards ($0)
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Web AI Prompt modal"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-white text-slate transition-colors hover:border-ink/25 hover:bg-surface-raised hover:text-ink"
            >
              ✕
            </button>
          </div>
        </header>

        {/* Step Tabs */}
        <div
          role="tablist"
          aria-label="Web AI Prompt steps"
          className="flex shrink-0 items-center gap-2 border-b border-line bg-white px-5 py-2.5 sm:px-6"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "prompt"}
            onClick={() => setActiveTab("prompt")}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === "prompt"
                ? "bg-sky-deep text-white"
                : "border border-line bg-surface-raised text-slate hover:text-ink"
            }`}
          >
            1. Copy Grounded Prompt
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "import"}
            onClick={() => setActiveTab("import")}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === "import"
                ? "bg-sky-deep text-white"
                : "border border-line bg-surface-raised text-slate hover:text-ink"
            }`}
          >
            2. Paste-Back Importer
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
          {activeTab === "prompt" ? (
            <div className="space-y-4">
              {/* Top-K Depth & Grounding Summary */}
              <div className="rounded-2xl border border-line bg-white p-4 shadow-2xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                      Grounded Prompt Context
                    </h3>
                    <p className="mt-0.5 text-xs text-slate">
                      Includes your Active Resume, full Job Posting description, selected Keyword Checklist, and only top-K job-ranked verified Career Memory cards.
                    </p>
                  </div>

                  <div
                    role="group"
                    aria-label="Career Memory top-K depth"
                    className="inline-flex rounded-full border border-line bg-surface-raised p-0.5 text-xs font-semibold"
                  >
                    <button
                      type="button"
                      onClick={() => setDepth("quick")}
                      className={`rounded-full px-3 py-1 transition-colors ${
                        depth === "quick"
                          ? "bg-white text-sky-deep shadow-2xs"
                          : "text-slate hover:text-ink"
                      }`}
                    >
                      Quick (Top 3)
                    </button>
                    <button
                      type="button"
                      onClick={() => setDepth("deep")}
                      className={`rounded-full px-3 py-1 transition-colors ${
                        depth === "deep"
                          ? "bg-white text-sky-deep shadow-2xs"
                          : "text-slate hover:text-ink"
                      }`}
                    >
                      Deep (Top 6)
                    </button>
                  </div>
                </div>

                {/* Grounding Badges */}
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="rounded-full border border-line bg-surface-raised px-2.5 py-0.5 font-medium text-ink">
                    Active Resume: {activeResume?.name || "Attached"}
                  </span>
                  {job?.title && (
                    <span className="rounded-full border border-line bg-surface-raised px-2.5 py-0.5 font-medium text-ink">
                      Full Job Posting: {job.title}
                    </span>
                  )}
                  <span className="rounded-full border border-sky-deep/25 bg-sky-soft/60 px-2.5 py-0.5 font-semibold text-sky-deep">
                    {selectedKeywords.length} selected keywords
                  </span>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-800">
                    Top {builtPrompt.selectedMemories.length} of{" "}
                    {builtPrompt.totalVerifiedMemories} verified Career Memory cards
                  </span>
                  <span className="text-slate">
                    ~{builtPrompt.estimatedTokens.toLocaleString()} tokens
                  </span>
                </div>

                {builtPrompt.selectedMemories.length > 0 && (
                  <div className="rounded-xl border border-line/80 bg-[#F8FBFE] px-3 py-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate">
                      Selected Top-{builtPrompt.topKLimit} Ranked Verified Memories
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {builtPrompt.selectedMemories.map(({ memory }) => (
                        <span
                          key={memory.id}
                          className="rounded-full border border-line bg-white px-2.5 py-0.5 text-[11px] font-medium text-ink"
                        >
                          {memory.title ?? memory.questionPrompt}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Copy & Open External Web AI Tabs (Strictly Manual / Zero Auto-Send) */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-deep/20 bg-sky-soft/30 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt()}
                    className="rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky"
                  >
                    {copiedPrompt ? "✓ Prompt Copied!" : "Copy Prompt"}
                  </button>
                  {WEB_AI_PROVIDER_LINKS.map((provider) => (
                    <a
                      key={provider.id}
                      href={provider.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:text-sky-deep"
                    >
                      <span>{provider.label}</span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab("import")}
                  className="rounded-full border border-sky-deep/30 bg-white px-4 py-2 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft"
                >
                  Paste Web AI JSON →
                </button>
              </div>

              {/* Grounded Prompt Preview */}
              <div className="space-y-1.5">
                <label
                  htmlFor="web-ai-generated-prompt"
                  className="block text-xs font-semibold text-ink"
                >
                  Single-Chat Grounded Prompt (paste into Gemini, ChatGPT, or Claude)
                </label>
                <textarea
                  id="web-ai-generated-prompt"
                  readOnly
                  rows={14}
                  value={builtPrompt.prompt}
                  className="w-full rounded-2xl border border-line bg-white p-4 font-mono text-xs leading-relaxed text-ink focus:border-sky-deep focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Paste Box */}
              <div className="space-y-2.5 rounded-2xl border border-line bg-white p-4 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label
                      htmlFor="web-ai-paste-input"
                      className="text-xs font-bold uppercase tracking-wider text-ink"
                    >
                      Paste Web AI JSON Output
                    </label>
                    <p className="mt-0.5 text-xs text-slate">
                      Paste the closing JSON block from Gemini, ChatGPT, or Claude (prose around the code block is automatically ignored).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleParseOutput}
                    className="rounded-full bg-sky-deep px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky"
                  >
                    Parse &amp; Review Output
                  </button>
                </div>

                <textarea
                  id="web-ai-paste-input"
                  rows={6}
                  value={pasteInput}
                  onChange={(e) => setPasteInput(e.target.value)}
                  placeholder='Paste ```json { "newCareerMemories": [...], "tailoredResume": {...} } ``` here…'
                  className={`${FIELD} font-mono text-xs`}
                />

                {parseError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
                  >
                    {parseError}
                  </div>
                )}
              </div>

              {/* Side-by-Side Review Panel */}
              {parsedImport && (
                <div className="space-y-4">
                  {parsedImport.assistantReply && (
                    <div className="rounded-2xl border border-sky-deep/20 bg-sky-soft/35 px-4 py-3 text-xs text-ink">
                      <span className="font-bold text-sky-deep">Web AI Summary: </span>
                      {parsedImport.assistantReply}
                    </div>
                  )}

                  {(parsedImport.lockedFieldViolations.length > 0 ||
                    parsedImport.warnings.length > 0) && (
                    <div
                      role="status"
                      className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 space-y-1"
                    >
                      <p className="font-bold">
                        FlowFRU Truthfulness &amp; Locked-Field Guardrails Applied
                      </p>
                      {parsedImport.lockedFieldViolations.map((msg, idx) => (
                        <p key={`lock-${idx}`}>• Preserved locked field: {msg}</p>
                      ))}
                      {parsedImport.warnings.slice(0, 4).map((w, idx) => (
                        <p key={`warn-${idx}`}>• {w}</p>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {/* Left Column: Proposed New Career Memory Cards */}
                    <section className="space-y-3 rounded-2xl border border-line bg-white p-4 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-ink">
                          Proposed Career Memory Cards ({selectedCardCount} of{" "}
                          {reviewCards.length})
                        </h3>
                        <span className="text-[11px] text-slate">
                          Feeds future job-ranked prompts
                        </span>
                      </div>

                      {reviewCards.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-line bg-surface-raised/50 p-4 text-xs text-slate">
                          No new Career Memory cards in this paste-back payload.
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {reviewCards.map((card, idx) => (
                            <article
                              key={idx}
                              className={`rounded-xl border p-3.5 text-xs space-y-2 ${
                                card.selected
                                  ? "border-sky-deep/35 bg-[#F8FBFE]"
                                  : "border-line bg-surface-raised/40 opacity-60"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-ink">
                                  <input
                                    type="checkbox"
                                    checked={card.selected}
                                    onChange={() => toggleCardSelected(idx)}
                                    className="h-3.5 w-3.5 accent-sky-deep"
                                  />
                                  <span>
                                    {card.payload.kind === "experience_story"
                                      ? card.payload.title
                                      : card.payload.questionPrompt}
                                  </span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() => toggleCardStatus(idx)}
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                    card.status === "verified"
                                      ? "bg-emerald-100 text-emerald-800"
                                      : "bg-amber-100 text-amber-800"
                                  }`}
                                >
                                  {card.status === "verified" ? "Verified" : "Draft"}
                                </button>
                              </div>

                              {(card.payload.linkedRole ||
                                card.payload.linkedCompany) && (
                                <p className="text-[11px] font-medium text-sky-deep">
                                  {[card.payload.linkedRole, card.payload.linkedCompany]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              )}

                              {card.payload.kind === "experience_story" ? (
                                <div className="space-y-1 text-slate">
                                  {card.payload.context && (
                                    <p>
                                      <strong className="text-ink">Context: </strong>
                                      {card.payload.context}
                                    </p>
                                  )}
                                  {card.payload.actionsAndDecisions && (
                                    <p>
                                      <strong className="text-ink">Decisions: </strong>
                                      {card.payload.actionsAndDecisions}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <p className="text-slate">{card.payload.answer}</p>
                              )}

                              {card.payload.verifiedMetrics.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {card.payload.verifiedMetrics.map((m, mIdx) => (
                                    <span
                                      key={mIdx}
                                      className="rounded-lg border border-sky-deep/20 bg-white px-2 py-0.5 text-[11px] text-ink"
                                    >
                                      <strong className="text-sky-deep">
                                        {m.value}
                                      </strong>{" "}
                                      {m.label}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {card.payload.skills.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {card.payload.skills.map((skill) => (
                                    <span
                                      key={skill}
                                      className="rounded-full border border-line bg-white px-2 py-0.5 text-[10px] text-slate"
                                    >
                                      {skill}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </article>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Right Column: Proposed Resume Profile Updates */}
                    <section className="space-y-3 rounded-2xl border border-line bg-white p-4 shadow-2xs">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-bold text-ink">
                          Proposed Resume Profile Updates
                        </h3>
                        {parsedImport.tailoredResume && (
                          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-sky-deep">
                            <input
                              type="checkbox"
                              checked={applyTailoredResume}
                              onChange={(e) =>
                                setApplyTailoredResume(e.target.checked)
                              }
                              className="h-3.5 w-3.5 accent-sky-deep"
                            />
                            <span>Apply updates</span>
                          </label>
                        )}
                      </div>

                      {!parsedImport.tailoredResume ? (
                        <p className="rounded-xl border border-dashed border-line bg-surface-raised/50 p-4 text-xs text-slate">
                          No Resume Profile updates in this payload (Career Memory only).
                        </p>
                      ) : (
                        <div className="space-y-3">
                          {resumeApplyBehavior === "editor" && (
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <button
                                type="button"
                                onClick={() => setSaveProfileMode("editor")}
                                className={`rounded-full px-2.5 py-1 font-semibold ${
                                  saveProfileMode === "editor"
                                    ? "bg-sky-soft text-sky-deep"
                                    : "border border-line text-slate"
                                }`}
                              >
                                Load into Tailoring Editor
                              </button>
                              <button
                                type="button"
                                onClick={() => setSaveProfileMode("create")}
                                className={`rounded-full px-2.5 py-1 font-semibold ${
                                  saveProfileMode === "create"
                                    ? "bg-sky-soft text-sky-deep"
                                    : "border border-line text-slate"
                                }`}
                              >
                                Save Directly as Active Resume
                              </button>
                            </div>
                          )}

                          {parsedImport.resumeChanges.length > 0 ? (
                            <div className="space-y-2.5">
                              {parsedImport.resumeChanges.map((diff) => (
                                <div
                                  key={diff.path}
                                  className="rounded-xl border border-line bg-[#F8FBFE] p-3 text-xs space-y-1.5"
                                >
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate">
                                    {diff.section}
                                  </div>
                                  {diff.original && (
                                    <p className="text-slate line-through">
                                      {diff.original}
                                    </p>
                                  )}
                                  <p className="font-medium text-emerald-900">
                                    {diff.rewritten}
                                  </p>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="rounded-xl border border-line bg-[#F8FBFE] p-3 text-xs text-slate space-y-1">
                              <p className="font-semibold text-ink">
                                Tailored Resume Summary
                              </p>
                              <p>{parsedImport.tailoredResume.summary}</p>
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  </div>

                  {saveError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800"
                    >
                      {saveError}
                    </div>
                  )}

                  {saveSuccess && (
                    <div
                      role="status"
                      className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800"
                    >
                      ✓ {saveSuccess}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-white px-5 py-3.5 sm:px-6">
          <p className="text-xs text-slate">
            $0 Web AI workflow — copy, chat on your preferred tab, and paste back for review.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-slate hover:text-ink"
            >
              Close
            </button>
            {activeTab === "import" && parsedImport && (
              <button
                type="button"
                disabled={isSaving || (selectedCardCount === 0 && !willApplyResume)}
                onClick={() => void handleConfirmImport()}
                className="rounded-full bg-emerald-600 px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSaving
                  ? "Saving…"
                  : "Save Verified Cards & Apply Updates"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
