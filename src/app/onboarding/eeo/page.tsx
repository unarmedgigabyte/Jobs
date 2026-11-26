import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { finishOnboarding } from "@/lib/onboarding-actions";
import { readOnboardingDraft } from "@/lib/onboarding-service";
import { LABEL, SELECT_FIELD } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

// Standard voluntary equal-opportunity self-identification questions —
// stored encrypted in an isolated `eeo_responses` table separate from
// ordinary profile and job-browsing queries.
export default async function EeoStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ error }, draft] = await Promise.all([searchParams, readOnboardingDraft()]);

  return (
    <OnboardingShell
      step={5}
      title="A few last questions"
      description="Voluntary EEO self-identification is stored encrypted in an isolated store for future autofill and can be cleared anytime."
    >
      <form action={finishOnboarding} className="space-y-5">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            <p className="font-semibold">Could not complete onboarding</p>
            <p className="mt-1">{error}</p>
            <p className="mt-1 text-rose-700">
              Your Onboarding Draft has been preserved so you can try again.
            </p>
          </div>
        )}

        <div>
          <label className={LABEL}>Gender</label>
          <select name="gender" className={SELECT_FIELD} defaultValue={draft.gender ?? ""}>
            <option value="">Prefer not to say</option>
            <option>Male</option>
            <option>Female</option>
            <option>Non-binary</option>
          </select>
        </div>
        <div>
          <label className={LABEL}>Race / ethnicity</label>
          <select
            name="raceEthnicity"
            className={SELECT_FIELD}
            defaultValue={draft.raceEthnicity ?? ""}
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
          <label className={LABEL}>Veteran status</label>
          <select
            name="veteranStatus"
            className={SELECT_FIELD}
            defaultValue={draft.veteranStatus ?? ""}
          >
            <option value="">Prefer not to say</option>
            <option>I am not a veteran</option>
            <option>I am a veteran</option>
            <option>I am a protected veteran</option>
          </select>
        </div>
        <div>
          <label className={LABEL}>Disability status</label>
          <select
            name="disabilityStatus"
            className={SELECT_FIELD}
            defaultValue={draft.disabilityStatus ?? ""}
          >
            <option value="">Prefer not to say</option>
            <option>Yes, I have a disability</option>
            <option>No, I do not have a disability</option>
          </select>
        </div>

        <button type="submit" className={CTA_FULL}>
          Finish and see my matches
        </button>
      </form>
    </OnboardingShell>
  );
}
