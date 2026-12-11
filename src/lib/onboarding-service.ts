import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import {
  runPairWithMissingUserRowFallback,
  runWithMissingUserRowFallback,
} from "@/lib/supabase/user-row-fallback";
import { runWithResumeProfileSchemaCacheFallback } from "@/lib/supabase/schema-cache-fallback";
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
import { formatUploadedResumeProfileName } from "@/lib/cv-workspace";
import { RESUME_ORIGINALS_BUCKET } from "@/lib/resume-profiles";
import { extractPdfStyleProfile, type PdfStyleProfile } from "@/lib/pdf/style-dna";
import { extractDocxStyleProfile } from "@/lib/pdf/docx-patcher";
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
  user?: { id: string; email?: string | null };
}

async function resolveSupabase(deps: OnboardingServiceDeps): Promise<SupabaseLikeClient> {
  if (deps.supabase) return deps.supabase;
  return (await createClient()) as unknown as SupabaseLikeClient;
}

async function requireAuthenticatedUser(
  supabase: SupabaseLikeClient,
  preResolvedUser?: { id: string; email?: string | null }
) {
  if (preResolvedUser) return preResolvedUser;
  const {
    data: { user },
    error,
  } = await getRequestAuthUser(supabase);
  if (error || !user) {
    throw new OnboardingAuthError();
  }
  return user;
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
  let user = deps.user ?? null;
  if (!user) {
    const {
      data: { user: fetchedUser },
      error: authError,
    } = await getRequestAuthUser(supabase);
    if (authError || !fetchedUser) {
      return {};
    }
    user = fetchedUser;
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
  const user = await requireAuthenticatedUser(supabase, deps.user);

  // Encrypt PII before mutating database so EncryptionConfigError fails loudly
  // without persisting plaintext contact fields.
  const persisted = serializeDraftForStorage(draft);

  const {
    result: { error },
    userUpsertError,
  } = await runWithMissingUserRowFallback(supabase, user, () =>
    supabase.from("onboarding_drafts").upsert(
      {
        user_id: user.id,
        draft_json: persisted as unknown as Json,
      },
      { onConflict: "user_id" }
    )
  );

  if (userUpsertError) {
    throw new OnboardingPersistenceError(
      `Failed to synchronize user account: ${userUpsertError.message}`,
      { cause: userUpsertError }
    );
  }

  if (error) {
    throw new OnboardingPersistenceError(
      `Failed to save Onboarding Draft: ${error.message}`,
      { cause: error }
    );
  }

  return draft;
}

async function resolveAuthOnboardingDeps(
  deps: OnboardingServiceDeps
): Promise<{ supabase: SupabaseLikeClient; user: { id: string; email?: string | null } }> {
  const supabase = await resolveSupabase(deps);
  const user = await requireAuthenticatedUser(supabase, deps.user);
  return { supabase, user };
}

export async function saveResumeStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const authedDeps = await resolveAuthOnboardingDeps(deps);
  const draft = await readOnboardingDraft(authedDeps);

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
  if (formData.has("styleProfile")) {
    const rawStyle = String(formData.get("styleProfile") ?? "").trim();
    if (rawStyle) {
      try {
        const parsedStyle = JSON.parse(rawStyle) as PdfStyleProfile;
        if (parsedStyle && typeof parsedStyle === "object") {
          draft.styleProfile = parsedStyle;
        }
      } catch {
        // Ignore malformed styleProfile payload rather than blocking onboarding
      }
    } else {
      draft.styleProfile = null;
    }
  }
  const uploadedOriginal = formData.get("originalPdf") ?? formData.get("originalResume");
  const storageClient = (
    authedDeps.supabase as SupabaseLikeClient & {
      storage?: {
        from(bucket: string): {
          upload(
            path: string,
            body: Buffer,
            options?: { contentType?: string; upsert?: boolean }
          ): Promise<{ error: { message: string } | null }>;
        };
      };
    }
  ).storage;
  if (
    uploadedOriginal &&
    typeof uploadedOriginal === "object" &&
    "arrayBuffer" in uploadedOriginal &&
    typeof uploadedOriginal.arrayBuffer === "function" &&
    "size" in uploadedOriginal &&
    typeof uploadedOriginal.size === "number" &&
    uploadedOriginal.size > 0 &&
    storageClient
  ) {
    const rawOriginalName =
      "name" in uploadedOriginal && typeof uploadedOriginal.name === "string"
        ? uploadedOriginal.name.trim()
        : "";
    const fileName = rawOriginalName.toLowerCase();
    const fileType =
      "type" in uploadedOriginal && typeof uploadedOriginal.type === "string"
        ? uploadedOriginal.type.toLowerCase()
        : "";
    const isPdf = fileName.endsWith(".pdf") || fileType === "application/pdf";
    const docxMime =
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const isDocx = fileName.endsWith(".docx") || fileType === docxMime;

    if (isPdf) {
      const storagePath = `${authedDeps.user.id}/onboarding-draft/original.pdf`;
      const pdfBytes = Buffer.from(await uploadedOriginal.arrayBuffer());
      const { error: uploadError } = await storageClient
        .from(RESUME_ORIGINALS_BUCKET)
        .upload(storagePath, pdfBytes, {
          contentType: "application/pdf",
          upsert: true,
        });
      if (!uploadError) {
        draft.originalFilePath = storagePath;
        draft.originalDocxPath = null;
        draft.originalFileMime = "application/pdf";
        if (rawOriginalName && !draft.resumeFileName) {
          draft.resumeFileName = rawOriginalName;
        }
        if (!draft.styleProfile) {
          draft.styleProfile = extractPdfStyleProfile(pdfBytes);
        }
      }
    } else if (isDocx) {
      const storagePath = `${authedDeps.user.id}/onboarding-draft/original.docx`;
      const docxBytes = Buffer.from(await uploadedOriginal.arrayBuffer());
      const { error: uploadError } = await storageClient
        .from(RESUME_ORIGINALS_BUCKET)
        .upload(storagePath, docxBytes, {
          contentType: docxMime,
          upsert: true,
        });
      if (!uploadError) {
        draft.originalFilePath = storagePath;
        draft.originalDocxPath = storagePath;
        draft.originalFileMime = docxMime;
        if (rawOriginalName && !draft.resumeFileName) {
          draft.resumeFileName = rawOriginalName;
        }
        if (!draft.styleProfile) {
          draft.styleProfile = extractDocxStyleProfile(docxBytes);
        }
      }
    }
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

  return writeOnboardingDraft(draft, authedDeps);
}

export async function saveNameStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const authedDeps = await resolveAuthOnboardingDeps(deps);
  const draft = await readOnboardingDraft(authedDeps);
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
  return writeOnboardingDraft(draft, authedDeps);
}

export async function saveBasicsStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const authedDeps = await resolveAuthOnboardingDeps(deps);
  const draft = await readOnboardingDraft(authedDeps);
  if (formData.has("phone")) {
    const p = String(formData.get("phone") ?? "").trim();
    if (p) draft.phone = p;
  }
  draft.headline = String(formData.get("headline") ?? "").trim();
  draft.linkedin = String(formData.get("linkedin") ?? "").trim();
  return writeOnboardingDraft(draft, authedDeps);
}

export async function savePreferencesStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const authedDeps = await resolveAuthOnboardingDeps(deps);
  const draft = await readOnboardingDraft(authedDeps);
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
  return writeOnboardingDraft(draft, authedDeps);
}

/**
 * Consolidated Step 3 (Career & Preferences) — merges legacy Basics and Preferences
 * into a single save operation with defaults for Full-time employment type and Mexico (MX) Apply Scope.
 */
export async function saveCareerStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const authedDeps = await resolveAuthOnboardingDeps(deps);
  const draft = await readOnboardingDraft(authedDeps);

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

  return writeOnboardingDraft(draft, authedDeps);
}

export async function saveEeoStepDraft(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingDraft> {
  const authedDeps = await resolveAuthOnboardingDeps(deps);
  const draft = await readOnboardingDraft(authedDeps);
  draft.gender = String(formData.get("gender") ?? "").trim();
  draft.raceEthnicity = String(formData.get("raceEthnicity") ?? "").trim();
  draft.veteranStatus = String(formData.get("veteranStatus") ?? "").trim();
  draft.disabilityStatus = String(formData.get("disabilityStatus") ?? "").trim();
  return writeOnboardingDraft(draft, authedDeps);
}

export interface OnboardingCompletionResult {
  redirectTo: string;
}

export async function completeOnboarding(
  formData: FormData,
  deps: OnboardingServiceDeps = {}
): Promise<OnboardingCompletionResult> {
  const { supabase, user } = await resolveAuthOnboardingDeps(deps);
  const draft = await readOnboardingDraft({ ...deps, supabase, user });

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

  // 1. Upsert Candidate Profile and isolated EEO Response in parallel
  // (only falls back to upserting public.users if Postgres reports a 23503 missing-user FK conflict).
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

  const {
    first: { error: profileError },
    second: { error: eeoError },
    userUpsertError,
  } = await runPairWithMissingUserRowFallback(
    supabase,
    user,
    () =>
      supabase.from("profiles").upsert(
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
      ),
    () =>
      supabase.from("eeo_responses").upsert(
        {
          user_id: user.id,
          gender_encrypted: genderEncrypted,
          race_ethnicity_encrypted: raceEthnicityEncrypted,
          veteran_status_encrypted: veteranStatusEncrypted,
          disability_status_encrypted: disabilityStatusEncrypted,
        },
        { onConflict: "user_id" }
      )
  );

  if (userUpsertError) {
    throw new OnboardingPersistenceError(
      `Failed to synchronize user account: ${userUpsertError.message}`,
      { cause: userUpsertError }
    );
  }

  if (profileError) {
    throw new OnboardingPersistenceError(
      `Failed to save Candidate Profile: ${profileError.message}`,
      { cause: profileError }
    );
  }

  if (eeoError) {
    throw new OnboardingPersistenceError(
      `Failed to save EEO Response: ${eeoError.message}`,
      { cause: eeoError }
    );
  }

  // 4. Create first cloud Resume Profile marked as the Active Resume
  const resumeContent = buildResumeMarkdownFromDraft(draft);
  const uploadedResumeName = formatUploadedResumeProfileName(draft.resumeFileName);
  const resumeName = uploadedResumeName
    ? uploadedResumeName
    : draft.headline?.trim()
      ? `${draft.headline.trim()} Resume`
      : draft.fullName?.trim()
        ? `${draft.fullName.trim()} Resume`
        : "Active Resume";
  const parsedSkills =
    structuredContent.skills.length > 0 ? structuredContent.skills : draft.skills ?? [];

  const resumeInsertPayload = {
    user_id: user.id,
    name: resumeName,
    target_role: targetRole,
    content: resumeContent,
    structured_content: structuredContent as unknown as Json,
    parsed_skills: parsedSkills,
    original_file_path: draft.originalFilePath ?? null,
    original_file_mime: draft.originalFileMime ?? null,
    original_file_name: draft.resumeFileName?.trim() || null,
    original_docx_path: draft.originalDocxPath ?? null,
    style_profile: (draft.styleProfile ?? null) as unknown as Json | null,
    has_user_edits: false,
    is_active: true,
    is_master: true,
  };

  const resumeInsertResult = await runWithResumeProfileSchemaCacheFallback({
    payload: resumeInsertPayload,
    write: async (payload) => {
      const query = supabase.from("resume_profiles").insert(payload);
      if (typeof query.select === "function") {
        return query.select("id").single();
      }
      return query;
    },
  });

  const resumeError = resumeInsertResult.error;
  const createdResumeId =
    (resumeInsertResult as { data?: { id?: string } | null }).data?.id ?? null;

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

  // 5. Delete Onboarding Draft and update Supabase auth metadata in parallel
  // strictly after all canonical Profile, EEO, and Active Resume writes succeed.
  const [deleteDraftRes] = await Promise.all([
    supabase.from("onboarding_drafts").delete().eq("user_id", user.id),
    (async () => {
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
    })(),
  ]);

  if (deleteDraftRes.error) {
    throw new OnboardingPersistenceError(
      `Failed to clear Onboarding Draft: ${deleteDraftRes.error.message}`,
      { cause: deleteDraftRes.error }
    );
  }

  return {
    redirectTo: resolveOnboardingRedirect(draft.next),
  };
}
