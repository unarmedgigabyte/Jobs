import test from "node:test";
import assert from "node:assert/strict";
import {
  ISO_COUNTRIES,
  getCountryByCode,
  getCountryName,
  getCountryFlag,
  searchCountries,
} from "../src/lib/countries";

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
