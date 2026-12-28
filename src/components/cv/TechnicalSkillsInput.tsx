"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  addSkillsWithDeduplication,
  searchSkillSuggestions,
  shouldOfferCustomSkill,
} from "@/lib/skill-autocomplete";

export interface TechnicalSkillsInputProps {
  existingSkills: readonly string[];
  onAddSkills: (nextSkills: string[]) => void;
  placeholder?: string;
  initialQuery?: string;
  defaultOpen?: boolean;
}

const INPUT_CLASS =
  "w-full rounded-xl border border-ink/15 bg-white px-3 py-2 text-xs text-ink placeholder:text-slate/70 transition-colors focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft";

export function TechnicalSkillsInput({
  existingSkills,
  onAddSkills,
  placeholder = "Add skill (e.g. SQL, dbt, C++, Power BI) and press Enter",
  initialQuery = "",
  defaultOpen = false,
}: TechnicalSkillsInputProps) {
  const inputId = useId();
  const listboxId = `${inputId}-listbox`;

  const [query, setQuery] = useState(initialQuery);
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [isOpen]);

  const suggestions = useMemo(
    () => searchSkillSuggestions(query, existingSkills, 12),
    [query, existingSkills]
  );

  const trimmedQuery = query.trim();
  const offerCustom = useMemo(
    () => shouldOfferCustomSkill(trimmedQuery, suggestions, existingSkills),
    [trimmedQuery, suggestions, existingSkills]
  );

  const totalItems = suggestions.length + (offerCustom ? 1 : 0);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query, isOpen]);

  const commitRawInput = (raw: string) => {
    const { nextSkills, added } = addSkillsWithDeduplication(existingSkills, raw);
    if (added.length > 0) {
      onAddSkills(nextSkills);
    }
    setQuery("");
  };

  const commitSelectedSkill = (skillName: string) => {
    const { nextSkills, added } = addSkillsWithDeduplication(existingSkills, [skillName]);
    if (added.length > 0) {
      onAddSkills(nextSkills);
    }
    setQuery("");
    setIsOpen(false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === ",") {
      e.preventDefault();
      if (trimmedQuery) {
        commitRawInput(trimmedQuery);
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
      } else if (totalItems > 0) {
        setHighlightedIndex((idx) => (idx + 1) % totalItems);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
      } else if (totalItems > 0) {
        setHighlightedIndex((idx) => (idx - 1 + totalItems) % totalItems);
      }
      return;
    }

    if (e.key === "Escape") {
      setIsOpen(false);
      return;
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (!trimmedQuery) return;
      if (trimmedQuery.includes(",")) {
        commitRawInput(trimmedQuery);
        setIsOpen(false);
        return;
      }
      if (isOpen && totalItems > 0) {
        if (highlightedIndex < suggestions.length) {
          commitSelectedSkill(suggestions[highlightedIndex].value);
        } else if (offerCustom) {
          commitSelectedSkill(trimmedQuery);
        }
        return;
      }
      commitRawInput(trimmedQuery);
      setIsOpen(false);
    }
  };

  const activeDescendantId =
    isOpen && totalItems > 0 ? `${listboxId}-option-${highlightedIndex}` : undefined;

  return (
    <div ref={containerRef} className="relative">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            id={inputId}
            type="text"
            role="combobox"
            data-testid="technical-skills-input"
            aria-label="Add technical skill"
            aria-expanded={isOpen && totalItems > 0}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={activeDescendantId}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsOpen(true);
            }}
            onFocus={() => setIsOpen(true)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            className={INPUT_CLASS}
          />
        </div>
        <button
          type="button"
          onClick={() => {
            if (!trimmedQuery) return;
            commitRawInput(trimmedQuery);
            setIsOpen(false);
          }}
          className="shrink-0 rounded-xl bg-sky-soft px-3.5 py-2 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
        >
          + Add
        </button>
      </div>

      {isOpen && totalItems > 0 && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-2xl border border-line bg-white shadow-xl shadow-ink/10">
          <ul
            id={listboxId}
            role="listbox"
            aria-label="Suggested technical skills"
            className="max-h-60 overflow-y-auto py-1"
          >
            {suggestions.map((suggestion, idx) => {
              const highlighted = idx === highlightedIndex;
              return (
                <li
                  key={suggestion.value}
                  id={`${listboxId}-option-${idx}`}
                  role="option"
                  aria-selected={highlighted}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    commitSelectedSkill(suggestion.value);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                    highlighted
                      ? "bg-sky-soft/75 text-ink"
                      : "text-ink hover:bg-surface-raised"
                  }`}
                >
                  <div className="min-w-0">
                    <span className="block truncate font-medium">
                      {suggestion.value}
                    </span>
                    {suggestion.matchedAlias && (
                      <span className="block truncate text-[10px] text-slate">
                        Matches: {suggestion.matchedAlias}
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 rounded-full bg-surface-raised px-2 py-0.5 text-[10px] font-medium text-slate">
                    {suggestion.category}
                  </span>
                </li>
              );
            })}

            {offerCustom && (
              <li
                id={`${listboxId}-option-${suggestions.length}`}
                role="option"
                aria-selected={highlightedIndex === suggestions.length}
                onMouseEnter={() => setHighlightedIndex(suggestions.length)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitSelectedSkill(trimmedQuery);
                }}
                className={`flex cursor-pointer items-center justify-between gap-2 border-t border-line/60 px-3 py-2 text-xs transition-colors ${
                  highlightedIndex === suggestions.length
                    ? "bg-sky-soft/75 text-sky-deep"
                    : "text-sky-deep hover:bg-surface-raised"
                }`}
              >
                <span className="truncate font-semibold">
                  Add custom skill: &ldquo;{trimmedQuery}&rdquo;
                </span>
                <span className="shrink-0 text-[10px] uppercase tracking-wide text-slate">
                  Custom
                </span>
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
