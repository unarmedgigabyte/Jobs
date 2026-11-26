import { cookies } from "next/headers";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { saveNameStep } from "@/lib/onboarding-actions";
import { ONBOARDING_COOKIE, parseDraft } from "@/lib/onboarding";
import { LocationAutocomplete } from "@/components/onboarding/LocationAutocomplete";
import { CTA_FULL } from "@/lib/cta-styles";

export default async function NameStepPage() {
  const cookieStore = await cookies();
  const draft = parseDraft(cookieStore.get(ONBOARDING_COOKIE)?.value);

  return (
    <OnboardingShell
      step={2}
      title="Where should we reach you?"
      description="Pulled from your resume where we could — review and confirm your details."
    >
      <form action={saveNameStep} className="space-y-6">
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
