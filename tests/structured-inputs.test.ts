import test from "node:test";
import assert from "node:assert/strict";
import {
  addLanguageProficiencyRow,
  applyMonthYearUpdate,
  COMMON_LANGUAGE_OPTIONS,
  DEGREE_OPTIONS,
  FIELD_OF_STUDY_OPTIONS,
  formatMonthYearValue,
  getSelectableYears,
  hasCustomLanguageSkillOverrides,
  parseMonthYearString,
  removeLanguageProficiencyRow,
  searchBilingualOptions,
  shouldOfferCustomOption,
  shouldShowProjectedLanguagesFooter,
  updateLanguageProficiencyRowGeneral,
  updateLanguageProficiencyRowSkill,
} from "../src/lib/structured-inputs";

test("parseMonthYearString parses English, Spanish, numeric, year-only, Present, Expected, and preserves custom parsed dates", () => {
  assert.deepEqual(parseMonthYearString("Jan 2022"), {
    month: "Jan",
    year: "2022",
    status: "none",
  });

  assert.deepEqual(parseMonthYearString("Sept 2021"), {
    month: "Sep",
    year: "2021",
    status: "none",
  });

  assert.deepEqual(parseMonthYearString("Ene 2023"), {
    month: "Jan",
    year: "2023",
    status: "none",
  });

  assert.deepEqual(parseMonthYearString("Diciembre 2024"), {
    month: "Dec",
    year: "2024",
    status: "none",
  });

  assert.deepEqual(parseMonthYearString("03/2021"), {
    month: "Mar",
    year: "2021",
    status: "none",
  });

  assert.deepEqual(parseMonthYearString("2022-11"), {
    month: "Nov",
    year: "2022",
    status: "none",
  });

  assert.deepEqual(parseMonthYearString("2020"), {
    month: "",
    year: "2020",
    status: "none",
  });

  assert.deepEqual(parseMonthYearString("Present"), {
    month: "",
    year: "",
    status: "present",
  });

  assert.deepEqual(parseMonthYearString("Actualidad"), {
    month: "",
    year: "",
    status: "present",
  });

  assert.deepEqual(parseMonthYearString("Expected"), {
    month: "",
    year: "",
    status: "expected",
  });

  assert.deepEqual(parseMonthYearString("Expected May 2027"), {
    month: "May",
    year: "2027",
    status: "expected",
  });

  assert.deepEqual(parseMonthYearString("Esperado Dic 2026"), {
    month: "Dec",
    year: "2026",
    status: "expected",
  });

  assert.deepEqual(parseMonthYearString("Expected 2028"), {
    month: "",
    year: "2028",
    status: "expected",
  });

  assert.deepEqual(parseMonthYearString(""), {
    month: "",
    year: "",
    status: "none",
  });

  // Legacy / unusual parsed dates are preserved via rawFallback rather than dropped
  assert.deepEqual(parseMonthYearString("Summer 2023"), {
    month: "",
    year: "",
    status: "none",
    rawFallback: "Summer 2023",
  });
});

test("formatMonthYearValue and applyMonthYearUpdate produce canonical strings and toggle Present/Expected cleanly", () => {
  assert.equal(formatMonthYearValue({ month: "Mar", year: "2023", status: "none" }), "Mar 2023");
  assert.equal(formatMonthYearValue({ month: "", year: "2020", status: "none" }), "2020");
  assert.equal(formatMonthYearValue({ month: "May", year: "2027", status: "present" }), "Present");
  assert.equal(formatMonthYearValue({ month: "", year: "", status: "expected" }), "Expected");
  assert.equal(
    formatMonthYearValue({ month: "May", year: "2027", status: "expected" }),
    "Expected May 2027"
  );
  assert.equal(
    formatMonthYearValue({ month: "", year: "2027", status: "expected" }),
    "Expected 2027"
  );
  assert.equal(
    formatMonthYearValue({ month: "", year: "", status: "none", rawFallback: "Summer 2023" }),
    "Summer 2023"
  );

  // Toggling Present on/off
  assert.equal(applyMonthYearUpdate("Dec 2024", { status: "present" }), "Present");
  assert.equal(applyMonthYearUpdate("Present", { status: "none" }), "");

  // Toggling Expected keeps existing month/year when present
  assert.equal(applyMonthYearUpdate("May 2027", { status: "expected" }), "Expected May 2027");
  assert.equal(applyMonthYearUpdate("Expected May 2027", { status: "none" }), "May 2027");

  // Updating month on year-only date
  assert.equal(applyMonthYearUpdate("2022", { month: "Aug" }), "Aug 2022");
  // Clearing month leaves year intact
  assert.equal(applyMonthYearUpdate("Aug 2022", { month: "" }), "2022");
  // Updating year on legacy fallback replaces fallback cleanly
  assert.equal(applyMonthYearUpdate("Summer 2023", { year: "2023", month: "Jun" }), "Jun 2023");
});

test("getSelectableYears returns descending range including future expected years and any outlier parsed year", () => {
  const years = getSelectableYears(2026, 1955);
  assert.equal(years[0], 2036);
  assert.ok(years.includes(2026));
  assert.ok(years.includes(1960));
  assert.equal(years[years.length - 1], 1955);
});

test("bilingual Degree & Field of Study catalogs match EN/ES terms diacritic-insensitively and allow custom free-text fallback", () => {
  assert.ok(DEGREE_OPTIONS.length >= 12);
  assert.ok(FIELD_OF_STUDY_OPTIONS.length >= 20);
  assert.ok(COMMON_LANGUAGE_OPTIONS.length >= 10);

  // Spanish without diacritics matches Ingeniería
  const ingMatches = searchBilingualOptions(DEGREE_OPTIONS, "ingenieria");
  assert.ok(
    ingMatches.some((opt) => opt.value.includes("Ingeniería")),
    `Expected Ingeniería in matches: ${JSON.stringify(ingMatches.map((m) => m.value))}`
  );

  // Abbreviation search matches Bachelor of Science
  const bsMatches = searchBilingualOptions(DEGREE_OPTIONS, "B.S.");
  assert.ok(bsMatches.some((opt) => opt.value.includes("Bachelor of Science")));

  // Spanish query matches English Data Science and Spanish Ciencia de Datos
  const dsMatches = searchBilingualOptions(FIELD_OF_STUDY_OPTIONS, "ciencia de datos");
  assert.ok(dsMatches.some((opt) => opt.value === "Data Science"));
  assert.ok(dsMatches.some((opt) => opt.value === "Ciencia de Datos"));

  // Spanish query matches Computer Science
  const csMatches = searchBilingualOptions(FIELD_OF_STUDY_OPTIONS, "computacion");
  assert.ok(csMatches.some((opt) => opt.value === "Computer Science"));

  // Exact match (even without diacritics) does not show duplicate custom option; novel value DOES
  assert.equal(shouldOfferCustomOption(DEGREE_OPTIONS, "Maestria"), false);
  assert.equal(shouldOfferCustomOption(DEGREE_OPTIONS, "Diplôme d'Ingénieur"), true);
  assert.equal(shouldOfferCustomOption(FIELD_OF_STUDY_OPTIONS, "Quantum Robotics"), true);
  assert.equal(shouldOfferCustomOption(FIELD_OF_STUDY_OPTIONS, "   "), false);

  // Language catalog matches Spanish & English names
  const esLangMatches = searchBilingualOptions(COMMON_LANGUAGE_OPTIONS, "espanol");
  assert.ok(esLangMatches.some((opt) => opt.value === "Spanish"));
});

test("Language Proficiency row helpers default Reading/Speaking/Writing from General, allow per-skill overrides, prevent duplicates, and delete cleanly", () => {
  // Adding a language defaults all 4 CEFR skills to General
  let rows = addLanguageProficiencyRow([], "Spanish", "Native");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].language, "Spanish");
  assert.equal(rows[0].general, "Native");
  assert.equal(rows[0].reading, "Native");
  assert.equal(rows[0].speaking, "Native");
  assert.equal(rows[0].writing, "Native");
  assert.equal(hasCustomLanguageSkillOverrides(rows[0]), false);

  // Duplicate language (case/diacritic insensitive) is ignored
  const afterDup = addLanguageProficiencyRow(rows, "spanish", "C1");
  assert.equal(afterDup.length, 1);

  // Add second language
  rows = addLanguageProficiencyRow(rows, "English", "B2");
  assert.equal(rows.length, 2);
  const engId = rows[1].id;

  // Selecting General updates Reading, Speaking, and Writing to match
  rows = updateLanguageProficiencyRowGeneral(rows, engId, "C1");
  assert.equal(rows[1].general, "C1");
  assert.equal(rows[1].reading, "C1");
  assert.equal(rows[1].speaking, "C1");
  assert.equal(rows[1].writing, "C1");
  assert.equal(hasCustomLanguageSkillOverrides(rows[1]), false);

  // Independent per-skill override only modifies the targeted skill
  rows = updateLanguageProficiencyRowSkill(rows, engId, "reading", "C2");
  rows = updateLanguageProficiencyRowSkill(rows, engId, "writing", "B2");
  assert.equal(rows[1].general, "C1");
  assert.equal(rows[1].reading, "C2");
  assert.equal(rows[1].speaking, "C1");
  assert.equal(rows[1].writing, "B2");
  assert.equal(hasCustomLanguageSkillOverrides(rows[1]), true);

  // Updating General again re-defaults Reading/Speaking/Writing to match the new General
  rows = updateLanguageProficiencyRowGeneral(rows, engId, "B1");
  assert.equal(rows[1].general, "B1");
  assert.equal(rows[1].reading, "B1");
  assert.equal(rows[1].speaking, "B1");
  assert.equal(rows[1].writing, "B1");
  assert.equal(hasCustomLanguageSkillOverrides(rows[1]), false);

  // Delete row cleanly
  rows = removeLanguageProficiencyRow(rows, engId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].language, "Spanish");
});

test("shouldShowProjectedLanguagesFooter shows concise preview only when languages exist and markdown lacks a Languages section", () => {
  const langs = [
    { language: "Spanish", general: "Native" as const },
    { language: "English", general: "C1" as const },
  ];
  assert.equal(
    shouldShowProjectedLanguagesFooter("# Ana\n\n## Experience\n### Analyst", langs),
    true
  );
  assert.equal(
    shouldShowProjectedLanguagesFooter("# Ana\n\n## Languages\n- Spanish (Native)", langs),
    false
  );
  assert.equal(
    shouldShowProjectedLanguagesFooter("# Ana\n\n## Idiomas\n- Español (Native)", langs),
    false
  );
  assert.equal(
    shouldShowProjectedLanguagesFooter("# Ana\n\n## Experience\n### Analyst", []),
    false
  );
});

test("Expected dates and Certifications add/edit/delete round-trip through paper sync, profile summary, and ATS Vector PDF", async () => {
  const {
    buildCvPdfExport,
    createEmptyCertificationEntry,
    syncPaperToStructured,
    syncStructuredToPaper,
  } = await import("../src/lib/cv-workspace");
  const { summarizeSyncedCareer } = await import("../src/lib/profile-view");
  const { PDFParse } = await import("pdf-parse");

  const cert = {
    ...createEmptyCertificationEntry(1),
    name: "AWS Certified Data Engineer – Associate",
    issuer: "Amazon Web Services",
    issueDate: "Feb 2025",
    expirationDate: "Expected Feb 2028",
    credentialId: "AWS-DEA-9001",
    url: "https://aws.amazon.com/verify/9001",
  };

  const initial = {
    contact: {
      fullName: "Camila Mendoza",
      email: "camila@example.com",
      phone: "+52 55 8888 1234",
      location: "Mexico City, Mexico",
    },
    summary: "Analytics Engineer focused on cloud data pipelines.",
    skills: ["SQL", "Python", "dbt"],
    experience: [
      {
        id: "exp-1",
        title: "Analytics Engineer",
        company: "Clip",
        location: "Mexico City, Mexico",
        startDate: "Jan 2023",
        endDate: "Present",
        current: true,
        bullets: ["Built dbt data models serving finance teams."],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "Tecnológico de Monterrey",
        degree: "Master of Science (M.S.)",
        field: "Data Science",
        startDate: "Aug 2024",
        endDate: "Expected May 2027",
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "MX Mobility Forecast",
        role: "Creator",
        startDate: "Jan 2025",
        endDate: "Present",
        bullets: ["Forecasted transit demand across CDMX."],
      },
    ],
    certifications: [cert],
  };

  const markdown = syncStructuredToPaper(initial);
  const roundTripped = syncPaperToStructured(markdown, initial);

  assert.equal(roundTripped.education[0].startDate, "Aug 2024");
  assert.equal(roundTripped.education[0].endDate, "Expected May 2027");
  assert.equal(roundTripped.certifications?.length, 1);
  assert.equal(roundTripped.certifications?.[0].id, cert.id);
  assert.equal(roundTripped.certifications?.[0].name, "AWS Certified Data Engineer – Associate");
  assert.equal(roundTripped.certifications?.[0].issueDate, "Feb 2025");
  assert.equal(roundTripped.certifications?.[0].expirationDate, "Expected Feb 2028");

  // Delete certification and verify removal round-trips cleanly
  const withoutCert = { ...roundTripped, certifications: [] };
  const markdownWithoutCert = syncStructuredToPaper(withoutCert);
  assert.equal(markdownWithoutCert.includes("## Certifications"), false);
  const parsedWithoutCert = syncPaperToStructured(markdownWithoutCert, withoutCert);
  assert.equal(parsedWithoutCert.certifications?.length ?? 0, 0);

  // Synced career summary counts certifications
  const summary = summarizeSyncedCareer({
    headline: "",
    summary: "",
    skills: [],
    experience: [],
    education: [],
    projects: [],
    certifications: [cert],
  });
  assert.equal(summary.certificationsCount, 1);
  assert.equal(summary.hasContent, true);

  // ATS Vector PDF renders Certifications + concise Language (General) only (no 4-skill breakdown)
  const candidateLanguages = [
    {
      id: "lang-es",
      language: "Spanish",
      general: "Native" as const,
      reading: "Native" as const,
      speaking: "Native" as const,
      writing: "Native" as const,
    },
    {
      id: "lang-en",
      language: "English",
      general: "C1" as const,
      reading: "C2" as const,
      speaking: "B2" as const,
      writing: "C1" as const,
    },
  ];
  const { doc } = buildCvPdfExport(
    {
      name: "Camila Mendoza CV",
      targetRole: "Analytics Engineer",
      content: markdown,
      structuredContent: initial,
      parsedSkills: initial.skills,
    },
    { candidateLanguages }
  );
  const buffer = Buffer.from(doc.output("arraybuffer"));
  const parser = new PDFParse({ data: buffer });
  const parsedPdf = await parser.getText();
  await parser.destroy();
  const pdfText = parsedPdf.text;

  assert.ok(pdfText.includes("CERTIFICATIONS"), "Expected CERTIFICATIONS heading in PDF");
  assert.ok(pdfText.includes("AWS Certified Data Engineer"), "Expected certification name in PDF");
  assert.ok(pdfText.includes("Expected May 2027"), "Expected graduation date in PDF");
  assert.ok(pdfText.includes("LANGUAGES"), "Expected LANGUAGES heading in PDF");
  assert.ok(pdfText.includes("Spanish (Native)"), "Expected Spanish (Native) in PDF");
  assert.ok(pdfText.includes("English (C1)"), "Expected English (C1) in PDF");
  assert.equal(pdfText.includes("C2"), false, "Sub-skill Reading C2 must not leak onto ATS Vector PDF");
  assert.equal(pdfText.includes("B2"), false, "Sub-skill Speaking B2 must not leak onto ATS Vector PDF");
});

test("completeOnboarding projects 4-dimension Language Proficiency onto the Active Resume as concise Language (General)", async () => {
  const { randomBytes } = await import("node:crypto");
  const { createInMemorySupabaseStore, seedAuthUser } = await import("./helpers/in-memory-supabase");
  const { completeOnboarding, saveResumeStepDraft } = await import("../src/lib/onboarding-service");

  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "onboarding-lang@example.com", createPublicUser: true });
    const supabase = store.asUser(user.id);

    const step1 = new FormData();
    step1.set("fullName", "Diego Ríos");
    step1.set("email", "onboarding-lang@example.com");
    step1.set("location", "Guadalajara, Mexico");
    step1.set(
      "languageProficiencies",
      JSON.stringify([
        { id: "l1", language: "Spanish", general: "Native", reading: "Native", speaking: "Native", writing: "Native" },
        { id: "l2", language: "English", general: "C1", reading: "C2", speaking: "B2", writing: "C1" },
      ])
    );
    await saveResumeStepDraft(step1, { supabase });

    await completeOnboarding(new FormData(), { supabase });

    const resumeRows = store.tables.resume_profiles.filter((r) => r.user_id === user.id);
    assert.equal(resumeRows.length, 1);
    const structured = resumeRows[0].structured_content as { languages?: Array<{ language: string; general: string }> };
    assert.deepEqual(structured.languages, [
      { language: "Spanish", general: "Native" },
      { language: "English", general: "C1" },
    ]);
    assert.ok(resumeRows[0].content.includes("Spanish (Native)"));
    assert.ok(resumeRows[0].content.includes("English (C1)"));
    assert.equal(resumeRows[0].content.includes("C2"), false);

    // loadCandidateLanguages reads persisted 4-dimension CEFR entries for CV editor projection
    const { loadCandidateLanguages } = await import("../src/lib/profile-service");
    const loadedLanguages = await loadCandidateLanguages({ supabase });
    assert.equal(loadedLanguages.length, 2);
    assert.equal(loadedLanguages[1].general, "C1");
    assert.equal(loadedLanguages[1].reading, "C2");
    assert.equal(loadedLanguages[1].speaking, "B2");
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("mergeParsedLanguageProficiencies dedupes case-insensitively, preserves user sub-skills, and persists via mergeCandidateProfileLanguages", async () => {
  const { mergeParsedLanguageProficiencies } = await import("../src/lib/structured-inputs");
  const { mergeCandidateProfileLanguages, loadCandidateLanguages } = await import(
    "../src/lib/profile-service"
  );
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );

  const existing = [
    {
      id: "lang-english",
      language: "English",
      general: "C1" as const,
      reading: "C2" as const,
      speaking: "B2" as const,
      writing: "C1" as const,
    },
  ];

  const parsed = [
    {
      id: "parsed-1",
      language: "english",
      general: "B2" as const,
      reading: "B2" as const,
      speaking: "B2" as const,
      writing: "B2" as const,
    },
    {
      id: "parsed-2",
      language: "French",
      general: "B1" as const,
      reading: "B1" as const,
      speaking: "B1" as const,
      writing: "B1" as const,
    },
    {
      id: "parsed-3",
      language: "FRENCH",
      general: "A2" as const,
      reading: "A2" as const,
      speaking: "A2" as const,
      writing: "A2" as const,
    },
  ];

  const merged = mergeParsedLanguageProficiencies(existing, parsed);
  assert.equal(merged.length, 2);
  // Existing English entry and its custom reading/speaking overrides are preserved verbatim
  assert.deepEqual(merged[0], existing[0]);
  // New French entry is appended once
  assert.equal(merged[1].language, "French");
  assert.equal(merged[1].general, "B1");
  assert.equal(merged[1].reading, "B1");

  // Persist into Candidate Profile without touching contact PII or citizenship
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "cv-lang-merge@example.com",
    createPublicUser: true,
  });
  store.tables.profiles.push({
    id: "prof-lang-1",
    user_id: user.id,
    full_name: "Ana Sofía",
    headline: "Data Analyst",
    city: "CDMX",
    region: "CDMX",
    country: "Mexico",
    linkedin: null,
    phone_encrypted: { iv: "1", tag: "2", ciphertext: "3", version: 1 },
    address_encrypted: null,
    primary_citizenship: "MX",
    secondary_citizenship: null,
    apply_scope: "specific",
    apply_countries: ["MX"],
    hide_restricted_citizenship_jobs: false,
    employment_types: [],
    languages_json: existing,
    synced_resume_id: null,
    synced_career_json: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  const supabase = store.asUser(user.id);
  const saved = await mergeCandidateProfileLanguages(parsed, { supabase });
  assert.equal(saved.length, 2);
  assert.equal(saved[0].reading, "C2");
  assert.equal(saved[1].language, "French");

  const reloaded = await loadCandidateLanguages({ supabase });
  assert.equal(reloaded.length, 2);
  assert.equal(reloaded[0].reading, "C2");
  assert.equal(reloaded[1].language, "French");
  // Contact PII & citizenship remain untouched
  assert.deepEqual(store.tables.profiles[0].phone_encrypted, {
    iv: "1",
    tag: "2",
    ciphertext: "3",
    version: 1,
  });
  assert.equal(store.tables.profiles[0].primary_citizenship, "MX");
});
