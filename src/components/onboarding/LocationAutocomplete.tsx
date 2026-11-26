"use client";

import { useState, useRef, useEffect } from "react";
import { ISO_COUNTRIES, POPULAR_LOCATIONS, type RecommendedCity, getCountryFlag } from "@/lib/countries";
import { FIELD, LABEL } from "@/lib/field-styles";

interface LocationAutocompleteProps {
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

  // Search recommendation bar
  const [query, setQuery] = useState("");
  const [isQueryOpen, setIsQueryOpen] = useState(false);
  const [recommendedCities, setRecommendedCities] = useState<RecommendedCity[]>([]);

  // Country input autocomplete
  const [isCountryOpen, setIsCountryOpen] = useState(false);
  const [countrySuggestions, setCountrySuggestions] = useState(ISO_COUNTRIES);

  const queryRef = useRef<HTMLDivElement>(null);
  const countryRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on click outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (queryRef.current && !queryRef.current.contains(e.target as Node)) {
        setIsQueryOpen(false);
      }
      if (countryRef.current && !countryRef.current.contains(e.target as Node)) {
        setIsCountryOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Filter recommendations as user types
  const handleQueryChange = (val: string) => {
    setQuery(val);
    const q = val.trim().toLowerCase();
    if (!q) {
      setRecommendedCities([]);
      setIsQueryOpen(false);
      return;
    }
    const filtered = POPULAR_LOCATIONS.filter(
      (loc) =>
        loc.city.toLowerCase().includes(q) ||
        loc.region.toLowerCase().includes(q) ||
        loc.countryName.toLowerCase().includes(q)
    );
    setRecommendedCities(filtered);
    setIsQueryOpen(true);
  };

  const handleSelectLocation = (loc: RecommendedCity) => {
    setCity(loc.city);
    setRegion(loc.region);
    setCountry(loc.countryName);
    setQuery(`${loc.city}, ${loc.region}, ${loc.countryName}`);
    setIsQueryOpen(false);
  };

  const handleCountryChange = (val: string) => {
    setCountry(val);
    const q = val.trim().toLowerCase();
    if (!q) {
      setCountrySuggestions(ISO_COUNTRIES);
      setIsCountryOpen(true);
      return;
    }
    const filtered = ISO_COUNTRIES.filter(
      (c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().startsWith(q)
    );
    setCountrySuggestions(filtered);
    setIsCountryOpen(true);
  };

  const handleSelectCountry = (countryName: string) => {
    setCountry(countryName);
    setIsCountryOpen(false);
  };

  return (
    <div className="space-y-5">
      {/* 1. Full Name (only appears once across onboarding) */}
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

      {/* 2. Phone (only appears once across onboarding) */}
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

      {/* 3. Recommended Location Search Bar */}
      <div ref={queryRef} className="relative">
        <label className={LABEL}>
          Search location &amp; autofill{" "}
          <span className="font-normal text-slate">(type a few letters of your city or state)</span>
        </label>
        <div className="relative">
          <input
            type="text"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onFocus={() => query.trim() && setIsQueryOpen(true)}
            placeholder="Type city or region (e.g. Mexico City, Austin, Madrid...)"
            className={`${FIELD} pr-10`}
          />
          <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-slate">
            📍
          </div>
        </div>

        {/* Suggestions dropdown */}
        {isQueryOpen && recommendedCities.length > 0 && (
          <ul className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-ink/15 bg-white py-1 shadow-lg shadow-ink/10">
            {recommendedCities.map((loc, i) => (
              <li
                key={`${loc.city}-${loc.region}-${i}`}
                onMouseDown={() => handleSelectLocation(loc)}
                className="flex cursor-pointer items-center justify-between px-4 py-2.5 text-sm text-ink transition-colors hover:bg-sky-soft/60"
              >
                <div className="flex items-center gap-2">
                  <span>{getCountryFlag(loc.countryCode)}</span>
                  <span className="font-medium text-ink">{loc.city}</span>
                  <span className="text-slate">({loc.region})</span>
                </div>
                <span className="text-xs text-slate">{loc.countryName}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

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

      {/* 5. City, State/Region, Country (Autofilled or manually editable) */}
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
              onFocus={() => setIsCountryOpen(true)}
              placeholder="e.g. Mexico, Morocco"
              className={`${FIELD} pr-10`}
            />
            <div className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-lg">
              {getCountryFlag(country)}
            </div>
          </div>

          {isCountryOpen && countrySuggestions.length > 0 && (
            <ul className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-ink/15 bg-white py-1 shadow-lg shadow-ink/10">
              {countrySuggestions.slice(0, 15).map((c) => (
                <li
                  key={c.code}
                  onMouseDown={() => handleSelectCountry(c.name)}
                  className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-ink transition-colors hover:bg-sky-soft/60"
                >
                  <span className="text-base">{c.flag}</span>
                  <span className="font-medium">{c.name}</span>
                  <span className="ml-auto text-xs text-slate">({c.code})</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
