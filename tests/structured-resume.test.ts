import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  extractSyncedCareerSnapshot,
  normalizeStructuredResume,
  parseResumeTextToStructured,
  resolveStructuredResumeContent,
  serializeStructuredResumeToMarkdown,
  type StructuredResumeContent,
} from "../src/lib/structured-resume";
import { computeMultidimensionalMatchScore } from "../src/lib/scoring";

test("additive Supabase SQL migration extends resume_profiles and profiles while keeping 6-table schema", () => {
  const migrationPath = join(
    process.cwd(),
    "supabase",
    "migrations",
    "20261127000001_structured_resume_and_profile_sync.sql"
  );
  const sql = readFileSync(migrationPath, "utf8");

  assert.match(sql, /ALTER\s+TABLE\s+resume_profiles\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+structured_content\s+JSONB/i);
  assert.match(sql, /ALTER\s+TABLE\s+profiles\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+synced_resume_id\s+UUID/i);
  assert.match(sql, /REFERENCES\s+resume_profiles\s*\(\s*id\s*\)\s+ON\s+DELETE\s+SET\s+NULL/i);
  assert.match(sql, /ALTER\s+TABLE\s+profiles\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+synced_career_json\s+JSONB/i);
  // Must not introduce a 7th table
  assert.doesNotMatch(sql, /CREATE\s+TABLE/i);
});

test("additive language proficiency migration and setup-supabase-db.ts register all migrations in order", async () => {
  const langMigrationPath = join(
    process.cwd(),
    "supabase",
    "migrations",
    "20261130000002_language_proficiency.sql"
  );
  const sql = readFileSync(langMigrationPath, "utf8");
  assert.match(sql, /ALTER\s+TABLE\s+profiles\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+languages_json\s+JSONB/i);
  assert.doesNotMatch(sql, /CREATE\s+TABLE/i);

  const setupMod = (await import("../scripts/setup-supabase-db")) as {
    SUPABASE_MIGRATION_FILES?: readonly string[];
  };
  const expectedPrefix = [
    "supabase/migrations/20261126000001_canonical_schema.sql",
    "supabase/migrations/20261127000001_structured_resume_and_profile_sync.sql",
    "supabase/migrations/20261130000001_nullable_job_posted_at.sql",
    "supabase/migrations/20261130000002_language_proficiency.sql",
    "supabase/migrations/20261202000001_wave2_career_memory_and_extension.sql",
    "supabase/migrations/20261203000001_user_job_states.sql",
    "supabase/migrations/20261203000002_private_external_jobs_rls.sql",
    "supabase/migrations/20261203000003_wave3_resume_pdf_fidelity.sql",
    "supabase/migrations/20261203000004_private_external_jobs_partial_unique.sql",
    "supabase/migrations/20261207000001_screening_defaults.sql",
    "supabase/migrations/20261207000002_high_volume_discovery_and_email_apply.sql",
  ];
  assert.deepEqual(
    setupMod.SUPABASE_MIGRATION_FILES?.slice(0, expectedPrefix.length),
    expectedPrefix
  );
  assert.deepEqual(
    [...(setupMod.SUPABASE_MIGRATION_FILES ?? [])].sort(),
    [...(setupMod.SUPABASE_MIGRATION_FILES ?? [])]
  );
});

test("deterministic bidirectional serializer round-trips StructuredResumeContent cleanly", () => {
  const original: StructuredResumeContent = {
    contact: {
      fullName: "María José Núñez",
      email: "maria.nunez@example.com",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
      linkedin: "https://linkedin.com/in/maria-nunez",
      website: "https://marianunez.dev",
    },
    summary:
      "Senior Analytics Engineer with 6+ years building SQL, Python, dbt, and Power BI platforms for LatAm fintechs.",
    skills: ["SQL", "Python", "dbt", "Power BI", "C++", "C#", ".NET", "Snowflake"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Analytics Engineer",
        company: "Nubank",
        location: "Mexico City, Mexico",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: [
          "Architected dbt Core and Snowflake models serving 140 analysts across CDMX.",
          "Reduced dashboard latency by 45% across credit risk reporting.",
        ],
      },
      {
        id: "exp-2",
        title: "Data Analyst",
        company: "BBVA México",
        location: "Monterrey, Mexico",
        startDate: "Mar 2019",
        endDate: "Dec 2021",
        current: false,
        bullets: [
          "Automated executive Power BI reports in SQL and Python.",
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "Tecnológico de Monterrey",
        degree: "B.S.",
        field: "Computer Science",
        startDate: "2015",
        endDate: "2019",
        gpa: "3.9",
      },
      {
        id: "edu-2",
        school: "UNAM",
        degree: "Diplomado",
        field: "Data Science",
        startDate: "2020",
        endDate: "2021",
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "MX Open Banking ETL",
        role: "Creator",
        startDate: "2023",
        endDate: "2024",
        url: "https://github.com/maria-nunez/open-banking-etl",
        bullets: [
          "Built streaming ingestion pipeline using Python and PostgreSQL.",
        ],
      },
    ],
  };

  const markdown = serializeStructuredResumeToMarkdown(original);
  // Deterministic output
  assert.equal(serializeStructuredResumeToMarkdown(original), markdown);
  assert.ok(markdown.includes("# María José Núñez"));
  assert.ok(markdown.includes("Senior Analytics Engineer | Nubank"));
  assert.ok(markdown.includes("Data Analyst | BBVA México"));
  assert.ok(markdown.includes("Tecnológico de Monterrey"));
  assert.ok(markdown.includes("MX Open Banking ETL"));

  // Round-trip back to structured
  const parsed = parseResumeTextToStructured(markdown);
  assert.equal(parsed.contact.fullName, "María José Núñez");
  assert.equal(parsed.contact.email, "maria.nunez@example.com");
  assert.equal(parsed.contact.phone, "+52 55 1234 5678");
  assert.equal(parsed.contact.location, "Mexico City, Mexico");
  assert.equal(parsed.contact.linkedin, "https://linkedin.com/in/maria-nunez");
  assert.equal(parsed.contact.website, "https://marianunez.dev");
  assert.ok(parsed.summary.includes("Senior Analytics Engineer"));

  for (const skill of ["SQL", "Python", "dbt", "Power BI", "C++", "C#", ".NET", "Snowflake"]) {
    assert.ok(parsed.skills.includes(skill), `Missing skill ${skill} after round-trip`);
  }

  assert.equal(parsed.experience.length, 2);
  assert.equal(parsed.experience[0].title, "Senior Analytics Engineer");
  assert.equal(parsed.experience[0].company, "Nubank");
  assert.equal(parsed.experience[0].location, "Mexico City, Mexico");
  assert.equal(parsed.experience[0].startDate, "Jan 2022");
  assert.equal(parsed.experience[0].endDate, "Present");
  assert.equal(parsed.experience[0].current, true);
  assert.equal(parsed.experience[0].bullets.length, 2);

  assert.equal(parsed.experience[1].title, "Data Analyst");
  assert.equal(parsed.experience[1].company, "BBVA México");
  assert.equal(parsed.experience[1].startDate, "Mar 2019");
  assert.equal(parsed.experience[1].endDate, "Dec 2021");
  assert.equal(parsed.experience[1].current, false);
  assert.equal(parsed.experience[1].bullets.length, 1);

  assert.equal(parsed.education.length, 2);
  assert.equal(parsed.education[0].school, "Tecnológico de Monterrey");
  assert.equal(parsed.education[0].degree, "B.S.");
  assert.equal(parsed.education[0].field, "Computer Science");
  assert.equal(parsed.education[0].startDate, "2015");
  assert.equal(parsed.education[0].endDate, "2019");
  assert.equal(parsed.education[0].gpa, "3.9");

  assert.equal(parsed.education[1].school, "UNAM");
  assert.equal(parsed.education[1].degree, "Diplomado");
  assert.equal(parsed.education[1].field, "Data Science");

  assert.equal(parsed.projects.length, 1);
  assert.equal(parsed.projects[0].name, "MX Open Banking ETL");
  assert.equal(parsed.projects[0].role, "Creator");
  assert.equal(parsed.projects[0].url, "https://github.com/maria-nunez/open-banking-etl");
  assert.equal(parsed.projects[0].bullets.length, 1);
});

test("resolveStructuredResumeContent upgrades legacy flat-markdown Resume Profiles and extracts career snapshot", () => {
  const legacyMarkdown = `# Diego Morales
diego@example.com | +52 55 9999 0000 | CDMX, Mexico

## Summary
BI Developer with 4 years of SQL and Looker experience.

## Technical Skills
SQL, Python, Looker, BigQuery

## Professional Experience
### BI Developer | Clip
*Mexico City, Mexico | Jan 2021 - Present*
- Built self-serve Looker dashboards for merchant growth.

## Education
- B.S. Applied Mathematics — ITAM (2016 - 2020)
`;

  const upgraded = resolveStructuredResumeContent({
    content: legacyMarkdown,
    structuredContent: null,
  });

  assert.equal(upgraded.contact.fullName, "Diego Morales");
  assert.equal(upgraded.experience.length, 1);
  assert.equal(upgraded.experience[0].title, "BI Developer");
  assert.equal(upgraded.experience[0].company, "Clip");
  assert.equal(upgraded.experience[0].current, true);
  assert.equal(upgraded.education.length, 1);
  assert.equal(upgraded.education[0].school, "ITAM");

  const snapshot = extractSyncedCareerSnapshot(upgraded, "Senior BI Developer");
  assert.equal(snapshot.headline, "Senior BI Developer");
  assert.ok(snapshot.summary.includes("BI Developer"));
  assert.ok(snapshot.skills.includes("Looker"));
  assert.equal(snapshot.experience.length, 1);
  assert.equal(snapshot.education.length, 1);
  // Snapshot must NOT contain personal contact PII (phone/email/address)
  assert.equal("contact" in snapshot, false);
  assert.equal("phone" in snapshot, false);
  assert.equal("email" in snapshot, false);
});

test("normalizeStructuredResume sanitizes partial payloads and preserves valid fields", () => {
  assert.equal(normalizeStructuredResume(null), null);
  assert.equal(normalizeStructuredResume("not-an-object"), null);

  const normalized = normalizeStructuredResume({
    contact: { fullName: "  Ana Torres  ", email: "ANA@example.com " },
    summary: "  Data Scientist  ",
    skills: ["SQL", " sql ", "Python", ""],
    experience: [
      {
        title: "Data Scientist",
        company: "Kavak",
        startDate: "Jan 2022",
        endDate: "Present",
        bullets: ["- Built pricing models", "  "],
      },
    ],
    education: [{ school: "UNAM", degree: "M.S.", field: "Statistics" }],
    projects: [],
  });

  assert.ok(normalized);
  assert.equal(normalized.contact.fullName, "Ana Torres");
  assert.equal(normalized.contact.email, "ANA@example.com");
  assert.deepEqual(normalized.skills, ["SQL", "Python"]);
  assert.equal(normalized.experience[0].current, true);
  assert.ok(normalized.experience[0].id.length > 0);
  assert.deepEqual(normalized.experience[0].bullets, ["Built pricing models"]);
});

test("computeMultidimensionalMatchScore evaluates structured Resume Profiles accurately", () => {
  const structured: StructuredResumeContent = {
    contact: {
      fullName: "Sofía Garza",
      email: "sofia@example.com",
      phone: "+52 81 1234 5678",
      location: "Monterrey, Mexico",
    },
    summary: "Senior Data Analyst with 5 years in SQL, Python, dbt, and Power BI.",
    skills: ["SQL", "Python", "dbt", "Power BI", "Snowflake"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst",
        company: "Konfío",
        location: "Mexico City",
        startDate: "Jan 2021",
        endDate: "Present",
        current: true,
        bullets: ["Built Snowflake and dbt pipelines for credit analytics."],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "Tecnológico de Monterrey",
        degree: "B.S.",
        field: "Data Science",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [],
  };

  const score = computeMultidimensionalMatchScore(
    {
      id: "prof-struct",
      name: "Structured Data CV",
      targetRole: "Senior Data Analyst",
      content: "", // Even if flat content is empty, structuredContent must drive scoring
      structuredContent: structured,
      updatedAt: "2026-11-26T00:00:00.000Z",
    },
    {
      id: "job-1",
      title: "Senior Data Analyst",
      company: "Nubank",
      description:
        "Seeking a Senior Data Analyst with 4+ years experience in SQL, Python, dbt, Power BI, and Snowflake. B.S. in Data Science preferred.",
      requiredSkills: ["SQL", "Python", "dbt", "Power BI", "Snowflake"],
      experienceYears: 4,
    },
    { referenceDate: new Date("2026-01-01T00:00:00Z") }
  );

  assert.ok(score.overall >= 80, `Expected high Match Score >= 80, got ${score.overall}`);
  assert.equal(score.technicalSkills.missing.length, 0);
  assert.equal(score.experienceTimeline.candidateYears, 5);
});

test("serializeSyncedCareerSnapshot produces a plain JSON value for profiles.synced_career_json without contact PII", async () => {
  const { serializeSyncedCareerSnapshot } = await import("../src/lib/structured-resume");
  const json = serializeSyncedCareerSnapshot({
    headline: "Data Analyst",
    summary: "SQL and dashboards.",
    skills: ["SQL", "Power BI"],
    experience: [
      { id: "e1", title: "Analyst", company: "BBVA", location: "CDMX", startDate: "2022", endDate: "", current: true, bullets: ["Built KPIs"] },
    ],
    education: [],
    projects: [],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(json)), {
    headline: "Data Analyst",
    summary: "SQL and dashboards.",
    skills: ["SQL", "Power BI"],
    experience: [
      { id: "e1", title: "Analyst", company: "BBVA", location: "CDMX", startDate: "2022", endDate: "", current: true, bullets: ["Built KPIs"] },
    ],
    education: [],
    projects: [],
  });
  assert.equal(JSON.stringify(json).includes("syncedAt"), false);
});

test("certifications round-trip in Markdown, sync to Candidate Profile snapshot, and earn Axis 4 Match Score credit", async () => {
  const {
    createInMemorySupabaseStore,
    seedAuthUser,
  } = await import("./helpers/in-memory-supabase");
  const {
    createResumeProfileRecord,
    syncResumeProfileToCandidateProfile,
  } = await import("../src/lib/resume-profiles");
  const { loadCandidateProfileAndEeo } = await import("../src/lib/profile-service");

  const structured: StructuredResumeContent = {
    contact: {
      fullName: "Elena Morales",
      email: "elena@example.com",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
    },
    summary: "Senior Data Analyst specializing in Power BI and SQL.",
    skills: ["SQL", "Python", "Power BI"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst",
        company: "Kavak",
        location: "CDMX",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: ["Built executive dashboards."],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Applied Mathematics",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [],
    certifications: [
      {
        id: "cert-1",
        name: "Microsoft Certified: Power BI Data Analyst (PL-300)",
        issuer: "Microsoft",
        issueDate: "Mar 2023",
        expirationDate: "Mar 2026",
        credentialId: "PL300-7712",
        url: "https://learn.microsoft.com/verify/PL300-7712",
      },
    ],
  };

  // Markdown round-trip
  const markdown = serializeStructuredResumeToMarkdown(structured);
  assert.ok(markdown.includes("## Certifications"));
  assert.ok(markdown.includes("Microsoft Certified: Power BI Data Analyst (PL-300)"));
  const roundTripped = parseResumeTextToStructured(markdown);
  assert.equal(roundTripped.certifications?.length, 1);
  assert.equal(roundTripped.certifications?.[0].name, "Microsoft Certified: Power BI Data Analyst (PL-300)");
  assert.equal(roundTripped.certifications?.[0].issuer, "Microsoft");
  assert.equal(roundTripped.certifications?.[0].issueDate, "Mar 2023");
  assert.equal(roundTripped.certifications?.[0].expirationDate, "Mar 2026");
  assert.equal(roundTripped.certifications?.[0].credentialId, "PL300-7712");

  // Axis 4 Match Score credits structured certifications even when flat content omits them
  const job = {
    id: "job-bi",
    title: "Senior Data Analyst",
    company: "Nubank",
    description: "Looking for Senior Data Analyst with Power BI, SQL, and Applied Mathematics degree.",
    requiredSkills: ["SQL", "Power BI"],
    experienceYears: 3,
  };
  const scoreWithoutCerts = computeMultidimensionalMatchScore(
    {
      id: "r-nocert",
      name: "No Certs",
      targetRole: "Senior Data Analyst",
      content: "# Elena Morales\n## Education\nB.S. Applied Mathematics, UNAM\n",
      structuredContent: { ...structured, certifications: [] },
      updatedAt: "2026-01-01T00:00:00Z",
    },
    job,
    { referenceDate: new Date("2026-01-01T00:00:00Z") }
  );
  const scoreWithCerts = computeMultidimensionalMatchScore(
    {
      id: "r-cert",
      name: "With Certs",
      targetRole: "Senior Data Analyst",
      content: "# Elena Morales\n## Education\nB.S. Applied Mathematics, UNAM\n",
      structuredContent: structured,
      updatedAt: "2026-01-01T00:00:00Z",
    },
    job,
    { referenceDate: new Date("2026-01-01T00:00:00Z") }
  );
  assert.ok(
    scoreWithCerts.educationCertifications.score > scoreWithoutCerts.educationCertifications.score,
    `Expected Axis 4 score with certifications (${scoreWithCerts.educationCertifications.score}) > without (${scoreWithoutCerts.educationCertifications.score})`
  );
  assert.ok(
    scoreWithCerts.educationCertifications.matchedCredentials.some((c) => c.includes("PL-300")),
    `Expected PL-300 in matchedCredentials: ${JSON.stringify(scoreWithCerts.educationCertifications.matchedCredentials)}`
  );

  // Active Resume -> Candidate Profile sync carries certifications[]
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "elena@example.com", createPublicUser: true });
  const supabase = store.asUser(user.id);
  const created = await createResumeProfileRecord(
    {
      name: "Elena Master CV",
      targetRole: "Senior Data Analyst",
      structuredContent: structured,
    },
    { supabase }
  );
  await syncResumeProfileToCandidateProfile(created.id, { supabase });

  const loaded = await loadCandidateProfileAndEeo({ supabase });
  assert.ok(loaded);
  assert.equal(loaded.profile.syncedCareer?.certifications?.length, 1);
  assert.equal(
    loaded.profile.syncedCareer?.certifications?.[0].name,
    "Microsoft Certified: Power BI Data Analyst (PL-300)"
  );
});

test("4-dimension CEFR Language Proficiency persists on Candidate Profile and projects cleanly as Language (General) onto Resume Profiles", async () => {
  const { randomBytes } = await import("node:crypto");
  const {
    createLanguageProficiencyFromGeneral,
    formatResumeLanguagesSummary,
    projectLanguagesForResume,
    updateLanguageProficiencyGeneral,
  } = await import("../src/lib/structured-resume");
  const {
    createInMemorySupabaseStore,
    seedAuthUser,
  } = await import("./helpers/in-memory-supabase");
  const {
    loadCandidateProfileAndEeo,
    updateCandidateProfile,
  } = await import("../src/lib/profile-service");
  const {
    completeOnboarding,
    saveResumeStepDraft,
  } = await import("../src/lib/onboarding-service");
  const { syncResumeProfileToCandidateProfile } = await import("../src/lib/resume-profiles");

  // 1. General-defaults-all + independent override semantics
  const initial = createLanguageProficiencyFromGeneral("English", "B2", "lang-en");
  assert.equal(initial.reading, "B2");
  assert.equal(initial.speaking, "B2");
  assert.equal(initial.writing, "B2");

  const bumped = updateLanguageProficiencyGeneral(initial, "C1");
  assert.equal(bumped.general, "C1");
  assert.equal(bumped.reading, "C1");
  assert.equal(bumped.speaking, "C1");
  assert.equal(bumped.writing, "C1");

  const overridden = { ...bumped, reading: "C2" as const, speaking: "B2" as const };
  const spanish = createLanguageProficiencyFromGeneral("Spanish", "Native", "lang-es");

  // 2. Projection omits reading/speaking/writing and formats concisely as `Language (General)`
  const projected = projectLanguagesForResume([spanish, overridden]);
  assert.deepEqual(projected, [
    { language: "Spanish", general: "Native" },
    { language: "English", general: "C1" },
  ]);
  assert.equal(formatResumeLanguagesSummary([spanish, overridden]), "Spanish (Native), English (C1)");

  // 3. Markdown serialization projects candidateLanguages concisely and round-trips
  const baseStructured: StructuredResumeContent = {
    contact: {
      fullName: "Mateo Salgado",
      email: "mateo@example.com",
      phone: "+52 55 0000 0000",
      location: "Mexico City, Mexico",
    },
    summary: "Analytics Engineer.",
    skills: ["SQL", "Python"],
    experience: [],
    education: [],
    projects: [],
    certifications: [],
  };
  const md = serializeStructuredResumeToMarkdown(baseStructured, {
    candidateLanguages: [spanish, overridden],
  });
  assert.ok(md.includes("## Languages"));
  assert.ok(md.includes("Spanish (Native), English (C1)"));
  assert.ok(!md.includes("Reading") && !md.includes("Speaking") && !md.includes("Writing"));
  const parsedBack = parseResumeTextToStructured(md);
  assert.deepEqual(parsedBack.languages, [
    { language: "Spanish", general: "Native" },
    { language: "English", general: "C1" },
  ]);

  // 4. End-to-end Onboarding + Candidate Profile persistence + Active Resume sync isolation
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "mateo@example.com", createPublicUser: true });
    const supabase = store.asUser(user.id);

    const step1Form = new FormData();
    step1Form.set("fullName", "Mateo Salgado");
    step1Form.set("structuredResume", JSON.stringify({ ...baseStructured, languages: projected }));
    step1Form.set("languageProficiencies", JSON.stringify([spanish, overridden]));
    await saveResumeStepDraft(step1Form, { supabase });

    await completeOnboarding(new FormData(), { supabase });

    const afterOnboarding = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(afterOnboarding);
    assert.equal(afterOnboarding.profile.languageProficiencies.length, 2);
    assert.equal(afterOnboarding.profile.languageProficiencies[1].general, "C1");
    assert.equal(afterOnboarding.profile.languageProficiencies[1].reading, "C2");
    assert.equal(afterOnboarding.profile.languageProficiencies[1].speaking, "B2");

    // Syncing Active Resume to Candidate Profile must NOT overwrite Candidate Profile Language Proficiency
    const resumeId = store.tables.resume_profiles[0].id;
    await syncResumeProfileToCandidateProfile(resumeId, { supabase });

    const afterSync = await loadCandidateProfileAndEeo({ supabase });
    assert.equal(afterSync?.profile.languageProficiencies[1].reading, "C2");
    assert.equal(afterSync?.profile.languageProficiencies[1].speaking, "B2");

    // Updating Candidate Profile with a 3rd language persists cleanly
    const french = createLanguageProficiencyFromGeneral("French", "B1", "lang-fr");
    const profileForm = new FormData();
    profileForm.set("fullName", "Mateo Salgado");
    profileForm.set("primaryCitizenship", "MX");
    profileForm.set("applyScope", "specific");
    profileForm.set("applyCountries", "MX");
    profileForm.set("languageProficiencies", JSON.stringify([spanish, overridden, french]));
    await updateCandidateProfile(profileForm, { supabase });

    const afterProfileUpdate = await loadCandidateProfileAndEeo({ supabase });
    assert.equal(afterProfileUpdate?.profile.languageProficiencies.length, 3);
    assert.equal(afterProfileUpdate?.profile.languageProficiencies[2].language, "French");
    assert.equal(afterProfileUpdate?.profile.languageProficiencies[2].general, "B1");
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});
