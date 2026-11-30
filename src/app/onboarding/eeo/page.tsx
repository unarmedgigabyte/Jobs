import Link from "next/link";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { finishOnboarding } from "@/lib/onboarding-actions";
import { readOnboardingDraft } from "@/lib/onboarding-service";
import { LABEL, SELECT_FIELD } from "@/lib/field-styles";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { CTA_FULL } from "@/lib/cta-styles";

// Standard voluntary equal-opportunity self-identification questions —
// stored encrypted in an isolated `eeo_responses` table separate from
// ordinary Candidate Profile and job-browsing queries.
export default async function EeoStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ error }, draft] = await Promise.all([searchParams, readOnboardingDraft()]);

  return (
    <OnboardingShell
      step={4}
      title="Voluntary EEO self-identification"
      description="Completely optional. Stored encrypted in an isolated table separate from your Candidate Profile for future application autofill and clearable anytime."
    >
      <form action={finishOnboarding} className="space-y-6">
        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            <p className="font-semibold">Could not complete onboarding</p>
            <p className="mt-1">{error}</p>
            <p className="mt-1 text-rose-700">
              Your Onboarding Draft has been preserved so you can try again.
            </p>
          </div>
        )}

        <div className="flex items-start gap-3 rounded-2xl border border-sky-deep/15 bg-sky-soft/40 px-4 py-3.5 text-xs text-ink">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-white text-sky-deep shadow-2xs">
            <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
              <path
                d="M8 1.75 3 3.75v4c0 3.05 2.13 5.54 5 6.5 2.87-.96 5-3.45 5-6.5v-4l-5-2Z"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <path
                d="m5.8 8.1 1.5 1.5 2.9-3"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div>
            <p className="font-semibold text-ink">Encrypted &amp; isolated EEO Response</p>
            <p className="mt-0.5 leading-relaxed text-slate">
              Never used for Match Scores, job ranking, or shared with employers unless you choose
              to autofill an application. Leave any field as &ldquo;Prefer not to say&rdquo; to skip.
            </p>
          </div>
        </div>

        <section className="grid grid-cols-1 gap-4 rounded-2xl border border-line bg-surface-raised/35 p-5 sm:grid-cols-2">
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
        </section>

        <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center">
          <Link
            href="/onboarding/career"
            className="inline-flex items-center justify-center rounded-full border border-line bg-white px-6 py-3.5 text-sm font-semibold text-slate transition-colors hover:border-ink/20 hover:text-ink"
          >
            Back
          </Link>
          <SubmitButton pendingText="Finishing setup…" className={CTA_FULL}>
            Finish &amp; see my matches
          </SubmitButton>
        </div>
      </form>
    </OnboardingShell>
  );
}
