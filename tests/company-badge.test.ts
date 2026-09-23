import test from "node:test";
import assert from "node:assert/strict";
import { companyDomain } from "../src/components/dashboard/CompanyBadge";

test("companyDomain resolves Clearbit domains from company names", () => {
  assert.equal(companyDomain("General Electric"), "generalelectric.com");
  assert.equal(companyDomain("Honeywell"), "honeywell.com");
  assert.equal(companyDomain(""), null);
});
