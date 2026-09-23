import test from "node:test";
import assert from "node:assert/strict";
import { ISO_COUNTRIES, getCountryByCode, getCountryName } from "../src/lib/countries";

test("ISO dataset covers 195 sovereign states", () => {
  assert.equal(ISO_COUNTRIES.length, 195);
  assert.equal(new Set(ISO_COUNTRIES.map((country) => country.code)).size, 195);
  assert.equal(getCountryByCode("mx")?.name, "Mexico");
  assert.equal(getCountryName("US"), "United States");
});
