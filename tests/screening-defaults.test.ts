import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as Record<string, unknown>).React = React;
import {
  DEFAULT_SCREENING_DEFAULTS,
  normalizeCompanyExceptionList,
  normalizeCompanyNameForScreening,
  normalizeScreeningDefaults,
  resolveScreeningDefaultForCompany,
  resolveScreeningDefaultsForCompany,
  SCREENING_DEFAULT_FIELDS,
  type ScreeningDefaults,
} from "../src/lib/screening-defaults";
import { SUPABASE_MIGRATION_FILES } from "../scripts/setup-supabase-db";
import { ProfileWorkspace } from "../src/components/profile/ProfileWorkspace";

test("DEFAULT_SCREENING_DEFAULTS provides global defaults and empty company-scoped exception lists", () => {
  const expected: ScreeningDefaults = {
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
  };

  assert.deepEqual(DEFAULT_SCREENING_DEFAULTS, expected);
  assert.equal(SCREENING_DEFAULT_FIELDS.length, 8);
});

test("normalizeScreeningDefaults falls back to defaults and normalizes company exception lists", () => {
  assert.deepEqual(normalizeScreeningDefaults(null), DEFAULT_SCREENING_DEFAULTS);
  assert.deepEqual(normalizeScreeningDefaults(undefined), DEFAULT_SCREENING_DEFAULTS);
  assert.deepEqual(normalizeScreeningDefaults("invalid"), DEFAULT_SCREENING_DEFAULTS);

  assert.deepEqual(
    normalizeScreeningDefaults({
      age18Plus: false,
      workedHereBefore: "Yes",
      activeInfonavitFonacotLoan: "true",
      privacyNoticeConsent: "no",
      governmentOfficial: "not-a-boolean",
      workedAtCompanies: ["  Konfío  ", "konfio", "Kavak S.A.P.I. de C.V.", "", "Kavak"],
      relativesAtCompanies: "Mercado Libre, BBVA\nmercado libre ; ",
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
      workedAtCompanies: ["Konfío", "Kavak S.A.P.I. de C.V."],
      relativesAtCompanies: ["Mercado Libre", "BBVA"],
    }
  );

  assert.deepEqual(
    normalizeCompanyExceptionList(["  Google LLC ", "google", "Stripe, Inc.", "Stripe"]),
    ["Google LLC", "Stripe, Inc."]
  );
  assert.equal(normalizeCompanyNameForScreening("Konfío S.A.P.I. de C.V."), "konfio");
  assert.equal(normalizeCompanyNameForScreening("Stripe, Inc."), "stripe");
});

test("resolveScreeningDefaultForCompany and resolveScreeningDefaultsForCompany evaluate company-scoped exceptions deterministically", () => {
  const defaults = normalizeScreeningDefaults({
    workedHereBefore: false,
    relativesAtCompany: false,
    workedAtCompanies: ["Konfío", "Apple", "Nu"],
    relativesAtCompanies: ["Mercado Libre", "BBVA"],
  });

  // Unlisted or missing company uses global defaults
  assert.equal(resolveScreeningDefaultForCompany(defaults, "workedHereBefore", null), false);
  assert.equal(resolveScreeningDefaultForCompany(defaults, "workedHereBefore", "Stripe"), false);
  assert.equal(resolveScreeningDefaultForCompany(defaults, "relativesAtCompany", "Stripe"), false);

  // Listed companies match across accents, legal suffixes, and regional suffixes
  assert.equal(
    resolveScreeningDefaultForCompany(defaults, "workedHereBefore", "Konfío S.A.P.I. de C.V."),
    true
  );
  assert.equal(resolveScreeningDefaultForCompany(defaults, "workedHereBefore", "konfio"), true);
  assert.equal(resolveScreeningDefaultForCompany(defaults, "workedHereBefore", "Nu Mexico"), true);
  assert.equal(
    resolveScreeningDefaultForCompany(defaults, "relativesAtCompany", "Mercado Libre México"),
    true
  );
  assert.equal(resolveScreeningDefaultForCompany(defaults, "relativesAtCompany", "BBVA Bancomer"), true);

  // Avoid false substring matches on unrelated company names
  assert.equal(resolveScreeningDefaultForCompany(defaults, "workedHereBefore", "Pineapple Labs"), false);
  assert.equal(resolveScreeningDefaultForCompany(defaults, "workedHereBefore", "Menu Technologies"), false);

  // Full resolution map for a company with prior employment only
  assert.deepEqual(resolveScreeningDefaultsForCompany(defaults, "Konfío S.A.P.I. de C.V."), {
    age18Plus: true,
    meetsBasicQualifications: true,
    acceptPrivacyNotice: true,
    workedHereBefore: true,
    relativesAtCompany: false,
    governmentOfficial: false,
    previousEmployerRestriction: false,
    activeInfonavitFonacotLoan: false,
  });

  // Global true remains true for any company
  const alwaysYes = normalizeScreeningDefaults({ workedHereBefore: true, workedAtCompanies: [] });
  assert.equal(resolveScreeningDefaultForCompany(alwaysYes, "workedHereBefore", "Any Corp"), true);
});

test("additive migration for company-scoped Screening Defaults exists and is registered in setup-supabase-db.ts", () => {
  const migrationRel = "supabase/migrations/20261211000001_screening_defaults_company_exceptions.sql";
  const sql = readFileSync(join(process.cwd(), migrationRel), "utf8");

  assert.match(sql, /ALTER\s+TABLE\s+profiles/i);
  assert.match(sql, /screening_defaults_json/i);
  assert.match(sql, /workedAtCompanies/);
  assert.match(sql, /relativesAtCompanies/);
  assert.doesNotMatch(sql, /CREATE\s+TABLE/i);

  assert.ok(
    (SUPABASE_MIGRATION_FILES as readonly string[]).includes(migrationRel),
    "SUPABASE_MIGRATION_FILES must register the company-scoped Screening Defaults migration"
  );
});

test("ProfileWorkspace renders editable company-scoped Screening Defaults and omits removed subsection descriptions and internal badges", () => {
  const customDefaults: ScreeningDefaults = {
    ...DEFAULT_SCREENING_DEFAULTS,
    workedHereBefore: false,
    relativesAtCompany: false,
    activeInfonavitFonacotLoan: true,
    workedAtCompanies: ["Konfío", "Kavak"],
    relativesAtCompanies: ["Mercado Libre"],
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
    assert.ok(
      !html.includes(field.description),
      `Expected verbose Screening Defaults helper description "${field.description}" to be removed`
    );
  }

  // Company-scoped exception lists are rendered and editable
  assert.match(html, /Konfío/);
  assert.match(html, /Kavak/);
  assert.match(html, /Mercado Libre/);
  assert.match(html, /id="screening-exception-workedAtCompanies"/);
  assert.match(html, /id="screening-exception-relativesAtCompanies"/);

  // Removed internal badges must not appear
  for (const removedBadge of [
    "Encrypted PII",
    "CEFR Grid",
    "Extension Synced",
    "Isolated Store",
  ]) {
    assert.ok(
      !html.includes(removedBadge),
      `Expected internal badge "${removedBadge}" to be removed from Candidate Profile`
    );
  }

  // Removed subsection helper descriptions must not appear
  for (const removedDescription of [
    "Manage your encrypted contact details",
    "Phone and street address are encrypted at rest with AES-256-GCM.",
    "Used to personalize Job Postings",
    "CEFR levels (A1",
    "Pre-configured answers to common ATS screening questions",
    "Stored encrypted in an isolated table",
    "select a city or country to auto-fill below",
    "encrypted, leave blank to clear",
  ]) {
    assert.ok(
      !html.includes(removedDescription),
      `Expected helper description "${removedDescription}" to be removed from Candidate Profile`
    );
  }
});
