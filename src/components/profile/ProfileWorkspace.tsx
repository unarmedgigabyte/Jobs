"use client";

import { useEffect, useRef, useState } from "react";
import type {
  DecryptedCandidateProfile,
  DecryptedEeoResponse,
} from "@/lib/profile-service";
import type { LocationOption } from "@/lib/location-types";
import {
  CountryFlag,
  CountryMultiSelect,
  CountrySelect,
  LocationSearchInput,
} from "@/components/geo";
import { LanguageProficiencyEditor } from "@/components/forms";
import {
  normalizeLanguageProficiencies,
  type LanguageProficiencyEntry,
} from "@/lib/structured-resume";
import {
  normalizeCompanyExceptionList,
  normalizeScreeningDefaults,
  SCREENING_DEFAULT_FIELDS,
  type ScreeningCompanyExceptionKey,
  type ScreeningDefaultKey,
  type ScreeningDefaults,
} from "@/lib/screening-defaults";
import {
  PROFILE_EMPLOYMENT_TYPES,
  formatApplyScopeSummary,
  formatEmploymentTypesSummary,
} from "@/lib/profile-view";
import { FIELD, LABEL, SELECT_FIELD } from "@/lib/field-styles";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { SyncedAutofillPreviewCard } from "./SyncedAutofillPreviewCard";

export interface ProfileWorkspaceProps {
  profile: DecryptedCandidateProfile;
  eeo: DecryptedEeoResponse;
  action: (formData: FormData) => void | Promise<void>;
  saved?: boolean;
  displayError?: string | null;
}

export function ProfileWorkspace({
  profile,
  eeo,
  action,
  saved = false,
  displayError = null,
}: ProfileWorkspaceProps) {
  // Location state (synced from LocationSearchInput AND editable fields below)
  const [city, setCity] = useState(profile.city);
  const [region, setRegion] = useState(profile.region);
  const [country, setCountry] = useState(profile.country);
  const [locationQuery, setLocationQuery] = useState(() =>
    [profile.city, profile.region, profile.country].filter(Boolean).join(", ")
  );

  // Citizenship state (Primary + collapsible Secondary)
  const [primaryCitizenship, setPrimaryCitizenship] = useState(
    profile.primaryCitizenship || "MX"
  );
  const [secondaryCitizenship, setSecondaryCitizenship] = useState(
    profile.secondaryCitizenship || ""
  );
  const [showSecondaryCitizenship, setShowSecondaryCitizenship] = useState(
    Boolean(profile.secondaryCitizenship)
  );

  // Collapsible Apply Scope state
  const [applyScope, setApplyScope] = useState<"specific" | "worldwide">(
    profile.applyScope === "worldwide" ? "worldwide" : "specific"
  );
  const [applyCountries, setApplyCountries] = useState<string[]>(
    profile.applyCountries.length > 0 ? profile.applyCountries : ["MX"]
  );
  const [isApplyScopeOpen, setIsApplyScopeOpen] = useState(false);

  // Employment Type multi-select dropdown state
  const [employmentTypes, setEmploymentTypes] = useState<string[]>(
    profile.employmentTypes
  );
  const [languageProficiencies, setLanguageProficiencies] = useState<LanguageProficiencyEntry[]>(
    () => normalizeLanguageProficiencies(profile.languageProficiencies)
  );
  const [screeningDefaults, setScreeningDefaults] = useState<ScreeningDefaults>(() =>
    normalizeScreeningDefaults(profile.screeningDefaults)
  );
  const [companyExceptionDrafts, setCompanyExceptionDrafts] = useState<
    Record<ScreeningCompanyExceptionKey, string>
  >({
    workedAtCompanies: "",
    relativesAtCompanies: "",
  });
  const [isEmploymentOpen, setIsEmploymentOpen] = useState(false);
  const employmentDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (
        employmentDropdownRef.current &&
        !employmentDropdownRef.current.contains(e.target as Node)
      ) {
        setIsEmploymentOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setIsEmploymentOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  const handleLocationSelect = (option: LocationOption) => {
    setLocationQuery(option.label);
    if (option.kind === "city") {
      setCity(option.city);
      setRegion(option.region);
      setCountry(option.countryName);
    } else if (option.kind === "country") {
      setCity("");
      setRegion("");
      setCountry(option.countryName);
    }
  };

  const toggleEmploymentType = (type: string) => {
    setEmploymentTypes((prev) =>
      prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type]
    );
  };

  const setScreeningDefaultValue = (key: ScreeningDefaultKey, value: boolean) => {
    setScreeningDefaults((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const addCompanyException = (listKey: ScreeningCompanyExceptionKey) => {
    const rawDraft = companyExceptionDrafts[listKey].trim();
    if (!rawDraft) return;
    const incoming = normalizeCompanyExceptionList(rawDraft);
    if (incoming.length === 0) {
      setCompanyExceptionDrafts((prev) => ({ ...prev, [listKey]: "" }));
      return;
    }
    setScreeningDefaults((prev) => ({
      ...prev,
      [listKey]: normalizeCompanyExceptionList([...prev[listKey], ...incoming]),
    }));
    setCompanyExceptionDrafts((prev) => ({ ...prev, [listKey]: "" }));
  };

  const removeCompanyException = (
    listKey: ScreeningCompanyExceptionKey,
    companyToRemove: string
  ) => {
    setScreeningDefaults((prev) => ({
      ...prev,
      [listKey]: prev[listKey].filter((item) => item !== companyToRemove),
    }));
  };

  const applySummary = formatApplyScopeSummary(applyScope, applyCountries);
  const employmentSummary = formatEmploymentTypesSummary(employmentTypes);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      {/* Centered Header */}
      <header>
        <h1 className="font-display text-3xl text-ink md:text-4xl">
          Candidate Profile
        </h1>
      </header>

      {saved && !displayError && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3.5 text-xs font-medium text-emerald-800"
        >
          Candidate Profile and EEO Responses saved.
        </div>
      )}

      {displayError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3.5 text-xs font-medium text-rose-800"
        >
          {displayError}
        </div>
      )}

      <form action={action} className="space-y-6">
        {/* Card 1: Personal & Contact Details */}
        <section className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7">
          <div className="mb-5 border-b border-line pb-4">
            <h2 className="text-base font-semibold text-ink">
              Personal &amp; Contact Details
            </h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="profile-fullName" className={LABEL}>
                Full name
              </label>
              <input
                id="profile-fullName"
                name="fullName"
                defaultValue={profile.fullName}
                placeholder="Sofía Garza"
                className={FIELD}
              />
            </div>

            <div>
              <label htmlFor="profile-phone" className={LABEL}>
                Phone
              </label>
              <input
                id="profile-phone"
                name="phone"
                defaultValue={profile.phone}
                placeholder="+52 55 1234 5678"
                className={FIELD}
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="profile-address" className={LABEL}>
                Street address
              </label>
              <input
                id="profile-address"
                name="address"
                defaultValue={profile.address}
                placeholder="Street address"
                className={FIELD}
              />
            </div>

            <div className="sm:col-span-2">
              <LocationSearchInput
                id="profile-location-search"
                label="Location search"
                value={locationQuery}
                onChange={setLocationQuery}
                onSelect={handleLocationSelect}
                includeWorldwide={false}
                includeRemote={false}
                placeholder="Search any city or country (e.g. Mexico City, Monterrey, Madrid)..."
              />
            </div>

            <div className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
              <div>
                <label htmlFor="profile-city" className={LABEL}>
                  City
                </label>
                <input
                  id="profile-city"
                  name="city"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="City"
                  className={FIELD}
                />
              </div>
              <div>
                <label htmlFor="profile-region" className={LABEL}>
                  State / region
                </label>
                <input
                  id="profile-region"
                  name="region"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="State/region"
                  className={FIELD}
                />
              </div>
              <div>
                <label htmlFor="profile-country" className={LABEL}>
                  Country
                </label>
                <input
                  id="profile-country"
                  name="country"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="Country"
                  className={FIELD}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Card 2: Career, Citizenship & Apply Scope */}
        <section className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7">
          <div className="mb-5 border-b border-line pb-4">
            <h2 className="text-base font-semibold text-ink">
              Career &amp; Work Preferences
            </h2>
          </div>

          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="profile-headline" className={LABEL}>
                  Headline
                </label>
                <input
                  id="profile-headline"
                  name="headline"
                  defaultValue={profile.headline}
                  placeholder="e.g. Senior Data Analyst"
                  className={FIELD}
                />
              </div>

              <div>
                <label htmlFor="profile-linkedin" className={LABEL}>
                  LinkedIn / portfolio
                </label>
                <input
                  id="profile-linkedin"
                  name="linkedin"
                  defaultValue={profile.linkedin}
                  placeholder="https://linkedin.com/in/username"
                  className={FIELD}
                />
              </div>
            </div>

            {/* Employment Type Multi-Select Dropdown */}
            <div ref={employmentDropdownRef} className="relative">
              <label className={LABEL}>Employment type</label>
              {employmentTypes.map((type) => (
                <input key={type} type="hidden" name="employmentTypes" value={type} />
              ))}
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={isEmploymentOpen}
                onClick={() => setIsEmploymentOpen((open) => !open)}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-ink/15 bg-white px-3.5 py-2.5 text-left text-sm shadow-tactile transition-colors hover:border-ink/25 focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
              >
                <span
                  className={`truncate ${
                    employmentTypes.length > 0 ? "font-medium text-ink" : "text-slate"
                  }`}
                >
                  {employmentSummary}
                </span>
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                  className={`h-4 w-4 shrink-0 text-slate transition-transform duration-150 ${
                    isEmploymentOpen ? "rotate-180" : ""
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

              {isEmploymentOpen && (
                <div
                  role="listbox"
                  aria-multiselectable="true"
                  className="absolute left-0 right-0 z-40 mt-1.5 overflow-hidden rounded-2xl border border-line bg-white py-1.5 shadow-xl shadow-ink/10"
                >
                  {PROFILE_EMPLOYMENT_TYPES.map((type) => {
                    const checked = employmentTypes.includes(type);
                    return (
                      <label
                        key={type}
                        className={`flex cursor-pointer items-center justify-between px-4 py-2.5 text-sm transition-colors hover:bg-surface-raised ${
                          checked ? "bg-sky-soft/50 font-medium text-ink" : "text-ink"
                        }`}
                      >
                        <span className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleEmploymentType(type)}
                            className="h-4 w-4 rounded accent-sky-deep"
                          />
                          <span>{type}</span>
                        </span>
                        {checked && (
                          <span className="text-[11px] font-semibold text-sky-deep">
                            Selected
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Citizenship: Primary + Collapsible Secondary */}
            <div className="space-y-3 rounded-2xl border border-line bg-surface-raised/35 p-4">
              <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
                <CountrySelect
                  id="primaryCitizenship"
                  name="primaryCitizenship"
                  label="Primary citizenship"
                  value={primaryCitizenship}
                  onChange={setPrimaryCitizenship}
                />

                {!showSecondaryCitizenship && (
                  <div>
                    <input type="hidden" name="secondaryCitizenship" value="" />
                    <button
                      type="button"
                      onClick={() => setShowSecondaryCitizenship(true)}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-sky-deep/40 bg-white px-4 py-2.5 text-xs font-semibold text-sky-deep transition-colors hover:border-sky-deep hover:bg-sky-soft/50"
                    >
                      + Add secondary citizenship
                    </button>
                  </div>
                )}
              </div>

              {showSecondaryCitizenship && (
                <div className="space-y-2 border-t border-line/70 pt-3">
                  <div className="flex items-end gap-3">
                    <div className="flex-1">
                      <CountrySelect
                        id="secondaryCitizenship"
                        name="secondaryCitizenship"
                        label="Secondary citizenship"
                        value={secondaryCitizenship}
                        onChange={setSecondaryCitizenship}
                        placeholder="Select secondary citizenship..."
                        allowEmpty
                        emptyLabel="None"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSecondaryCitizenship("");
                        setShowSecondaryCitizenship(false);
                      }}
                      className="mb-0.5 rounded-xl border border-line bg-white px-3.5 py-2.5 text-xs font-medium text-slate transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Collapsible Apply Scope */}
            <div className="rounded-2xl border border-line bg-surface-raised/35 p-4">
              <input type="hidden" name="applyScope" value={applyScope} />
              {!isApplyScopeOpen && (
                <input
                  type="hidden"
                  name="applyCountries"
                  value={applyCountries.join(",")}
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate">Apply Scope</div>
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                    <span className="inline-flex items-center gap-1">
                      {applySummary.flagCodes.slice(0, 3).map((code) => (
                        <CountryFlag key={code} code={code} size="xs" />
                      ))}
                    </span>
                    <span>{applySummary.label}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsApplyScopeOpen((open) => !open)}
                  aria-expanded={isApplyScopeOpen}
                  className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink shadow-2xs transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/40"
                >
                  {isApplyScopeOpen ? "Done" : "Customize Apply Scope"}
                </button>
              </div>

              {isApplyScopeOpen && (
                <div className="mt-4 space-y-4 border-t border-line/70 pt-4">
                  <div className="inline-flex rounded-xl border border-line bg-white p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setApplyScope("specific")}
                      className={`rounded-lg px-3.5 py-1.5 font-semibold transition-colors ${
                        applyScope === "specific"
                          ? "bg-sky-deep text-white"
                          : "text-slate hover:text-ink"
                      }`}
                    >
                      Specific countries
                    </button>
                    <button
                      type="button"
                      onClick={() => setApplyScope("worldwide")}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 font-semibold transition-colors ${
                        applyScope === "worldwide"
                          ? "bg-sky-deep text-white"
                          : "text-slate hover:text-ink"
                      }`}
                    >
                      <CountryFlag code="Worldwide" size="xs" />
                      Worldwide
                    </button>
                  </div>

                  {applyScope === "specific" ? (
                    <CountryMultiSelect
                      name="applyCountries"
                      label="Target countries"
                      value={applyCountries}
                      onChange={setApplyCountries}
                    />
                  ) : (
                    <>
                      <input
                        type="hidden"
                        name="applyCountries"
                        value={applyCountries.join(",")}
                      />
                      <p className="text-xs text-slate">
                        Worldwide Apply Scope surfaces global remote and multi-country Job Postings across all countries.
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Restricted-Role Toggle */}
            <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-surface-raised/25 px-4 py-3.5 text-xs text-ink transition-colors hover:bg-surface-raised/60">
              <input
                type="checkbox"
                name="hideRestrictedCitizenshipJobs"
                defaultChecked={profile.hideRestrictedCitizenshipJobs}
                className="mt-0.5 h-4 w-4 rounded accent-sky-deep"
              />
              <span>
                <strong className="block font-semibold text-ink">
                  Filter restricted citizenship roles
                </strong>
                <span className="text-slate">
                  Hide roles that require citizenship, ITAR clearance, or work authorization I do not hold.
                </span>
              </span>
            </label>
          </div>
        </section>

        {/* Card 3: Language Proficiency */}
        <section
          id="language-proficiency"
          className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7"
        >
          <input
            type="hidden"
            name="languageProficiencies"
            value={JSON.stringify(languageProficiencies)}
          />
          <div className="mb-5 border-b border-line pb-4">
            <h2 className="text-base font-semibold text-ink">
              Language Proficiency
            </h2>
          </div>

          <LanguageProficiencyEditor
            value={languageProficiencies}
            onChange={setLanguageProficiencies}
          />
        </section>

        {/* Card 4: Screening Defaults */}
        <section
          id="screening-defaults"
          className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7"
        >
          <input
            type="hidden"
            name="screeningDefaults"
            value={JSON.stringify(screeningDefaults)}
          />
          <div className="mb-5 border-b border-line pb-4">
            <h2 className="text-base font-semibold text-ink">
              Screening Defaults
            </h2>
          </div>

          <div className="divide-y divide-line rounded-2xl border border-line bg-surface-raised/20">
            {SCREENING_DEFAULT_FIELDS.map((field) => {
              const current = screeningDefaults[field.key];
              const exceptionKey = field.companyExceptionsKey;
              const exceptionCompanies = exceptionKey
                ? screeningDefaults[exceptionKey]
                : [];
              return (
                <div key={field.key} className="space-y-3 px-4 py-3.5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink">
                        {field.label}
                      </div>
                    </div>
                    <div
                      role="group"
                      aria-label={field.label}
                      className="inline-flex shrink-0 self-start rounded-full border border-ink/15 bg-white p-0.5 shadow-tactile sm:self-center"
                    >
                      <button
                        type="button"
                        aria-pressed={current === true}
                        onClick={() => setScreeningDefaultValue(field.key, true)}
                        className={`rounded-full px-3.5 py-1 text-xs font-semibold transition-colors ${
                          current === true
                            ? "bg-sky-deep text-white"
                            : "text-slate hover:text-ink"
                        }`}
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        aria-pressed={current === false}
                        onClick={() => setScreeningDefaultValue(field.key, false)}
                        className={`rounded-full px-3.5 py-1 text-xs font-semibold transition-colors ${
                          current === false
                            ? "bg-ink text-white"
                            : "text-slate hover:text-ink"
                        }`}
                      >
                        No
                      </button>
                    </div>
                  </div>

                  {exceptionKey && (
                    <div className="space-y-2 rounded-xl border border-line/80 bg-white/80 p-3">
                      <label
                        htmlFor={`screening-exception-${exceptionKey}`}
                        className="block text-[11px] font-semibold text-slate"
                      >
                        {field.companyExceptionsLabel}
                      </label>

                      {exceptionCompanies.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {exceptionCompanies.map((company) => (
                            <span
                              key={company}
                              className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/20 bg-sky-soft/70 px-2.5 py-1 text-xs font-medium text-ink"
                            >
                              <span>{company}</span>
                              <button
                                type="button"
                                aria-label={`Remove ${company}`}
                                onClick={() =>
                                  removeCompanyException(exceptionKey, company)
                                }
                                className="rounded-full px-1 text-slate transition-colors hover:bg-white hover:text-rose-700"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex gap-2">
                        <input
                          id={`screening-exception-${exceptionKey}`}
                          type="text"
                          value={companyExceptionDrafts[exceptionKey]}
                          onChange={(e) =>
                            setCompanyExceptionDrafts((prev) => ({
                              ...prev,
                              [exceptionKey]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addCompanyException(exceptionKey);
                            }
                          }}
                          onBlur={() => addCompanyException(exceptionKey)}
                          placeholder={field.companyExceptionsPlaceholder}
                          className="flex-1 rounded-xl border border-ink/15 bg-white px-3 py-1.5 text-xs text-ink placeholder:text-slate/60 focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
                        />
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => addCompanyException(exceptionKey)}
                          className="rounded-xl border border-line bg-surface-raised px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/50"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Card 5: Voluntary EEO Responses */}
        <section className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7">
          <div className="mb-5 border-b border-line pb-4">
            <h2 className="text-base font-semibold text-ink">
              Voluntary EEO Responses
            </h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="eeo-gender" className={LABEL}>
                Gender
              </label>
              <select
                id="eeo-gender"
                name="gender"
                defaultValue={eeo.gender}
                className={SELECT_FIELD}
              >
                <option value="">Prefer not to say</option>
                <option>Male</option>
                <option>Female</option>
                <option>Non-binary</option>
              </select>
            </div>

            <div>
              <label htmlFor="eeo-race" className={LABEL}>
                Race / ethnicity
              </label>
              <select
                id="eeo-race"
                name="raceEthnicity"
                defaultValue={eeo.raceEthnicity}
                className={SELECT_FIELD}
              >
                <option value="">Prefer not to say</option>
                <option>American Indian or Alaska Native</option>
                <option>Asian</option>
                <option>Black or African American</option>
                <option>Hispanic or Latino</option>
                <option>Native Hawaiian or Other Pacific Islander</option>
                <option>White</option>
                <option>Two or more races</option>
              </select>
            </div>

            <div>
              <label htmlFor="eeo-veteran" className={LABEL}>
                Veteran status
              </label>
              <select
                id="eeo-veteran"
                name="veteranStatus"
                defaultValue={eeo.veteranStatus}
                className={SELECT_FIELD}
              >
                <option value="">Prefer not to say</option>
                <option>I am not a veteran</option>
                <option>I am a veteran</option>
                <option>I am a protected veteran</option>
              </select>
            </div>

            <div>
              <label htmlFor="eeo-disability" className={LABEL}>
                Disability status
              </label>
              <select
                id="eeo-disability"
                name="disabilityStatus"
                defaultValue={eeo.disabilityStatus}
                className={SELECT_FIELD}
              >
                <option value="">Prefer not to say</option>
                <option>Yes, I have a disability</option>
                <option>No, I do not have a disability</option>
              </select>
            </div>
          </div>
        </section>

        {/* Save Bar */}
        <div className="flex items-center justify-end gap-3">
          <SubmitButton
            pendingText="Saving changes…"
            className="inline-flex items-center justify-center gap-2 rounded-full bg-sky-deep px-7 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky-deep/90"
          >
            Save changes
          </SubmitButton>
        </div>
      </form>

      {/* Card 5 (Bottom): Collapsible Synced from Active Resume (Autofill Preview) */}
      <SyncedAutofillPreviewCard
        syncedResumeId={profile.syncedResumeId}
        syncedCareer={profile.syncedCareer}
      />
    </div>
  );
}
