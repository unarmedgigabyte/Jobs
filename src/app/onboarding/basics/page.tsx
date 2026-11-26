import { cookies } from "next/headers";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { saveBasicsStep } from "@/lib/onboarding-actions";
import { ONBOARDING_COOKIE, parseDraft } from "@/lib/onboarding";
import { FIELD, LABEL } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

export default async function BasicsStepPage() {
  const cookieStore = await cookies();
  const draft = parseDraft(cookieStore.get(ONBOARDING_COOKIE)?.value);

  return (
    <OnboardingShell
      step={3}
      title="A little more about you"
      description="Helps us tailor your job feed and cover letters to your professional focus."
    >
      <form action={saveBasicsStep} className="space-y-5">
        <div>
          <label className={LABEL}>Current headline or title</label>
          <input
            name="headline"
            defaultValue={draft.headline}
            placeholder="e.g. Senior Aerospace Engineer or Full Stack Developer"
            className={FIELD}
          />
        </div>
        <div>
          <label className={LABEL}>LinkedIn or portfolio (optional)</label>
          <input
            name="linkedin"
            defaultValue={draft.linkedin}
            placeholder="https://linkedin.com/in/username"
            className={FIELD}
          />
        </div>
        <button type="submit" className={CTA_FULL}>
          Continue
        </button>
      </form>
    </OnboardingShell>
  );
}
