import { ResumeStepForm } from "@/components/onboarding/ResumeStepForm";
import { readOnboardingDraft } from "@/lib/onboarding-service";

export default async function ResumeStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const [{ error, next }, draft] = await Promise.all([
    searchParams,
    readOnboardingDraft(),
  ]);

  return (
    <ResumeStepForm
      initialDraft={draft}
      actionError={error}
      nextParam={next}
    />
  );
}
