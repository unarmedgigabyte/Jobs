import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ISO_COUNTRIES,
  getCountryByCode,
  getCountryName,
  getCountryFlag,
  searchCountries,
} from "../src/lib/countries";
import { computeVirtualWindow } from "../src/lib/virtual-list";

test("ISO dataset covers 195 sovereign states and flags", () => {
  assert.equal(ISO_COUNTRIES.length, 195);
  assert.equal(new Set(ISO_COUNTRIES.map((country) => country.code)).size, 195);
  assert.equal(getCountryByCode("mx")?.name, "Mexico");
  assert.equal(getCountryName("US"), "United States");

  // Country flags
  assert.equal(getCountryFlag("MX"), "🇲🇽");
  assert.equal(getCountryFlag("US"), "🇺🇸");
  assert.equal(getCountryFlag("Mexico"), "🇲🇽");

  // Search by letter e.g. "M" suggests Mexico, Morocco, etc.
  const mCountries = searchCountries("m");
  const countryNames = mCountries.map((c) => c.name);
  assert.ok(countryNames.includes("Mexico"));
  assert.ok(countryNames.includes("Morocco"));

  // Diacritic and Spanish alias search
  assert.equal(searchCountries("España")[0]?.code, "ES");
  assert.equal(searchCountries("México")[0]?.code, "MX");
  assert.equal(searchCountries("Estados Unidos")[0]?.code, "US");
});

test("computeVirtualWindow caps mounted country rows while preserving full 195-item scrollability", () => {
  const itemHeight = 36;
  const viewportHeight = 240;
  const totalCount = ISO_COUNTRIES.length; // 195

  // Top of list
  const top = computeVirtualWindow({
    totalCount,
    scrollTop: 0,
    viewportHeight,
    itemHeight,
    overscan: 4,
  });
  assert.equal(top.startIndex, 0);
  assert.ok(top.endIndex > 0 && top.endIndex <= 20, `Expected <= 20 mounted rows at top, got ${top.endIndex}`);
  assert.equal(top.topSpacerHeight, 0);
  assert.equal(
    top.topSpacerHeight + (top.endIndex - top.startIndex) * itemHeight + top.bottomSpacerHeight,
    totalCount * itemHeight
  );

  // Mid-list scroll
  const mid = computeVirtualWindow({
    totalCount,
    scrollTop: 90 * itemHeight,
    viewportHeight,
    itemHeight,
    overscan: 4,
  });
  assert.equal(mid.startIndex, 86);
  assert.ok(mid.endIndex - mid.startIndex <= 20);
  assert.equal(
    mid.topSpacerHeight + (mid.endIndex - mid.startIndex) * itemHeight + mid.bottomSpacerHeight,
    totalCount * itemHeight
  );

  // Bottom of list reaches final sovereign state (index 194)
  const bottom = computeVirtualWindow({
    totalCount,
    scrollTop: totalCount * itemHeight,
    viewportHeight,
    itemHeight,
    overscan: 4,
  });
  assert.equal(bottom.endIndex, totalCount);
  assert.equal(bottom.bottomSpacerHeight, 0);
  assert.ok(bottom.endIndex - bottom.startIndex <= 20);

  // Empty list
  assert.deepEqual(
    computeVirtualWindow({
      totalCount: 0,
      scrollTop: 0,
      viewportHeight,
      itemHeight,
      overscan: 4,
    }),
    { startIndex: 0, endIndex: 0, topSpacerHeight: 0, bottomSpacerHeight: 0 }
  );
});

test("Country, Citizenship, and Apply Scope selectors use memoized filtering and virtualized windowing", () => {
  const root = process.cwd();
  const selectorFiles = [
    join(root, "src", "components", "onboarding", "CountrySelect.tsx"),
    join(root, "src", "components", "onboarding", "CountryMultiSelect.tsx"),
    join(root, "src", "components", "onboarding", "LocationAutocomplete.tsx"),
  ];

  for (const file of selectorFiles) {
    const src = readFileSync(file, "utf8");
    assert.ok(src.includes("useMemo"), `Expected useMemo filtering in ${file}`);
    assert.ok(
      src.includes("computeVirtualWindow"),
      `Expected virtualized windowing via computeVirtualWindow in ${file}`
    );
  }
});
