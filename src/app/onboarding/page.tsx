import { redirect } from "next/navigation";

export default async function OnboardingIndexPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  redirect(next ? `/onboarding/resume?next=${encodeURIComponent(next)}` : "/onboarding/resume");
}
