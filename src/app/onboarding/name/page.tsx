import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { saveNameStep } from "@/lib/onboarding-actions";
import { readOnboardingDraft } from "@/lib/onboarding-service";
import { LocationAutocomplete } from "@/components/onboarding/LocationAutocomplete";
import { CTA_FULL } from "@/lib/cta-styles";

export default async function NameStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ error }, draft] = await Promise.all([searchParams, readOnboardingDraft()]);

  return (
    <OnboardingShell
      step={2}
      title="Where should we reach you?"
      description="Pulled from your resume where we could — review and confirm your Candidate Profile contact details."
    >
      <form action={saveNameStep} className="space-y-6">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

        <LocationAutocomplete
          initialFullName={draft.fullName}
          initialPhone={draft.phone}
          initialAddress={draft.address}
          initialCity={draft.city || draft.location}
          initialRegion={draft.region}
          initialCountry={draft.country || "Mexico"}
        />

        <button type="submit" className={CTA_FULL}>
          Continue
        </button>
      </form>
    </OnboardingShell>
  );
}
