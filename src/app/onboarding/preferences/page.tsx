import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { savePreferencesStep } from "@/lib/onboarding-actions";
import { readOnboardingDraft } from "@/lib/onboarding-service";
import { normalizeCountryCodeList } from "@/lib/onboarding";
import { CountrySelect } from "@/components/onboarding/CountrySelect";
import { CountryMultiSelect } from "@/components/onboarding/CountryMultiSelect";
import { LABEL } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];

export default async function PreferencesStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ error }, draft] = await Promise.all([searchParams, readOnboardingDraft()]);
  const selectedTypes =
    draft.employmentTypes && draft.employmentTypes.length > 0
      ? draft.employmentTypes
      : ["Full-time"];
  const initialCountries = normalizeCountryCodeList(draft.applyCountries, ["MX"]);

  return (
    <OnboardingShell
      step={4}
      title="What kind of roles are you after?"
      description="Set your Citizenship and Apply Scope — you can change them anytime in your Candidate Profile."
    >
      <form action={savePreferencesStep} className="space-y-6">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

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
                  defaultChecked={selectedTypes.includes(type)}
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
            defaultValue={draft.primaryCitizenship || "MX"}
          />
          <CountrySelect
            id="secondaryCitizenship"
            name="secondaryCitizenship"
            label="Secondary citizenship (optional)"
            defaultValue={draft.secondaryCitizenship || ""}
            placeholder="None"
            allowEmpty
          />
        </div>

        <CountryMultiSelect
          name="applyCountries"
          label="Apply Scope (target countries)"
          initialCountries={initialCountries}
        />

        <label className="flex cursor-pointer items-start gap-3 text-sm text-ink">
          <input
            type="checkbox"
            name="hideRestrictedCitizenshipJobs"
            defaultChecked={Boolean(draft.hideRestrictedCitizenshipJobs)}
            className="mt-1 rounded accent-sky"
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
