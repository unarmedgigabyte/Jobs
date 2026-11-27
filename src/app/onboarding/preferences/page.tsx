import { redirect } from "next/navigation";
import { resolveLegacyOnboardingStepPath } from "@/lib/onboarding";

export default async function LegacyPreferencesStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const target = resolveLegacyOnboardingStepPath("preferences");
  redirect(error ? `${target}?error=${encodeURIComponent(error)}` : target);
}
