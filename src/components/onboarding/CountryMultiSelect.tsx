"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { getCountryByCode, searchCountries } from "@/lib/countries";
import { computeVirtualWindow } from "@/lib/virtual-list";
import { CountryFlag } from "@/components/geo/CountryFlag";
import { LABEL } from "@/lib/field-styles";

const ROW_HEIGHT = 36;
const LIST_VIEWPORT_HEIGHT = 240;

export interface CountryMultiSelectProps {
  name?: string;
  label?: string;
  value?: string[];
  initialCountries?: string[];
  placeholder?: string;
  className?: string;
  onChange?: (codes: string[]) => void;
}

export function CountryMultiSelect({
  name = "applyCountries",
  label = "Target application countries",
  value,
  initialCountries = ["MX"],
  placeholder = "Search any country to add (e.g. Mexico, Spain, Canada)...",
  className = "",
  onChange,
}: CountryMultiSelectProps) {
  const isControlled = value !== undefined;
  const [internalCodes, setInternalCodes] = useState<string[]>(initialCountries);
  const selectedCodes = isControlled ? value : internalCodes;

  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  const updateCodes = (next: string[]) => {
    if (!isControlled) {
      setInternalCodes(next);
    }
    onChange?.(next);
  };

  const addCountry = (code: string) => {
    if (!selectedCodes.includes(code)) {
      updateCodes([...selectedCodes, code]);
    }
    setQuery("");
    inputRef.current?.focus();
  };

  const removeCountry = (code: string) => {
    updateCodes(selectedCodes.filter((c) => c !== code));
  };

  const filtered = useMemo(() => {
    if (!isOpen) return [];
    const selectedSet = new Set(selectedCodes);
    return searchCountries(query).filter((c) => !selectedSet.has(c.code));
  }, [isOpen, query, selectedCodes]);

  useEffect(() => {
    if (!isOpen) return;
    setScrollTop(0);
    if (listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [isOpen, query]);

  const virtualWindow = useMemo(
    () =>
      computeVirtualWindow({
        totalCount: filtered.length,
        scrollTop,
        viewportHeight: LIST_VIEWPORT_HEIGHT,
        itemHeight: ROW_HEIGHT,
        overscan: 4,
      }),
    [filtered.length, scrollTop]
  );

  const visibleCountries = useMemo(
    () => filtered.slice(virtualWindow.startIndex, virtualWindow.endIndex),
    [filtered, virtualWindow.startIndex, virtualWindow.endIndex]
  );

  return (
    <div ref={containerRef} className={`space-y-2 ${className}`}>
      {label && <label className={LABEL}>{label}</label>}

      {name && <input type="hidden" name={name} value={selectedCodes.join(",")} />}

      {selectedCodes.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {selectedCodes.map((code) => {
            const country = getCountryByCode(code);
            return (
              <span
                key={code}
                className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/25 bg-sky-soft/80 px-3 py-1 text-xs font-medium text-ink shadow-2xs"
              >
                <CountryFlag code={country?.code ?? code} size="xs" />
                <span>{country?.name ?? code}</span>
                <button
                  type="button"
                  onClick={() => removeCountry(code)}
                  aria-label={`Remove ${country?.name ?? code}`}
                  className="ml-0.5 flex h-4 w-4 items-center justify-center rounded-full text-slate transition-colors hover:bg-ink/10 hover:text-ink"
                >
                  <svg viewBox="0 0 12 12" fill="none" className="h-2.5 w-2.5" aria-hidden="true">
                    <path
                      d="M3 3l6 6M9 3 3 9"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="relative">
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setIsOpen(false);
          }}
          placeholder={placeholder}
          className="w-full rounded-xl border border-ink/15 bg-white py-2.5 pl-3.5 pr-9 text-sm text-ink shadow-tactile placeholder:text-slate/75 transition-colors focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
        />
        <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-slate">
          <svg
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            className={`h-4 w-4 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
          >
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>

        {isOpen && (
          <ul
            ref={listRef}
            role="listbox"
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            className="absolute left-0 right-0 z-50 mt-1.5 max-h-60 overflow-y-auto rounded-2xl border border-line bg-white py-1 shadow-xl shadow-ink/10"
          >
            {filtered.length === 0 ? (
              <li className="px-4 py-3 text-xs text-slate">No matching countries found</li>
            ) : (
              <>
                {virtualWindow.topSpacerHeight > 0 && (
                  <li
                    aria-hidden="true"
                    role="presentation"
                    style={{ height: virtualWindow.topSpacerHeight }}
                  />
                )}
                {visibleCountries.map((country) => (
                  <li
                    key={country.code}
                    role="option"
                    aria-selected={false}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addCountry(country.code);
                    }}
                    className="flex h-9 cursor-pointer items-center justify-between gap-2 px-3.5 text-sm text-ink transition-colors hover:bg-surface-raised"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CountryFlag code={country.code} size="sm" />
                      <span className="truncate font-medium">{country.name}</span>
                    </div>
                    <span className="shrink-0 font-mono text-xs text-slate">{country.code}</span>
                  </li>
                ))}
                {virtualWindow.bottomSpacerHeight > 0 && (
                  <li
                    aria-hidden="true"
                    role="presentation"
                    style={{ height: virtualWindow.bottomSpacerHeight }}
                  />
                )}
              </>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
