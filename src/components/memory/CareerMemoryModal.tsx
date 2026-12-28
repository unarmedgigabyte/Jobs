"use client";

import { useEffect, useState } from "react";
import { FIELD, LABEL, SELECT_FIELD } from "@/lib/field-styles";
import { TechnicalSkillsInput } from "@/components/cv/TechnicalSkillsInput";
import {
  CROSS_CAREER_GROUP_LABEL,
  extractSkillsFromStoryText,
  getMemoryExtraNotes,
  getMemoryMetrics,
  getMemorySummary,
  normalizeMemorySkills,
  type CareerMemoryRecord,
  type CareerMemoryStatus,
  type LinkedRoleOption,
} from "@/lib/career-memory-types";

export interface CareerMemoryFormValues {
  kind: "experience_story";
  title: string;
  linkedCompany: string;
  linkedRole: string;
  summary: string;
  metrics: string[];
  extraNotes: string;
  skills: string[];
  autoExtractSkills: boolean;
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
  const [title, setTitle] = useState(() => editingMemory?.title ?? "");
  const [linkedCompany, setLinkedCompany] = useState(
    () => editingMemory?.linkedCompany ?? ""
  );
  const [linkedRole, setLinkedRole] = useState(
    () => editingMemory?.linkedRole ?? ""
  );
  const [selectedRoleKey, setSelectedRoleKey] = useState(() =>
    editingMemory
      ? findMatchingRoleOptionKey(
          roleOptions,
          editingMemory.linkedCompany ?? "",
          editingMemory.linkedRole ?? ""
        )
      : ""
  );
  const [summary, setSummary] = useState(() =>
    editingMemory ? getMemorySummary(editingMemory) : ""
  );
  const [metrics, setMetrics] = useState<string[]>(() =>
    editingMemory ? getMemoryMetrics(editingMemory) : []
  );
  const [extraNotes, setExtraNotes] = useState(() =>
    editingMemory ? getMemoryExtraNotes(editingMemory) : ""
  );
  const [skills, setSkills] = useState<string[]>(() =>
    editingMemory ? [...editingMemory.skills] : []
  );
  const [dismissedSkills, setDismissedSkills] = useState<Set<string>>(
    () => new Set()
  );
  const [status, setStatus] = useState<CareerMemoryStatus>(
    () => editingMemory?.status ?? "verified"
  );
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    setDismissedSkills(new Set());
    if (editingMemory) {
      setTitle(editingMemory.title ?? "");
      const comp = editingMemory.linkedCompany ?? "";
      const role = editingMemory.linkedRole ?? "";
      setLinkedCompany(comp);
      setLinkedRole(role);
      setSelectedRoleKey(findMatchingRoleOptionKey(roleOptions, comp, role));
      setSummary(getMemorySummary(editingMemory));
      setMetrics(getMemoryMetrics(editingMemory));
      setExtraNotes(getMemoryExtraNotes(editingMemory));
      setSkills(editingMemory.skills);
      setStatus(editingMemory.status);
    } else {
      setTitle("");
      setLinkedCompany("");
      setLinkedRole("");
      setSelectedRoleKey("");
      setSummary("");
      setMetrics([]);
      setExtraNotes("");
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

  const syncAutoExtractedSkills = (
    nextTitle: string,
    nextSummary: string,
    nextMetrics: readonly string[],
    nextExtraNotes: string
  ) => {
    const corpus = [nextTitle, nextSummary, ...nextMetrics, nextExtraNotes]
      .filter(Boolean)
      .join("\n");
    const detected = extractSkillsFromStoryText(corpus).filter(
      (skill) => !dismissedSkills.has(skill.toLowerCase())
    );
    if (detected.length === 0) return;
    setSkills((prev) => normalizeMemorySkills([...prev, ...detected]));
  };

  const removeSkill = (target: string) => {
    setDismissedSkills((prev) => {
      const next = new Set(prev);
      next.add(target.toLowerCase());
      return next;
    });
    setSkills((prev) => prev.filter((s) => s !== target));
  };

  const addMetricRow = () => {
    setMetrics((prev) => [...prev, ""]);
  };

  const updateMetricRow = (index: number, val: string) => {
    setMetrics((prev) => prev.map((item, idx) => (idx === index ? val : item)));
  };

  const removeMetricRow = (index: number) => {
    setMetrics((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const cleanTitle = title.trim();
    const cleanSummary = summary.trim();
    const cleanExtraNotes = extraNotes.trim();

    if (!cleanTitle) {
      setLocalError("Please enter a title for this Experience Story.");
      return;
    }
    if (!cleanSummary && !cleanExtraNotes) {
      setLocalError("Please add a Summary for this Experience Story.");
      return;
    }

    const cleanedMetrics = metrics
      .map((line) => line.trim().replace(/\s+/g, " "))
      .filter(Boolean);

    const corpus = [cleanTitle, cleanSummary, ...cleanedMetrics, cleanExtraNotes]
      .filter(Boolean)
      .join("\n");
    const autoExtracted = extractSkillsFromStoryText(corpus).filter(
      (skill) => !dismissedSkills.has(skill.toLowerCase())
    );
    const finalSkills = normalizeMemorySkills([...skills, ...autoExtracted]);

    await onSubmit({
      kind: "experience_story",
      title: cleanTitle,
      linkedCompany: linkedCompany.trim(),
      linkedRole: linkedRole.trim(),
      summary: cleanSummary,
      metrics: cleanedMetrics,
      extraNotes: cleanExtraNotes,
      skills: finalSkills,
      autoExtractSkills: false,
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
              {editingMemory ? "Edit Experience Story" : "Add Experience Story"}
            </h2>
            <p className="text-xs text-slate">
              Capture structured proof points once to ground every Tailoring
              Session.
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

          {/* Story Title */}
          <div>
            <label htmlFor="memory-title" className={LABEL}>
              Story Title *
            </label>
            <input
              id="memory-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() =>
                syncAutoExtractedSkills(title, summary, metrics, extraNotes)
              }
              placeholder="e.g. Migrated analytics warehouse to BigQuery + dbt"
              className={FIELD}
            />
          </div>

          {/* Optional Linked Role & Company (Blank = Cross-Career) */}
          <div className="space-y-3 rounded-2xl border border-line bg-surface-raised/60 p-4">
            <div>
              <label htmlFor="memory-role-selector" className={LABEL}>
                Linked Role &amp; Company (optional — blank ={" "}
                {CROSS_CAREER_GROUP_LABEL})
                {activeResumeName ? ` · ${activeResumeName}` : ""}
              </label>
              <select
                id="memory-role-selector"
                value={selectedRoleKey}
                onChange={(e) => handleRoleSelectChange(e.target.value)}
                className={SELECT_FIELD}
              >
                <option value="">
                  {CROSS_CAREER_GROUP_LABEL} (Not linked to a specific role)
                </option>
                {roleOptions.map((opt, idx) => (
                  <option
                    key={`${opt.company}-${opt.role}`}
                    value={`opt:${idx}`}
                  >
                    {opt.label}
                  </option>
                ))}
                <option value="__custom__">Custom company / role…</option>
              </select>
            </div>

            {(selectedRoleKey === "__custom__" ||
              selectedRoleKey.startsWith("opt:") ||
              linkedCompany ||
              linkedRole) && (
              <div className="grid gap-3 sm:grid-cols-2">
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
              </div>
            )}
          </div>

          {/* 1. Summary */}
          <div>
            <label htmlFor="memory-summary" className={LABEL}>
              Summary *
            </label>
            <textarea
              id="memory-summary"
              rows={4}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              onBlur={() =>
                syncAutoExtractedSkills(title, summary, metrics, extraNotes)
              }
              placeholder="Summarize the situation, what you owned, key trade-offs, and the outcome…"
              className={FIELD}
            />
          </div>

          {/* 2. Metrics (1-line bullets, no 3-field split or date) */}
          <div className="space-y-3 rounded-2xl border border-line bg-surface-raised/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="block text-xs font-semibold text-ink">
                  Metrics
                </span>
                <span className="text-[11px] text-slate">
                  Simple 1-line verified outcomes the Tailoring Harness can cite
                  truthfully.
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
                No metrics added yet. Add 1-line outcomes like &quot;Cut
                BigQuery spend by 42%&quot; or &quot;Reduced p99 latency to
                &lt;120ms&quot;.
              </p>
            ) : (
              <div className="space-y-2">
                {metrics.map((metricLine, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      aria-label={`Metric ${idx + 1}`}
                      value={metricLine}
                      onChange={(e) => updateMetricRow(idx, e.target.value)}
                      onBlur={() =>
                        syncAutoExtractedSkills(
                          title,
                          summary,
                          metrics,
                          extraNotes
                        )
                      }
                      placeholder="e.g. Cut warehouse compute spend by 42%"
                      className={FIELD}
                    />
                    <button
                      type="button"
                      onClick={() => removeMetricRow(idx)}
                      aria-label={`Remove metric ${idx + 1}`}
                      className="shrink-0 rounded-xl border border-line bg-white px-2.5 py-2 text-xs text-slate transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 3. Extra Notes / Fit Angle */}
          <div>
            <label htmlFor="memory-extra-notes" className={LABEL}>
              Extra Notes / Fit Angle
            </label>
            <textarea
              id="memory-extra-notes"
              rows={3}
              value={extraNotes}
              onChange={(e) => setExtraNotes(e.target.value)}
              onBlur={() =>
                syncAutoExtractedSkills(title, summary, metrics, extraNotes)
              }
              placeholder="Strengths, positioning angle, target roles this story shines for, or extra context…"
              className={FIELD}
            />
          </div>

          {/* Skills with Taxonomy Autocomplete + Auto-Extraction */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className={LABEL}>Skills &amp; Technologies</span>
              <span className="text-[11px] text-slate">
                Auto-extracted from story text · edit with autocomplete
              </span>
            </div>

            <TechnicalSkillsInput
              existingSkills={skills}
              onAddSkills={(nextSkills) => {
                setDismissedSkills((prev) => {
                  const next = new Set(prev);
                  for (const s of nextSkills) next.delete(s.toLowerCase());
                  return next;
                });
                setSkills(normalizeMemorySkills(nextSkills));
              }}
              placeholder="Add or search skills (e.g. BigQuery, dbt, Python) and press Enter"
            />

            {skills.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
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
                Only Verified Experience Stories are cited during Tailoring
                Sessions.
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
                  : "Save Story"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
