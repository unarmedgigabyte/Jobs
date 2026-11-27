import { CareerStepForm } from "@/components/onboarding/CareerStepForm";
import { readOnboardingDraft } from "@/lib/onboarding-service";

export default async function CareerStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ error }, draft] = await Promise.all([searchParams, readOnboardingDraft()]);

  return <CareerStepForm initialDraft={draft} actionError={error} />;
}
