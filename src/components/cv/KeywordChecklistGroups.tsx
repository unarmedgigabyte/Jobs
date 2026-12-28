"use client";

import React, { useState, type KeyboardEvent } from "react";

export interface KeywordChecklistGroupsProps {
  requiredMissingKeywords: readonly string[];
  preferredMissingKeywords: readonly string[];
  customKeywords: readonly string[];
  selectedKeywords: readonly string[];
  careerMemoryCoveredSet?: ReadonlySet<string>;
  onToggleKeyword: (keyword: string) => void;
  onAddCustomKeyword: (rawKeyword: string) => void;
}

export function KeywordChecklistGroups({
  requiredMissingKeywords,
  preferredMissingKeywords,
  customKeywords,
  selectedKeywords,
  careerMemoryCoveredSet,
  onToggleKeyword,
  onAddCustomKeyword,
}: KeywordChecklistGroupsProps) {
  const [draftKeyword, setDraftKeyword] = useState("");

  const customLowerSet = new Set(customKeywords.map((kw) => kw.toLowerCase()));
  const requiredCombined = [
    ...requiredMissingKeywords,
    ...customKeywords.filter(
      (custom) =>
        !requiredMissingKeywords.some(
          (kw) => kw.toLowerCase() === custom.toLowerCase()
        ) &&
        !preferredMissingKeywords.some(
          (kw) => kw.toLowerCase() === custom.toLowerCase()
        )
    ),
  ];

  const handleSubmitAdd = () => {
    const trimmed = draftKeyword.trim();
    if (!trimmed) return;
    onAddCustomKeyword(trimmed);
    setDraftKeyword("");
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleSubmitAdd();
    }
  };

  const renderPill = (kw: string, group: "required" | "preferred") => {
    const checked = selectedKeywords.includes(kw);
    const inCareerMemory = careerMemoryCoveredSet?.has(kw.toLowerCase()) ?? false;
    const isCustom = customLowerSet.has(kw.toLowerCase());

    const uncheckedClasses =
      inCareerMemory
        ? "border-sky-deep/40 bg-sky-soft/45 text-sky-deep hover:border-sky-deep hover:bg-sky-soft/70"
        : group === "preferred"
          ? "border-line bg-surface-raised/55 text-ink hover:border-sky-deep/45 hover:bg-white"
          : "border-amber-200 bg-amber-50/40 text-ink hover:border-sky-deep/45 hover:bg-white";

    return (
      <label
        key={`${group}-${kw}`}
        title={
          inCareerMemory
            ? "Suggested from your verified Career Memory"
            : isCustom
              ? "Added manually by you"
              : undefined
        }
        className={`inline-flex cursor-pointer select-none items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all ${
          checked
            ? "border-sky-deep bg-sky-soft text-sky-deep shadow-2xs"
            : uncheckedClasses
        }`}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={() => onToggleKeyword(kw)}
          className="h-3.5 w-3.5 rounded border-line accent-sky-deep"
        />
        <span>{kw}</span>
        {inCareerMemory && (
          <span className="rounded-full bg-white/90 px-1.5 py-0.2 text-[10px] font-semibold text-sky-deep">
            Memory
          </span>
        )}
        {isCustom && (
          <span className="rounded-full bg-white/90 px-1.5 py-0.2 text-[10px] font-semibold text-slate">
            Custom
          </span>
        )}
      </label>
    );
  };

  return (
    <div className="space-y-3">
      {requiredCombined.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-900">
            Required / Core ({requiredCombined.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {requiredCombined.map((kw) => renderPill(kw, "required"))}
          </div>
        </div>
      )}

      {preferredMissingKeywords.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate">
            Preferred / Nice-to-Have ({preferredMissingKeywords.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {preferredMissingKeywords.map((kw) => renderPill(kw, "preferred"))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <input
          type="text"
          aria-label="Add custom keyword"
          value={draftKeyword}
          onChange={(e) => setDraftKeyword(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Add a keyword or tool…"
          className="min-w-[180px] flex-1 rounded-full border border-line bg-surface-raised/40 px-3 py-1.5 text-xs text-ink placeholder:text-slate/70 focus:border-sky-deep focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-soft"
        />
        <button
          type="button"
          onClick={handleSubmitAdd}
          disabled={!draftKeyword.trim()}
          className="inline-flex shrink-0 items-center rounded-full border border-sky-deep/35 bg-white px-3 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft/60 disabled:cursor-not-allowed disabled:opacity-50"
        >
          + Add keyword
        </button>
      </div>
    </div>
  );
}
