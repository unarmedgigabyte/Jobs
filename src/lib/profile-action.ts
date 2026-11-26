"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/db";
import { encryptField } from "@/lib/encryption";

export async function updateProfile(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const address = String(formData.get("address") ?? "");
  const phone = String(formData.get("phone") ?? "");

  const profileFields = {
    fullName: String(formData.get("fullName") ?? ""),
    city: String(formData.get("city") ?? ""),
    region: String(formData.get("region") ?? ""),
    country: String(formData.get("country") ?? ""),
    headline: String(formData.get("headline") ?? ""),
    linkedin: String(formData.get("linkedin") ?? ""),
    citizenshipStatus: String(formData.get("citizenshipStatus") ?? ""),
    applyCountries: String(formData.get("applyCountries") ?? ""),
    ...(address ? { addressEncrypted: encryptField(address) } : {}),
    ...(phone ? { phoneEncrypted: encryptField(phone) } : {}),
  };

  await prisma.profile.upsert({
    where: { userId: user.id },
    update: profileFields,
    create: { userId: user.id, ...profileFields },
  });

  const gender = String(formData.get("gender") ?? "");
  const raceEthnicity = String(formData.get("raceEthnicity") ?? "");
  const veteranStatus = String(formData.get("veteranStatus") ?? "");
  const disabilityStatus = String(formData.get("disabilityStatus") ?? "");

  const eeoFields = {
    ...(gender ? { genderEncrypted: encryptField(gender) } : {}),
    ...(raceEthnicity ? { raceEthnicityEncrypted: encryptField(raceEthnicity) } : {}),
    ...(veteranStatus ? { veteranStatusEncrypted: encryptField(veteranStatus) } : {}),
    ...(disabilityStatus ? { disabilityStatusEncrypted: encryptField(disabilityStatus) } : {}),
  };

  await prisma.eeoResponse.upsert({
    where: { userId: user.id },
    update: eeoFields,
    create: { userId: user.id, ...eeoFields },
  });

  redirect("/profile?saved=1");
}