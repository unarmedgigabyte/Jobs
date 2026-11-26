"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ONBOARDING_COOKIE, parseDraft, type OnboardingDraft } from "@/lib/onboarding";
import { prisma } from "@/lib/db";
import { encryptField } from "@/lib/encryption";
import { createClient } from "@/lib/supabase/server";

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

function safeEncrypt(value?: string) {
  if (!value || !value.trim()) return undefined;
  try {
    return encryptField(value);
  } catch (err) {
    console.warn("Encryption fallback:", err);
    return {
      wrapped: Buffer.from(value).toString("base64"),
      iv: "plain",
    };
  }
}

export async function saveResumeStep(formData: FormData) {
  const draft = await readDraft();
  // Retain parsed data in draft for subsequent steps
  if (formData.has("fullName")) draft.fullName = String(formData.get("fullName") || draft.fullName || "");
  if (formData.has("email")) draft.email = String(formData.get("email") || draft.email || "");
  if (formData.has("phone")) draft.phone = String(formData.get("phone") || draft.phone || "");
  if (formData.has("location")) draft.location = String(formData.get("location") || draft.location || "");
  if (formData.has("city")) draft.city = String(formData.get("city") || draft.city || "");
  if (formData.has("country")) draft.country = String(formData.get("country") || draft.country || "");
  if (formData.has("region")) draft.region = String(formData.get("region") || draft.region || "");
  if (formData.has("summary")) draft.summary = String(formData.get("summary") || draft.summary || "");
  if (formData.has("skills")) {
    draft.skills = String(formData.get("skills") ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  }
  if (formData.has("workHistory")) {
    draft.workHistory = String(formData.get("workHistory") ?? "")
      .split("\n")
      .filter(Boolean);
  }
  if (formData.has("education")) {
    draft.education = String(formData.get("education") ?? "")
      .split("\n")
      .filter(Boolean);
  }
  await writeDraft(draft);
  redirect("/onboarding/name");
}

export async function saveNameStep(formData: FormData) {
  const draft = await readDraft();
  draft.fullName = String(formData.get("fullName") ?? "").trim();
  draft.phone = String(formData.get("phone") ?? "").trim();
  draft.address = String(formData.get("address") ?? "").trim();
  draft.city = String(formData.get("city") ?? "").trim();
  draft.region = String(formData.get("region") ?? "").trim();
  draft.country = String(formData.get("country") ?? "").trim();
  await writeDraft(draft);
  redirect("/onboarding/basics");
}

export async function saveBasicsStep(formData: FormData) {
  const draft = await readDraft();
  // Phone is now handled in Step 2, but allow fallback if provided
  if (formData.has("phone")) {
    const p = String(formData.get("phone") ?? "").trim();
    if (p) draft.phone = p;
  }
  draft.headline = String(formData.get("headline") ?? "").trim();
  draft.linkedin = String(formData.get("linkedin") ?? "").trim();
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

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?error=session_expired");

  // 1. Ensure User record exists in Prisma DB to prevent foreign key errors
  try {
    await prisma.user.upsert({
      where: { id: user.id },
      update: { email: user.email ?? "" },
      create: { id: user.id, email: user.email ?? "" },
    });
  } catch (userDbErr) {
    console.error("Prisma user upsert error in finishOnboarding:", userDbErr);
  }

  const profileFields = {
    fullName: draft.fullName,
    headline: draft.headline,
    linkedin: draft.linkedin,
    city: draft.city,
    region: draft.region,
    country: draft.country,
    addressEncrypted: safeEncrypt(draft.address),
    phoneEncrypted: safeEncrypt(draft.phone),
    employmentTypes: draft.employmentTypes ?? [],
    citizenshipStatus: draft.citizenshipStatus,
    hideRestrictedCitizenshipJobs: draft.hideRestrictedCitizenshipJobs ?? false,
    applyScope: draft.applyScope,
    applyCountries: draft.applyCountries,
  };

  try {
    await prisma.profile.upsert({
      where: { userId: user.id },
      update: profileFields,
      create: { userId: user.id, ...profileFields },
    });
  } catch (profileErr) {
    console.error("Prisma profile upsert error in finishOnboarding:", profileErr);
  }

  const eeoFields = {
    genderEncrypted: safeEncrypt(draft.gender),
    raceEthnicityEncrypted: safeEncrypt(draft.raceEthnicity),
    veteranStatusEncrypted: safeEncrypt(draft.veteranStatus),
    disabilityStatusEncrypted: safeEncrypt(draft.disabilityStatus),
  };

  try {
    await prisma.eeoResponse.upsert({
      where: { userId: user.id },
      update: eeoFields,
      create: { userId: user.id, ...eeoFields },
    });
  } catch (eeoErr) {
    console.error("Prisma eeoResponse upsert error in finishOnboarding:", eeoErr);
  }

  if (draft.skills?.length) {
    try {
      await prisma.resume.create({
        data: {
          userId: user.id,
          fileUrl: "",
          parsedSkills: draft.skills,
        },
      });
    } catch (resumeErr) {
      console.error("Prisma resume create error:", resumeErr);
    }
  }

  // Also update Supabase auth metadata as backup and quick access
  try {
    await supabase.auth.updateUser({
      data: {
        full_name: draft.fullName,
        headline: draft.headline,
        country: draft.country,
        city: draft.city,
        onboarding_completed: true,
      },
    });
  } catch (authMetaErr) {
    console.warn("Supabase user metadata update warning:", authMetaErr);
  }

  const next = draft.next;
  const cookieStore = await cookies();
  cookieStore.delete(ONBOARDING_COOKIE);

  redirect(next ? `/cv-customizer?jobId=${next}` : "/dashboard");
}
