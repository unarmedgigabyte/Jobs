"use client";

import { useEffect, useRef, useState } from "react";
import { LABEL } from "@/lib/field-styles";

export const EMPLOYMENT_TYPE_OPTIONS = [
  "Full-time",
  "Part-time",
  "Contract",
  "Internship",
] as const;

export interface EmploymentTypeMultiSelectProps {
  name?: string;
  label?: string;
  value?: string[];
  defaultValue?: string[];
  placeholder?: string;
  className?: string;
  onChange?: (selected: string[]) => void;
}

export function EmploymentTypeMultiSelect({
  name = "employmentTypes",
  label = "Employment type",
  value,
  defaultValue = ["Full-time"],
  placeholder = "Select employment types...",
  className = "",
  onChange,
}: EmploymentTypeMultiSelectProps) {
  const isControlled = value !== undefined;
  const [internalSelected, setInternalSelected] = useState<string[]>(
    defaultValue.length > 0 ? defaultValue : ["Full-time"]
  );
  const selected = isControlled ? value : internalSelected;

  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const toggleOption = (option: string) => {
    const exists = selected.includes(option);
    const next = exists
      ? selected.filter((item) => item !== option)
      : [...selected, option];
    if (!isControlled) {
      setInternalSelected(next);
    }
    onChange?.(next);
  };

  const removeOption = (option: string) => {
    const next = selected.filter((item) => item !== option);
    if (!isControlled) {
      setInternalSelected(next);
    }
    onChange?.(next);
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && <label className={LABEL}>{label}</label>}

      {name &&
        selected.map((item) => (
          <input key={item} type="hidden" name={name} value={item} />
        ))}

      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setIsOpen(false);
        }}
        className="flex min-h-[46px] w-full items-center justify-between gap-2 rounded-xl border border-ink/15 bg-white px-3.5 py-2 text-left text-sm shadow-tactile transition-colors hover:border-ink/25 focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
      >
        <div className="flex flex-1 flex-wrap items-center gap-1.5">
          {selected.length === 0 ? (
            <span className="text-slate/80">{placeholder}</span>
          ) : (
            selected.map((item) => (
              <span
                key={item}
                className="inline-flex items-center gap-1 rounded-full border border-sky-deep/20 bg-sky-soft/80 px-2.5 py-0.5 text-xs font-medium text-sky-deep"
              >
                <span>{item}</span>
                {selected.length > 1 && (
                  <span
                    role="button"
                    tabIndex={-1}
                    aria-label={`Remove ${item}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      removeOption(item);
                    }}
                    className="ml-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full text-sky-deep/70 hover:bg-sky-deep/15 hover:text-sky-deep"
                  >
                    <svg viewBox="0 0 12 12" fill="none" className="h-2.5 w-2.5" aria-hidden="true">
                      <path
                        d="M3 3l6 6M9 3 3 9"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    </svg>
                  </span>
                )}
              </span>
            ))
          )}
        </div>

        <svg
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={`h-4 w-4 shrink-0 text-slate transition-transform duration-150 ${
            isOpen ? "rotate-180" : ""
          }`}
        >
          <path
            d="M4 6l4 4 4-4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {isOpen && (
        <ul
          role="listbox"
          aria-multiselectable="true"
          className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-2xl border border-line bg-white py-1.5 shadow-xl shadow-ink/10"
        >
          {EMPLOYMENT_TYPE_OPTIONS.map((option) => {
            const isSelected = selected.includes(option);
            return (
              <li
                key={option}
                role="option"
                aria-selected={isSelected}
                onMouseDown={(e) => {
                  e.preventDefault();
                  toggleOption(option);
                }}
                className={`flex cursor-pointer items-center justify-between px-3.5 py-2.5 text-sm transition-colors hover:bg-surface-raised ${
                  isSelected ? "bg-sky-soft/60 font-medium text-sky-deep" : "text-ink"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={`flex h-4 w-4 items-center justify-center rounded border transition-colors ${
                      isSelected
                        ? "border-sky bg-sky text-white"
                        : "border-ink/25 bg-white text-transparent"
                    }`}
                  >
                    <svg viewBox="0 0 12 12" fill="none" className="h-2.5 w-2.5" aria-hidden="true">
                      <path
                        d="m2.5 6.2 2.2 2.2 4.8-4.8"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <span>{option}</span>
                </div>
                {option === "Full-time" && (
                  <span className="rounded-full bg-surface-raised px-2 py-0.5 text-[10px] font-medium text-slate">
                    Default
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
