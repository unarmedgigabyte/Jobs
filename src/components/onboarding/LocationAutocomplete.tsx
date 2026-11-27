"use client";

import { useState, useRef, useEffect } from "react";
import { ISO_COUNTRIES, searchCountries } from "@/lib/countries";
import { CountryFlag } from "@/components/geo/CountryFlag";
import { LocationSearchInput } from "@/components/geo/LocationSearchInput";
import type { LocationOption } from "@/lib/location-types";
import { FIELD, LABEL } from "@/lib/field-styles";

export interface LocationAutocompleteProps {
  initialFullName?: string;
  initialPhone?: string;
  initialAddress?: string;
  initialCity?: string;
  initialRegion?: string;
  initialCountry?: string;
}

export function LocationAutocomplete({
  initialFullName = "",
  initialPhone = "",
  initialAddress = "",
  initialCity = "",
  initialRegion = "",
  initialCountry = "Mexico",
}: LocationAutocompleteProps) {
  const [fullName, setFullName] = useState(initialFullName);
  const [phone, setPhone] = useState(initialPhone);
  const [address, setAddress] = useState(initialAddress);
  const [city, setCity] = useState(initialCity);
  const [region, setRegion] = useState(initialRegion);
  const [country, setCountry] = useState(initialCountry);

  const [locationQuery, setLocationQuery] = useState(
    [initialCity, initialRegion, initialCountry].filter(Boolean).join(", ")
  );
  const [selectedLocation, setSelectedLocation] = useState<LocationOption | null>(null);

  // Country input autocomplete (all 195+ countries, zero truncation cap)
  const [isCountryOpen, setIsCountryOpen] = useState(false);
  const [countrySuggestions, setCountrySuggestions] = useState(ISO_COUNTRIES);
  const countryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (countryRef.current && !countryRef.current.contains(e.target as Node)) {
        setIsCountryOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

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
    setCountrySuggestions(searchCountries(val));
    setIsCountryOpen(true);
  };

  const handleSelectCountry = (countryName: string) => {
    setCountry(countryName);
    setIsCountryOpen(false);
  };

  return (
    <div className="space-y-5">
      {/* 1. Full Name */}
      <div>
        <label className={LABEL}>Full name</label>
        <input
          name="fullName"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          placeholder="e.g. Maria Gonzalez"
          required
          className={FIELD}
        />
      </div>

      {/* 2. Phone */}
      <div>
        <label className={LABEL}>Phone number</label>
        <input
          name="phone"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="+52 55 1234 5678"
          className={FIELD}
        />
      </div>

      {/* 3. Worldwide Location Search & Autofill */}
      <LocationSearchInput
        label="Search location & autofill"
        helperText="(type any city, state, or country worldwide)"
        value={locationQuery}
        selectedOption={selectedLocation}
        includeWorldwide={false}
        includeRemote={false}
        placeholder="Type any city or country (e.g. CDMX, Monterrey, Madrid, Austin...)"
        onChange={setLocationQuery}
        onSelect={handleSelectLocation}
        onClear={() => setSelectedLocation(null)}
      />

      {/* 4. Street address */}
      <div>
        <label className={LABEL}>Street address</label>
        <input
          name="address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="123 Main St, Apt 4B"
          className={FIELD}
        />
      </div>

      {/* 5. City, State/Region, Country */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div>
          <label className={LABEL}>City</label>
          <input
            name="city"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="Mexico City"
            className={FIELD}
          />
        </div>
        <div>
          <label className={LABEL}>State / region</label>
          <input
            name="region"
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            placeholder="CDMX"
            className={FIELD}
          />
        </div>
        <div ref={countryRef} className="relative">
          <label className={LABEL}>Country</label>
          <div className="relative">
            <input
              name="country"
              value={country}
              onChange={(e) => handleCountryChange(e.target.value)}
              onFocus={() => {
                setCountrySuggestions(searchCountries(country));
                setIsCountryOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") setIsCountryOpen(false);
              }}
              placeholder="e.g. Mexico, Spain"
              className={`${FIELD} pr-11`}
            />
            <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
              <CountryFlag code={country} size="sm" />
            </div>
          </div>

          {isCountryOpen && countrySuggestions.length > 0 && (
            <ul
              role="listbox"
              className="absolute left-0 right-0 z-40 mt-1.5 max-h-60 overflow-y-auto rounded-2xl border border-line bg-white py-1 shadow-xl shadow-ink/10"
            >
              {countrySuggestions.map((c) => (
                <li
                  key={c.code}
                  role="option"
                  aria-selected={c.name.toLowerCase() === country.trim().toLowerCase()}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelectCountry(c.name);
                  }}
                  className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm text-ink transition-colors hover:bg-surface-raised"
                >
                  <CountryFlag code={c.code} size="sm" />
                  <span className="truncate font-medium">{c.name}</span>
                  <span className="ml-auto shrink-0 font-mono text-xs text-slate">{c.code}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
