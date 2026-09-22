import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { finishOnboarding } from "@/lib/onboarding-actions";
import { LABEL, SELECT_FIELD } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

// Standard voluntary equal-opportunity self-identification questions —
// the same category every major ATS (Greenhouse, Workday, iCIMS, etc.)
// asks for compliance reporting. Every field defaults to "Prefer not to
// say" and answering never affects the application, matching how real
// EEO self-ID forms are legally required to be framed.
export default function EeoStepPage() {
  return (
    <OnboardingShell
      step={5}
      title="A few last questions"
      description="Some employers ask for this to meet equal-opportunity reporting requirements. Every question here is voluntary and won't affect your applications."
    >
      <form action={finishOnboarding} className="space-y-5">
        <div>
          <label className={LABEL}>Gender</label>
          <select name="gender" className={SELECT_FIELD} defaultValue="">
            <option value="">Prefer not to say</option>
            <option>Male</option>
            <option>Female</option>
            <option>Non-binary</option>
          </select>
        </div>
        <div>
          <label className={LABEL}>Race / ethnicity</label>
          <select name="raceEthnicity" className={SELECT_FIELD} defaultValue="">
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
          <select name="veteranStatus" className={SELECT_FIELD} defaultValue="">
            <option value="">Prefer not to say</option>
            <option>I am not a veteran</option>
            <option>I am a veteran</option>
            <option>I am a protected veteran</option>
          </select>
        </div>
        <div>
          <label className={LABEL}>Disability status</label>
          <select name="disabilityStatus" className={SELECT_FIELD} defaultValue="">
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
