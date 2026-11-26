"use client";

import { useState, useRef, useEffect } from "react";
import { ISO_COUNTRIES, getCountryByCode } from "@/lib/countries";
import { LABEL } from "@/lib/field-styles";

interface CountryMultiSelectProps {
  name?: string;
  label?: string;
  initialCountries?: string[];
}

export function CountryMultiSelect({
  name = "applyCountries",
  label = "Target application countries",
  initialCountries = ["MX"],
}: CountryMultiSelectProps) {
  const [selectedCodes, setSelectedCodes] = useState<string[]>(initialCountries);
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const addCountry = (code: string) => {
    if (!selectedCodes.includes(code)) {
      setSelectedCodes([...selectedCodes, code]);
    }
    setQuery("");
    inputRef.current?.focus();
  };

  const removeCountry = (code: string) => {
    setSelectedCodes(selectedCodes.filter((c) => c !== code));
  };

  const filtered = query.trim()
    ? ISO_COUNTRIES.filter(
        (c) =>
          !selectedCodes.includes(c.code) &&
          (c.name.toLowerCase().includes(query.toLowerCase()) ||
            c.code.toLowerCase().startsWith(query.toLowerCase()))
      )
    : ISO_COUNTRIES.filter((c) => !selectedCodes.includes(c.code));

  return (
    <div ref={containerRef} className="space-y-2">
      <label className={LABEL}>{label}</label>

      {/* Hidden input for standard form submission */}
      <input type="hidden" name={name} value={selectedCodes.join(",")} />

      {/* Selected country tags */}
      {selectedCodes.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {selectedCodes.map((code) => {
            const country = getCountryByCode(code);
            return (
              <span
                key={code}
                className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/30 bg-sky-soft/80 px-3 py-1 text-xs font-medium text-ink shadow-sm"
              >
                <span>{country?.flag ?? "🌐"}</span>
                <span>{country?.name ?? code}</span>
                <button
                  type="button"
                  onClick={() => removeCountry(code)}
                  aria-label={`Remove ${country?.name ?? code}`}
                  className="ml-0.5 rounded-full p-0.5 text-slate hover:bg-black/10 hover:text-ink"
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* Search Input Bar */}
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
          placeholder="Type to search country (e.g. 'M' for Mexico, Morocco...)"
          className="w-full rounded-xl border border-ink/15 bg-white px-4 py-3 text-sm text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none"
        />
        <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate">
          {isOpen ? "▲" : "▼"}
        </div>

        {/* Dropdown suggestions */}
        {isOpen && (
          <ul className="absolute z-40 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-ink/15 bg-white py-1 shadow-xl shadow-ink/10">
            {filtered.length === 0 ? (
              <li className="px-4 py-3 text-xs text-slate">No matching countries found</li>
            ) : (
              filtered.slice(0, 25).map((c) => (
                <li
                  key={c.code}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    addCountry(c.code);
                  }}
                  className="flex cursor-pointer items-center justify-between px-4 py-2.5 text-sm text-ink transition-colors hover:bg-sky-soft/70"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="text-base">{c.flag}</span>
                    <span className="font-medium">{c.name}</span>
                  </div>
                  <span className="text-xs text-slate font-mono">{c.code}</span>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
