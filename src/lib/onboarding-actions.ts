"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ONBOARDING_COOKIE, parseDraft } from "@/lib/onboarding";
import {
  completeOnboarding,
  OnboardingAuthError,
  saveBasicsStepDraft,
  saveNameStepDraft,
  savePreferencesStepDraft,
  saveResumeStepDraft,
} from "@/lib/onboarding-service";

async function readLegacyCookieNext(): Promise<string | undefined> {
  try {
    const cookieStore = await cookies();
    return parseDraft(cookieStore.get(ONBOARDING_COOKIE)?.value).next;
  } catch {
    return undefined;
  }
}

async function clearLegacyCookie(): Promise<void> {
  try {
    const cookieStore = await cookies();
    cookieStore.delete(ONBOARDING_COOKIE);
  } catch {
    // Ignore if cookies are unavailable in current context
  }
}

function redirectOnError(stepPath: string, error: unknown): never {
  if (error instanceof OnboardingAuthError) {
    redirect("/login?error=session_expired");
  }
  const message =
    error instanceof Error ? error.message : "An unexpected error occurred while saving.";
  redirect(`${stepPath}?error=${encodeURIComponent(message)}`);
}

export async function saveResumeStep(formData: FormData) {
  try {
    const fallbackNext = await readLegacyCookieNext();
    await saveResumeStepDraft(formData, { fallbackNext });
  } catch (error) {
    redirectOnError("/onboarding/resume", error);
  }
  redirect("/onboarding/name");
}

export async function saveNameStep(formData: FormData) {
  try {
    await saveNameStepDraft(formData);
  } catch (error) {
    redirectOnError("/onboarding/name", error);
  }
  redirect("/onboarding/basics");
}

export async function saveBasicsStep(formData: FormData) {
  try {
    await saveBasicsStepDraft(formData);
  } catch (error) {
    redirectOnError("/onboarding/basics", error);
  }
  redirect("/onboarding/preferences");
}

export async function savePreferencesStep(formData: FormData) {
  try {
    await savePreferencesStepDraft(formData);
  } catch (error) {
    redirectOnError("/onboarding/preferences", error);
  }
  redirect("/onboarding/eeo");
}

export async function finishOnboarding(formData: FormData) {
  let redirectTo = "/dashboard";
  try {
    const fallbackNext = await readLegacyCookieNext();
    const result = await completeOnboarding(formData, { fallbackNext });
    redirectTo = result.redirectTo;
    await clearLegacyCookie();
  } catch (error) {
    redirectOnError("/onboarding/eeo", error);
  }
  redirect(redirectTo);
}
