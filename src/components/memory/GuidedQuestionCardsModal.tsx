"use client";

import { useState } from "react";
import { FIELD, SELECT_FIELD } from "@/lib/field-styles";
import type {
  CareerMemoryRecord,
  LinkedRoleOption,
  VerifiedMetric,
} from "@/lib/career-memory-types";
import {
  buildCareerMemoryFromGuidedCard,
  GUIDED_QUESTION_CARDS,
} from "@/lib/web-ai-prompt";

export interface GuidedQuestionCardsModalProps {
  open: boolean;
  onClose: () => void;
  roleOptions?: LinkedRoleOption[];
  defaultCardId?: string;
  onMemoryCreated?: (memory: CareerMemoryRecord) => void;
}

const EMPTY_ROLE_OPTIONS: LinkedRoleOption[] = [];

export function GuidedQuestionCardsModal({
  open,
  onClose,
  roleOptions = EMPTY_ROLE_OPTIONS,
  defaultCardId,
  onMemoryCreated,
}: GuidedQuestionCardsModalProps) {
  const initialCard =
    GUIDED_QUESTION_CARDS.find((c) => c.id === defaultCardId) ??
    GUIDED_QUESTION_CARDS[0];

  const [selectedCardId, setSelectedCardId] = useState(initialCard.id);
  const [title, setTitle] = useState("");
  const [selectedRoleLabel, setSelectedRoleLabel] = useState(
    roleOptions[0]?.label ?? ""
  );
  const [linkedRole, setLinkedRole] = useState(roleOptions[0]?.role ?? "");
  const [linkedCompany, setLinkedCompany] = useState(
    roleOptions[0]?.company ?? ""
  );
  const [context, setContext] = useState("");
  const [actionsAndDecisions, setActionsAndDecisions] = useState("");
  const [questionPrompt, setQuestionPrompt] = useState(
    initialCard.defaultQuestionPrompt ?? ""
  );
  const [answer, setAnswer] = useState("");
  const [skillsText, setSkillsText] = useState("");
  const [metrics, setMetrics] = useState<VerifiedMetric[]>([
    { value: "", label: "", timeframe: "" },
  ]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  if (!open) return null;

  const activeCard =
    GUIDED_QUESTION_CARDS.find((c) => c.id === selectedCardId) ??
    GUIDED_QUESTION_CARDS[0];

  const selectCard = (cardId: string) => {
    const next =
      GUIDED_QUESTION_CARDS.find((c) => c.id === cardId) ??
      GUIDED_QUESTION_CARDS[0];
    setSelectedCardId(next.id);
    setQuestionPrompt(next.defaultQuestionPrompt ?? "");
    setError(null);
    setSuccessMessage(null);
  };

  const handleRolePresetChange = (label: string) => {
    setSelectedRoleLabel(label);
    const matched = roleOptions.find((opt) => opt.label === label);
    if (matched) {
      setLinkedRole(matched.role);
      setLinkedCompany(matched.company);
    }
  };

  const updateMetric = (
    idx: number,
    field: keyof VerifiedMetric,
    val: string
  ) => {
    setMetrics((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: val } : row))
    );
  };

  const addMetricRow = () => {
    setMetrics((prev) => [...prev, { value: "", label: "", timeframe: "" }]);
  };

  const removeMetricRow = (idx: number) => {
    setMetrics((prev) => prev.filter((_, i) => i !== idx));
  };

  const resetFieldsForNextCard = () => {
    setTitle("");
    setContext("");
    setActionsAndDecisions("");
    setAnswer("");
    setSkillsText("");
    setMetrics([{ value: "", label: "", timeframe: "" }]);
  };

  const handleSave = async () => {
    setError(null);
    setSuccessMessage(null);

    const cleanedMetrics = metrics
      .map((m) => ({
        value: m.value.trim(),
        label: m.label.trim(),
        ...(m.timeframe?.trim() ? { timeframe: m.timeframe.trim() } : {}),
      }))
      .filter((m) => m.value || m.label);

    for (const m of cleanedMetrics) {
      if (!m.value || !m.label) {
        setError("Each verified metric needs both a value and a label.");
        return;
      }
    }

    const skills = skillsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    let payload;
    try {
      payload = buildCareerMemoryFromGuidedCard({
        cardId: activeCard.id,
        title: title.trim() || null,
        linkedCompany: linkedCompany.trim() || null,
        linkedRole: linkedRole.trim() || null,
        context: context.trim() || null,
        actionsAndDecisions: actionsAndDecisions.trim() || null,
        questionPrompt: questionPrompt.trim() || null,
        answer: answer.trim() || null,
        verifiedMetrics: cleanedMetrics,
        skills,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Check required fields before saving."
      );
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/career-memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.memory) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "Could not save Career Memory card."
        );
        return;
      }
      const saved = data.memory as CareerMemoryRecord;
      onMemoryCreated?.(saved);
      resetFieldsForNextCard();
      setSuccessMessage(
        `Saved verified Career Memory card "${
          saved.title ?? saved.questionPrompt ?? "Card"
        }". Ready for future job-ranked prompts and Tailoring Sessions.`
      );
    } catch {
      setError("Network error while saving Career Memory card.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-3 backdrop-blur-xs sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Guided Question Cards ($0)"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-line bg-[#F8FBFE] shadow-2xl">
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-white px-5 py-4 sm:px-6">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                $0 Built-In · No API key required
              </span>
            </div>
            <h2 className="mt-0.5 font-display text-base font-bold text-ink sm:text-lg">
              Guided Question Cards
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Guided Question Cards"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-white text-slate transition-colors hover:border-ink/25 hover:bg-surface-raised hover:text-ink"
          >
            ✕
          </button>
        </header>

        {/* Two-column body: Card Deck + Structured Capture Form */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[290px_1fr]">
          {/* Card Deck */}
          <aside className="overflow-y-auto border-b border-line bg-white p-4 lg:border-b-0 lg:border-r space-y-2">
            <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate">
              Pick a Guided Card
            </p>
            {GUIDED_QUESTION_CARDS.map((card) => {
              const isSelected = card.id === activeCard.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => selectCard(card.id)}
                  className={`w-full rounded-2xl border p-3 text-left transition-colors ${
                    isSelected
                      ? "border-sky-deep bg-sky-soft/45 ring-1 ring-sky-deep/20"
                      : "border-line bg-surface-raised/40 hover:border-sky-deep/35 hover:bg-white"
                  }`}
                >
                  <span className="inline-block rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-sky-deep">
                    {card.badge}
                  </span>
                  <div className="mt-1 text-xs font-bold text-ink">
                    {card.label}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate">
                    {card.summary}
                  </p>
                </button>
              );
            })}
          </aside>

          {/* Form */}
          <div className="overflow-y-auto p-5 sm:p-6 space-y-4">
            {successMessage && (
              <div
                role="status"
                className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800"
              >
                ✓ {successMessage}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
              >
                {error}
              </div>
            )}

            <div className="rounded-2xl border border-line bg-white p-5 shadow-2xs space-y-4">
              <div>
                <span className="rounded-full bg-sky-soft px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-deep">
                  {activeCard.badge}
                </span>
                <h3 className="mt-1.5 font-display text-base font-bold text-ink">
                  {activeCard.label}
                </h3>
                <p className="mt-0.5 text-xs text-slate">{activeCard.summary}</p>
              </div>

              {/* Linked role selector */}
              {roleOptions.length > 0 && (
                <div>
                  <label
                    htmlFor="guided-card-role-preset"
                    className="mb-1 block text-xs font-semibold text-ink"
                  >
                    Link to Active Resume Role (optional)
                  </label>
                  <select
                    id="guided-card-role-preset"
                    value={selectedRoleLabel}
                    onChange={(e) => handleRolePresetChange(e.target.value)}
                    className={SELECT_FIELD}
                  >
                    <option value="">Select a role or fill manually below</option>
                    {roleOptions.map((opt) => (
                      <option key={opt.label} value={opt.label}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="guided-card-role"
                    className="mb-1 block text-xs font-semibold text-ink"
                  >
                    Role (optional)
                  </label>
                  <input
                    id="guided-card-role"
                    type="text"
                    value={linkedRole}
                    onChange={(e) => setLinkedRole(e.target.value)}
                    placeholder="e.g. Senior Data Analyst"
                    className={FIELD}
                  />
                </div>
                <div>
                  <label
                    htmlFor="guided-card-company"
                    className="mb-1 block text-xs font-semibold text-ink"
                  >
                    Company (optional)
                  </label>
                  <input
                    id="guided-card-company"
                    type="text"
                    value={linkedCompany}
                    onChange={(e) => setLinkedCompany(e.target.value)}
                    placeholder="e.g. Konfío"
                    className={FIELD}
                  />
                </div>
              </div>

              {activeCard.kind === "experience_story" ? (
                <>
                  <div>
                    <label
                      htmlFor="guided-card-title"
                      className="mb-1 block text-xs font-semibold text-ink"
                    >
                      Story Title
                    </label>
                    <input
                      id="guided-card-title"
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={activeCard.prompts.titlePlaceholder}
                      className={FIELD}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="guided-card-context"
                      className="mb-1 block text-xs font-semibold text-ink"
                    >
                      1. {activeCard.prompts.contextPrompt}
                    </label>
                    <textarea
                      id="guided-card-context"
                      rows={3}
                      value={context}
                      onChange={(e) => setContext(e.target.value)}
                      placeholder="Describe the scope, constraints, and stakes…"
                      className={FIELD}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="guided-card-actions"
                      className="mb-1 block text-xs font-semibold text-ink"
                    >
                      2. {activeCard.prompts.actionsPrompt}
                    </label>
                    <textarea
                      id="guided-card-actions"
                      rows={3}
                      value={actionsAndDecisions}
                      onChange={(e) => setActionsAndDecisions(e.target.value)}
                      placeholder="Describe the design choices, trade-offs, and tools you owned…"
                      className={FIELD}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label
                      htmlFor="guided-card-question"
                      className="mb-1 block text-xs font-semibold text-ink"
                    >
                      Application / Interview Question
                    </label>
                    <input
                      id="guided-card-question"
                      type="text"
                      value={questionPrompt}
                      onChange={(e) => setQuestionPrompt(e.target.value)}
                      className={FIELD}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="guided-card-answer"
                      className="mb-1 block text-xs font-semibold text-ink"
                    >
                      Your Verified Reusable Answer
                    </label>
                    <p className="mb-1 text-[11px] text-slate">
                      {activeCard.prompts.answerPrompt}
                    </p>
                    <textarea
                      id="guided-card-answer"
                      rows={4}
                      value={answer}
                      onChange={(e) => setAnswer(e.target.value)}
                      placeholder="Write a concise, truthful answer you can reuse across applications…"
                      className={FIELD}
                    />
                  </div>
                </>
              )}

              {/* Verified Metrics */}
              <div className="space-y-2 rounded-xl border border-line bg-[#F8FBFE] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-ink">
                      Verified Metrics
                    </span>
                    <p className="text-[11px] text-slate">
                      {activeCard.prompts.metricHint}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addMetricRow}
                    className="rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-sky-deep hover:bg-sky-soft/40"
                  >
                    + Metric
                  </button>
                </div>

                {metrics.map((m, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-[90px_1fr_90px_28px] items-center gap-2"
                  >
                    <input
                      type="text"
                      aria-label={`Guided metric ${idx + 1} value`}
                      placeholder="42%"
                      value={m.value}
                      onChange={(e) => updateMetric(idx, "value", e.target.value)}
                      className={FIELD}
                    />
                    <input
                      type="text"
                      aria-label={`Guided metric ${idx + 1} label`}
                      placeholder="warehouse cost drop"
                      value={m.label}
                      onChange={(e) => updateMetric(idx, "label", e.target.value)}
                      className={FIELD}
                    />
                    <input
                      type="text"
                      aria-label={`Guided metric ${idx + 1} timeframe`}
                      placeholder="Q3 2025"
                      value={m.timeframe ?? ""}
                      onChange={(e) =>
                        updateMetric(idx, "timeframe", e.target.value)
                      }
                      className={FIELD}
                    />
                    <button
                      type="button"
                      onClick={() => removeMetricRow(idx)}
                      aria-label={`Remove metric ${idx + 1}`}
                      className="text-slate hover:text-rose-600"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>

              {/* Skills */}
              <div>
                <label
                  htmlFor="guided-card-skills"
                  className="mb-1 block text-xs font-semibold text-ink"
                >
                  Skills &amp; Tools (comma-separated)
                </label>
                <input
                  id="guided-card-skills"
                  type="text"
                  value={skillsText}
                  onChange={(e) => setSkillsText(e.target.value)}
                  placeholder="SQL, Python, dbt, Snowflake, Airflow"
                  className={FIELD}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line bg-white px-5 py-3.5 sm:px-6">
          <p className="text-xs text-slate">
            Saved directly as a Verified Career Memory card — zero external AI or API key needed.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-slate hover:text-ink"
            >
              Close
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded-full bg-sky-deep px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save Verified Career Memory"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
