import test from "node:test";
import assert from "node:assert/strict";
import { parseCommunityText } from "../src/lib/discovery/community";
import { deduplicateRawJobs } from "../src/lib/discovery/pipeline";
import { SuccessFactorsJobAdapter } from "../src/lib/discovery/adapters/successfactors";

test("community parser returns normalized raw job and deduplicator removes URL duplicates", () => {
  const first = parseCommunityText("Senior Manufacturing Engineer\nBombardier\nQueretaro, Mexico\nhttps://example.com/jobs/1");
  const second = { ...first, id: "other" };
  assert.equal(first.title, "Senior Manufacturing Engineer");
  assert.equal(deduplicateRawJobs([first, second]).length, 1);
});

test("SuccessFactors adapter exposes Mexico configuration", () => {
  const adapter = new SuccessFactorsJobAdapter({ id: "gm-sf", name: "General Motors", sector: "Automotive", companyId: "gm" });
  assert.equal(adapter.country, "Mexico");
  assert.equal(adapter.sector, "Automotive");
});
