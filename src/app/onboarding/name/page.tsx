import Link from "next/link";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { saveNameStep } from "@/lib/onboarding-actions";
import { readOnboardingDraft } from "@/lib/onboarding-service";
import { LocationAutocomplete } from "@/components/onboarding/LocationAutocomplete";
import { SubmitButton } from "@/components/ui/SubmitButton";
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
      title="Contact & location"
      description="Pre-filled from your resume where possible — confirm your details and search any city or country worldwide."
    >
      <form action={saveNameStep} className="space-y-6">
        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

        <LocationAutocomplete
          initialFullName={draft.fullName}
          initialPhone={draft.phone}
          initialAddress={draft.address}
          initialCity={draft.city}
          initialRegion={draft.region}
          initialCountry={draft.country || "Mexico"}
          initialLocationQuery={draft.location}
        />

        <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center">
          <Link
            href="/onboarding/resume"
            className="inline-flex items-center justify-center rounded-full border border-line bg-white px-6 py-3.5 text-sm font-semibold text-slate transition-colors hover:border-ink/20 hover:text-ink"
          >
            Back
          </Link>
          <SubmitButton pendingText="Saving & continuing…" className={CTA_FULL}>
            Continue to Career &amp; Preferences
          </SubmitButton>
        </div>
      </form>
    </OnboardingShell>
  );
}
