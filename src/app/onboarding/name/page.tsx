import { cookies } from "next/headers";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { saveNameStep } from "@/lib/onboarding-actions";
import { ONBOARDING_COOKIE, parseDraft } from "@/lib/onboarding";
import { FIELD, LABEL } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

export default async function NameStepPage() {
  const cookieStore = await cookies();
  const draft = parseDraft(cookieStore.get(ONBOARDING_COOKIE)?.value);

  return (
    <OnboardingShell
      step={2}
      title="Where should we reach you?"
      description="Pulled from your resume where we could — fix anything that's off."
    >
      <form action={saveNameStep} className="space-y-5">
        <div>
          <label className={LABEL}>Full name</label>
          <input name="fullName" defaultValue={draft.fullName} className={FIELD} />
        </div>
        <div>
          <label className={LABEL}>Street address</label>
          <input name="address" defaultValue={draft.address} placeholder="123 Main St" className={FIELD} />
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className={LABEL}>City</label>
            <input name="city" defaultValue={draft.city ?? draft.location} className={FIELD} />
          </div>
          <div>
            <label className={LABEL}>State / region</label>
            <input name="region" defaultValue={draft.region} className={FIELD} />
          </div>
          <div>
            <label className={LABEL}>Country</label>
            <input name="country" defaultValue={draft.country ?? "United States"} className={FIELD} />
          </div>
        </div>
        <button type="submit" className={CTA_FULL}>
          Continue
        </button>
      </form>
    </OnboardingShell>
  );
}
