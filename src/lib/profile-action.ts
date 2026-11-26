"use server";

import { redirect } from "next/navigation";
import { ProfileAuthError, updateCandidateProfile } from "@/lib/profile-service";

export async function updateProfile(formData: FormData) {
  try {
    await updateCandidateProfile(formData);
  } catch (error) {
    if (error instanceof ProfileAuthError) {
      redirect("/login");
    }
    const message =
      error instanceof Error ? error.message : "Failed to save Candidate Profile.";
    redirect(`/profile?error=${encodeURIComponent(message)}`);
  }

  redirect("/profile?saved=1");
}
