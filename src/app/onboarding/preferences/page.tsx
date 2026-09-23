"use client";

import { useState } from "react";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { savePreferencesStep } from "@/lib/onboarding-actions";
import { ISO_COUNTRIES } from "@/lib/countries";
import { LABEL, SELECT_FIELD } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];

export default function PreferencesStepPage() {
  const [targetCountries, setTargetCountries] = useState(["MX"]);

  function toggleCountry(code: string) {
    setTargetCountries((current) => current.includes(code) ? current.filter((item) => item !== code) : [...current, code]);
  }

  return (
    <OnboardingShell step={4} title="What kind of roles are you after?" description="This shapes what shows up in your feed — you can change it anytime.">
      <form action={savePreferencesStep} className="space-y-6">
        <div>
          <label className={LABEL}>Employment type</label>
          <div className="flex flex-wrap gap-2">
            {EMPLOYMENT_TYPES.map((type) => (
              <label key={type} className="flex items-center gap-2 rounded-full border border-ink/15 px-4 py-2 text-sm text-ink has-[:checked]:border-sky-deep has-[:checked]:bg-sky-soft">
                <input type="checkbox" name="employmentTypes" value={type} className="accent-sky" />{type}
              </label>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="primaryCitizenship" className={LABEL}>Primary citizenship</label>
            <select id="primaryCitizenship" name="primaryCitizenship" className={SELECT_FIELD} defaultValue="MX">
              {ISO_COUNTRIES.map(({ code, name }) => <option key={code} value={code}>{name} ({code})</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="secondaryCitizenship" className={LABEL}>Secondary citizenship (optional)</label>
            <select id="secondaryCitizenship" name="secondaryCitizenship" className={SELECT_FIELD} defaultValue="">
              <option value="">None</option>
              {ISO_COUNTRIES.map(({ code, name }) => <option key={code} value={code}>{name} ({code})</option>)}
            </select>
          </div>
        </div>

        <input type="hidden" name="applyCountries" value={targetCountries.join(",")} />
        <fieldset>
          <legend className={LABEL}>Target application countries</legend>
          <div className="grid max-h-48 grid-cols-2 gap-2 overflow-y-auto rounded-xl border border-ink/15 p-3 sm:grid-cols-3" aria-label="Target application countries">
            {ISO_COUNTRIES.map(({ code, name }) => (
              <label key={code} className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" value={code} checked={targetCountries.includes(code)} onChange={() => toggleCountry(code)} className="accent-sky" />
                <span>{name}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <label className="flex items-start gap-3 text-sm text-ink">
          <input type="checkbox" name="hideRestrictedCitizenshipJobs" className="mt-1 accent-sky" />
          <span>Hide roles that require citizenship or work authorization I do not hold</span>
        </label>

        <button type="submit" className={CTA_FULL}>Continue</button>
      </form>
    </OnboardingShell>
  );
}
