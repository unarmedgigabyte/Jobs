"use client";

import { useState, useRef, useEffect, useId, useCallback } from "react";
import { CountryFlag } from "./CountryFlag";
import {
  REMOTE_LOCATION_OPTION,
  WORLDWIDE_LOCATION_OPTION,
  type LocationKind,
  type LocationOption,
  type LocationSearchResponse,
} from "@/lib/location-types";
import {
  ISO_COUNTRIES,
  POPULAR_LOCATIONS,
  normalizeGeoText,
  searchCountries,
} from "@/lib/countries";

export type LocationSearchVariant = "default" | "compact" | "glass";

export interface LocationSearchInputProps {
  id?: string;
  name?: string;
  label?: string;
  helperText?: string;
  value?: string;
  defaultValue?: string;
  selectedOption?: LocationOption | null;
  placeholder?: string;
  limit?: number;
  includeWorldwide?: boolean;
  includeRemote?: boolean;
  kinds?: LocationKind[];
  variant?: LocationSearchVariant;
  dropdownDirection?: "down" | "up";
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
  onChange?: (value: string) => void;
  onSelect?: (option: LocationOption) => void;
  onClear?: () => void;
}

function buildInstantFallback(
  query: string,
  limit: number,
  includeWorldwide: boolean,
  includeRemote: boolean,
  kinds?: LocationKind[]
): LocationOption[] {
  const allowed = kinds && kinds.length > 0 ? new Set(kinds) : null;
  const allow = (kind: LocationKind) => {
    if (kind === "worldwide" && !includeWorldwide) return false;
    if (kind === "remote" && !includeRemote) return false;
    if (allowed && !allowed.has(kind)) return false;
    return true;
  };

  const q = normalizeGeoText(query);
  const out: LocationOption[] = [];

  if (!q) {
    if (allow("worldwide")) out.push(WORLDWIDE_LOCATION_OPTION);
    if (allow("remote")) out.push(REMOTE_LOCATION_OPTION);
    if (allow("city")) {
      for (const loc of POPULAR_LOCATIONS.slice(0, 6)) {
        out.push({
          id: `city:${loc.countryCode}:${loc.region}:${loc.city}`,
          kind: "city",
          label: `${loc.city}, ${loc.region}, ${loc.countryName}`,
          city: loc.city,
          region: loc.region,
          countryCode: loc.countryCode,
          countryName: loc.countryName,
        });
      }
    }
    return out.slice(0, limit);
  }

  if (allow("worldwide") && "worldwide".includes(q)) out.push(WORLDWIDE_LOCATION_OPTION);
  if (allow("remote") && "remote".includes(q)) out.push(REMOTE_LOCATION_OPTION);

  if (allow("country")) {
    for (const c of searchCountries(query).slice(0, 4)) {
      out.push({
        id: `country:${c.code}`,
        kind: "country",
        label: c.name,
        city: "",
        region: "",
        countryCode: c.code,
        countryName: c.name,
      });
    }
  }

  if (allow("city")) {
    for (const loc of POPULAR_LOCATIONS) {
      const hay = normalizeGeoText(`${loc.city} ${loc.region} ${loc.countryName}`);
      if (hay.includes(q)) {
        out.push({
          id: `city:${loc.countryCode}:${loc.region}:${loc.city}`,
          kind: "city",
          label: `${loc.city}, ${loc.region}, ${loc.countryName}`,
          city: loc.city,
          region: loc.region,
          countryCode: loc.countryCode,
          countryName: loc.countryName,
        });
      }
    }
  }

  return out.slice(0, limit);
}

function inferFlagInput(
  text: string,
  selectedOption?: LocationOption | null
): string | null {
  if (selectedOption) {
    if (selectedOption.kind === "worldwide") return "Worldwide";
    if (selectedOption.kind === "remote") return "Remote";
    if (selectedOption.countryCode) return selectedOption.countryCode;
  }

  const trimmed = text.trim();
  if (!trimmed) return null;
  const norm = normalizeGeoText(trimmed);
  if (norm === "worldwide" || norm === "global") return "Worldwide";
  if (norm === "remote" || norm === "remoto") return "Remote";
  if (norm.includes("mexico city") || norm === "cdmx" || norm.includes("ciudad de mexico")) {
    return "MX";
  }

  // Check trailing country segment after last comma (e.g. "Madrid, Spain")
  const parts = trimmed.split(",").map((p) => p.trim()).filter(Boolean);
  const tail = parts[parts.length - 1];
  if (tail) {
    const match = ISO_COUNTRIES.find(
      (c) => normalizeGeoText(c.name) === normalizeGeoText(tail) || c.code === tail.toUpperCase()
    );
    if (match) return match.code;
  }

  return null;
}

export function LocationSearchInput({
  id,
  name,
  label,
  helperText,
  value,
  defaultValue = "",
  selectedOption: controlledSelectedOption,
  placeholder = "Search any city, country, or Worldwide...",
  limit = 12,
  includeWorldwide = true,
  includeRemote = true,
  kinds,
  variant = "default",
  dropdownDirection = "down",
  clearable = true,
  disabled = false,
  className = "",
  inputClassName = "",
  onChange,
  onSelect,
  onClear,
}: LocationSearchInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listboxId = `${inputId}-listbox`;

  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(defaultValue);
  const currentValue = isControlled ? value : internalValue;

  const [internalSelected, setInternalSelected] = useState<LocationOption | null>(
    controlledSelectedOption ?? null
  );
  const activeSelected =
    controlledSelectedOption !== undefined ? controlledSelectedOption : internalSelected;

  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [results, setResults] = useState<LocationOption[]>([]);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const kindsParam = kinds && kinds.length > 0 ? kinds.join(",") : "";

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const fetchLocations = useCallback(
    async (queryText: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const params = new URLSearchParams();
      params.set("q", queryText);
      params.set("limit", String(limit));
      params.set("includeWorldwide", String(includeWorldwide));
      params.set("includeRemote", String(includeRemote));
      if (kindsParam) params.set("kinds", kindsParam);

      setIsLoading(true);
      try {
        const res = await fetch(`/api/locations?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as LocationSearchResponse;
        if (!controller.signal.aborted && Array.isArray(data.results)) {
          setResults(data.results);
          setHighlightedIndex(0);
        }
      } catch {
        // Keep instant fallback results on abort or offline network
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    },
    [limit, includeWorldwide, includeRemote, kindsParam]
  );

  useEffect(() => {
    if (!isOpen) return;

    // Show immediate fallback while server search responds
    setResults((prev) =>
      prev.length > 0
        ? prev
        : buildInstantFallback(currentValue, limit, includeWorldwide, includeRemote, kinds)
    );

    const delay = currentValue.trim() ? 120 : 0;
    const timer = setTimeout(() => {
      void fetchLocations(currentValue);
    }, delay);

    return () => {
      clearTimeout(timer);
    };
  }, [currentValue, isOpen, fetchLocations, limit, includeWorldwide, includeRemote, kinds]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const updateValue = (next: string) => {
    if (!isControlled) setInternalValue(next);
    setInternalSelected(null);
    onChange?.(next);
  };

  const handleSelectOption = (option: LocationOption) => {
    if (!isControlled) setInternalValue(option.label);
    setInternalSelected(option);
    setIsOpen(false);
    onChange?.(option.label);
    onSelect?.(option);
  };

  const handleClear = () => {
    updateValue("");
    setIsOpen(false);
    onClear?.();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      setIsOpen(true);
      return;
    }
    if (!isOpen) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((i) => (results.length > 0 ? (i + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((i) =>
        results.length > 0 ? (i - 1 + results.length) % results.length : 0
      );
    } else if (e.key === "Enter" && results[highlightedIndex]) {
      e.preventDefault();
      handleSelectOption(results[highlightedIndex]);
    } else if (e.key === "Escape") {
      setIsOpen(false);
    }
  };

  const activeFlagCode = inferFlagInput(currentValue, activeSelected);

  const wrapperClasses =
    variant === "glass"
      ? "relative flex items-center gap-2"
      : variant === "compact"
        ? "relative flex items-center rounded-xl border border-line bg-white px-3 py-1.5 shadow-2xs transition-colors focus-within:border-sky-deep focus-within:ring-2 focus-within:ring-sky-soft"
        : "relative flex items-center rounded-xl border border-ink/15 bg-white px-3.5 py-2.5 shadow-tactile transition-colors focus-within:border-sky-deep focus-within:ring-2 focus-within:ring-sky-soft";

  const baseInputClasses =
    variant === "glass"
      ? "w-full bg-transparent text-sm font-medium text-ink placeholder:font-normal placeholder:text-slate/70 focus:outline-none"
      : variant === "compact"
        ? "w-full bg-transparent text-xs font-medium text-ink placeholder:font-normal placeholder:text-slate/70 focus:outline-none"
        : "w-full bg-transparent text-sm text-ink placeholder:text-slate/75 focus:outline-none";

  const dropdownPositionClasses =
    dropdownDirection === "up" ? "bottom-full mb-2" : "top-full mt-1.5";

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-slate">
          {label}
          {helperText && <span className="ml-1 font-normal text-slate/80">{helperText}</span>}
        </label>
      )}

      <div className={wrapperClasses}>
        <span className="mr-2 flex shrink-0 items-center">
          {activeFlagCode ? (
            <CountryFlag code={activeFlagCode} size={variant === "compact" ? "xs" : "sm"} />
          ) : (
            <svg
              viewBox="0 0 20 20"
              fill="none"
              className="h-4 w-4 text-slate/70"
              aria-hidden="true"
            >
              <path
                d="M10 2.5a5.25 5.25 0 0 0-5.25 5.25c0 3.75 5.25 9.75 5.25 9.75s5.25-6 5.25-9.75A5.25 5.25 0 0 0 10 2.5Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="10" cy="7.75" r="1.75" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          )}
        </span>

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
          value={currentValue}
          onChange={(e) => {
            updateValue(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={`${baseInputClasses} ${inputClassName}`.trim()}
        />

        {clearable && currentValue && !disabled && (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear location"
            className="ml-1.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate/70 transition-colors hover:bg-ink/5 hover:text-ink"
          >
            <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
              <path
                d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}
      </div>

      {isOpen && (
        <div
          className={`absolute left-0 right-0 z-50 ${dropdownPositionClasses} overflow-hidden rounded-2xl border border-line bg-white shadow-xl shadow-ink/10`}
        >
          <ul
            id={listboxId}
            role="listbox"
            className="max-h-64 overflow-y-auto py-1.5"
          >
            {results.length === 0 ? (
              <li className="px-4 py-3 text-xs text-slate">
                {isLoading ? "Searching locations worldwide..." : "No matching locations found"}
              </li>
            ) : (
              results.map((option, idx) => {
                const isHighlighted = idx === highlightedIndex;
                const flagKey =
                  option.kind === "worldwide"
                    ? "Worldwide"
                    : option.kind === "remote"
                      ? "Remote"
                      : option.countryCode;

                const primaryTitle =
                  option.kind === "city"
                    ? option.city
                    : option.label;

                const subtitle =
                  option.kind === "city"
                    ? [option.region, option.countryName].filter(Boolean).join(", ")
                    : option.kind === "country"
                      ? "Country"
                      : option.kind === "worldwide"
                        ? "All global locations"
                        : "Work from anywhere";

                return (
                  <li
                    key={option.id}
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelectOption(option);
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-sm transition-colors ${
                      isHighlighted ? "bg-sky-soft/75 text-ink" : "text-ink hover:bg-surface-raised"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CountryFlag code={flagKey} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate font-medium leading-tight text-ink">
                          {primaryTitle}
                        </div>
                        <div className="truncate text-[11px] text-slate">{subtitle}</div>
                      </div>
                    </div>
                    {option.countryCode && (
                      <span className="shrink-0 rounded-md bg-surface-raised px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate">
                        {option.countryCode}
                      </span>
                    )}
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
