import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ISO_COUNTRIES } from "../src/lib/countries";
import {
  resolveCountryFlag,
  getCountryFlagSvg,
  isSupportedFlagCode,
} from "../src/lib/country-flags";
import { getCountryFlagUrl } from "../src/lib/country-flag-resolver";
import { handleGetCountryFlag } from "../src/lib/flag-handler";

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

test("getCountryFlagUrl maps supported countries and aliases to /api/flags/[code] and globe to null", () => {
  assert.equal(getCountryFlagUrl("MX"), "/api/flags/MX");
  assert.equal(getCountryFlagUrl("es"), "/api/flags/ES");
  assert.equal(getCountryFlagUrl("España"), "/api/flags/ES");
  assert.equal(getCountryFlagUrl("Estados Unidos"), "/api/flags/US");
  assert.equal(getCountryFlagUrl("Worldwide"), null);
  assert.equal(getCountryFlagUrl("Remote"), null);
  assert.equal(getCountryFlagUrl("XX"), null);
  assert.equal(getCountryFlagUrl(""), null);
});

test("GET /api/flags/[code] serves immutable crisp SVG for all 195 ISO states and 404 for invalid codes", async () => {
  for (const country of ISO_COUNTRIES) {
    const res = await handleGetCountryFlag(country.code);
    assert.equal(res.status, 200, `Expected 200 for ${country.code}`);
    assert.equal(res.headers.get("content-type"), "image/svg+xml; charset=utf-8");
    assert.match(res.headers.get("cache-control") ?? "", /immutable/);
    const body = await res.text();
    assert.ok(body.includes("<svg"), `Expected SVG payload for ${country.code}`);
    assert.equal(REGIONAL_INDICATOR_RE.test(body), false);
  }

  // Case-insensitive and optional .svg suffix
  const lower = await handleGetCountryFlag("mx");
  assert.equal(lower.status, 200);
  const withExt = await handleGetCountryFlag("mx.svg");
  assert.equal(withExt.status, 200);

  // Invalid or traversal inputs rejected with 404
  for (const bad of ["", "XX", "ZZ", "invalid", "../etc/passwd", "MX/../../etc"]) {
    const res = await handleGetCountryFlag(bad);
    assert.equal(res.status, 404, `Expected 404 for invalid flag code "${bad}"`);
  }
});

test("CountryFlag client component avoids eager full-library country-flag-icons SVG bundle import", () => {
  const src = readFileSync(
    join(process.cwd(), "src", "components", "geo", "CountryFlag.tsx"),
    "utf8"
  );
  assert.equal(
    /country-flag-icons\/(react|string)/.test(src),
    false,
    "CountryFlag must not eagerly import country-flag-icons/react or country-flag-icons/string into client bundles"
  );
  assert.ok(
    src.includes("getCountryFlagUrl") || src.includes("/api/flags/"),
    "CountryFlag must load country flags on demand via /api/flags/[code]"
  );
});
