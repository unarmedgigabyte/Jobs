import test from "node:test";
import assert from "node:assert/strict";
import {
  COUNTRIES,
  MX_STATES,
  US_STATES,
  DEGREES,
  CEFR_LEVELS,
  GENDER,
  RACE_ETHNICITY,
  VETERAN_STATUS,
  DISABILITY_STATUS,
  areEquivalent,
  normalizedMatch,
  detectFieldCategory,
  normalizePhone,
  formatPhoneLike,
  splitFullName,
  resolveLanguageLevel,
  resolveCitizenshipAnswer,
} from "../extension/lib/normalize.js";

test("Slice 1: normalizes countries, Mexican & US states, and degrees across English/Spanish aliases", () => {
  assert.equal(areEquivalent("MX", "Mexico"), true);
  assert.equal(areEquivalent("México", "MEX"), true);
  assert.equal(areEquivalent("CDMX", "Ciudad de México"), true);
  assert.equal(areEquivalent("CDMX", "Mexico City"), true);
  assert.equal(areEquivalent("NL", "Nuevo León"), true);
  assert.equal(areEquivalent("CA", "California"), true);
  assert.equal(areEquivalent("B.S.", "Bachelor's Degree"), true);
  assert.equal(areEquivalent("Licenciatura", "Bachelor"), true);

  const countryOptions = ["United States", "Canada", "Mexico", "Spain"];
  assert.equal(normalizedMatch(countryOptions, "MX", [COUNTRIES]), 2);

  const mxStateOptions = ["Jalisco", "Nuevo León", "Ciudad de México", "Querétaro"];
  assert.equal(normalizedMatch(mxStateOptions, "CDMX", [MX_STATES]), 2);
  assert.equal(normalizedMatch(mxStateOptions, "NL", [MX_STATES]), 1);

  const usStateOptions = ["New York", "Texas", "California"];
  assert.equal(normalizedMatch(usStateOptions, "CA", [US_STATES]), 2);

  const degreeOptions = ["High School", "Bachelor's Degree", "Master's Degree", "PhD"];
  assert.equal(normalizedMatch(degreeOptions, "B.S.", [DEGREES]), 1);
  assert.equal(normalizedMatch(degreeOptions, "Maestría", [DEGREES]), 2);
});

test("Slice 1: maps 4-dimension CEFR Language Proficiency and Citizenship / work authorization accurately", () => {
  const languages = [
    {
      language: "English",
      general: "C1",
      reading: "C2",
      speaking: "B2",
      writing: "C1",
    },
    {
      language: "Spanish",
      general: "Native",
      reading: "Native",
      speaking: "Native",
      writing: "Native",
    },
  ];

  // Resolves specific dimension (speaking vs reading vs general)
  assert.equal(resolveLanguageLevel(languages, "English", "speaking"), "B2");
  assert.equal(resolveLanguageLevel(languages, "English", "reading"), "C2");
  assert.equal(resolveLanguageLevel(languages, "English", "general"), "C1");
  assert.equal(resolveLanguageLevel(languages, "Español", "general"), "Native");

  // Matches ATS dropdown proficiency options via CEFR_LEVELS
  const atsProficiencyOptions = [
    "Beginner (A1)",
    "Intermediate (B1)",
    "Upper Intermediate (B2)",
    "Full Professional / Fluent (C1)",
    "Native or Bilingual",
  ];
  assert.equal(
    normalizedMatch(atsProficiencyOptions, "C1", [CEFR_LEVELS]),
    3
  );
  assert.equal(
    normalizedMatch(atsProficiencyOptions, "Native", [CEFR_LEVELS]),
    4
  );

  // Citizenship & work authorization resolution
  const profile = {
    primaryCitizenship: "MX",
    secondaryCitizenship: "ES",
    country: "Mexico",
    applyCountries: ["MX", "US"],
  };

  assert.equal(
    resolveCitizenshipAnswer(
      profile,
      { label: "Country of Citizenship" },
      ["United States", "Mexico", "Spain"]
    ),
    "Mexico"
  );
  assert.equal(
    resolveCitizenshipAnswer(
      profile,
      { label: "Are you legally authorized to work in Mexico?" },
      ["Yes", "No"]
    ),
    "Yes"
  );
  assert.equal(
    resolveCitizenshipAnswer(
      profile,
      { label: "Will you now or in the future require visa sponsorship to work in the United States?" },
      ["Yes", "No"]
    ),
    "Yes"
  );
  assert.equal(
    resolveCitizenshipAnswer(
      profile,
      { label: "Will you require sponsorship to work in Mexico?" },
      ["Yes", "No"]
    ),
    "No"
  );
});

test("Slice 1: normalizes localized EEO synonyms, phone formatting (avoiding double country codes), and full name splitting", () => {
  assert.equal(
    normalizedMatch(["Male", "Female", "Non-binary", "Decline to self-identify"], "Woman", [GENDER]),
    1
  );
  assert.equal(
    normalizedMatch(
      ["Hispanic or Latino", "White", "Asian", "Prefer not to say"],
      "Latina",
      [RACE_ETHNICITY]
    ),
    0
  );
  assert.equal(
    normalizedMatch(
      ["I am a protected veteran", "I am not a protected veteran", "Decline"],
      "Not a veteran",
      [VETERAN_STATUS]
    ),
    1
  );
  assert.equal(
    normalizedMatch(
      ["Yes, I have a disability", "No, I do not have a disability", "Prefer not to answer"],
      "No",
      [DISABILITY_STATUS]
    ),
    1
  );

  const detectedTables = detectFieldCategory(["Race or Ethnicity", "eeo_race"]);
  assert.ok(detectedTables.includes(RACE_ETHNICITY));

  // Phone normalization & stripping country code when separate dial-code dropdown exists
  assert.equal(normalizePhone("+52 (55) 1234-5678"), "525512345678");
  assert.equal(
    formatPhoneLike("+52 55 1234 5678", "(XXX) XXX-XXXX", {
      stripCountryCode: true,
    }),
    "(551) 234-5678"
  );
  assert.equal(
    formatPhoneLike("+1 (415) 555-0199", "___-___-____", {
      stripCountryCode: true,
    }),
    "415-555-0199"
  );

  // Name splitting
  assert.deepEqual(splitFullName("Sofia Garza Morales"), {
    firstName: "Sofia",
    lastName: "Garza Morales",
  });
  assert.deepEqual(splitFullName("Madonna"), {
    firstName: "Madonna",
    lastName: "",
  });
});
