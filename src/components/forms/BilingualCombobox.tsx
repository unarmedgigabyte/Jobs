"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  searchBilingualOptions,
  shouldOfferCustomOption,
  type BilingualCatalogOption,
} from "@/lib/structured-inputs";

export interface BilingualComboboxProps {
  id?: string;
  name?: string;
  label?: string;
  value: string;
  onChange: (nextValue: string) => void;
  options: readonly BilingualCatalogOption[];
  placeholder?: string;
  compact?: boolean;
  disabled?: boolean;
  clearable?: boolean;
  className?: string;
}

export function BilingualCombobox({
  id,
  name,
  label,
  value,
  onChange,
  options,
  placeholder = "Search or type a custom value...",
  compact = false,
  disabled = false,
  clearable = true,
  className = "",
}: BilingualComboboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listboxId = `${inputId}-listbox`;

  const [isOpen, setIsOpen] = useState(false);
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

  const filtered = useMemo(
    () => searchBilingualOptions(options, value, 16),
    [options, value]
  );

  const trimmedValue = value.trim();
  const offerCustom = useMemo(
    () => shouldOfferCustomOption(options, trimmedValue),
    [options, trimmedValue]
  );

  const totalItems = filtered.length + (offerCustom ? 1 : 0);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [value, isOpen]);

  const handleSelect = (nextVal: string) => {
    onChange(nextVal);
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      setIsOpen(true);
      return;
    }
    if (!isOpen) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((idx) => (totalItems > 0 ? (idx + 1) % totalItems : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((idx) =>
        totalItems > 0 ? (idx - 1 + totalItems) % totalItems : 0
      );
    } else if (e.key === "Enter") {
      if (totalItems > 0) {
        e.preventDefault();
        if (highlightedIndex < filtered.length) {
          handleSelect(filtered[highlightedIndex].value);
        } else if (offerCustom) {
          handleSelect(trimmedValue);
        }
      } else {
        setIsOpen(false);
      }
    } else if (e.key === "Escape") {
      setIsOpen(false);
    }
  };

  const wrapperClass = compact
    ? "relative flex items-center rounded-xl border border-ink/15 bg-white px-3 py-1.5 transition-colors focus-within:border-sky-deep focus-within:ring-2 focus-within:ring-sky-soft"
    : "relative flex items-center rounded-xl border border-ink/15 bg-white px-3.5 py-2.5 shadow-tactile transition-colors focus-within:border-sky-deep focus-within:ring-2 focus-within:ring-sky-soft";

  const inputClass = compact
    ? "w-full bg-transparent text-xs text-ink placeholder:text-slate/70 focus:outline-none"
    : "w-full bg-transparent text-sm text-ink placeholder:text-slate/70 focus:outline-none";

  const labelClass = compact
    ? "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate"
    : "mb-1.5 block text-xs font-medium text-slate";

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={inputId} className={labelClass}>
          {label}
        </label>
      )}

      <div className={wrapperClass}>
        <input
          id={inputId}
          name={name}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          autoComplete="off"
          disabled={disabled}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={inputClass}
        />

        {clearable && value && !disabled && (
          <button
            type="button"
            onClick={() => {
              onChange("");
              setIsOpen(true);
            }}
            aria-label={label ? `Clear ${label}` : "Clear value"}
            className="ml-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] text-slate/70 transition-colors hover:bg-ink/5 hover:text-ink"
          >
            ✕
          </button>
        )}
      </div>

      {isOpen && totalItems > 0 && (
        <div className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-2xl border border-line bg-white shadow-xl shadow-ink/10">
          <ul
            id={listboxId}
            role="listbox"
            className="max-h-56 overflow-y-auto py-1"
          >
            {filtered.map((option, idx) => {
              const highlighted = idx === highlightedIndex;
              return (
                <li
                  key={option.value}
                  role="option"
                  aria-selected={highlighted}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(option.value);
                  }}
                  className={`flex cursor-pointer flex-col px-3 py-2 text-xs transition-colors ${
                    highlighted
                      ? "bg-sky-soft/75 text-ink"
                      : "text-ink hover:bg-surface-raised"
                  }`}
                >
                  <span className="truncate font-medium">{option.value}</span>
                  {option.subtitle && (
                    <span className="truncate text-[11px] text-slate">
                      {option.subtitle}
                    </span>
                  )}
                </li>
              );
            })}

            {offerCustom && (
              <li
                role="option"
                aria-selected={highlightedIndex === filtered.length}
                onMouseEnter={() => setHighlightedIndex(filtered.length)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect(trimmedValue);
                }}
                className={`flex cursor-pointer items-center justify-between gap-2 border-t border-line/60 px-3 py-2 text-xs transition-colors ${
                  highlightedIndex === filtered.length
                    ? "bg-sky-soft/75 text-sky-deep"
                    : "text-sky-deep hover:bg-surface-raised"
                }`}
              >
                <span className="truncate font-semibold">
                  Use custom: &ldquo;{trimmedValue}&rdquo;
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
