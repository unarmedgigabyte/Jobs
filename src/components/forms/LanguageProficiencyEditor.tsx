"use client";

import { useState } from "react";
import {
  formatResumeLanguagesSummary,
  projectLanguagesForResume,
  type LanguageProficiencyEntry,
  type LanguageProficiencyLevel,
} from "@/lib/structured-resume";
import {
  addLanguageProficiencyRow,
  CEFR_LEVEL_OPTIONS,
  COMMON_LANGUAGE_OPTIONS,
  hasCustomLanguageSkillOverrides,
  removeLanguageProficiencyRow,
  updateLanguageProficiencyRowGeneral,
  updateLanguageProficiencyRowSkill,
} from "@/lib/structured-inputs";
import { BilingualCombobox } from "./BilingualCombobox";

export interface LanguageProficiencyEditorProps {
  value: LanguageProficiencyEntry[];
  onChange: (next: LanguageProficiencyEntry[]) => void;
  compact?: boolean;
}

export function LanguageProficiencyEditor({
  value,
  onChange,
  compact = false,
}: LanguageProficiencyEditorProps) {
  const [newLanguage, setNewLanguage] = useState("");
  const [newGeneral, setNewGeneral] = useState<LanguageProficiencyLevel>("B2");

  const handleAdd = () => {
    const clean = newLanguage.trim();
    if (!clean) return;
    const next = addLanguageProficiencyRow(value, clean, newGeneral);
    onChange(next);
    setNewLanguage("");
  };

  const handleQuickAdd = (language: string, level: LanguageProficiencyLevel) => {
    onChange(addLanguageProficiencyRow(value, language, level));
  };

  const projectedSummary = formatResumeLanguagesSummary(projectLanguagesForResume(value));

  const selectClass = compact
    ? "w-full rounded-xl border border-ink/15 bg-white px-2 py-1.5 text-xs text-ink transition-colors focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
    : "w-full rounded-xl border border-ink/15 bg-white px-2.5 py-2 text-xs font-medium text-ink shadow-tactile transition-colors focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft";

  return (
    <div className="space-y-4">
      {/* Add Language Row */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_165px_auto] sm:items-end">
        <BilingualCombobox
          label="Add language"
          value={newLanguage}
          onChange={setNewLanguage}
          options={COMMON_LANGUAGE_OPTIONS}
          placeholder="Search language (e.g. Spanish, English, French)..."
          compact={compact}
        />

        <div>
          <label
            className={
              compact
                ? "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate"
                : "mb-1.5 block text-xs font-medium text-slate"
            }
          >
            General level
          </label>
          <select
            aria-label="New language General CEFR level"
            value={newGeneral}
            onChange={(e) => setNewGeneral(e.target.value as LanguageProficiencyLevel)}
            className={selectClass}
          >
            {CEFR_LEVEL_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleAdd}
          disabled={!newLanguage.trim()}
          className="inline-flex h-[38px] items-center justify-center gap-1 rounded-xl bg-sky-soft px-4 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          + Add
        </button>
      </div>

      {/* Quick-add helpers when empty */}
      {value.length === 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line bg-white/80 px-3.5 py-3 text-xs text-slate">
          <span>Quick add:</span>
          <button
            type="button"
            onClick={() => handleQuickAdd("Spanish", "Native")}
            className="rounded-full border border-sky-deep/25 bg-sky-soft/50 px-2.5 py-1 text-[11px] font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
          >
            + Spanish (Native)
          </button>
          <button
            type="button"
            onClick={() => handleQuickAdd("English", "C1")}
            className="rounded-full border border-sky-deep/25 bg-sky-soft/50 px-2.5 py-1 text-[11px] font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
          >
            + English (C1)
          </button>
          <button
            type="button"
            onClick={() => handleQuickAdd("French", "B1")}
            className="rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-ink transition-colors hover:border-sky-deep/35 hover:bg-sky-soft/40"
          >
            + French (B1)
          </button>
        </div>
      )}

      {/* 4-Dimension CEFR Proficiency Grid */}
      {value.length > 0 && (
        <div className="space-y-3">
          {value.map((entry) => {
            const customized = hasCustomLanguageSkillOverrides(entry);
            return (
              <div
                key={entry.id}
                className="rounded-2xl border border-line bg-white p-3.5 shadow-2xs space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-ink">{entry.language}</span>
                    <span className="rounded-full border border-sky-deep/20 bg-sky-soft/60 px-2 py-0.5 text-[11px] font-semibold text-sky-deep">
                      {entry.general}
                    </span>
                    <span className="text-[11px] text-slate">
                      {customized ? "Custom per-skill levels" : "All skills match General"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChange(removeLanguageProficiencyRow(value, entry.id))}
                    aria-label={`Remove ${entry.language}`}
                    className="rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-50"
                  >
                    Remove
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div>
                    <label
                      htmlFor={`lang-general-${entry.id}`}
                      className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-sky-deep"
                    >
                      General
                    </label>
                    <select
                      id={`lang-general-${entry.id}`}
                      value={entry.general}
                      onChange={(e) =>
                        onChange(
                          updateLanguageProficiencyRowGeneral(
                            value,
                            entry.id,
                            e.target.value as LanguageProficiencyLevel
                          )
                        )
                      }
                      className={`${selectClass} border-sky-deep/35 bg-sky-soft/20 font-semibold`}
                    >
                      {CEFR_LEVEL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={`lang-reading-${entry.id}`}
                      className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate"
                    >
                      Reading
                    </label>
                    <select
                      id={`lang-reading-${entry.id}`}
                      value={entry.reading}
                      onChange={(e) =>
                        onChange(
                          updateLanguageProficiencyRowSkill(
                            value,
                            entry.id,
                            "reading",
                            e.target.value as LanguageProficiencyLevel
                          )
                        )
                      }
                      className={selectClass}
                    >
                      {CEFR_LEVEL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.shortLabel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={`lang-speaking-${entry.id}`}
                      className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate"
                    >
                      Speaking
                    </label>
                    <select
                      id={`lang-speaking-${entry.id}`}
                      value={entry.speaking}
                      onChange={(e) =>
                        onChange(
                          updateLanguageProficiencyRowSkill(
                            value,
                            entry.id,
                            "speaking",
                            e.target.value as LanguageProficiencyLevel
                          )
                        )
                      }
                      className={selectClass}
                    >
                      {CEFR_LEVEL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.shortLabel}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor={`lang-writing-${entry.id}`}
                      className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate"
                    >
                      Writing
                    </label>
                    <select
                      id={`lang-writing-${entry.id}`}
                      value={entry.writing}
                      onChange={(e) =>
                        onChange(
                          updateLanguageProficiencyRowSkill(
                            value,
                            entry.id,
                            "writing",
                            e.target.value as LanguageProficiencyLevel
                          )
                        )
                      }
                      className={selectClass}
                    >
                      {CEFR_LEVEL_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.shortLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            );
          })}

          {projectedSummary && (
            <p className="rounded-xl border border-line/80 bg-surface-raised/50 px-3 py-2 text-[11px] text-slate">
              <strong className="font-semibold text-ink">Resume &amp; ATS Vector PDF preview:</strong>{" "}
              {projectedSummary}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
