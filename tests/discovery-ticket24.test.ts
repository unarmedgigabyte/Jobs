import test from "node:test";
import assert from "node:assert/strict";
import { deduplicateRawJobs } from "../src/lib/discovery/pipeline";
import { SuccessFactorsJobAdapter } from "../src/lib/discovery/adapters/successfactors";

test("deduplicator removes canonical URL duplicates", () => {
  const first = {
    id: "a",
    title: "Senior Manufacturing Engineer",
    company: "Bombardier",
    location: "Queretaro, Mexico",
    url: "https://example.com/jobs/1",
    departments: [],
    postedAt: null,
    content: null,
  };
  const second = { ...first, id: "other", url: "https://example.com/jobs/1/?utm_source=x" };
  assert.equal(deduplicateRawJobs([first, second]).length, 1);
});

test("SuccessFactors adapter exposes Mexico configuration", () => {
  const adapter = new SuccessFactorsJobAdapter({ id: "gm-sf", name: "General Motors", sector: "Automotive", companyId: "gm" });
  assert.equal(adapter.country, "Mexico");
  assert.equal(adapter.sector, "Automotive");
});
