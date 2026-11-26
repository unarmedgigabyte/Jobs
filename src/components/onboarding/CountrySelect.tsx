"use client";

import { useState, useRef, useEffect } from "react";
import { ISO_COUNTRIES, getCountryByCode, type Country } from "@/lib/countries";
import { SELECT_FIELD, LABEL } from "@/lib/field-styles";

interface CountrySelectProps {
  id?: string;
  name: string;
  label: string;
  defaultValue?: string;
  placeholder?: string;
  allowEmpty?: boolean;
}

export function CountrySelect({
  id,
  name,
  label,
  defaultValue = "MX",
  placeholder = "Select a country...",
  allowEmpty = false,
}: CountrySelectProps) {
  const [selectedCode, setSelectedCode] = useState<string>(defaultValue);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedCountry = getCountryByCode(selectedCode);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const filtered = query.trim()
    ? ISO_COUNTRIES.filter(
        (c) =>
          c.name.toLowerCase().includes(query.toLowerCase()) ||
          c.code.toLowerCase().startsWith(query.toLowerCase())
      )
    : ISO_COUNTRIES;

  const handleSelect = (code: string) => {
    setSelectedCode(code);
    setIsOpen(false);
    setQuery("");
  };

  return (
    <div ref={containerRef} className="relative">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input type="hidden" id={id} name={name} value={selectedCode} />

      {/* Button triggering dropdown */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`${SELECT_FIELD} flex items-center justify-between text-left`}
      >
        <span className="flex items-center gap-2 truncate">
          {selectedCountry ? (
            <>
              <span className="text-lg">{selectedCountry.flag}</span>
              <span className="font-medium text-ink">{selectedCountry.name}</span>
              <span className="text-xs text-slate">({selectedCountry.code})</span>
            </>
          ) : (
            <span className="text-slate">{placeholder}</span>
          )}
        </span>
        <span className="text-xs text-slate">▼</span>
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute z-40 mt-1 max-h-60 w-full overflow-hidden rounded-xl border border-ink/15 bg-white shadow-xl shadow-ink/10">
          <div className="border-b border-ink/10 p-2">
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type letter or name (e.g. M for Mexico)..."
              className="w-full rounded-lg border border-ink/15 px-3 py-1.5 text-xs text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none"
            />
          </div>
          <ul className="max-h-48 overflow-y-auto py-1">
            {allowEmpty && (
              <li
                onMouseDown={() => handleSelect("")}
                className="cursor-pointer px-3 py-2 text-xs text-slate transition-colors hover:bg-sky-soft"
              >
                None
              </li>
            )}
            {filtered.map((c) => (
              <li
                key={c.code}
                onMouseDown={() => handleSelect(c.code)}
                className={`flex cursor-pointer items-center justify-between px-3 py-2 text-xs transition-colors hover:bg-sky-soft ${
                  c.code === selectedCode ? "bg-sky-soft/70 font-semibold text-sky-deep" : "text-ink"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="text-base">{c.flag}</span>
                  <span>{c.name}</span>
                </div>
                <span className="text-slate">{c.code}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
