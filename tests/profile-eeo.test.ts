import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  decryptField,
  EncryptionConfigError,
  isEncryptedField,
} from "../src/lib/encryption";
import {
  loadCandidateProfileAndEeo,
  ProfileAuthError,
  updateCandidateProfile,
} from "../src/lib/profile-service";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

function withMasterKey<T>(key: string | undefined, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.ENCRYPTION_MASTER_KEY;
  if (key === undefined) {
    delete process.env.ENCRYPTION_MASTER_KEY;
  } else {
    process.env.ENCRYPTION_MASTER_KEY = key;
  }
  return fn().finally(() => {
    if (previous === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = previous;
    }
  });
}

function makeFormData(entries: Record<string, string | string[]>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    if (Array.isArray(value)) {
      for (const item of value) form.append(key, item);
    } else {
      form.set(key, value);
    }
  }
  return form;
}

test("updateCandidateProfile encrypts PII/EEO and loadCandidateProfileAndEeo decrypts cleanly", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "ana@example.com", createPublicUser: false });
    const supabase = store.asUser(user.id);

    await updateCandidateProfile(
      makeFormData({
        fullName: "Ana Sofía Peña",
        address: "Calle Hidalgo 45, Monterrey",
        city: "Monterrey",
        region: "Nuevo León",
        country: "Mexico",
        phone: "+52 81 1234 5678",
        headline: "Data Analyst",
        linkedin: "https://linkedin.com/in/anasofia",
        primaryCitizenship: "MX",
        secondaryCitizenship: "US",
        applyCountries: "MX,US",
        hideRestrictedCitizenshipJobs: "on",
        employmentTypes: ["Full-time"],
        gender: "Female",
        raceEthnicity: "Hispanic or Latino",
        veteranStatus: "I am not a veteran",
        disabilityStatus: "No, I do not have a disability",
      }),
      { supabase }
    );

    // Raw DB rows must hold encrypted envelopes, not plaintext
    const storedProfile = store.tables.profiles[0];
    const storedEeo = store.tables.eeo_responses[0];
    assert.ok(isEncryptedField(storedProfile.phone_encrypted));
    assert.ok(isEncryptedField(storedProfile.address_encrypted));
    assert.equal(decryptField(storedProfile.phone_encrypted), "+52 81 1234 5678");
    assert.equal(decryptField(storedProfile.address_encrypted), "Calle Hidalgo 45, Monterrey");
    assert.equal(storedProfile.primary_citizenship, "MX");
    assert.equal(storedProfile.secondary_citizenship, "US");
    assert.deepEqual(storedProfile.apply_countries, ["MX", "US"]);
    assert.equal(storedProfile.hide_restricted_citizenship_jobs, true);

    assert.ok(isEncryptedField(storedEeo.gender_encrypted));
    assert.ok(isEncryptedField(storedEeo.race_ethnicity_encrypted));
    assert.ok(isEncryptedField(storedEeo.veteran_status_encrypted));
    assert.ok(isEncryptedField(storedEeo.disability_status_encrypted));

    // Decrypted read view
    const loaded = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(loaded);
    assert.equal(loaded.profile.fullName, "Ana Sofía Peña");
    assert.equal(loaded.profile.phone, "+52 81 1234 5678");
    assert.equal(loaded.profile.address, "Calle Hidalgo 45, Monterrey");
    assert.equal(loaded.profile.primaryCitizenship, "MX");
    assert.equal(loaded.profile.secondaryCitizenship, "US");
    assert.deepEqual(loaded.profile.applyCountries, ["MX", "US"]);
    assert.equal(loaded.eeo.gender, "Female");
    assert.equal(loaded.eeo.raceEthnicity, "Hispanic or Latino");
    assert.equal(loaded.eeo.veteranStatus, "I am not a veteran");
    assert.equal(loaded.eeo.disabilityStatus, "No, I do not have a disability");
  });
});

test("updateCandidateProfile writes NULL when optional contact or EEO fields are cleared", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "clear@example.com", createPublicUser: true });
    const supabase = store.asUser(user.id);

    // First populate all PII & EEO fields
    await updateCandidateProfile(
      makeFormData({
        fullName: "Diego Morales",
        address: "Insurgentes Sur 200",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
        phone: "+52 55 4444 3333",
        headline: "BI Developer",
        linkedin: "",
        primaryCitizenship: "MX",
        secondaryCitizenship: "ES",
        applyCountries: "MX",
        gender: "Male",
        raceEthnicity: "Hispanic or Latino",
        veteranStatus: "I am not a veteran",
        disabilityStatus: "No, I do not have a disability",
      }),
      { supabase }
    );

    assert.notEqual(store.tables.profiles[0].phone_encrypted, null);
    assert.notEqual(store.tables.profiles[0].address_encrypted, null);
    assert.notEqual(store.tables.eeo_responses[0].gender_encrypted, null);

    // Now clear phone, address, secondaryCitizenship, and all 4 EEO fields
    await updateCandidateProfile(
      makeFormData({
        fullName: "Diego Morales",
        address: "",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
        phone: "   ",
        headline: "BI Developer",
        linkedin: "",
        primaryCitizenship: "MX",
        secondaryCitizenship: "",
        applyCountries: "MX",
        gender: "",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase }
    );

    const updatedProfile = store.tables.profiles[0];
    const updatedEeo = store.tables.eeo_responses[0];
    assert.equal(updatedProfile.phone_encrypted, null);
    assert.equal(updatedProfile.address_encrypted, null);
    assert.equal(updatedProfile.secondary_citizenship, null);
    assert.equal(updatedEeo.gender_encrypted, null);
    assert.equal(updatedEeo.race_ethnicity_encrypted, null);
    assert.equal(updatedEeo.veteran_status_encrypted, null);
    assert.equal(updatedEeo.disability_status_encrypted, null);

    const loaded = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(loaded);
    assert.equal(loaded.profile.phone, "");
    assert.equal(loaded.profile.address, "");
    assert.equal(loaded.profile.secondaryCitizenship, "");
    assert.equal(loaded.eeo.gender, "");
    assert.equal(loaded.eeo.raceEthnicity, "");
    assert.equal(loaded.eeo.veteranStatus, "");
    assert.equal(loaded.eeo.disabilityStatus, "");
  });
});

test("updateCandidateProfile fails loudly when ENCRYPTION_MASTER_KEY is missing for non-empty PII/EEO", async () => {
  await withMasterKey(undefined, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "missing-key@example.com", createPublicUser: true });
    const supabase = store.asUser(user.id);

    await assert.rejects(
      () =>
        updateCandidateProfile(
          makeFormData({
            fullName: "Lucía Gómez",
            phone: "+52 33 1111 2222",
            address: "",
            primaryCitizenship: "MX",
            applyCountries: "MX",
            gender: "",
            raceEthnicity: "",
            veteranStatus: "",
            disabilityStatus: "",
          }),
          { supabase }
        ),
      EncryptionConfigError
    );

    // No profile or EEO row should be written with plaintext fallback
    assert.equal(store.tables.profiles.length, 0);
    assert.equal(store.tables.eeo_responses.length, 0);
  });
});

test("updateCandidateProfile rejects unauthenticated requests", async () => {
  const store = createInMemorySupabaseStore();
  await assert.rejects(
    () =>
      updateCandidateProfile(
        makeFormData({ fullName: "Anon" }),
        { supabase: store.asAnon() }
      ),
    ProfileAuthError
  );
});

test("loadCandidateProfileAndEeo returns synced autofill career preview and updateCandidateProfile preserves it", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "sync-preview@example.com", createPublicUser: true });
    const supabase = store.asUser(user.id);

    store.tables.profiles.push({
      id: "prof-sync-1",
      user_id: user.id,
      full_name: "Sofía Garza",
      headline: "Senior Data Analyst",
      linkedin: "https://linkedin.com/in/sofia",
      city: "Mexico City",
      region: "CDMX",
      country: "Mexico",
      primary_citizenship: "MX",
      secondary_citizenship: null,
      apply_scope: "specific",
      apply_countries: ["MX"],
      hide_restricted_citizenship_jobs: false,
      employment_types: ["Full-time"],
      phone_encrypted: null,
      address_encrypted: null,
      synced_resume_id: "res-active-1",
      languages_json: [],
      synced_career_json: {
        headline: "Senior Data Analyst",
        summary: "Analytics engineer with 5 years SQL & dbt.",
        skills: ["SQL", "dbt", "Python"],
        experience: [
          {
            id: "exp-1",
            title: "Senior Data Analyst",
            company: "Konfío",
            location: "Mexico City",
            startDate: "2022",
            endDate: "Present",
            current: true,
            bullets: ["Owned revenue attribution models."],
          },
        ],
        education: [],
        projects: [],
      },
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });

    const loadedBefore = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(loadedBefore);
    assert.equal(loadedBefore.profile.syncedResumeId, "res-active-1");
    assert.equal(loadedBefore.profile.syncedCareer?.headline, "Senior Data Analyst");
    assert.deepEqual(loadedBefore.profile.syncedCareer?.skills, ["SQL", "dbt", "Python"]);

    // Updating personal info via Profile form must NOT wipe synced_resume_id or synced_career_json
    await updateCandidateProfile(
      makeFormData({
        fullName: "Sofía Garza Updated",
        phone: "+52 55 1234 0000",
        address: "Polanco, CDMX",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
        headline: "Senior Data Analyst",
        linkedin: "https://linkedin.com/in/sofia",
        primaryCitizenship: "MX",
        applyCountries: "MX",
        gender: "",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase }
    );

    const loadedAfter = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(loadedAfter);
    assert.equal(loadedAfter.profile.fullName, "Sofía Garza Updated");
    assert.equal(loadedAfter.profile.syncedResumeId, "res-active-1");
    assert.equal(loadedAfter.profile.syncedCareer?.experience.length, 1);
  });
});

test("loadCandidateProfileAndEeo and updateCandidateProfile normalize, persist, and preserve screeningDefaults", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "screening@example.com" });
    const supabase = store.asUser(user.id);

    // Simulate legacy profile row without screening_defaults_json
    store.tables.profiles.push({
      id: "prof-legacy-1",
      user_id: user.id,
      full_name: "Carlos Ruiz",
      headline: null,
      linkedin: null,
      city: null,
      region: null,
      country: null,
      primary_citizenship: "MX",
      secondary_citizenship: null,
      apply_scope: "specific",
      apply_countries: ["MX"],
      hide_restricted_citizenship_jobs: false,
      employment_types: [],
      phone_encrypted: null,
      address_encrypted: null,
      synced_resume_id: null,
      synced_career_json: null,
      languages_json: [],
      screening_defaults_json: null as unknown as Record<string, boolean>,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });

    const loadedDefault = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(loadedDefault);
    assert.deepEqual(loadedDefault.profile.screeningDefaults, {
      age18Plus: true,
      meetsBasicQualifications: true,
      acceptPrivacyNotice: true,
      workedHereBefore: false,
      relativesAtCompany: false,
      governmentOfficial: false,
      previousEmployerRestriction: false,
      activeInfonavitFonacotLoan: false,
      workedAtCompanies: [],
      relativesAtCompanies: [],
    });

    await updateCandidateProfile(
      makeFormData({
        fullName: "Carlos Ruiz",
        primaryCitizenship: "MX",
        applyCountries: "MX",
        screeningDefaults: JSON.stringify({
          age18Plus: true,
          meetsBasicQualifications: true,
          acceptPrivacyNotice: true,
          workedHereBefore: false,
          relativesAtCompany: false,
          governmentOfficial: false,
          previousEmployerRestriction: true,
          activeInfonavitFonacotLoan: true,
          workedAtCompanies: ["Konfío", "konfio", "Kavak"],
          relativesAtCompanies: ["Mercado Libre"],
        }),
      }),
      { supabase }
    );

    const loadedUpdated = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(loadedUpdated);
    assert.deepEqual(loadedUpdated.profile.screeningDefaults, {
      age18Plus: true,
      meetsBasicQualifications: true,
      acceptPrivacyNotice: true,
      workedHereBefore: false,
      relativesAtCompany: false,
      governmentOfficial: false,
      previousEmployerRestriction: true,
      activeInfonavitFonacotLoan: true,
      workedAtCompanies: ["Konfío", "Kavak"],
      relativesAtCompanies: ["Mercado Libre"],
    });

    // Omitting screeningDefaults from a subsequent FormData submission preserves stored values
    await updateCandidateProfile(
      makeFormData({
        fullName: "Carlos Ruiz",
        primaryCitizenship: "MX",
        applyCountries: "MX",
      }),
      { supabase }
    );

    const loadedPreserved = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(loadedPreserved);
    assert.equal(loadedPreserved.profile.screeningDefaults.workedHereBefore, false);
    assert.deepEqual(loadedPreserved.profile.screeningDefaults.workedAtCompanies, [
      "Konfío",
      "Kavak",
    ]);
    assert.deepEqual(loadedPreserved.profile.screeningDefaults.relativesAtCompanies, [
      "Mercado Libre",
    ]);
    assert.equal(loadedPreserved.profile.screeningDefaults.activeInfonavitFonacotLoan, true);
  });
});
