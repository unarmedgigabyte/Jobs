"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

export interface DropdownPillOption {
  value: string;
  label: string;
  subtitle?: string;
  count?: number;
}

export interface FilterDropdownPillProps {
  label: string;
  value: string;
  defaultValue?: string;
  options: readonly DropdownPillOption[];
  onChange: (value: string) => void;
  searchable?: boolean;
  searchPlaceholder?: string;
  align?: "left" | "right";
  className?: string;
}

/**
 * Polished LinkedIn / Jobright-inspired dropdown filter pill with checkmark selection,
 * optional inline search (for Company), and keyboard/click-outside dismissal.
 */
export function FilterDropdownPill({
  label,
  value,
  defaultValue = "all",
  options,
  onChange,
  searchable = false,
  searchPlaceholder = "Filter...",
  align = "left",
  className = "",
}: FilterDropdownPillProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchText, setSearchText] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  useEffect(() => {
    if (!isOpen) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [isOpen]);

  const isActive = value !== defaultValue;
  const selectedOption = options.find((opt) => opt.value === value);
  const triggerText = isActive && selectedOption ? selectedOption.label : label;

  const visibleOptions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!searchable || !q) return options;
    return options.filter(
      (opt) =>
        opt.value === defaultValue ||
        opt.label.toLowerCase().includes(q) ||
        (opt.subtitle?.toLowerCase().includes(q) ?? false)
    );
  }, [options, searchable, searchText, defaultValue]);

  const handleSelect = (nextValue: string) => {
    onChange(nextValue);
    setIsOpen(false);
    setSearchText("");
  };

  return (
    <div ref={containerRef} className={`relative ${className}`.trim()}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-label={label}
        onClick={() => setIsOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
          isActive
            ? "border-sky-deep bg-sky-deep text-white shadow-xs hover:bg-sky-deep/90"
            : isOpen
              ? "border-sky-deep/60 bg-sky-soft/40 text-sky-deep"
              : "border-line bg-white text-ink/90 hover:border-sky-deep/40 hover:bg-surface-raised"
        }`}
      >
        <span className="max-w-[150px] truncate">{triggerText}</span>
        <svg
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
            isOpen ? "rotate-180" : ""
          }`}
        >
          <path
            d="M4.25 6.25 8 10l3.75-3.75"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {isOpen && (
        <div
          className={`absolute z-40 mt-2 w-60 overflow-hidden rounded-2xl border border-line bg-white shadow-xl shadow-ink/10 ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {searchable && (
            <div className="border-b border-line p-2">
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={searchPlaceholder}
                autoFocus
                className="w-full rounded-xl border border-line bg-surface-raised/50 px-3 py-1.5 text-xs text-ink placeholder:text-slate/70 focus:border-sky-deep focus:bg-white focus:outline-none"
              />
            </div>
          )}

          <ul
            id={listboxId}
            role="listbox"
            aria-label={label}
            className="max-h-64 overflow-y-auto py-1.5"
          >
            {visibleOptions.length === 0 ? (
              <li className="px-3.5 py-2.5 text-xs text-slate">No matching options</li>
            ) : (
              visibleOptions.map((option) => {
                const selected = option.value === value;
                return (
                  <li key={option.value} role="option" aria-selected={selected}>
                    <button
                      type="button"
                      onClick={() => handleSelect(option.value)}
                      className={`flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs transition-colors ${
                        selected
                          ? "bg-sky-soft/65 font-semibold text-sky-deep"
                          : "text-ink hover:bg-surface-raised"
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{option.label}</span>
                        {option.subtitle && (
                          <span className="block text-[11px] font-normal text-slate">
                            {option.subtitle}
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {typeof option.count === "number" && (
                          <span className="rounded-full bg-surface-raised px-1.5 py-0.5 text-[10px] font-medium text-slate">
                            {option.count}
                          </span>
                        )}
                        {selected && (
                          <svg
                            viewBox="0 0 16 16"
                            fill="none"
                            aria-hidden="true"
                            className="h-3.5 w-3.5 text-sky-deep"
                          >
                            <path
                              d="m3.5 8.5 3 3 6-6.5"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
