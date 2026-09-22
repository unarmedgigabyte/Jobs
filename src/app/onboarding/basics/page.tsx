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
      description="Helps us write cover letters that actually sound like you."
    >
      <form action={saveBasicsStep} className="space-y-5">
        <div>
          <label className={LABEL}>Phone</label>
          <input name="phone" defaultValue={draft.phone} className={FIELD} />
        </div>
        <div>
          <label className={LABEL}>Current headline or title</label>
          <input name="headline" placeholder="Senior Product Manager" className={FIELD} />
        </div>
        <div>
          <label className={LABEL}>LinkedIn or portfolio (optional)</label>
          <input name="linkedin" placeholder="https://" className={FIELD} />
        </div>
        <button type="submit" className={CTA_FULL}>
          Continue
        </button>
      </form>
    </OnboardingShell>
  );
}
