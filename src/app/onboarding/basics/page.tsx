import { redirect } from "next/navigation";
import { resolveLegacyOnboardingStepPath } from "@/lib/onboarding";

export default async function LegacyBasicsStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const target = resolveLegacyOnboardingStepPath("basics");
  redirect(error ? `${target}?error=${encodeURIComponent(error)}` : target);
}
