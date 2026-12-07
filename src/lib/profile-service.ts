import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import {
  runPairWithMissingUserRowFallback,
  runWithMissingUserRowFallback,
} from "@/lib/supabase/user-row-fallback";
import type { SupabaseLikeClient } from "@/lib/supabase/client-like";
import type { Json } from "@/lib/db-types";
import { decryptFieldOrEmpty, encryptField } from "@/lib/encryption";
import {
  normalizeCountryCodeList,
  normalizeNullableIsoCode,
} from "@/lib/onboarding";
import { mergeParsedLanguageProficiencies } from "@/lib/structured-inputs";
import {
  normalizeLanguageProficiencies,
  normalizeSyncedCareerSnapshot,
  serializeLanguageProficiencies,
  type LanguageProficiencyEntry,
  type SyncedCareerSnapshot,
} from "@/lib/structured-resume";
import {
  normalizeScreeningDefaults,
  serializeScreeningDefaults,
  type ScreeningDefaults,
} from "@/lib/screening-defaults";

export class ProfileAuthError extends Error {
  constructor(message = "Authentication required to manage Candidate Profile.") {
    super(message);
    this.name = "ProfileAuthError";
  }
}

export class ProfilePersistenceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProfilePersistenceError";
  }
}

export interface ProfileServiceDeps {
  supabase?: SupabaseLikeClient;
}

export interface DecryptedCandidateProfile {
  fullName: string;
  address: string;
  city: string;
  region: string;
  country: string;
  phone: string;
  headline: string;
  linkedin: string;
  primaryCitizenship: string;
  secondaryCitizenship: string;
  applyScope: "specific" | "worldwide";
  applyCountries: string[];
  hideRestrictedCitizenshipJobs: boolean;
  employmentTypes: string[];
  languageProficiencies: LanguageProficiencyEntry[];
  screeningDefaults: ScreeningDefaults;
  syncedResumeId?: string | null;
  syncedCareer?: SyncedCareerSnapshot | null;
}

export interface DecryptedEeoResponse {
  gender: string;
  raceEthnicity: string;
  veteranStatus: string;
  disabilityStatus: string;
}

export interface CandidateProfileAndEeoView {
  profile: DecryptedCandidateProfile;
  eeo: DecryptedEeoResponse;
}

async function resolveSupabase(deps: ProfileServiceDeps): Promise<SupabaseLikeClient> {
  if (deps.supabase) return deps.supabase;
  return (await createClient()) as unknown as SupabaseLikeClient;
}

function encryptOrNull(value: string): Json | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return encryptField(trimmed) as unknown as Json;
}

export async function loadCandidateLanguages(
  deps: ProfileServiceDeps = {}
): Promise<LanguageProficiencyEntry[]> {
  const supabase = await resolveSupabase(deps);
  const {
    data: { user },
    error: authError,
  } = await getRequestAuthUser(supabase);

  if (authError || !user) return [];

  const { data, error } = await supabase
    .from("profiles")
    .select("languages_json")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !data) return [];
  return normalizeLanguageProficiencies(data.languages_json);
}

/**
 * Merges newly parsed Language Proficiency entries into the authenticated user's
 * Candidate Profile without touching PII, Citizenship, Apply Scope, or EEO Responses.
 */
export async function mergeCandidateProfileLanguages(
  parsedLanguages: unknown,
  deps: ProfileServiceDeps = {}
): Promise<LanguageProficiencyEntry[]> {
  const supabase = await resolveSupabase(deps);
  const {
    data: { user },
    error: authError,
  } = await getRequestAuthUser(supabase);

  if (authError || !user) {
    throw new ProfileAuthError();
  }

  const { data: existingProfile, error: lookupError } = await supabase
    .from("profiles")
    .select("id, languages_json")
    .eq("user_id", user.id)
    .maybeSingle();

  if (lookupError) {
    throw new ProfilePersistenceError(
      `Failed to read Candidate Profile languages: ${lookupError.message}`,
      { cause: lookupError }
    );
  }

  const existing = normalizeLanguageProficiencies(existingProfile?.languages_json);
  const merged = mergeParsedLanguageProficiencies(existing, parsedLanguages);

  if (existingProfile) {
    if (merged.length === existing.length) {
      return merged;
    }

    const { error: updateError } = await supabase
      .from("profiles")
      .update({ languages_json: serializeLanguageProficiencies(merged) })
      .eq("user_id", user.id);

    if (updateError) {
      throw new ProfilePersistenceError(
        `Failed to update Candidate Profile languages: ${updateError.message}`,
        { cause: updateError }
      );
    }

    return merged;
  }

  if (merged.length === 0) {
    return merged;
  }

  const {
    result: { error: insertError },
    userUpsertError,
  } = await runWithMissingUserRowFallback(supabase, user, () =>
    supabase.from("profiles").insert({
      user_id: user.id,
      languages_json: serializeLanguageProficiencies(merged),
    })
  );

  if (userUpsertError) {
    throw new ProfilePersistenceError(
      `Failed to synchronize user account: ${userUpsertError.message}`,
      { cause: userUpsertError }
    );
  }

  if (insertError) {
    throw new ProfilePersistenceError(
      `Failed to save Candidate Profile languages: ${insertError.message}`,
      { cause: insertError }
    );
  }

  return merged;
}

export async function loadCandidateProfileAndEeo(
  deps: ProfileServiceDeps = {}
): Promise<CandidateProfileAndEeoView | null> {
  const supabase = await resolveSupabase(deps);
  const {
    data: { user },
    error: authError,
  } = await getRequestAuthUser(supabase);

  if (authError || !user) return null;

  const [profileRes, eeoRes] = await Promise.all([
    supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("eeo_responses").select("*").eq("user_id", user.id).maybeSingle(),
  ]);

  if (profileRes.error) {
    throw new ProfilePersistenceError(
      `Failed to load Candidate Profile: ${profileRes.error.message}`,
      { cause: profileRes.error }
    );
  }
  if (eeoRes.error) {
    throw new ProfilePersistenceError(
      `Failed to load EEO Response: ${eeoRes.error.message}`,
      { cause: eeoRes.error }
    );
  }

  const profileRow = profileRes.data;
  const eeoRow = eeoRes.data;

  return {
    profile: {
      fullName: profileRow?.full_name ?? "",
      address: decryptFieldOrEmpty(profileRow?.address_encrypted),
      city: profileRow?.city ?? "",
      region: profileRow?.region ?? "",
      country: profileRow?.country ?? "",
      phone: decryptFieldOrEmpty(profileRow?.phone_encrypted),
      headline: profileRow?.headline ?? "",
      linkedin: profileRow?.linkedin ?? "",
      primaryCitizenship: profileRow?.primary_citizenship ?? "MX",
      secondaryCitizenship: profileRow?.secondary_citizenship ?? "",
      applyScope: profileRow?.apply_scope === "worldwide" ? "worldwide" : "specific",
      applyCountries:
        profileRow?.apply_countries && profileRow.apply_countries.length > 0
          ? profileRow.apply_countries
          : ["MX"],
      hideRestrictedCitizenshipJobs: Boolean(profileRow?.hide_restricted_citizenship_jobs),
      employmentTypes: profileRow?.employment_types ?? [],
      languageProficiencies: normalizeLanguageProficiencies(profileRow?.languages_json),
      screeningDefaults: normalizeScreeningDefaults(profileRow?.screening_defaults_json),
      syncedResumeId: profileRow?.synced_resume_id ?? null,
      syncedCareer: normalizeSyncedCareerSnapshot(profileRow?.synced_career_json),
    },
    eeo: {
      gender: decryptFieldOrEmpty(eeoRow?.gender_encrypted),
      raceEthnicity: decryptFieldOrEmpty(eeoRow?.race_ethnicity_encrypted),
      veteranStatus: decryptFieldOrEmpty(eeoRow?.veteran_status_encrypted),
      disabilityStatus: decryptFieldOrEmpty(eeoRow?.disability_status_encrypted),
    },
  };
}

export async function updateCandidateProfile(
  formData: FormData,
  deps: ProfileServiceDeps = {}
): Promise<void> {
  const supabase = await resolveSupabase(deps);
  const {
    data: { user },
    error: authError,
  } = await getRequestAuthUser(supabase);

  if (authError || !user) {
    throw new ProfileAuthError();
  }

  const address = String(formData.get("address") ?? "");
  const phone = String(formData.get("phone") ?? "");
  const gender = String(formData.get("gender") ?? "");
  const raceEthnicity = String(formData.get("raceEthnicity") ?? "");
  const veteranStatus = String(formData.get("veteranStatus") ?? "");
  const disabilityStatus = String(formData.get("disabilityStatus") ?? "");

  // Encrypt all non-empty sensitive fields up front so EncryptionConfigError fails loudly
  // before any partial database writes occur. Blank fields write explicit NULL.
  const phoneEncrypted = encryptOrNull(phone);
  const addressEncrypted = encryptOrNull(address);
  const genderEncrypted = encryptOrNull(gender);
  const raceEthnicityEncrypted = encryptOrNull(raceEthnicity);
  const veteranStatusEncrypted = encryptOrNull(veteranStatus);
  const disabilityStatusEncrypted = encryptOrNull(disabilityStatus);

  // Support both new `primaryCitizenship` and legacy `citizenshipStatus` field names
  const rawPrimaryCitizenship = formData.has("primaryCitizenship")
    ? String(formData.get("primaryCitizenship") ?? "")
    : String(formData.get("citizenshipStatus") ?? "");
  const rawSecondaryCitizenship = String(formData.get("secondaryCitizenship") ?? "");
  const rawApplyScope = String(formData.get("applyScope") ?? "specific").trim();
  const applyCountries = normalizeCountryCodeList(
    String(formData.get("applyCountries") ?? "MX"),
    ["MX"]
  );
  const employmentTypes = formData
    .getAll("employmentTypes")
    .map((v) => String(v).trim())
    .filter(Boolean);

  let languagesJsonPatch: { languages_json: Json } | Record<string, never> = {};
  if (formData.has("languageProficiencies")) {
    const rawLangs = String(formData.get("languageProficiencies") ?? "").trim();
    if (rawLangs) {
      let parsedLangs: unknown;
      try {
        parsedLangs = JSON.parse(rawLangs);
      } catch {
        throw new ProfilePersistenceError("Invalid Language Proficiency payload submitted.");
      }
      languagesJsonPatch = {
        languages_json: serializeLanguageProficiencies(
          normalizeLanguageProficiencies(parsedLangs)
        ),
      };
    } else {
      languagesJsonPatch = { languages_json: [] };
    }
  }

  let screeningDefaultsPatch: { screening_defaults_json: Json } | Record<string, never> = {};
  if (formData.has("screeningDefaults")) {
    const rawScreening = String(formData.get("screeningDefaults") ?? "").trim();
    if (rawScreening) {
      let parsedScreening: unknown;
      try {
        parsedScreening = JSON.parse(rawScreening);
      } catch {
        throw new ProfilePersistenceError("Invalid Screening Defaults payload submitted.");
      }
      screeningDefaultsPatch = {
        screening_defaults_json: serializeScreeningDefaults(parsedScreening),
      };
    } else {
      screeningDefaultsPatch = {
        screening_defaults_json: serializeScreeningDefaults(null),
      };
    }
  }

  // Upsert Candidate Profile and isolated EEO Response in parallel;
  // only falls back to upserting public.users if Postgres reports a 23503 missing-user FK conflict.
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
          full_name: String(formData.get("fullName") ?? "").trim() || null,
          city: String(formData.get("city") ?? "").trim() || null,
          region: String(formData.get("region") ?? "").trim() || null,
          country: String(formData.get("country") ?? "").trim() || null,
          headline: String(formData.get("headline") ?? "").trim() || null,
          linkedin: String(formData.get("linkedin") ?? "").trim() || null,
          primary_citizenship: normalizeNullableIsoCode(rawPrimaryCitizenship),
          secondary_citizenship: normalizeNullableIsoCode(rawSecondaryCitizenship),
          apply_scope: rawApplyScope === "worldwide" ? "worldwide" : "specific",
          apply_countries: applyCountries,
          hide_restricted_citizenship_jobs: formData.get("hideRestrictedCitizenshipJobs") === "on",
          employment_types: employmentTypes,
          phone_encrypted: phoneEncrypted,
          address_encrypted: addressEncrypted,
          ...languagesJsonPatch,
          ...screeningDefaultsPatch,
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
    throw new ProfilePersistenceError(
      `Failed to synchronize user account: ${userUpsertError.message}`,
      { cause: userUpsertError }
    );
  }

  if (profileError) {
    throw new ProfilePersistenceError(
      `Failed to update Candidate Profile: ${profileError.message}`,
      { cause: profileError }
    );
  }

  if (eeoError) {
    throw new ProfilePersistenceError(
      `Failed to update EEO Response: ${eeoError.message}`,
      { cause: eeoError }
    );
  }
}
