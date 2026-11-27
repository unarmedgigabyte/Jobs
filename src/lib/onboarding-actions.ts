"use server";

import { redirect } from "next/navigation";
import {
  completeOnboarding,
  OnboardingAuthError,
  saveBasicsStepDraft,
  saveCareerStepDraft,
  saveNameStepDraft,
  savePreferencesStepDraft,
  saveResumeStepDraft,
} from "@/lib/onboarding-service";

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
    await saveResumeStepDraft(formData);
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
  redirect("/onboarding/career");
}

export async function saveCareerStep(formData: FormData) {
  try {
    await saveCareerStepDraft(formData);
  } catch (error) {
    redirectOnError("/onboarding/career", error);
  }
  redirect("/onboarding/eeo");
}

export async function saveBasicsStep(formData: FormData) {
  try {
    await saveBasicsStepDraft(formData);
  } catch (error) {
    redirectOnError("/onboarding/career", error);
  }
  redirect("/onboarding/career");
}

export async function savePreferencesStep(formData: FormData) {
  try {
    await savePreferencesStepDraft(formData);
  } catch (error) {
    redirectOnError("/onboarding/career", error);
  }
  redirect("/onboarding/eeo");
}

export async function finishOnboarding(formData: FormData) {
  let redirectTo = "/dashboard";
  try {
    const result = await completeOnboarding(formData);
    redirectTo = result.redirectTo;
  } catch (error) {
    redirectOnError("/onboarding/eeo", error);
  }
  redirect(redirectTo);
}
