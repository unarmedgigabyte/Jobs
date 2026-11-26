import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  decryptField,
  EncryptionConfigError,
  isEncryptedField,
} from "../src/lib/encryption";
import {
  completeOnboarding,
  readOnboardingDraft,
  saveBasicsStepDraft,
  saveNameStepDraft,
  savePreferencesStepDraft,
  saveResumeStepDraft,
} from "../src/lib/onboarding-service";
import { resolveOnboardingRedirect } from "../src/lib/onboarding";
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

test("onboarding steps persist large drafts (>4KB) in Supabase onboarding_drafts and complete into Profile, EEO, and Active Resume", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "maria.nunez@example.com",
      createPublicUser: false, // verify onboarding upserts users row automatically
    });
    const supabase = store.asUser(user.id);

    // Step 1: Resume with large content (> 6 KB, exceeding browser cookie limits)
    const longWorkHistory = Array.from(
      { length: 60 },
      (_, idx) => `Project #${idx + 1}: Built automated SQL & Python data pipelines in Querétaro reducing latency by 40%.`
    ).join("\n");
    assert.ok(Buffer.byteLength(longWorkHistory, "utf8") > 5000);

    await saveResumeStepDraft(
      makeFormData({
        fullName: "María José Núñez",
        email: "maria.nunez@example.com",
        phone: "+52 442 555 0198",
        location: "Querétaro, Mexico",
        city: "Querétaro",
        region: "Querétaro",
        country: "Mexico",
        summary: "Analytics Engineer specializing in SQL, Power BI, and Python.",
        skills: "SQL, Power BI, Python, C++, C#, .NET, Node.js",
        workHistory: longWorkHistory,
        education: "B.S. Computer Science, Tecnológico de Monterrey",
        next: "/cv-customizer?jobId=job-42",
      }),
      { supabase }
    );

    // Verify draft persisted in cloud onboarding_drafts table without truncation
    // and with encrypted phone PII (never plaintext in draft_json)
    assert.equal(store.tables.onboarding_drafts.length, 1);
    const step1RawJson = store.tables.onboarding_drafts[0].draft_json as Record<string, unknown>;
    assert.equal(step1RawJson.phone, undefined);
    assert.ok(isEncryptedField(step1RawJson.phoneEncrypted));
    assert.ok(!JSON.stringify(step1RawJson).includes("+52 442 555 0198"));

    const afterStep1 = await readOnboardingDraft({ supabase });
    assert.equal(afterStep1.fullName, "María José Núñez");
    assert.equal(afterStep1.phone, "+52 442 555 0198");
    assert.equal(afterStep1.workHistory?.length, 60);
    assert.equal(afterStep1.next, "/cv-customizer?jobId=job-42");

    // Step 2: Name & Contact
    await saveNameStepDraft(
      makeFormData({
        fullName: "María José Núñez",
        phone: "+52 442 555 0198",
        address: "Av. Constituyentes 123, Querétaro",
        city: "Querétaro",
        region: "Querétaro",
        country: "Mexico",
      }),
      { supabase }
    );

    const step2RawJson = store.tables.onboarding_drafts[0].draft_json as Record<string, unknown>;
    assert.equal(step2RawJson.phone, undefined);
    assert.equal(step2RawJson.address, undefined);
    assert.ok(isEncryptedField(step2RawJson.phoneEncrypted));
    assert.ok(isEncryptedField(step2RawJson.addressEncrypted));
    assert.ok(!JSON.stringify(step2RawJson).includes("+52 442 555 0198"));
    assert.ok(!JSON.stringify(step2RawJson).includes("Av. Constituyentes 123, Querétaro"));

    const afterStep2 = await readOnboardingDraft({ supabase });
    assert.equal(afterStep2.phone, "+52 442 555 0198");
    assert.equal(afterStep2.address, "Av. Constituyentes 123, Querétaro");

    // Step 3: Basics
    await saveBasicsStepDraft(
      makeFormData({
        headline: "Senior Analytics Engineer",
        linkedin: "https://linkedin.com/in/marianunez",
      }),
      { supabase }
    );

    // Step 4: Preferences (ISO primary + secondary citizenship, multi-select Apply Scope)
    await savePreferencesStepDraft(
      makeFormData({
        employmentTypes: ["Full-time", "Contract"],
        primaryCitizenship: "MX",
        secondaryCitizenship: "ES",
        applyCountries: "MX,US,CA",
        hideRestrictedCitizenshipJobs: "on",
      }),
      { supabase }
    );

    // Step 5: EEO + Finish Onboarding (leave veteranStatus & disabilityStatus blank -> NULL)
    const completion = await completeOnboarding(
      makeFormData({
        gender: "Female",
        raceEthnicity: "Hispanic or Latino",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase }
    );

    assert.equal(completion.redirectTo, "/cv-customizer?jobId=job-42");

    // 1. User row created
    assert.equal(store.tables.users.length, 1);
    assert.equal(store.tables.users[0].id, user.id);

    // 2. Candidate Profile persisted with ISO citizenships, apply_countries array, and encrypted PII
    assert.equal(store.tables.profiles.length, 1);
    const profile = store.tables.profiles[0];
    assert.equal(profile.full_name, "María José Núñez");
    assert.equal(profile.headline, "Senior Analytics Engineer");
    assert.equal(profile.primary_citizenship, "MX");
    assert.equal(profile.secondary_citizenship, "ES");
    assert.deepEqual(profile.apply_countries, ["MX", "US", "CA"]);
    assert.equal(profile.hide_restricted_citizenship_jobs, true);
    assert.deepEqual(profile.employment_types, ["Full-time", "Contract"]);
    assert.ok(isEncryptedField(profile.phone_encrypted));
    assert.ok(isEncryptedField(profile.address_encrypted));
    assert.equal(decryptField(profile.phone_encrypted), "+52 442 555 0198");
    assert.equal(decryptField(profile.address_encrypted), "Av. Constituyentes 123, Querétaro");

    // 3. Isolated EEO Response persisted (encrypted where provided, NULL where skipped)
    assert.equal(store.tables.eeo_responses.length, 1);
    const eeo = store.tables.eeo_responses[0];
    assert.ok(isEncryptedField(eeo.gender_encrypted));
    assert.ok(isEncryptedField(eeo.race_ethnicity_encrypted));
    assert.equal(decryptField(eeo.gender_encrypted), "Female");
    assert.equal(decryptField(eeo.race_ethnicity_encrypted), "Hispanic or Latino");
    assert.equal(eeo.veteran_status_encrypted, null);
    assert.equal(eeo.disability_status_encrypted, null);

    // 4. First cloud Resume Profile created and marked as Active Resume
    assert.equal(store.tables.resume_profiles.length, 1);
    const resume = store.tables.resume_profiles[0];
    assert.equal(resume.user_id, user.id);
    assert.equal(resume.is_active, true);
    assert.equal(resume.is_master, true);
    assert.equal(resume.target_role, "Senior Analytics Engineer");
    assert.ok(resume.parsed_skills.includes("C++"));
    assert.ok(resume.parsed_skills.includes("Power BI"));
    assert.ok(resume.content.includes("María José Núñez"));
    assert.ok(resume.content.includes("Project #60"));

    // 5. Onboarding draft deleted upon successful completion
    assert.equal(store.tables.onboarding_drafts.length, 0);
  });
});

test("onboarding drafts and completeOnboarding propagate encryption errors and preserve draft when ENCRYPTION_MASTER_KEY is missing", async () => {
  const key = randomBytes(32).toString("base64");
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "no-key@example.com", createPublicUser: true });
  const supabase = store.asUser(user.id);

  // Saving PII to onboarding draft without ENCRYPTION_MASTER_KEY must fail loudly (never store plaintext)
  await withMasterKey(undefined, async () => {
    await assert.rejects(
      () =>
        saveNameStepDraft(
          makeFormData({
            fullName: "Carlos Méndez",
            phone: "+52 55 9999 0000",
            address: "Reforma 500",
            city: "Mexico City",
            region: "CDMX",
            country: "Mexico",
          }),
          { supabase }
        ),
      EncryptionConfigError
    );
    assert.equal(store.tables.onboarding_drafts.length, 0);
  });

  // Save draft validly with a key, then remove key before completing onboarding
  await withMasterKey(key, async () => {
    await saveNameStepDraft(
      makeFormData({
        fullName: "Carlos Méndez",
        phone: "+52 55 9999 0000",
        address: "Reforma 500",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
      }),
      { supabase }
    );
  });

  await withMasterKey(undefined, async () => {
    await assert.rejects(
      () =>
        completeOnboarding(
          makeFormData({
            gender: "Male",
            raceEthnicity: "",
            veteranStatus: "",
            disabilityStatus: "",
          }),
          { supabase }
        ),
      EncryptionConfigError
    );

    // Draft MUST be preserved on failure so user does not lose progress
    assert.equal(store.tables.onboarding_drafts.length, 1);
    assert.equal(store.tables.profiles.length, 0);
    assert.equal(store.tables.eeo_responses.length, 0);
    assert.equal(store.tables.resume_profiles.length, 0);
  });
});

test("completeOnboarding surfaces database write errors explicitly and preserves onboarding draft", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "db-err@example.com", createPublicUser: true });
    const supabase = store.asUser(user.id);

    // Seed draft directly with an invalid ISO citizenship code so Postgres check constraint fails
    await supabase.from("onboarding_drafts").upsert(
      {
        user_id: user.id,
        draft_json: {
          fullName: "Test User",
          primaryCitizenship: "INVALID_CODE",
        },
      },
      { onConflict: "user_id" }
    );

    await assert.rejects(
      () =>
        completeOnboarding(
          makeFormData({
            gender: "",
            raceEthnicity: "",
            veteranStatus: "",
            disabilityStatus: "",
          }),
          { supabase }
        ),
      /profiles|citizenship|failed/i
    );

    // Draft MUST remain intact
    assert.equal(store.tables.onboarding_drafts.length, 1);
    assert.equal(store.tables.resume_profiles.length, 0);
  });
});

test("resolveOnboardingRedirect sanitizes next paths and falls back to /dashboard for unsafe or loop targets", () => {
  assert.equal(
    resolveOnboardingRedirect("/cv-customizer?jobId=job-123"),
    "/cv-customizer?jobId=job-123"
  );
  assert.equal(resolveOnboardingRedirect("/jobs"), "/jobs");
  assert.equal(resolveOnboardingRedirect(undefined), "/dashboard");
  assert.equal(resolveOnboardingRedirect(""), "/dashboard");
  assert.equal(resolveOnboardingRedirect("//evil.com"), "/dashboard");
  assert.equal(resolveOnboardingRedirect("/\\evil.com"), "/dashboard");
  assert.equal(resolveOnboardingRedirect("https://evil.com/phish"), "/dashboard");
  assert.equal(resolveOnboardingRedirect("/login?next=/dashboard"), "/dashboard");
  assert.equal(resolveOnboardingRedirect("/onboarding/eeo"), "/dashboard");
  assert.equal(resolveOnboardingRedirect("bare-job-id"), "/dashboard");
});
