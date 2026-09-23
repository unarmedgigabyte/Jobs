"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ONBOARDING_COOKIE, parseDraft, type OnboardingDraft } from "@/lib/onboarding";

// PLACEHOLDER PERSISTENCE: onboarding answers accumulate in a short-
// lived, httpOnly cookie across steps rather than a real database — fine
// for demoing the flow end to end, but step 5 collects EEO self-
// identification data (race, gender, veteran/disability status), which
// is genuinely sensitive and needs proper encrypted server-side storage
// (security framework, architecture doc §2.1) before this goes anywhere
// near real users. See prisma/schema.prisma's EeoResponse model, kept
// deliberately separate from Profile for the same reason — swap this
// cookie for a real PATCH /api/profile call before launch.

async function readDraft(): Promise<OnboardingDraft> {
  const cookieStore = await cookies();
  return parseDraft(cookieStore.get(ONBOARDING_COOKIE)?.value);
}

async function writeDraft(draft: OnboardingDraft) {
  const cookieStore = await cookies();
  cookieStore.set(ONBOARDING_COOKIE, JSON.stringify(draft), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
}

export async function saveResumeStep(formData: FormData) {
  const draft = await readDraft();
  draft.fullName = String(formData.get("fullName") ?? draft.fullName ?? "");
  draft.email = String(formData.get("email") ?? draft.email ?? "");
  draft.phone = String(formData.get("phone") ?? draft.phone ?? "");
  draft.location = String(formData.get("location") ?? draft.location ?? "");
  draft.summary = String(formData.get("summary") ?? draft.summary ?? "");
  draft.skills = String(formData.get("skills") ?? draft.skills?.join(", ") ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  draft.workHistory = String(formData.get("workHistory") ?? draft.workHistory?.join("\\n") ?? "").split("\\n").filter(Boolean);
  draft.education = String(formData.get("education") ?? draft.education?.join("\\n") ?? "").split("\\n").filter(Boolean);
  await writeDraft(draft);
  redirect("/onboarding/name");
}

export async function saveNameStep(formData: FormData) {
  const draft = await readDraft();
  draft.fullName = String(formData.get("fullName") ?? "");
  draft.address = String(formData.get("address") ?? "");
  draft.city = String(formData.get("city") ?? "");
  draft.region = String(formData.get("region") ?? "");
  draft.country = String(formData.get("country") ?? "");
  await writeDraft(draft);
  redirect("/onboarding/basics");
}

export async function saveBasicsStep(formData: FormData) {
  const draft = await readDraft();
  draft.phone = String(formData.get("phone") ?? draft.phone ?? "");
  draft.headline = String(formData.get("headline") ?? "");
  draft.linkedin = String(formData.get("linkedin") ?? "");
  await writeDraft(draft);
  redirect("/onboarding/preferences");
}

export async function savePreferencesStep(formData: FormData) {
  const draft = await readDraft();
  draft.employmentTypes = formData.getAll("employmentTypes").map(String);
  draft.primaryCitizenship = String(formData.get("primaryCitizenship") ?? "MX");
  draft.secondaryCitizenship = String(formData.get("secondaryCitizenship") ?? "") || undefined;
  draft.citizenshipStatus = draft.primaryCitizenship;
  draft.hideRestrictedCitizenshipJobs = formData.get("hideRestrictedCitizenshipJobs") === "on";
  draft.applyScope = "specific";
  draft.applyCountries = String(formData.get("applyCountries") ?? "MX");
  await writeDraft(draft);
  redirect("/onboarding/eeo");
}

export async function finishOnboarding(formData: FormData) {
  const draft = await readDraft();
  draft.gender = String(formData.get("gender") ?? "");
  draft.raceEthnicity = String(formData.get("raceEthnicity") ?? "");
  draft.veteranStatus = String(formData.get("veteranStatus") ?? "");
  draft.disabilityStatus = String(formData.get("disabilityStatus") ?? "");

  // TODO: this is where the assembled draft should be persisted via a
  // real PATCH /api/profile (Postgres-backed) call instead of just being
  // read back out of a cookie that's about to be deleted.
  const next = draft.next;

  const cookieStore = await cookies();
  cookieStore.delete(ONBOARDING_COOKIE);

  redirect(next ? `/cv-customizer?jobId=${next}` : "/dashboard");
}
