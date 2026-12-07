import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as Record<string, unknown>).React = React;
import {
  DEFAULT_SCREENING_DEFAULTS,
  normalizeScreeningDefaults,
  SCREENING_DEFAULT_FIELDS,
  type ScreeningDefaults,
} from "../src/lib/screening-defaults";
import { ProfileWorkspace } from "../src/components/profile/ProfileWorkspace";

test("DEFAULT_SCREENING_DEFAULTS provides the 8 expected ATS screening defaults", () => {
  const expected: ScreeningDefaults = {
    age18Plus: true,
    meetsBasicQualifications: true,
    acceptPrivacyNotice: true,
    workedHereBefore: false,
    relativesAtCompany: false,
    governmentOfficial: false,
    previousEmployerRestriction: false,
    activeInfonavitFonacotLoan: false,
  };

  assert.deepEqual(DEFAULT_SCREENING_DEFAULTS, expected);
  assert.equal(SCREENING_DEFAULT_FIELDS.length, 8);
});

test("normalizeScreeningDefaults falls back to defaults for null, partial, or invalid inputs", () => {
  assert.deepEqual(normalizeScreeningDefaults(null), DEFAULT_SCREENING_DEFAULTS);
  assert.deepEqual(normalizeScreeningDefaults(undefined), DEFAULT_SCREENING_DEFAULTS);
  assert.deepEqual(normalizeScreeningDefaults("invalid"), DEFAULT_SCREENING_DEFAULTS);

  assert.deepEqual(
    normalizeScreeningDefaults({
      age18Plus: false,
      workedHereBefore: "Yes",
      activeInfonavitFonacotLoan: "true",
      acceptPrivacyNotice: "no",
      governmentOfficial: "not-a-boolean",
    }),
    {
      age18Plus: false,
      meetsBasicQualifications: true,
      acceptPrivacyNotice: false,
      workedHereBefore: true,
      relativesAtCompany: false,
      governmentOfficial: false,
      previousEmployerRestriction: false,
      activeInfonavitFonacotLoan: true,
    }
  );
});

test("ProfileWorkspace renders editable Screening Defaults section with all 8 fields and hidden JSON payload", () => {
  const customDefaults: ScreeningDefaults = {
    ...DEFAULT_SCREENING_DEFAULTS,
    workedHereBefore: true,
    activeInfonavitFonacotLoan: true,
  };

  const html = renderToStaticMarkup(
    React.createElement(ProfileWorkspace, {
      profile: {
        fullName: "Ana Sofía Peña",
        address: "",
        city: "Monterrey",
        region: "Nuevo León",
        country: "Mexico",
        phone: "",
        headline: "Data Analyst",
        linkedin: "",
        primaryCitizenship: "MX",
        secondaryCitizenship: "",
        applyScope: "specific",
        applyCountries: ["MX"],
        hideRestrictedCitizenshipJobs: false,
        employmentTypes: ["Full-time"],
        languageProficiencies: [],
        screeningDefaults: customDefaults,
        syncedResumeId: null,
        syncedCareer: null,
      },
      eeo: {
        gender: "",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      },
      action: () => {},
    })
  );

  assert.match(html, /id="screening-defaults"/);
  assert.match(html, /Screening Defaults/);
  assert.match(html, /name="screeningDefaults"/);
  assert.ok(html.includes(JSON.stringify(customDefaults).replaceAll('"', "&quot;")));

  for (const field of SCREENING_DEFAULT_FIELDS) {
    assert.ok(
      html.includes(field.label.replaceAll("&", "&amp;")),
      `Expected Screening Defaults UI to render "${field.label}"`
    );
  }
});
