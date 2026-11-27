import test from "node:test";
import assert from "node:assert/strict";
import { ISO_COUNTRIES } from "../src/lib/countries";
import {
  resolveCountryFlag,
  getCountryFlagSvg,
  isSupportedFlagCode,
} from "../src/lib/country-flags";

const REGIONAL_INDICATOR_RE = /[\u{1F1E6}-\u{1F1FF}]/u;

test("resolves crisp inline SVG flags for all 195 ISO countries", () => {
  for (const country of ISO_COUNTRIES) {
    assert.equal(
      isSupportedFlagCode(country.code),
      true,
      `Expected SVG flag support for ${country.code} (${country.name})`
    );
    const resolved = resolveCountryFlag(country.code);
    assert.equal(resolved.kind, "country");
    if (resolved.kind === "country") {
      assert.equal(resolved.code, country.code);
    }
    const svg = getCountryFlagSvg(country.code);
    assert.ok(svg.includes("<svg"), `Expected inline <svg> for ${country.code}`);
    assert.equal(
      REGIONAL_INDICATOR_RE.test(svg),
      false,
      `Expected zero Unicode flag emoji in SVG for ${country.code}`
    );
  }
});

test("resolves lowercase codes, country names, and Spanish/diacritic aliases", () => {
  assert.deepEqual(resolveCountryFlag("mx"), {
    kind: "country",
    code: "MX",
    name: "Mexico",
  });
  assert.deepEqual(resolveCountryFlag("Mexico"), {
    kind: "country",
    code: "MX",
    name: "Mexico",
  });
  assert.deepEqual(resolveCountryFlag("México"), {
    kind: "country",
    code: "MX",
    name: "Mexico",
  });
  assert.deepEqual(resolveCountryFlag("España"), {
    kind: "country",
    code: "ES",
    name: "Spain",
  });
  assert.deepEqual(resolveCountryFlag("Spain"), {
    kind: "country",
    code: "ES",
    name: "Spain",
  });
  assert.deepEqual(resolveCountryFlag("Estados Unidos"), {
    kind: "country",
    code: "US",
    name: "United States",
  });
});

test("falls back to clean inline globe SVG for Worldwide, Remote, empty, and invalid values", () => {
  for (const input of ["Worldwide", "worldwide", "Remote", "remote", "", "XX", "not-a-country", undefined, null]) {
    const resolved = resolveCountryFlag(input);
    assert.equal(resolved.kind, "globe", `Expected globe fallback for ${String(input)}`);
    const svg = getCountryFlagSvg(input);
    assert.ok(svg.includes("<svg"), `Expected globe <svg> for ${String(input)}`);
    assert.ok(svg.includes('data-flag="globe"'), `Expected globe marker for ${String(input)}`);
    assert.equal(REGIONAL_INDICATOR_RE.test(svg), false);
    assert.equal(svg.includes("🌐"), false);
  }
});
