import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { savePreferencesStep } from "@/lib/onboarding-actions";
import { LABEL, SELECT_FIELD } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];
const CITIZENSHIP_OPTIONS = [
  "U.S. citizen",
  "Permanent resident / Green card holder",
  "Visa holder (e.g. H-1B, OPT)",
  "Not a U.S. citizen",
  "Prefer not to say",
];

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
                <input type="checkbox" name="employmentTypes" value={type} className="accent-sky" />
                {type}
              </label>
            ))}
          </div>
        </div>

        <div>
          <label className={LABEL}>Citizenship / work authorization status</label>
          <select name="citizenshipStatus" className={SELECT_FIELD} defaultValue={CITIZENSHIP_OPTIONS[0]}>
            {CITIZENSHIP_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-start gap-3 text-sm text-ink">
          <input type="checkbox" name="hideRestrictedCitizenshipJobs" className="mt-1 accent-sky" />
          <span>Hide roles that require a citizenship or work authorization I don&apos;t hold</span>
        </label>

        <div>
          <label className={LABEL}>Where do you want to apply?</label>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm text-ink">
              <input type="radio" name="applyScope" value="worldwide" defaultChecked className="accent-sky" />
              Worldwide — show me everything
            </label>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input type="radio" name="applyScope" value="specific" className="accent-sky" />
              Specific countries
            </label>
          </div>
          <input
            name="applyCountries"
            placeholder="e.g. United States, Canada, Netherlands"
            className="mt-2 w-full rounded-xl border border-ink/15 px-4 py-3 text-sm text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none"
          />
        </div>

        <button type="submit" className={CTA_FULL}>
          Continue
        </button>
      </form>
    </OnboardingShell>
  );
}
