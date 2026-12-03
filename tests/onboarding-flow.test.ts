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
  saveCareerStepDraft,
  saveNameStepDraft,
  savePreferencesStepDraft,
  saveResumeStepDraft,
} from "../src/lib/onboarding-service";
import {
  buildStructuredResumeFromDraft,
  resolveLegacyOnboardingStepPath,
  resolveOnboardingRedirect,
} from "../src/lib/onboarding";
import type { StructuredResumeContent } from "../src/lib/structured-resume";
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

test("Step 1 saveResumeStepDraft persists structured Experience, Education, Projects, Skills, and Summary without leaking plaintext phone", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "ana.lopez@example.com" });
    const supabase = store.asUser(user.id);

    const structured: StructuredResumeContent = {
      contact: {
        fullName: "Ana Sofía López",
        email: "ana.lopez@example.com",
        phone: "+52 55 8888 1234",
        location: "Mexico City, CDMX, Mexico",
        linkedin: "https://linkedin.com/in/analopez",
      },
      summary: "Senior Data Engineer building lakehouse pipelines across Latin America.",
      skills: ["Python", "SQL", "dbt", "Power BI", "C++"],
      experience: [
        {
          id: "exp-1",
          title: "Senior Data Engineer",
          company: "BBVA México",
          location: "Mexico City, MX",
          startDate: "Jan 2022",
          endDate: "Present",
          current: true,
          bullets: [
            "Architected real-time Spark and dbt pipelines processing 50M daily transactions.",
            "Cut BI dashboard query latency by 62%.",
          ],
        },
        {
          id: "exp-2",
          title: "Data Analyst",
          company: "Kavak",
          location: "Mexico City, MX",
          startDate: "Jun 2019",
          endDate: "Dec 2021",
          current: false,
          bullets: ["Built executive KPI suites in Power BI and SQL."],
        },
      ],
      education: [
        {
          id: "edu-1",
          school: "UNAM",
          degree: "B.S.",
          field: "Applied Mathematics",
          startDate: "2015",
          endDate: "2019",
          gpa: "9.4/10",
        },
      ],
      projects: [
        {
          id: "proj-1",
          name: "CDMX Transit Forecast",
          role: "Creator",
          startDate: "2023",
          endDate: "2024",
          url: "https://github.com/analopez/cdmx-transit",
          bullets: ["Trained demand-forecasting models on open mobility datasets."],
        },
      ],
    };

    await saveResumeStepDraft(
      makeFormData({
        fullName: "Ana Sofía López",
        email: "ana.lopez@example.com",
        phone: "+52 55 8888 1234",
        location: "Mexico City, CDMX, Mexico",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
        resumeFileName: "ana-cv.pdf",
        structuredResume: JSON.stringify(structured),
      }),
      { supabase }
    );

    // Phone must NEVER appear plaintext anywhere inside onboarding_drafts.draft_json
    const rawDraftJson = JSON.stringify(store.tables.onboarding_drafts[0].draft_json);
    assert.ok(!rawDraftJson.includes("+52 55 8888 1234"));

    const loaded = await readOnboardingDraft({ supabase });
    assert.equal(loaded.phone, "+52 55 8888 1234");
    assert.equal(loaded.resumeFileName, "ana-cv.pdf");
    assert.equal(loaded.linkedin, "https://linkedin.com/in/analopez");
    assert.equal(loaded.summary, structured.summary);
    assert.deepEqual(loaded.skills, ["Python", "SQL", "dbt", "Power BI", "C++"]);
    assert.equal(loaded.structuredResume?.experience.length, 2);
    assert.equal(loaded.structuredResume?.experience[0].company, "BBVA México");
    assert.equal(loaded.structuredResume?.experience[0].current, true);
    assert.equal(loaded.structuredResume?.education.length, 1);
    assert.equal(loaded.structuredResume?.education[0].school, "UNAM");
    assert.equal(loaded.structuredResume?.projects.length, 1);
    assert.equal(loaded.structuredResume?.projects[0].name, "CDMX Transit Forecast");

    // Verify editing/removing entries on re-save replaces previous entries cleanly
    const updatedStructured: StructuredResumeContent = {
      ...structured,
      experience: [structured.experience[0]],
      projects: [],
    };
    await saveResumeStepDraft(
      makeFormData({
        email: "ana.lopez@example.com",
        structuredResume: JSON.stringify(updatedStructured),
      }),
      { supabase }
    );

    const reloaded = await readOnboardingDraft({ supabase });
    assert.equal(reloaded.structuredResume?.experience.length, 1);
    assert.equal(reloaded.structuredResume?.projects.length, 0);
  });
});

test("4-step onboarding completes into structured Active Resume, syncs career fields to Candidate Profile, defaults Mexico Apply Scope, and isolates encrypted EEO", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "diego.ramirez@example.com",
      createPublicUser: false,
    });
    const supabase = store.asUser(user.id);

    const structured: StructuredResumeContent = {
      contact: {
        fullName: "Diego Ramírez",
        email: "diego.ramirez@example.com",
        phone: "+52 55 3210 9876",
        location: "Mexico City, CDMX, Mexico",
      },
      summary: "Analytics Engineer focused on Snowflake, dbt, and BI modeling.",
      skills: ["SQL", "Python", "dbt", "Snowflake", "Power BI"],
      experience: [
        {
          id: "exp-1",
          title: "Analytics Engineer",
          company: "Nu México",
          location: "Mexico City",
          startDate: "Feb 2022",
          endDate: "Present",
          current: true,
          bullets: ["Owned core credit-risk dbt models across 4M cards."],
        },
        {
          id: "exp-2",
          title: "BI Analyst",
          company: "Clip",
          location: "Mexico City",
          startDate: "Jan 2020",
          endDate: "Jan 2022",
          current: false,
          bullets: ["Built merchant retention dashboards in Power BI."],
        },
      ],
      education: [
        {
          id: "edu-1",
          school: "ITAM",
          degree: "B.S.",
          field: "Data Science",
          startDate: "2016",
          endDate: "2020",
        },
      ],
      projects: [
        {
          id: "proj-1",
          name: "MX Open Banking ETL",
          role: "Author",
          bullets: ["Automated ingestion of CNBV public banking tables."],
        },
      ],
    };

    // Step 1: Resume Upload & Structured Review
    await saveResumeStepDraft(
      makeFormData({
        email: "diego.ramirez@example.com",
        structuredResume: JSON.stringify(structured),
        next: "/dashboard?location=Mexico%20City",
      }),
      { supabase }
    );

    // Step 2: Contact & Location
    await saveNameStepDraft(
      makeFormData({
        fullName: "Diego Ramírez",
        phone: "+52 55 3210 9876",
        address: "Av. Reforma 222, Cuauhtémoc",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
      }),
      { supabase }
    );

    // Step 3: Career & Preferences (leave Apply Scope and secondary citizenship untouched -> defaults MX + Full-time)
    await saveCareerStepDraft(
      makeFormData({
        headline: "Senior Analytics Engineer",
        linkedin: "https://linkedin.com/in/diegoramirez",
        primaryCitizenship: "MX",
      }),
      { supabase }
    );

    const draftBeforeEeo = await readOnboardingDraft({ supabase });
    assert.equal(draftBeforeEeo.headline, "Senior Analytics Engineer");
    assert.equal(draftBeforeEeo.linkedin, "https://linkedin.com/in/diegoramirez");
    assert.deepEqual(draftBeforeEeo.employmentTypes, ["Full-time"]);
    assert.equal(draftBeforeEeo.primaryCitizenship, "MX");
    assert.equal(draftBeforeEeo.secondaryCitizenship, undefined);
    assert.equal(draftBeforeEeo.applyScope, "specific");
    assert.deepEqual(draftBeforeEeo.applyCountries, ["MX"]);

    // Step 4: Voluntary EEO
    const completion = await completeOnboarding(
      makeFormData({
        gender: "Male",
        raceEthnicity: "Hispanic or Latino",
        veteranStatus: "I am not a veteran",
        disabilityStatus: "",
      }),
      { supabase }
    );

    assert.equal(completion.redirectTo, "/dashboard?location=Mexico%20City");

    // Verify initial structured Active Resume persisted
    assert.equal(store.tables.resume_profiles.length, 1);
    const resume = store.tables.resume_profiles[0];
    assert.equal(resume.is_active, true);
    assert.equal(resume.is_master, true);
    assert.equal(resume.target_role, "Senior Analytics Engineer");
    assert.ok(resume.structured_content && typeof resume.structured_content === "object");

    const persistedStructured = resume.structured_content as unknown as StructuredResumeContent;
    assert.equal(persistedStructured.contact.fullName, "Diego Ramírez");
    assert.equal(persistedStructured.contact.location, "Mexico City, CDMX, Mexico");
    assert.equal(persistedStructured.contact.linkedin, "https://linkedin.com/in/diegoramirez");
    assert.equal(persistedStructured.experience.length, 2);
    assert.equal(persistedStructured.experience[0].company, "Nu México");
    assert.equal(persistedStructured.experience[1].company, "Clip");
    assert.equal(persistedStructured.education.length, 1);
    assert.equal(persistedStructured.education[0].school, "ITAM");
    assert.equal(persistedStructured.projects.length, 1);
    assert.ok(resume.content.includes("Nu México"));
    assert.ok(resume.content.includes("ITAM"));

    // Verify Candidate Profile has default Mexico Apply Scope, encrypted PII, AND synced career snapshot
    assert.equal(store.tables.profiles.length, 1);
    const profile = store.tables.profiles[0];
    assert.equal(profile.primary_citizenship, "MX");
    assert.equal(profile.secondary_citizenship, null);
    assert.equal(profile.apply_scope, "specific");
    assert.deepEqual(profile.apply_countries, ["MX"]);
    assert.deepEqual(profile.employment_types, ["Full-time"]);
    assert.ok(isEncryptedField(profile.phone_encrypted));
    assert.ok(isEncryptedField(profile.address_encrypted));
    assert.equal(decryptField(profile.phone_encrypted), "+52 55 3210 9876");
    assert.equal(decryptField(profile.address_encrypted), "Av. Reforma 222, Cuauhtémoc");

    assert.equal(profile.synced_resume_id, resume.id);
    assert.ok(profile.synced_career_json && typeof profile.synced_career_json === "object");
    const syncedCareer = profile.synced_career_json as Record<string, unknown>;
    assert.equal(syncedCareer.headline, "Senior Analytics Engineer");
    assert.equal(syncedCareer.summary, structured.summary);
    assert.deepEqual(syncedCareer.skills, ["SQL", "Python", "dbt", "Snowflake", "Power BI"]);
    assert.equal((syncedCareer.experience as unknown[]).length, 2);
    assert.equal((syncedCareer.education as unknown[]).length, 1);
    assert.equal((syncedCareer.projects as unknown[]).length, 1);
    // Career sync must NEVER include contact PII or EEO
    assert.equal("phone" in syncedCareer, false);
    assert.equal("address" in syncedCareer, false);
    assert.equal("gender" in syncedCareer, false);

    // Verify isolated EEO encryption
    assert.equal(store.tables.eeo_responses.length, 1);
    const eeo = store.tables.eeo_responses[0];
    assert.ok(isEncryptedField(eeo.gender_encrypted));
    assert.ok(isEncryptedField(eeo.race_ethnicity_encrypted));
    assert.ok(isEncryptedField(eeo.veteran_status_encrypted));
    assert.equal(decryptField(eeo.gender_encrypted), "Male");
    assert.equal(decryptField(eeo.race_ethnicity_encrypted), "Hispanic or Latino");
    assert.equal(decryptField(eeo.veteran_status_encrypted), "I am not a veteran");
    assert.equal(eeo.disability_status_encrypted, null);

    // Draft cleared
    assert.equal(store.tables.onboarding_drafts.length, 0);
  });
});

test("Step 3 saveCareerStepDraft handles optional secondary citizenship add/remove, custom Apply Scope, and multi-select employment types", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "sofia.dual@example.com" });
    const supabase = store.asUser(user.id);

    await saveCareerStepDraft(
      makeFormData({
        headline: "Full Stack Engineer",
        linkedin: "https://linkedin.com/in/sofiadual",
        employmentTypes: ["Full-time", "Contract"],
        primaryCitizenship: "MX",
        secondaryCitizenship: "ES",
        applyScope: "specific",
        applyCountries: "MX,ES,DE",
        hideRestrictedCitizenshipJobs: "on",
      }),
      { supabase }
    );

    const added = await readOnboardingDraft({ supabase });
    assert.deepEqual(added.employmentTypes, ["Full-time", "Contract"]);
    assert.equal(added.primaryCitizenship, "MX");
    assert.equal(added.secondaryCitizenship, "ES");
    assert.equal(added.applyScope, "specific");
    assert.deepEqual(added.applyCountries, ["MX", "ES", "DE"]);
    assert.equal(added.hideRestrictedCitizenshipJobs, true);

    // Removing secondary citizenship and switching Apply Scope to worldwide clears secondaryCitizenship
    await saveCareerStepDraft(
      makeFormData({
        headline: "Full Stack Engineer",
        linkedin: "https://linkedin.com/in/sofiadual",
        employmentTypes: ["Full-time"],
        primaryCitizenship: "MX",
        secondaryCitizenship: "",
        applyScope: "worldwide",
        applyCountries: "MX",
      }),
      { supabase }
    );

    const updated = await readOnboardingDraft({ supabase });
    assert.equal(updated.secondaryCitizenship, undefined);
    assert.equal(updated.applyScope, "worldwide");
    assert.equal(updated.hideRestrictedCitizenshipJobs, false);
  });
});

test("legacy onboarding step segments redirect cleanly into the 4-step flow without dead ends", () => {
  assert.equal(resolveLegacyOnboardingStepPath("basics"), "/onboarding/career");
  assert.equal(resolveLegacyOnboardingStepPath("preferences"), "/onboarding/career");
  assert.equal(resolveLegacyOnboardingStepPath("career"), "/onboarding/career");
  assert.equal(resolveLegacyOnboardingStepPath("name"), "/onboarding/name");
  assert.equal(resolveLegacyOnboardingStepPath("eeo"), "/onboarding/eeo");
  assert.equal(resolveLegacyOnboardingStepPath("resume"), "/onboarding/resume");
  assert.equal(resolveLegacyOnboardingStepPath("unknown"), "/onboarding/resume");
});

test("buildStructuredResumeFromDraft merges Step 2 contact/location and Step 3 LinkedIn into structured resume", () => {
  const merged = buildStructuredResumeFromDraft({
    fullName: "Luis Hernández",
    email: "luis@example.com",
    phone: "+52 81 1111 2222",
    city: "Monterrey",
    region: "Nuevo León",
    country: "Mexico",
    linkedin: "https://linkedin.com/in/luish",
    structuredResume: {
      contact: {
        fullName: "Old Name",
        email: "old@example.com",
        phone: "",
        location: "Unknown",
      },
      summary: "Backend Engineer",
      skills: ["Go", "PostgreSQL"],
      experience: [
        {
          id: "exp-1",
          title: "Backend Engineer",
          company: "Mercado Libre",
          location: "Monterrey",
          startDate: "2021",
          endDate: "Present",
          current: true,
          bullets: ["Scaled payment microservices."],
        },
      ],
      education: [],
      projects: [],
    },
  });

  assert.equal(merged.contact.fullName, "Luis Hernández");
  assert.equal(merged.contact.email, "luis@example.com");
  assert.equal(merged.contact.phone, "+52 81 1111 2222");
  assert.equal(merged.contact.location, "Monterrey, Nuevo León, Mexico");
  assert.equal(merged.contact.linkedin, "https://linkedin.com/in/luish");
  assert.equal(merged.experience[0].company, "Mercado Libre");
});

test("completeOnboarding preserves uploaded CV filename (stripped of .pdf/.docx) as initial Resume Profile name", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "sofia@example.com" });
    const supabase = store.asUser(user.id);

    await saveResumeStepDraft(
      makeFormData({
        fullName: "Sofía Ramírez",
        resumeFileName: "Sofia_Ramirez_Analytics_2026.PDF",
        summary: "Senior Analytics Engineer",
      }),
      { supabase }
    );
    await saveCareerStepDraft(
      makeFormData({
        headline: "Senior Analytics Engineer",
      }),
      { supabase }
    );
    await completeOnboarding(makeFormData({}), { supabase });

    assert.equal(store.tables.resume_profiles.length, 1);
    assert.equal(store.tables.resume_profiles[0].name, "Sofia_Ramirez_Analytics_2026");
  });
});
