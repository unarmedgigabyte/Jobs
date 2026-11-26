import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { saveBasicsStep } from "@/lib/onboarding-actions";
import { readOnboardingDraft } from "@/lib/onboarding-service";
import { FIELD, LABEL } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

export default async function BasicsStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ error }, draft] = await Promise.all([searchParams, readOnboardingDraft()]);

  return (
    <OnboardingShell
      step={3}
      title="A little more about you"
      description="Helps us shape your Active Resume and score Job Postings against your target role."
    >
      <form action={saveBasicsStep} className="space-y-5">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

        <div>
          <label className={LABEL}>Current headline or target role</label>
          <input
            name="headline"
            defaultValue={draft.headline}
            placeholder="e.g. Senior Data Analyst or Full Stack Engineer"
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
