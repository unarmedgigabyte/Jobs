"use client";

import { useEffect, useState } from "react";
import { FIELD, LABEL, SELECT_FIELD } from "@/lib/field-styles";
import type {
  CareerMemoryKind,
  CareerMemoryRecord,
  CareerMemoryStatus,
  LinkedRoleOption,
  VerifiedMetric,
} from "@/lib/career-memory-types";

export interface CareerMemoryFormValues {
  kind: CareerMemoryKind;
  title: string;
  linkedCompany: string;
  linkedRole: string;
  context: string;
  actionsAndDecisions: string;
  questionPrompt: string;
  answer: string;
  verifiedMetrics: VerifiedMetric[];
  skills: string[];
  status: CareerMemoryStatus;
}

export interface CareerMemoryModalProps {
  open: boolean;
  editingMemory: CareerMemoryRecord | null;
  roleOptions: LinkedRoleOption[];
  activeResumeName?: string | null;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (values: CareerMemoryFormValues) => Promise<void>;
}

interface MetricDraft {
  value: string;
  label: string;
  timeframe: string;
}

function findMatchingRoleOptionKey(
  roleOptions: LinkedRoleOption[],
  company: string,
  role: string
): string {
  const c = company.trim().toLowerCase();
  const r = role.trim().toLowerCase();
  if (!c && !r) return "";
  const idx = roleOptions.findIndex(
    (opt) => opt.company.toLowerCase() === c && opt.role.toLowerCase() === r
  );
  return idx >= 0 ? `opt:${idx}` : "__custom__";
}

export function CareerMemoryModal({
  open,
  editingMemory,
  roleOptions,
  activeResumeName,
  saving,
  error,
  onClose,
  onSubmit,
}: CareerMemoryModalProps) {
  const [kind, setKind] = useState<CareerMemoryKind>("experience_story");
  const [title, setTitle] = useState("");
  const [linkedCompany, setLinkedCompany] = useState("");
  const [linkedRole, setLinkedRole] = useState("");
  const [selectedRoleKey, setSelectedRoleKey] = useState("");
  const [context, setContext] = useState("");
  const [actionsAndDecisions, setActionsAndDecisions] = useState("");
  const [questionPrompt, setQuestionPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [metrics, setMetrics] = useState<MetricDraft[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [skillInput, setSkillInput] = useState("");
  const [status, setStatus] = useState<CareerMemoryStatus>("verified");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    setSkillInput("");
    if (editingMemory) {
      setKind(editingMemory.kind);
      setTitle(editingMemory.title ?? "");
      const comp = editingMemory.linkedCompany ?? "";
      const role = editingMemory.linkedRole ?? "";
      setLinkedCompany(comp);
      setLinkedRole(role);
      setSelectedRoleKey(findMatchingRoleOptionKey(roleOptions, comp, role));
      setContext(editingMemory.context ?? "");
      setActionsAndDecisions(editingMemory.actionsAndDecisions ?? "");
      setQuestionPrompt(editingMemory.questionPrompt ?? "");
      setAnswer(editingMemory.answer ?? "");
      setMetrics(
        editingMemory.verifiedMetrics.map((m) => ({
          value: m.value,
          label: m.label,
          timeframe: m.timeframe ?? "",
        }))
      );
      setSkills(editingMemory.skills);
      setStatus(editingMemory.status);
    } else {
      setKind("experience_story");
      setTitle("");
      setLinkedCompany("");
      setLinkedRole("");
      setSelectedRoleKey("");
      setContext("");
      setActionsAndDecisions("");
      setQuestionPrompt("");
      setAnswer("");
      setMetrics([]);
      setSkills([]);
      setStatus("verified");
    }
  }, [open, editingMemory, roleOptions]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) {
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const handleRoleSelectChange = (value: string) => {
    setSelectedRoleKey(value);
    if (!value) {
      setLinkedCompany("");
      setLinkedRole("");
      return;
    }
    if (value === "__custom__") {
      return;
    }
    const idx = Number(value.replace("opt:", ""));
    const chosen = roleOptions[idx];
    if (chosen) {
      setLinkedCompany(chosen.company);
      setLinkedRole(chosen.role);
    }
  };

  const addSkillTokens = (raw: string) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setSkills((prev) => {
      const seen = new Set(prev.map((s) => s.toLowerCase()));
      const next = [...prev];
      for (const part of parts) {
        if (!seen.has(part.toLowerCase())) {
          seen.add(part.toLowerCase());
          next.push(part);
        }
      }
      return next;
    });
    setSkillInput("");
  };

  const removeSkill = (target: string) => {
    setSkills((prev) => prev.filter((s) => s !== target));
  };

  const addMetricRow = () => {
    setMetrics((prev) => [...prev, { value: "", label: "", timeframe: "" }]);
  };

  const updateMetricRow = (
    index: number,
    field: keyof MetricDraft,
    val: string
  ) => {
    setMetrics((prev) =>
      prev.map((item, idx) =>
        idx === index ? { ...item, [field]: val } : item
      )
    );
  };

  const removeMetricRow = (index: number) => {
    setMetrics((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (kind === "experience_story") {
      if (!title.trim()) {
        setLocalError("Please enter a title for this Experience Story.");
        return;
      }
      if (!context.trim() && !actionsAndDecisions.trim()) {
        setLocalError(
          "Please describe the context or your actions and technical decisions."
        );
        return;
      }
    } else {
      if (!questionPrompt.trim()) {
        setLocalError("Please enter the application question prompt.");
        return;
      }
      if (!answer.trim()) {
        setLocalError("Please enter your reusable answer.");
        return;
      }
    }

    const cleanedMetrics: VerifiedMetric[] = [];
    for (let i = 0; i < metrics.length; i++) {
      const row = metrics[i];
      const val = row.value.trim();
      const lbl = row.label.trim();
      const tf = row.timeframe.trim();
      if (!val && !lbl && !tf) continue;
      if (!val || !lbl) {
        setLocalError(
          `Verified metric #${i + 1} needs both a value (e.g. "42%") and a label.`
        );
        return;
      }
      cleanedMetrics.push(
        tf ? { value: val, label: lbl, timeframe: tf } : { value: val, label: lbl }
      );
    }

    const pendingSkills = skillInput.trim()
      ? [
          ...skills,
          ...skillInput
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        ]
      : skills;

    await onSubmit({
      kind,
      title: title.trim(),
      linkedCompany: linkedCompany.trim(),
      linkedRole: linkedRole.trim(),
      context: context.trim(),
      actionsAndDecisions: actionsAndDecisions.trim(),
      questionPrompt: questionPrompt.trim(),
      answer: answer.trim(),
      verifiedMetrics: cleanedMetrics,
      skills: pendingSkills,
      status,
    });
  };

  const shownError = localError || error;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="career-memory-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-line bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h2
              id="career-memory-modal-title"
              className="font-display text-lg font-bold text-ink"
            >
              {editingMemory ? "Edit Career Memory" : "Add Career Memory"}
            </h2>
            <p className="text-xs text-slate">
              Store verified stories and reusable answers once for Tailoring
              Sessions and Application Autofill.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close modal"
            className="rounded-full p-2 text-slate transition-colors hover:bg-surface-raised hover:text-ink disabled:opacity-50"
          >
            ✕
          </button>
        </div>

        <form
          onSubmit={handleFormSubmit}
          className="flex-1 space-y-5 overflow-y-auto px-6 py-5"
        >
          {shownError && (
            <div
              role="alert"
              className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {shownError}
            </div>
          )}

          {/* 2-Kind Switcher */}
          <div>
            <span className={LABEL}>Memory Kind</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setKind("experience_story")}
                className={`rounded-2xl border px-4 py-2.5 text-left transition-colors ${
                  kind === "experience_story"
                    ? "border-sky-deep bg-sky-soft/70 text-sky-deep"
                    : "border-line bg-white text-slate hover:border-ink/20 hover:text-ink"
                }`}
              >
                <div className="text-sm font-semibold">Experience Story</div>
                <div className="text-[11px] opacity-80">
                  Project scope, decisions &amp; verified metrics
                </div>
              </button>
              <button
                type="button"
                onClick={() => setKind("reusable_answer")}
                className={`rounded-2xl border px-4 py-2.5 text-left transition-colors ${
                  kind === "reusable_answer"
                    ? "border-sky-deep bg-sky-soft/70 text-sky-deep"
                    : "border-line bg-white text-slate hover:border-ink/20 hover:text-ink"
                }`}
              >
                <div className="text-sm font-semibold">Reusable Answer</div>
                <div className="text-[11px] opacity-80">
                  Vetted answer for open-ended ATS prompts
                </div>
              </button>
            </div>
          </div>

          {kind === "experience_story" ? (
            <>
              <div>
                <label htmlFor="memory-title" className={LABEL}>
                  Story Title *
                </label>
                <input
                  id="memory-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Migrated analytics warehouse to BigQuery + dbt"
                  className={FIELD}
                />
              </div>

              {/* Linked Role & Company from Active Resume */}
              <div className="space-y-3 rounded-2xl border border-line bg-surface-raised/60 p-4">
                <div>
                  <label htmlFor="memory-role-selector" className={LABEL}>
                    Linked Role &amp; Company
                    {activeResumeName
                      ? ` (from Active Resume: ${activeResumeName})`
                      : " (from Active Resume)"}
                  </label>
                  <select
                    id="memory-role-selector"
                    value={selectedRoleKey}
                    onChange={(e) => handleRoleSelectChange(e.target.value)}
                    className={SELECT_FIELD}
                  >
                    <option value="">Not linked to a specific role</option>
                    {roleOptions.map((opt, idx) => (
                      <option key={`${opt.company}-${opt.role}`} value={`opt:${idx}`}>
                        {opt.label}
                      </option>
                    ))}
                    <option value="__custom__">
                      Custom company / role…
                    </option>
                  </select>
                </div>

                {(selectedRoleKey === "__custom__" ||
                  selectedRoleKey.startsWith("opt:") ||
                  linkedCompany ||
                  linkedRole) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="memory-company" className={LABEL}>
                        Company
                      </label>
                      <input
                        id="memory-company"
                        type="text"
                        value={linkedCompany}
                        onChange={(e) => {
                          setLinkedCompany(e.target.value);
                          setSelectedRoleKey("__custom__");
                        }}
                        placeholder="e.g. Kavak"
                        className={FIELD}
                      />
                    </div>
                    <div>
                      <label htmlFor="memory-role" className={LABEL}>
                        Role Title
                      </label>
                      <input
                        id="memory-role"
                        type="text"
                        value={linkedRole}
                        onChange={(e) => {
                          setLinkedRole(e.target.value);
                          setSelectedRoleKey("__custom__");
                        }}
                        placeholder="e.g. Senior Analytics Engineer"
                        className={FIELD}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="memory-context" className={LABEL}>
                  Context &amp; Scope
                </label>
                <textarea
                  id="memory-context"
                  rows={3}
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                  placeholder="What problem, scale, or team constraint did you inherit?"
                  className={FIELD}
                />
              </div>

              <div>
                <label htmlFor="memory-actions" className={LABEL}>
                  Actions &amp; Technical Decisions
                </label>
                <textarea
                  id="memory-actions"
                  rows={3}
                  value={actionsAndDecisions}
                  onChange={(e) => setActionsAndDecisions(e.target.value)}
                  placeholder="What trade-offs, architecture choices, and execution steps did you lead?"
                  className={FIELD}
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <label htmlFor="memory-question-prompt" className={LABEL}>
                  Application Question Prompt *
                </label>
                <input
                  id="memory-question-prompt"
                  type="text"
                  value={questionPrompt}
                  onChange={(e) => setQuestionPrompt(e.target.value)}
                  placeholder="e.g. What is the best system you built and why?"
                  className={FIELD}
                />
              </div>

              <div>
                <label htmlFor="memory-answer" className={LABEL}>
                  Reusable Answer *
                </label>
                <textarea
                  id="memory-answer"
                  rows={5}
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  placeholder="Write your vetted, factual answer ready for future ATS forms..."
                  className={FIELD}
                />
              </div>
            </>
          )}

          {/* Structured Verified Metrics Editor */}
          <div className="space-y-3 rounded-2xl border border-line bg-surface-raised/50 p-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="block text-xs font-semibold text-ink">
                  Verified Metrics
                </span>
                <span className="text-[11px] text-slate">
                  Structured numbers the Tailoring Harness can cite without
                  hallucinating.
                </span>
              </div>
              <button
                type="button"
                onClick={addMetricRow}
                className="rounded-full border border-sky-deep/30 bg-white px-3 py-1 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft"
              >
                + Add Metric
              </button>
            </div>

            {metrics.length === 0 ? (
              <p className="text-xs text-slate">
                No metrics added yet. Add concrete outcomes like &quot;42%&quot;
                + &quot;p95 query latency reduction&quot;.
              </p>
            ) : (
              <div className="space-y-2.5">
                {metrics.map((metric, idx) => (
                  <div
                    key={idx}
                    className="grid gap-2 rounded-xl border border-line bg-white p-3 sm:grid-cols-[110px_1fr_120px_auto]"
                  >
                    <input
                      type="text"
                      aria-label={`Metric ${idx + 1} value`}
                      value={metric.value}
                      onChange={(e) =>
                        updateMetricRow(idx, "value", e.target.value)
                      }
                      placeholder="Value (42%)"
                      className={FIELD}
                    />
                    <input
                      type="text"
                      aria-label={`Metric ${idx + 1} label`}
                      value={metric.label}
                      onChange={(e) =>
                        updateMetricRow(idx, "label", e.target.value)
                      }
                      placeholder="Outcome label (cost reduction)"
                      className={FIELD}
                    />
                    <input
                      type="text"
                      aria-label={`Metric ${idx + 1} timeframe`}
                      value={metric.timeframe}
                      onChange={(e) =>
                        updateMetricRow(idx, "timeframe", e.target.value)
                      }
                      placeholder="Q2 2025 (opt)"
                      className={FIELD}
                    />
                    <button
                      type="button"
                      onClick={() => removeMetricRow(idx)}
                      aria-label={`Remove metric ${idx + 1}`}
                      className="rounded-xl border border-line px-2.5 py-2 text-xs text-slate transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Skills Chips Editor */}
          <div>
            <label htmlFor="memory-skills-input" className={LABEL}>
              Skills &amp; Technologies
            </label>
            <div className="flex gap-2">
              <input
                id="memory-skills-input"
                type="text"
                value={skillInput}
                onChange={(e) => setSkillInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addSkillTokens(skillInput);
                  }
                }}
                placeholder="Type a skill (e.g. BigQuery, dbt, Python) and press Enter"
                className={FIELD}
              />
              <button
                type="button"
                onClick={() => addSkillTokens(skillInput)}
                className="shrink-0 rounded-xl border border-line bg-white px-4 py-2 text-xs font-semibold text-ink transition-colors hover:bg-surface-raised"
              >
                Add
              </button>
            </div>
            {skills.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {skills.map((skill) => (
                  <span
                    key={skill}
                    className="inline-flex items-center gap-1.5 rounded-full bg-sky-soft px-3 py-1 text-xs font-medium text-sky-deep"
                  >
                    {skill}
                    <button
                      type="button"
                      onClick={() => removeSkill(skill)}
                      aria-label={`Remove skill ${skill}`}
                      className="text-sky-deep/70 hover:text-sky-deep"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Verification Status */}
          <div className="flex items-center justify-between rounded-2xl border border-line bg-white px-4 py-3">
            <div>
              <div className="text-xs font-semibold text-ink">
                Verification Status
              </div>
              <div className="text-[11px] text-slate">
                Only Verified Career Memories are cited during Tailoring
                Sessions and Application Autofill.
              </div>
            </div>
            <div className="flex rounded-full border border-line bg-surface-raised p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setStatus("verified")}
                className={`rounded-full px-3 py-1 transition-colors ${
                  status === "verified"
                    ? "bg-sky-deep text-white"
                    : "text-slate hover:text-ink"
                }`}
              >
                Verified
              </button>
              <button
                type="button"
                onClick={() => setStatus("draft")}
                className={`rounded-full px-3 py-1 transition-colors ${
                  status === "draft"
                    ? "bg-amber-500 text-white"
                    : "text-slate hover:text-ink"
                }`}
              >
                Draft
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-line pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-surface-raised disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              aria-busy={saving || undefined}
              className="inline-flex items-center gap-2 rounded-full bg-sky-deep px-5 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky disabled:opacity-60"
            >
              {saving && (
                <span
                  aria-hidden="true"
                  className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white"
                />
              )}
              {saving
                ? "Saving…"
                : editingMemory
                  ? "Save Changes"
                  : "Save Memory"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
