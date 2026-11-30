"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { searchCountries } from "@/lib/countries";
import { computeVirtualWindow } from "@/lib/virtual-list";
import { CountryFlag } from "@/components/geo/CountryFlag";
import { LocationSearchInput } from "@/components/geo/LocationSearchInput";
import type { LocationOption } from "@/lib/location-types";
import { FIELD, LABEL } from "@/lib/field-styles";

const ROW_HEIGHT = 36;
const LIST_VIEWPORT_HEIGHT = 240;

export interface LocationAutocompleteProps {
  initialFullName?: string;
  initialPhone?: string;
  initialAddress?: string;
  initialCity?: string;
  initialRegion?: string;
  initialCountry?: string;
  initialLocationQuery?: string;
}

export function LocationAutocomplete({
  initialFullName = "",
  initialPhone = "",
  initialAddress = "",
  initialCity = "",
  initialRegion = "",
  initialCountry = "Mexico",
  initialLocationQuery = "",
}: LocationAutocompleteProps) {
  const [fullName, setFullName] = useState(initialFullName);
  const [phone, setPhone] = useState(initialPhone);
  const [address, setAddress] = useState(initialAddress);
  const [city, setCity] = useState(initialCity);
  const [region, setRegion] = useState(initialRegion);
  const [country, setCountry] = useState(initialCountry);

  const [locationQuery, setLocationQuery] = useState(
    [initialCity, initialRegion, initialCountry].filter(Boolean).join(", ") ||
      initialLocationQuery
  );
  const [selectedLocation, setSelectedLocation] = useState<LocationOption | null>(null);

  // Country input autocomplete (all 195+ countries, memoized & virtualized)
  const [isCountryOpen, setIsCountryOpen] = useState(false);
  const [countryScrollTop, setCountryScrollTop] = useState(0);
  const countryRef = useRef<HTMLDivElement>(null);
  const countryListRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!isCountryOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (countryRef.current && !countryRef.current.contains(e.target as Node)) {
        setIsCountryOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isCountryOpen]);

  const countrySuggestions = useMemo(
    () => (isCountryOpen ? searchCountries(country) : []),
    [isCountryOpen, country]
  );

  useEffect(() => {
    if (!isCountryOpen) return;
    setCountryScrollTop(0);
    if (countryListRef.current) {
      countryListRef.current.scrollTop = 0;
    }
  }, [isCountryOpen, country]);

  const countryVirtualWindow = useMemo(
    () =>
      computeVirtualWindow({
        totalCount: countrySuggestions.length,
        scrollTop: countryScrollTop,
        viewportHeight: LIST_VIEWPORT_HEIGHT,
        itemHeight: ROW_HEIGHT,
        overscan: 4,
      }),
    [countrySuggestions.length, countryScrollTop]
  );

  const visibleCountrySuggestions = useMemo(
    () =>
      countrySuggestions.slice(
        countryVirtualWindow.startIndex,
        countryVirtualWindow.endIndex
      ),
    [countrySuggestions, countryVirtualWindow.startIndex, countryVirtualWindow.endIndex]
  );

  const handleSelectLocation = (loc: LocationOption) => {
    setSelectedLocation(loc);
    setLocationQuery(loc.label);
    if (loc.kind === "city") {
      setCity(loc.city);
      setRegion(loc.region);
      setCountry(loc.countryName);
    } else if (loc.kind === "country") {
      setCity("");
      setRegion("");
      setCountry(loc.countryName);
    }
  };

  const handleCountryChange = (val: string) => {
    setCountry(val);
    setIsCountryOpen(true);
  };

  const handleSelectCountry = (countryName: string) => {
    setCountry(countryName);
    setIsCountryOpen(false);
  };

  return (
    <div className="space-y-5">
      {/* Card 1: Identity & Contact */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface-raised/35 p-5">
        <div>
          <h2 className="text-sm font-semibold text-ink">Identity & contact</h2>
          <p className="text-xs text-slate">
            Your phone and street address are encrypted at rest before saving.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL}>Full name</label>
            <input
              name="fullName"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. María González"
              required
              className={`${FIELD} bg-white`}
            />
          </div>

          <div>
            <label className={LABEL}>Phone number</label>
            <input
              name="phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+52 55 1234 5678"
              className={`${FIELD} bg-white`}
            />
          </div>
        </div>
      </section>

      {/* Card 2: Worldwide Location & Address */}
      <section className="space-y-4 rounded-2xl border border-line bg-surface-raised/35 p-5">
        <div>
          <h2 className="text-sm font-semibold text-ink">Location & address</h2>
          <p className="text-xs text-slate">
            Search any city or country worldwide to autofill your city, state/region, and country.
          </p>
        </div>

        <LocationSearchInput
          label="Search city or country worldwide"
          value={locationQuery}
          selectedOption={selectedLocation}
          includeWorldwide={false}
          includeRemote={false}
          placeholder="Type any city or country (e.g. Mexico City, Monterrey, Madrid, Austin...)"
          onChange={setLocationQuery}
          onSelect={handleSelectLocation}
          onClear={() => setSelectedLocation(null)}
        />

        <div>
          <label className={LABEL}>Street address (optional)</label>
          <input
            name="address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Av. Reforma 222, Apt 4B"
            className={`${FIELD} bg-white`}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className={LABEL}>City</label>
            <input
              name="city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Mexico City"
              className={`${FIELD} bg-white`}
            />
          </div>
          <div>
            <label className={LABEL}>State / region</label>
            <input
              name="region"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              placeholder="CDMX"
              className={`${FIELD} bg-white`}
            />
          </div>
          <div ref={countryRef} className="relative">
            <label className={LABEL}>Country</label>
            <div className="relative">
              <input
                name="country"
                value={country}
                onChange={(e) => handleCountryChange(e.target.value)}
                onFocus={() => setIsCountryOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setIsCountryOpen(false);
                }}
                placeholder="e.g. Mexico, Spain"
                className={`${FIELD} bg-white pr-11`}
              />
              <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
                <CountryFlag code={country} size="sm" />
              </div>
            </div>

            {isCountryOpen && countrySuggestions.length > 0 && (
              <ul
                ref={countryListRef}
                role="listbox"
                onScroll={(e) => setCountryScrollTop(e.currentTarget.scrollTop)}
                className="absolute left-0 right-0 z-40 mt-1.5 max-h-60 overflow-y-auto rounded-2xl border border-line bg-white py-1 shadow-xl shadow-ink/10"
              >
                {countryVirtualWindow.topSpacerHeight > 0 && (
                  <li
                    aria-hidden="true"
                    role="presentation"
                    style={{ height: countryVirtualWindow.topSpacerHeight }}
                  />
                )}
                {visibleCountrySuggestions.map((c) => (
                  <li
                    key={c.code}
                    role="option"
                    aria-selected={c.name.toLowerCase() === country.trim().toLowerCase()}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelectCountry(c.name);
                    }}
                    className="flex h-9 cursor-pointer items-center gap-2.5 px-3 text-sm text-ink transition-colors hover:bg-surface-raised"
                  >
                    <CountryFlag code={c.code} size="sm" />
                    <span className="truncate font-medium">{c.name}</span>
                    <span className="ml-auto shrink-0 font-mono text-xs text-slate">{c.code}</span>
                  </li>
                ))}
                {countryVirtualWindow.bottomSpacerHeight > 0 && (
                  <li
                    aria-hidden="true"
                    role="presentation"
                    style={{ height: countryVirtualWindow.bottomSpacerHeight }}
                  />
                )}
              </ul>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
