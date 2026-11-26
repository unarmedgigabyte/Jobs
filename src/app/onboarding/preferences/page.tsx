"use client";

import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { savePreferencesStep } from "@/lib/onboarding-actions";
import { CountrySelect } from "@/components/onboarding/CountrySelect";
import { CountryMultiSelect } from "@/components/onboarding/CountryMultiSelect";
import { LABEL } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];

export default function PreferencesStepPage() {
  return (
    <OnboardingShell
      step={4}
      title="What kind of roles are you after?"
      description="This shapes what shows up in your feed — you can change it anytime."
    >
      <form action={savePreferencesStep} className="space-y-6">
        <div>
          <label className={LABEL}>Employment type</label>
          <div className="flex flex-wrap gap-2">
            {EMPLOYMENT_TYPES.map((type) => (
              <label
                key={type}
                className="flex items-center gap-2 rounded-full border border-ink/15 px-4 py-2 text-sm text-ink has-[:checked]:border-sky-deep has-[:checked]:bg-sky-soft"
              >
                <input
                  type="checkbox"
                  name="employmentTypes"
                  value={type}
                  defaultChecked={type === "Full-time"}
                  className="accent-sky"
                />
                {type}
              </label>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <CountrySelect
            id="primaryCitizenship"
            name="primaryCitizenship"
            label="Primary citizenship"
            defaultValue="MX"
          />
          <CountrySelect
            id="secondaryCitizenship"
            name="secondaryCitizenship"
            label="Secondary citizenship (optional)"
            defaultValue=""
            placeholder="None"
            allowEmpty
          />
        </div>

        {/* Target application countries with flags and letter search (e.g. typing M suggests Mexico, Morocco...) */}
        <CountryMultiSelect
          name="applyCountries"
          label="Target application countries"
          initialCountries={["MX"]}
        />

        <label className="flex items-start gap-3 text-sm text-ink cursor-pointer">
          <input
            type="checkbox"
            name="hideRestrictedCitizenshipJobs"
            className="mt-1 accent-sky rounded"
          />
          <span>Hide roles that require citizenship or work authorization I do not hold</span>
        </label>

        <button type="submit" className={CTA_FULL}>
          Continue
        </button>
      </form>
    </OnboardingShell>
  );
}
