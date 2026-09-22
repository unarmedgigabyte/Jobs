// Test verification script for Ticket 002: JobAdapter architecture and ingestion pipeline
import assert from "assert";
import { AdapterRegistry, createWorkdayAdapter, createSafranAdapter, defaultRegistry } from "../src/lib/discovery/registry";
import { deduplicateJobs, sortJobsByNewest, parseJobDate } from "../src/lib/discovery/pipeline";
import type { JobAdapter, JobFilter, FetchResult, RawJob } from "../src/lib/discovery/types";
import type { JobPosting } from "../src/lib/types";

async function testRegistry() {
  const reg = new AdapterRegistry();

  // One-line registrations across sectors
  reg.registerSafran({ id: "safran-aero", name: "Safran", sector: "Aerospace", country: "Mexico" });
  reg.registerWorkday({ id: "ge-aero", name: "GE Aerospace", sector: "Aerospace", country: "Mexico", tenant: "geaerospace", site: "GE_ExternalSite", dataCenter: "wd5" });
  reg.registerWorkday({ id: "tesla-auto", name: "Tesla", sector: "Automotive", country: "Global", tenant: "tesla", site: "Tesla_Careers", dataCenter: "wd5" });
  reg.registerGreenhouse({ id: "openai-soft", name: "OpenAI", sector: "Software", country: "Global", slug: "openai" });
  reg.registerLever({ id: "figma-soft", name: "Figma", sector: "Software", country: "Global", site: "figma" });

  assert.strictEqual(reg.getAll().length, 5, "Should have 5 registered adapters");
  assert.strictEqual(reg.getBySector("Aerospace").length, 2, "Should find 2 Aerospace adapters");
  assert.strictEqual(reg.getBySector("Automotive").length, 1, "Should find 1 Automotive adapter");
  assert.strictEqual(reg.getBySector("Software").length, 2, "Should find 2 Software adapters");
  assert.strictEqual(reg.getByCountry("Mexico").length, 2, "Should find 2 Mexico adapters");

  const aeroAdapters = reg.filter({ sector: "Aerospace" });
  assert.strictEqual(aeroAdapters.length, 2);

  // Test generic one-line registerCompany
  reg.registerCompany({
    type: "workday",
    id: "airbus-aero",
    name: "Airbus",
    sector: "Aerospace",
    country: "Mexico",
    tenant: "ag",
    site: "Airbus",
    dataCenter: "wd3",
  });
  assert.strictEqual(reg.getAll().length, 6);
  assert.ok(reg.get("airbus-aero"));

  console.log("PASS: AdapterRegistry registration & queries");
}

function testDeduplication() {
  const jobs: JobPosting[] = [
    {
      id: "safran_1",
      title: "Assembly Engineer",
      company: "Safran",
      location: "Querétaro, Mexico",
      remote: false,
      source: "safran",
      postedAt: "2026-03-01T10:00:00Z",
      matchScore: 0,
      keySkillsMatched: [],
      keySkillsMissing: [],
      url: "https://www.safran-group.com/jobs/mexico/queretaro/engineer-1",
    },
    {
      id: "safran_1_dup",
      title: "Assembly Engineer Duplicate",
      company: "Safran",
      location: "Querétaro, Mexico",
      remote: false,
      source: "safran",
      postedAt: "2026-03-01T10:00:00Z",
      matchScore: 0,
      keySkillsMatched: [],
      keySkillsMissing: [],
      url: "https://www.safran-group.com/jobs/mexico/queretaro/engineer-1/", // duplicate url with trailing slash
    },
    {
      id: "ge_1",
      title: "Design Engineer",
      company: "GE Aerospace",
      location: "Querétaro, Mexico",
      remote: false,
      source: "ge-aerospace",
      postedAt: "2026-03-05T12:00:00Z",
      matchScore: 0,
      keySkillsMatched: [],
      keySkillsMissing: [],
      url: "https://geaerospace.wd5.myworkdayjobs.com/GE_ExternalSite/job/1",
    },
  ];

  const deduped = deduplicateJobs(jobs);
  assert.strictEqual(deduped.length, 2, "Deduplication should eliminate trailing slash duplicate URL");
  assert.strictEqual(deduped[0].id, "safran_1");
  assert.strictEqual(deduped[1].id, "ge_1");

  console.log("PASS: Deduplication logic");
}

function testDateSorting() {
  const jobs: JobPosting[] = [
    {
      id: "job_old",
      title: "Old Job",
      company: "A",
      location: "Mexico",
      remote: false,
      source: "a",
      postedAt: "2025-01-01T00:00:00Z",
      matchScore: 0,
      keySkillsMatched: [],
      keySkillsMissing: [],
    },
    {
      id: "job_new",
      title: "New Job",
      company: "B",
      location: "Mexico",
      remote: false,
      source: "b",
      postedAt: "2026-03-15T00:00:00Z",
      matchScore: 0,
      keySkillsMatched: [],
      keySkillsMissing: [],
    },
    {
      id: "job_unknown",
      title: "Unknown Job",
      company: "C",
      location: "Mexico",
      remote: false,
      source: "c",
      postedAt: "date unknown",
      matchScore: 0,
      keySkillsMatched: [],
      keySkillsMissing: [],
    },
  ];

  const sorted = sortJobsByNewest(jobs);
  assert.strictEqual(sorted[0].id, "job_new", "Newest job should be first");
  assert.strictEqual(sorted[1].id, "job_old", "Older job should be second");
  assert.strictEqual(sorted[2].id, "job_unknown", "Unknown date job should be last");

  // Relative parsing
  const todayMs = parseJobDate("Posted Today");
  const daysAgoMs = parseJobDate("Posted 5 Days Ago");
  assert.ok(todayMs > daysAgoMs, "Posted Today should be newer than Posted 5 Days Ago");

  console.log("PASS: Date sorting & parsing");
}

async function testMockAdapterPipeline() {
  class MockAdapter implements JobAdapter {
    readonly id = "mock-aero";
    readonly name = "Mock Aero Inc";
    readonly sector = "Aerospace";
    readonly country = "Mexico";

    async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
      const jobs: RawJob[] = [
        {
          id: "m1",
          title: "Junior Aerodynamics Engineer",
          company: this.name,
          location: "Monterrey, Mexico",
          url: "https://mockaero.com/jobs/m1",
          departments: ["Engineering"],
          postedAt: "2026-03-10T00:00:00Z",
          content: "Entry level engineering position for recent graduate in aerospace.",
        },
      ];
      return { status: "ok", jobs };
    }
  }

  const customReg = new AdapterRegistry();
  customReg.register(new MockAdapter());

  const { runJobSync } = await import("../src/lib/discovery/pipeline");
  const syncResult = await runJobSync({
    sector: "Aerospace",
    location: "mexico",
    requireEntryLevel: true,
    persist: false,
    registry: customReg,
  });

  assert.strictEqual(syncResult.success, true);
  assert.strictEqual(syncResult.jobs.length, 1);
  assert.strictEqual(syncResult.jobs[0].title, "Junior Aerodynamics Engineer");

  console.log("PASS: Ingestion pipeline execution");
}

import { NextRequest } from "next/server";
import { GET, POST } from "../src/app/api/jobs/sync/route";

async function testApiRoute() {
  const getReq = new NextRequest("http://localhost:3000/api/jobs/sync?sector=Aerospace&limit=2&persist=false");
  const getRes = await GET(getReq);
  assert.strictEqual(getRes.status, 200);
  const getData = await getRes.json();
  assert.strictEqual(getData.success, true);
  assert.strictEqual(getData.sector, "Aerospace");

  const postReq = new NextRequest("http://localhost:3000/api/jobs/sync", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sector: "Aerospace", limit: 2, persist: false }),
  });
  const postRes = await POST(postReq);
  assert.strictEqual(postRes.status, 200);
  const postData = await postRes.json();
  assert.strictEqual(postData.success, true);

  console.log("PASS: /api/jobs/sync GET & POST route handlers");
}

async function main() {
  console.log("Running ATS Adapter & Pipeline tests...\n");
  await testRegistry();
  testDeduplication();
  testDateSorting();
  await testMockAdapterPipeline();
  await testApiRoute();
  console.log("\nAll test suites passed successfully!");
}

main().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
