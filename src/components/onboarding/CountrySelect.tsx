"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { getCountryByCode, searchCountries } from "@/lib/countries";
import { computeVirtualWindow } from "@/lib/virtual-list";
import { CountryFlag } from "@/components/geo/CountryFlag";
import { LABEL } from "@/lib/field-styles";

const ROW_HEIGHT = 36;
const LIST_VIEWPORT_HEIGHT = 240;

export interface CountrySelectProps {
  id?: string;
  name?: string;
  label?: string;
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
  compact?: boolean;
  className?: string;
  onChange?: (code: string) => void;
}

export function CountrySelect({
  id,
  name,
  label,
  value,
  defaultValue = "MX",
  placeholder = "Select a country...",
  allowEmpty = false,
  emptyLabel = "None",
  compact = false,
  className = "",
  onChange,
}: CountrySelectProps) {
  const isControlled = value !== undefined;
  const [internalCode, setInternalCode] = useState<string>(defaultValue);
  const selectedCode = isControlled ? value : internalCode;

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [scrollTop, setScrollTop] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selectedCountry = useMemo(() => getCountryByCode(selectedCode), [selectedCode]);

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

  const filtered = useMemo(() => (isOpen ? searchCountries(query) : []), [isOpen, query]);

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

  const handleSelect = (code: string) => {
    if (!isControlled) {
      setInternalCode(code);
    }
    onChange?.(code);
    setIsOpen(false);
    setQuery("");
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
      )}
      {name && <input type="hidden" id={id} name={name} value={selectedCode} />}

      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setIsOpen(false);
        }}
        className={`flex w-full items-center justify-between gap-2 rounded-xl border border-ink/15 bg-white text-left shadow-tactile transition-colors hover:border-ink/25 focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft ${
          compact ? "px-3 py-2 text-xs" : "px-3.5 py-2.5 text-sm"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2.5 truncate">
          {selectedCountry ? (
            <>
              <CountryFlag code={selectedCountry.code} size={compact ? "xs" : "sm"} />
              <span className="truncate font-medium text-ink">{selectedCountry.name}</span>
              <span className="shrink-0 font-mono text-[11px] text-slate">
                {selectedCountry.code}
              </span>
            </>
          ) : (
            <span className="truncate text-slate">{placeholder}</span>
          )}
        </span>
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
        <div className="absolute left-0 right-0 z-50 mt-1.5 overflow-hidden rounded-2xl border border-line bg-white shadow-xl shadow-ink/10">
          <div className="border-b border-line p-2">
            <div className="relative flex items-center">
              <svg
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate/70"
              >
                <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.4" />
                <path
                  d="m10.5 10.5 3 3"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setIsOpen(false);
                }}
                placeholder="Search any country (e.g. Mexico, España)..."
                className="w-full rounded-lg border border-line bg-surface-raised/60 py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-slate/75 focus:border-sky-deep focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <ul
            ref={listRef}
            role="listbox"
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            className="max-h-60 overflow-y-auto py-1"
          >
            {allowEmpty && (
              <li
                role="option"
                aria-selected={selectedCode === ""}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect("");
                }}
                className={`flex h-9 cursor-pointer items-center justify-between px-3.5 text-xs transition-colors hover:bg-surface-raised ${
                  selectedCode === "" ? "bg-sky-soft/70 font-semibold text-sky-deep" : "text-slate"
                }`}
              >
                <span>{emptyLabel}</span>
              </li>
            )}

            {filtered.length === 0 ? (
              <li className="px-3.5 py-3 text-xs text-slate">No matching countries found</li>
            ) : (
              <>
                {virtualWindow.topSpacerHeight > 0 && (
                  <li
                    aria-hidden="true"
                    role="presentation"
                    style={{ height: virtualWindow.topSpacerHeight }}
                  />
                )}
                {visibleCountries.map((country) => {
                  const isSelected = country.code === selectedCode;
                  return (
                    <li
                      key={country.code}
                      role="option"
                      aria-selected={isSelected}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelect(country.code);
                      }}
                      className={`flex h-9 cursor-pointer items-center justify-between gap-2 px-3.5 text-xs transition-colors hover:bg-surface-raised ${
                        isSelected ? "bg-sky-soft/70 font-semibold text-sky-deep" : "text-ink"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <CountryFlag code={country.code} size="sm" />
                        <span className="truncate">{country.name}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-[11px] text-slate">{country.code}</span>
                        {isSelected && (
                          <svg
                            viewBox="0 0 16 16"
                            fill="none"
                            aria-hidden="true"
                            className="h-3.5 w-3.5 text-sky-deep"
                          >
                            <path
                              d="m3.5 8.2 2.7 2.8 6.3-6.3"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        )}
                      </div>
                    </li>
                  );
                })}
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
        </div>
      )}
    </div>
  );
}
