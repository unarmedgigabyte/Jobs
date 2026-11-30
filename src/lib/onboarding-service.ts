import { createClient } from "@/lib/supabase/server";
import type { SupabaseLikeClient } from "@/lib/supabase/client-like";
import type { Json } from "@/lib/db-types";
import { decryptFieldOrEmpty, encryptField } from "@/lib/encryption";
import { sanitizeNextPath } from "@/lib/redirect-next";
import {
  buildResumeMarkdownFromDraft,
  buildStructuredResumeFromDraft,
  flattenStructuredEducation,
  flattenStructuredExperience,
  normalizeCountryCodeList,
  normalizeNullableIsoCode,
  parseDraftJson,
  resolveOnboardingRedirect,
  type OnboardingDraft,
  type PersistedOnboardingDraft,
} from "@/lib/onboarding";
import {
  createLanguageProficiencyFromGeneral,
  extractSyncedCareerSnapshot,
  normalizeLanguageProficiencies,
  serializeLanguageProficiencies,
  serializeSyncedCareerSnapshot,
  normalizeStructuredResume,
} from "@/lib/structured-resume";

export class OnboardingAuthError extends Error {
  constructor(message = "Authentication required to continue onboarding.") {
    super(message);
    this.name = "OnboardingAuthError";
  }
}

export class OnboardingPersistenceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "OnboardingPersistenceError";
  }
}

export interface OnboardingServiceDeps {
  supabase?: SupabaseLikeClient;
}

async function resolveSupabase(deps: OnboardingServiceDeps): Promise<SupabaseLikeClient> {
  if (deps.supabase) return deps.supabase;
  return (await createClient()) as unknown as SupabaseLikeClient;
}

async function requireAuthenticatedUser(supabase: SupabaseLikeClient) {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) {
    throw new OnboardingAuthError();
  }
  return user;
}

async function ensurePublicUserRow(
  supabase: SupabaseLikeClient,
  user: { id: string; email?: string | null }
): Promise<void> {
  const { error } = await supabase.from("users").upsert(
    {
      id: user.id,
      email: user.email ?? "",
    },
    { onConflict: "id" }
  );
  if (error) {
    throw new OnboardingPersistenceError(
      `Failed to synchronize user account: ${error.message}`,
      { cause: error }
    );
  }
}

function encryptNullableField(value?: string | null): Json | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;
  return encryptField(trimmed) as unknown as Json;
}

function serializeDraftForStorage(draft: OnboardingDraft): PersistedOnboardingDraft {
  const { phone, address, ...rest } = draft;
  const persisted: PersistedOnboardingDraft = { ...rest };
  delete (persisted as Record<string, unknown>).phone;
  delete (persisted as Record<string, unknown>).address;
  delete persisted.phoneEncrypted;
  delete persisted.addressEncrypted;

  let effectivePhone = phone?.trim() ?? "";

  if (persisted.structuredResume) {
    const structuredPhone = persisted.structuredResume.contact?.phone?.trim() ?? "";
    if (!effectivePhone && structuredPhone) {
      effectivePhone = structuredPhone;
    }
    persisted.structuredResume = {
      ...persisted.structuredResume,
      contact: {
        ...persisted.structuredResume.contact,
        phone: "",
      },
    };
  }

  if (effectivePhone) {
    persisted.phoneEncrypted = encryptField(effectivePhone);
  }

  const trimmedAddress = address?.trim() ?? "";
  if (trimmedAddress) {
    persisted.addressEncrypted = encryptField(trimmedAddress);
  }

  return persisted;
}

function hydrateDraftFromStorage(rawJson: Json | null | undefined): OnboardingDraft {
  const parsed = parseDraftJson(rawJson);
  const { phoneEncrypted, addressEncrypted, phone: legacyPhone, address: legacyAddress, ...rest } =
    parsed;

  const hydrated: OnboardingDraft = { ...rest };

  if (phoneEncrypted !== undefined && phoneEncrypted !== null) {
    const decryptedPhone = decryptFieldOrEmpty(phoneEncrypted);
    if (decryptedPhone) {
      hydrated.phone = decryptedPhone;
    }
  } else if (typeof legacyPhone === "string" && legacyPhone.trim()) {
    hydrated.phone = legacyPhone.trim();
  }

  if (addressEncrypted !== undefined && addressEncrypted !== null) {
    const decryptedAddress = decryptFieldOrEmpty(addressEncrypted);
    if (decryptedAddress) {
      hydrated.address = decryptedAddress;
    }
  } else if (typeof legacyAddress === "string" && legacyAddress.trim()) {
    hydrated.address = legacyAddress.trim();
  }

  if (hydrated.structuredResume) {
    const normalized = normalizeStructuredResume(hydrated.structuredResume);
    if (normalized) {
      if (hydrated.phone) {
        normalized.contact.phone = hydrated.phone;
      }
      hydrated.structuredResume = normalized;
    }
  }

  return hydrated;
}

export async function readOnboardingDraft(
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const supabase = await resolveSupabase(deps);
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {};
  }

  const { data, error } = await supabase
    .from("onboarding_drafts")
    .select("draft_json")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    throw new OnboardingPersistenceError(
      `Failed to load Onboarding Draft: ${error.message}`,
      { cause: error }
    );
  }

  return hydrateDraftFromStorage(data?.draft_json);
}

export async function writeOnboardingDraft(
  draft: OnboardingDraft,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const supabase = await resolveSupabase(deps);
  const user = await requireAuthenticatedUser(supabase);

  // Encrypt PII before mutating database so EncryptionConfigError fails loudly
  // without persisting plaintext contact fields.
  const persisted = serializeDraftForStorage(draft);

  await ensurePublicUserRow(supabase, user);

  const { error } = await supabase.from("onboarding_drafts").upsert(
    {
      user_id: user.id,
      draft_json: persisted as unknown as Json,
    },
    { onConflict: "user_id" }
  );

  if (error) {
    throw new OnboardingPersistenceError(
      `Failed to save Onboarding Draft: ${error.message}`,
      { cause: error }
    );
  }

  return draft;
}

export async function saveResumeStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const draft = await readOnboardingDraft(deps);

  if (formData.has("next")) {
    const nextVal = sanitizeNextPath(String(formData.get("next") ?? ""));
    if (nextVal) draft.next = nextVal;
  }
  if (formData.has("fullName")) {
    draft.fullName = String(formData.get("fullName") ?? "").trim() || draft.fullName || "";
  }
  if (formData.has("email")) {
    draft.email = String(formData.get("email") ?? "").trim() || draft.email || "";
  }
  if (formData.has("phone")) {
    draft.phone = String(formData.get("phone") ?? "").trim() || draft.phone || "";
  }
  if (formData.has("location")) {
    draft.location = String(formData.get("location") ?? "").trim() || draft.location || "";
  }
  if (formData.has("city")) {
    draft.city = String(formData.get("city") ?? "").trim() || draft.city || "";
  }
  if (formData.has("region")) {
    draft.region = String(formData.get("region") ?? "").trim() || draft.region || "";
  }
  if (formData.has("country")) {
    draft.country = String(formData.get("country") ?? "").trim() || draft.country || "";
  }
  if (formData.has("summary")) {
    draft.summary = String(formData.get("summary") ?? "").trim();
  }
  if (formData.has("rawText")) {
    draft.rawText = String(formData.get("rawText") ?? "");
  }
  if (formData.has("resumeFileName")) {
    draft.resumeFileName = String(formData.get("resumeFileName") ?? "").trim();
  }
  if (formData.has("skills")) {
    draft.skills = String(formData.get("skills") ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  }
  if (formData.has("workHistory")) {
    draft.workHistory = String(formData.get("workHistory") ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }
  if (formData.has("education")) {
    draft.education = String(formData.get("education") ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  if (formData.has("structuredResume")) {
    const rawStructured = String(formData.get("structuredResume") ?? "").trim();
    if (rawStructured) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawStructured);
      } catch {
        throw new OnboardingPersistenceError("Invalid structured resume data submitted.");
      }
      const normalized = normalizeStructuredResume(parsedJson);
      if (normalized) {
        draft.structuredResume = normalized;
        draft.summary = normalized.summary;
        draft.skills = normalized.skills;
        draft.workHistory = flattenStructuredExperience(normalized.experience);
        draft.education = flattenStructuredEducation(normalized.education);

        if (normalized.contact.fullName && !formData.get("fullName")) {
          draft.fullName = normalized.contact.fullName;
        }
        if (normalized.contact.email && !formData.get("email")) {
          draft.email = normalized.contact.email;
        }
        if (normalized.contact.phone && !formData.get("phone")) {
          draft.phone = normalized.contact.phone;
        }
        if (normalized.contact.location && !formData.get("location")) {
          draft.location = normalized.contact.location;
        }
        if (normalized.contact.linkedin) {
          draft.linkedin = normalized.contact.linkedin;
        }
        if (
          (!draft.languageProficiencies || draft.languageProficiencies.length === 0) &&
          normalized.languages &&
          normalized.languages.length > 0
        ) {
          draft.languageProficiencies = normalized.languages.map((entry, idx) =>
            createLanguageProficiencyFromGeneral(entry.language, entry.general, `lang-${idx + 1}`)
          );
        }
      }
    }
  }

  if (formData.has("languageProficiencies")) {
    const rawLangs = String(formData.get("languageProficiencies") ?? "").trim();
    if (rawLangs) {
      let parsedLangs: unknown;
      try {
        parsedLangs = JSON.parse(rawLangs);
      } catch {
        throw new OnboardingPersistenceError("Invalid language proficiency data submitted.");
      }
      draft.languageProficiencies = normalizeLanguageProficiencies(parsedLangs);
    } else {
      draft.languageProficiencies = [];
    }
  }

  return writeOnboardingDraft(draft, deps);
}

export async function saveNameStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const draft = await readOnboardingDraft(deps);
  draft.fullName = String(formData.get("fullName") ?? "").trim();
  draft.phone = String(formData.get("phone") ?? "").trim();
  draft.address = String(formData.get("address") ?? "").trim();
  draft.city = String(formData.get("city") ?? "").trim();
  draft.region = String(formData.get("region") ?? "").trim();
  draft.country = String(formData.get("country") ?? "").trim();
  const composedLocation = [draft.city, draft.region, draft.country].filter(Boolean).join(", ");
  if (composedLocation) {
    draft.location = composedLocation;
  }
  return writeOnboardingDraft(draft, deps);
}

export async function saveBasicsStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const draft = await readOnboardingDraft(deps);
  if (formData.has("phone")) {
    const p = String(formData.get("phone") ?? "").trim();
    if (p) draft.phone = p;
  }
  draft.headline = String(formData.get("headline") ?? "").trim();
  draft.linkedin = String(formData.get("linkedin") ?? "").trim();
  return writeOnboardingDraft(draft, deps);
}

export async function savePreferencesStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const draft = await readOnboardingDraft(deps);
  draft.employmentTypes = formData
    .getAll("employmentTypes")
    .map((v) => String(v).trim())
    .filter(Boolean);
  const primary = String(formData.get("primaryCitizenship") ?? "MX").trim().toUpperCase();
  const secondary = String(formData.get("secondaryCitizenship") ?? "").trim().toUpperCase();
  draft.primaryCitizenship = primary || "MX";
  draft.secondaryCitizenship = secondary || undefined;
  draft.citizenshipStatus = draft.primaryCitizenship;
  draft.hideRestrictedCitizenshipJobs = formData.get("hideRestrictedCitizenshipJobs") === "on";
  const scopeRaw = String(formData.get("applyScope") ?? "specific").trim();
  draft.applyScope = scopeRaw === "worldwide" ? "worldwide" : "specific";
  draft.applyCountries = normalizeCountryCodeList(
    String(formData.get("applyCountries") ?? "MX"),
    ["MX"]
  );
  return writeOnboardingDraft(draft, deps);
}

/**
 * Consolidated Step 3 (Career & Preferences) — merges legacy Basics and Preferences
 * into a single save operation with defaults for Full-time employment type and Mexico (MX) Apply Scope.
 */
export async function saveCareerStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const draft = await readOnboardingDraft(deps);

  draft.headline = String(formData.get("headline") ?? "").trim();
  draft.linkedin = String(formData.get("linkedin") ?? "").trim();

  const rawEmploymentTypes = formData
    .getAll("employmentTypes")
    .map((v) => String(v).trim())
    .filter(Boolean);
  draft.employmentTypes =
    rawEmploymentTypes.length > 0 ? Array.from(new Set(rawEmploymentTypes)) : ["Full-time"];

  const primary = String(formData.get("primaryCitizenship") ?? "MX").trim().toUpperCase();
  const secondary = String(formData.get("secondaryCitizenship") ?? "").trim().toUpperCase();
  draft.primaryCitizenship = primary || "MX";
  draft.secondaryCitizenship = secondary || undefined;
  draft.citizenshipStatus = draft.primaryCitizenship;
  draft.hideRestrictedCitizenshipJobs = formData.get("hideRestrictedCitizenshipJobs") === "on";

  const scopeRaw = String(formData.get("applyScope") ?? "specific").trim();
  draft.applyScope = scopeRaw === "worldwide" ? "worldwide" : "specific";
  draft.applyCountries = normalizeCountryCodeList(
    String(formData.get("applyCountries") ?? "MX"),
    ["MX"]
  );

  if (formData.has("languageProficiencies")) {
    const rawLangs = String(formData.get("languageProficiencies") ?? "").trim();
    if (rawLangs) {
      let parsedLangs: unknown;
      try {
        parsedLangs = JSON.parse(rawLangs);
      } catch {
        throw new OnboardingPersistenceError("Invalid language proficiency data submitted.");
      }
      draft.languageProficiencies = normalizeLanguageProficiencies(parsedLangs);
    } else {
      draft.languageProficiencies = [];
    }
  }

  return writeOnboardingDraft(draft, deps);
}

export interface OnboardingCompletionResult {
  redirectTo: string;
}

export async function completeOnboarding(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingCompletionResult> {
  const supabase = await resolveSupabase(deps);
  const user = await requireAuthenticatedUser(supabase);
  const draft = await readOnboardingDraft({ ...deps, supabase });

  draft.gender = String(formData.get("gender") ?? "").trim();
  draft.raceEthnicity = String(formData.get("raceEthnicity") ?? "").trim();
  draft.veteranStatus = String(formData.get("veteranStatus") ?? "").trim();
  draft.disabilityStatus = String(formData.get("disabilityStatus") ?? "").trim();

  // Encrypt all sensitive fields BEFORE mutating database so EncryptionConfigError fails loudly
  // without leaving partial writes or deleting the user's Onboarding Draft.
  const phoneEncrypted = encryptNullableField(draft.phone);
  const addressEncrypted = encryptNullableField(draft.address);
  const genderEncrypted = encryptNullableField(draft.gender);
  const raceEthnicityEncrypted = encryptNullableField(draft.raceEthnicity);
  const veteranStatusEncrypted = encryptNullableField(draft.veteranStatus);
  const disabilityStatusEncrypted = encryptNullableField(draft.disabilityStatus);

  // 1. Ensure public.users row exists
  await ensurePublicUserRow(supabase, user);

  // 2. Upsert Candidate Profile
  const primaryCitizenship = normalizeNullableIsoCode(
    draft.primaryCitizenship ?? draft.citizenshipStatus
  );
  const secondaryCitizenship = normalizeNullableIsoCode(draft.secondaryCitizenship);
  const applyScope = draft.applyScope === "worldwide" ? "worldwide" : "specific";
  const applyCountries = normalizeCountryCodeList(draft.applyCountries, ["MX"]);

  const structuredContent = buildStructuredResumeFromDraft(draft);
  const targetRole =
    draft.headline?.trim() ||
    structuredContent.experience[0]?.title?.trim() ||
    "Data & Tech Specialist";
  const syncedCareer = extractSyncedCareerSnapshot(structuredContent, targetRole);
  const effectiveLanguages =
    draft.languageProficiencies && draft.languageProficiencies.length > 0
      ? normalizeLanguageProficiencies(draft.languageProficiencies)
      : (structuredContent.languages ?? []).map((entry, idx) =>
          createLanguageProficiencyFromGeneral(entry.language, entry.general, `lang-${idx + 1}`)
        );

  const { error: profileError } = await supabase.from("profiles").upsert(
    {
      user_id: user.id,
      full_name: draft.fullName?.trim() || null,
      headline: draft.headline?.trim() || null,
      linkedin: draft.linkedin?.trim() || null,
      city: draft.city?.trim() || null,
      region: draft.region?.trim() || null,
      country: draft.country?.trim() || null,
      primary_citizenship: primaryCitizenship,
      secondary_citizenship: secondaryCitizenship,
      apply_scope: applyScope,
      apply_countries: applyCountries,
      hide_restricted_citizenship_jobs: Boolean(draft.hideRestrictedCitizenshipJobs),
      employment_types: draft.employmentTypes ?? [],
      phone_encrypted: phoneEncrypted,
      address_encrypted: addressEncrypted,
      synced_career_json: serializeSyncedCareerSnapshot(syncedCareer),
      languages_json: serializeLanguageProficiencies(effectiveLanguages),
    },
    { onConflict: "user_id" }
  );

  if (profileError) {
    throw new OnboardingPersistenceError(
      `Failed to save Candidate Profile: ${profileError.message}`,
      { cause: profileError }
    );
  }

  // 3. Upsert isolated EEO Response
  const { error: eeoError } = await supabase.from("eeo_responses").upsert(
    {
      user_id: user.id,
      gender_encrypted: genderEncrypted,
      race_ethnicity_encrypted: raceEthnicityEncrypted,
      veteran_status_encrypted: veteranStatusEncrypted,
      disability_status_encrypted: disabilityStatusEncrypted,
    },
    { onConflict: "user_id" }
  );

  if (eeoError) {
    throw new OnboardingPersistenceError(
      `Failed to save EEO Response: ${eeoError.message}`,
      { cause: eeoError }
    );
  }

  // 4. Create first cloud Resume Profile marked as the Active Resume
  const resumeContent = buildResumeMarkdownFromDraft(draft);
  const resumeName = draft.headline?.trim()
    ? `${draft.headline.trim()} Resume`
    : draft.fullName?.trim()
      ? `${draft.fullName.trim()} Resume`
      : "Active Resume";
  const parsedSkills =
    structuredContent.skills.length > 0 ? structuredContent.skills : draft.skills ?? [];

  const resumeInsertQuery = supabase.from("resume_profiles").insert({
    user_id: user.id,
    name: resumeName,
    target_role: targetRole,
    content: resumeContent,
    structured_content: structuredContent as unknown as Json,
    parsed_skills: parsedSkills,
    is_active: true,
    is_master: true,
  });

  let createdResumeId: string | null = null;
  let resumeError: { message: string } | null = null;

  if (typeof resumeInsertQuery.select === "function") {
    const res = await resumeInsertQuery.select("id").single();
    resumeError = res.error;
    createdResumeId = res.data?.id ?? null;
  } else {
    const res = await resumeInsertQuery;
    resumeError = res.error;
  }

  if (resumeError) {
    throw new OnboardingPersistenceError(
      `Failed to save Active Resume profile: ${resumeError.message}`,
      { cause: resumeError }
    );
  }

  // 4b. Link synced_resume_id on Candidate Profile to the newly created Active Resume
  if (createdResumeId) {
    const { error: syncLinkError } = await supabase
      .from("profiles")
      .update({
        synced_resume_id: createdResumeId,
        synced_career_json: serializeSyncedCareerSnapshot(syncedCareer),
      })
      .eq("user_id", user.id);

    if (syncLinkError) {
      throw new OnboardingPersistenceError(
        `Failed to sync Active Resume to Candidate Profile: ${syncLinkError.message}`,
        { cause: syncLinkError }
      );
    }
  }

  // 5. Delete Onboarding Draft only after all canonical writes succeed
  const { error: deleteDraftError } = await supabase
    .from("onboarding_drafts")
    .delete()
    .eq("user_id", user.id);

  if (deleteDraftError) {
    throw new OnboardingPersistenceError(
      `Failed to clear Onboarding Draft: ${deleteDraftError.message}`,
      { cause: deleteDraftError }
    );
  }

  // 6. Update Supabase auth metadata (non-fatal if auth service warns)
  try {
    await supabase.auth.updateUser({
      data: {
        full_name: draft.fullName?.trim() || undefined,
        headline: draft.headline?.trim() || undefined,
        country: draft.country?.trim() || undefined,
        city: draft.city?.trim() || undefined,
        onboarding_completed: true,
      },
    });
  } catch (authMetaErr) {
    console.warn("Supabase user metadata update warning:", authMetaErr);
  }

  return {
    redirectTo: resolveOnboardingRedirect(draft.next),
  };
}
