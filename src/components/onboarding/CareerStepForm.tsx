"use client";

import { useState } from "react";
import Link from "next/link";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { EmploymentTypeMultiSelect } from "@/components/onboarding/EmploymentTypeMultiSelect";
import { CountryFlag, CountryMultiSelect, CountrySelect } from "@/components/geo";
import { LanguageProficiencyEditor } from "@/components/forms";
import { saveCareerStep } from "@/lib/onboarding-actions";
import { normalizeCountryCodeList, type OnboardingDraft } from "@/lib/onboarding";
import {
  normalizeLanguageProficiencies,
  type LanguageProficiencyEntry,
} from "@/lib/structured-resume";
import { FIELD, LABEL } from "@/lib/field-styles";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { CTA_FULL } from "@/lib/cta-styles";

interface CareerStepFormProps {
  initialDraft: OnboardingDraft;
  actionError?: string;
}

function isCustomApplyScope(
  scope: "worldwide" | "specific" | undefined,
  countries: string[]
): boolean {
  if (scope === "worldwide") return true;
  if (countries.length !== 1) return true;
  return countries[0] !== "MX";
}

export function CareerStepForm({ initialDraft, actionError }: CareerStepFormProps) {
  const inferredHeadline =
    initialDraft.headline ||
    initialDraft.structuredResume?.experience?.[0]?.title ||
    "";
  const inferredLinkedin =
    initialDraft.linkedin ||
    initialDraft.structuredResume?.contact?.linkedin ||
    "";

  const initialEmploymentTypes =
    initialDraft.employmentTypes && initialDraft.employmentTypes.length > 0
      ? initialDraft.employmentTypes
      : ["Full-time"];
  const initialPrimary = initialDraft.primaryCitizenship || "MX";
  const initialSecondary = initialDraft.secondaryCitizenship || "";
  const initialScope: "worldwide" | "specific" =
    initialDraft.applyScope === "worldwide" ? "worldwide" : "specific";
  const initialCountries = normalizeCountryCodeList(initialDraft.applyCountries, ["MX"]);

  const [headline, setHeadline] = useState(inferredHeadline);
  const [linkedin, setLinkedin] = useState(inferredLinkedin);
  const [employmentTypes, setEmploymentTypes] = useState<string[]>(initialEmploymentTypes);

  const [primaryCitizenship, setPrimaryCitizenship] = useState<string>(initialPrimary);
  const [showSecondary, setShowSecondary] = useState<boolean>(Boolean(initialSecondary));
  const [secondaryCitizenship, setSecondaryCitizenship] = useState<string>(initialSecondary);

  const [showApplyScope, setShowApplyScope] = useState<boolean>(
    isCustomApplyScope(initialScope, initialCountries)
  );
  const [applyScope, setApplyScope] = useState<"worldwide" | "specific">(initialScope);
  const [applyCountries, setApplyCountries] = useState<string[]>(initialCountries);

  const [hideRestricted, setHideRestricted] = useState<boolean>(
    Boolean(initialDraft.hideRestrictedCitizenshipJobs)
  );
  const [languageProficiencies, setLanguageProficiencies] = useState<LanguageProficiencyEntry[]>(
    () => normalizeLanguageProficiencies(initialDraft.languageProficiencies)
  );

  function handleAddSecondary() {
    setShowSecondary(true);
  }

  function handleRemoveSecondary() {
    setSecondaryCitizenship("");
    setShowSecondary(false);
  }

  function handleResetApplyScope() {
    setApplyScope("specific");
    setApplyCountries(["MX"]);
    setShowApplyScope(false);
  }

  return (
    <OnboardingShell
      step={3}
      title="Career & preferences"
      description="Set your target role, employment preferences, and Citizenship so FlowFRU ranks Job Postings accurately from day one."
    >
      <form action={saveCareerStep} className="space-y-5">
        {actionError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            {actionError}
          </div>
        )}

        {/* Hidden inputs when collapsible controls are closed */}
        <input
          type="hidden"
          name="languageProficiencies"
          value={JSON.stringify(languageProficiencies)}
        />
        {!showSecondary && <input type="hidden" name="secondaryCitizenship" value="" />}
        {!showApplyScope && (
          <>
            <input type="hidden" name="applyScope" value="specific" />
            <input type="hidden" name="applyCountries" value="MX" />
          </>
        )}

        {/* Card 1: Role & Employment */}
        <section className="space-y-4 rounded-2xl border border-line bg-surface-raised/35 p-5">
          <div>
            <h2 className="text-sm font-semibold text-ink">Role & employment</h2>
            <p className="text-xs text-slate">
              Shapes your initial Active Resume headline and job feed defaults.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className={LABEL}>Headline or target role</label>
              <input
                name="headline"
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder="e.g. Senior Data Analyst or Full Stack Engineer"
                className={`${FIELD} bg-white`}
              />
            </div>

            <div>
              <label className={LABEL}>LinkedIn or portfolio (optional)</label>
              <input
                name="linkedin"
                value={linkedin}
                onChange={(e) => setLinkedin(e.target.value)}
                placeholder="https://linkedin.com/in/username"
                className={`${FIELD} bg-white`}
              />
            </div>
          </div>

          <EmploymentTypeMultiSelect
            name="employmentTypes"
            label="Employment type"
            value={employmentTypes}
            onChange={setEmploymentTypes}
          />
        </section>

        {/* Card 2: Citizenship & Work Authorization */}
        <section className="space-y-4 rounded-2xl border border-line bg-surface-raised/35 p-5">
          <div>
            <h2 className="text-sm font-semibold text-ink">Citizenship & eligibility</h2>
            <p className="text-xs text-slate">
              Used to evaluate ITAR Restrictions and cross-border role eligibility.
            </p>
          </div>

          <CountrySelect
            id="primaryCitizenship"
            name="primaryCitizenship"
            label="Primary citizenship"
            value={primaryCitizenship}
            onChange={setPrimaryCitizenship}
          />

          {!showSecondary ? (
            <button
              type="button"
              onClick={handleAddSecondary}
              className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-sky-deep/35 bg-white px-3.5 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:border-sky-deep hover:bg-sky-soft/50"
            >
              <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                <path
                  d="M7 2.5v9M2.5 7h9"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
              <span>Add secondary citizenship</span>
            </button>
          ) : (
            <div className="rounded-xl border border-line bg-white p-3.5 shadow-2xs">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-slate">
                  Secondary citizenship (dual nationality)
                </span>
                <button
                  type="button"
                  onClick={handleRemoveSecondary}
                  className="text-xs font-medium text-rose-600 transition-colors hover:text-rose-700 hover:underline"
                >
                  Remove
                </button>
              </div>
              <CountrySelect
                id="secondaryCitizenship"
                name="secondaryCitizenship"
                value={secondaryCitizenship}
                onChange={setSecondaryCitizenship}
                placeholder="Select secondary citizenship..."
                allowEmpty
                emptyLabel="None"
              />
            </div>
          )}

          {/* Restricted Citizenship Toggle */}
          <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-line bg-white px-4 py-3 text-sm text-ink shadow-2xs">
            <div>
              <span className="block text-xs font-semibold text-ink">
                Hide restricted-citizenship roles
              </span>
              <span className="block text-[11px] text-slate">
                Filter out Job Postings that require citizenship or clearance you do not hold.
              </span>
            </div>
            <span className="relative inline-flex shrink-0 items-center">
              <input
                type="checkbox"
                name="hideRestrictedCitizenshipJobs"
                checked={hideRestricted}
                onChange={(e) => setHideRestricted(e.target.checked)}
                className="peer sr-only"
              />
              <span className="h-6 w-11 rounded-full bg-ink/15 transition-colors peer-checked:bg-sky peer-focus-visible:ring-2 peer-focus-visible:ring-sky-soft" />
              <span className="pointer-events-none absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-5" />
            </span>
          </label>
        </section>

        {/* Card 3: Collapsible Apply Scope (defaults quietly to MX) */}
        <section className="rounded-2xl border border-line bg-surface-raised/35 p-5">
          {!showApplyScope ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <CountryFlag code="MX" size="sm" />
                <div>
                  <p className="text-xs font-semibold text-ink">
                    Apply Scope: Mexico (default)
                  </p>
                  <p className="text-[11px] text-slate">
                    Focused on Mexico City &amp; Mexico roles. Expand to add other countries or Worldwide.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowApplyScope(true)}
                className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-sky-deep/30 bg-white px-3.5 py-1.5 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft/60 sm:self-center"
              >
                <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                  <path
                    d="M7 2.5v9M2.5 7h9"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
                <span>Customize Apply Scope</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-ink">Apply Scope</h2>
                  <p className="text-xs text-slate">
                    Choose the countries where you want to discover Job Postings.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleResetApplyScope}
                  className="text-xs font-medium text-slate transition-colors hover:text-ink hover:underline"
                >
                  Reset to Mexico default
                </button>
              </div>

              <input type="hidden" name="applyScope" value={applyScope} />

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setApplyScope("specific")}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-all ${
                    applyScope === "specific"
                      ? "border-sky-deep bg-sky-soft/75 text-sky-deep shadow-2xs"
                      : "border-line bg-white text-slate hover:border-ink/20 hover:text-ink"
                  }`}
                >
                  <CountryFlag code={applyCountries[0] || "MX"} size="xs" />
                  <span>Specific countries</span>
                </button>

                <button
                  type="button"
                  onClick={() => setApplyScope("worldwide")}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-all ${
                    applyScope === "worldwide"
                      ? "border-sky-deep bg-sky-soft/75 text-sky-deep shadow-2xs"
                      : "border-line bg-white text-slate hover:border-ink/20 hover:text-ink"
                  }`}
                >
                  <CountryFlag code="Worldwide" size="xs" />
                  <span>Worldwide</span>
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
                    value={applyCountries.join(",") || "MX"}
                  />
                  <p className="rounded-xl border border-line bg-white px-3.5 py-2.5 text-xs text-slate">
                    Discover Job Postings across all countries and global remote boards.
                  </p>
                </>
              )}
            </div>
          )}
        </section>

        {/* Card 4: Language Proficiency (4-Dimension CEFR) */}
        <section className="space-y-3 rounded-2xl border border-line bg-surface-raised/35 p-5">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-ink">Language Proficiency (CEFR)</h2>
              <span className="rounded-full bg-sky-soft px-2 py-0.5 text-[11px] font-semibold text-sky-deep">
                {languageProficiencies.length}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate">
              Stored on your Candidate Profile for application autofill; Resume Profiles and ATS Vector PDFs show only Language (General).
            </p>
          </div>
          <LanguageProficiencyEditor
            value={languageProficiencies}
            onChange={setLanguageProficiencies}
          />
        </section>

        <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center">
          <Link
            href="/onboarding/name"
            className="inline-flex items-center justify-center rounded-full border border-line bg-white px-6 py-3.5 text-sm font-semibold text-slate transition-colors hover:border-ink/20 hover:text-ink"
          >
            Back
          </Link>
          <SubmitButton pendingText="Saving & continuing…" className={CTA_FULL}>
            Continue to Voluntary EEO
          </SubmitButton>
        </div>
      </form>
    </OnboardingShell>
  );
}
