import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import {
  filterAndScoreDashboardJobs,
  mergeJobPostingDetail,
  mergePaginatedJobPostings,
} from "../src/lib/dashboard-jobs";
import { loadDashboardData } from "../src/lib/dashboard-loader";
import {
  handleGetPublicJobById,
  handleGetPublicJobs,
  mapJobPostingSummaryRow,
  queryPublicJobs,
} from "../src/lib/public-jobs";
import { createInMemorySupabaseStore } from "./helpers/in-memory-supabase";
import type { TableInsert, TableRow } from "../src/lib/db-types";

test("Slice 1: mapJobPostingSummaryRow omits descriptionHtml and bounds description so 200+ cached jobs stay well below 2 MB", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  // Create a 12 KB HTML description per job (200 * 12 KB = 2.4 MB raw, ~4.8 MB if duplicated)
  const longHtml =
    "<h2>About the Role</h2><p>" +
    "We are looking for a Senior Data Engineer in Mexico City to build scalable SQL, Python, dbt, and Spark pipelines. ".repeat(
      100
    ) +
    "</p><ul><li>SQL & Python</li><li>dbt & Airflow</li></ul>";

  const rows: TableInsert<"job_postings">[] = Array.from({ length: 220 }, (_, i) => ({
    id: `mx-heavy-${i}`,
    source: "greenhouse:kavak",
    source_url: `https://boards.greenhouse.io/kavak/jobs/${i}`,
    title: `Senior Data Engineer ${i}`,
    company: "Kavak",
    location: "Mexico City, CDMX, Mexico",
    country_code: "MX",
    sector: "data",
    hub: "cdmx",
    workplace_type: "hybrid",
    required_skills: ["SQL", "Python", "dbt"],
    experience_years: 4,
    raw_text: longHtml,
    status: "active",
    posted_at: `2026-11-${String((i % 28) + 1).padStart(2, "0")}T12:00:00.000Z`,
    first_seen_at: "2026-11-30T12:00:00.000Z",
  }));

  await service.from("job_postings").insert(rows);

  const sampleRow: TableRow<"job_postings"> = {
    ...(rows[0] as TableRow<"job_postings">),
    created_at: "2026-11-30T12:00:00.000Z",
    updated_at: "2026-11-30T12:00:00.000Z",
    last_seen_at: "2026-11-30T12:00:00.000Z",
    first_seen_at: "2026-11-30T12:00:00.000Z",
    freshness_verdict: "fresh",
    itar_restricted: false,
    requires_citizenship: [],
    submitted_by_user_id: null,
    employment_type: "Full-time",
    posted_at: "2026-11-01T12:00:00.000Z",
  };
  const summary = mapJobPostingSummaryRow(sampleRow);

  assert.equal(summary.descriptionHtml, undefined);
  assert.equal(summary.isSummary, true);
  assert.ok((summary.description?.length ?? 0) <= 400);

  const dashboard = await loadDashboardData(store.asAnon() as never);
  assert.equal(dashboard.jobs.length, 25);
  assert.equal(dashboard.page, 1);
  assert.equal(dashboard.pageSize, 25);
  assert.equal(dashboard.totalCount, 220);
  assert.equal(dashboard.totalPages, 9);
  assert.equal(dashboard.totalPublicJobs, 220);
  assert.equal(dashboard.hasMorePublicJobs, true);
  assert.ok(dashboard.jobs.every((j) => j.descriptionHtml === undefined && j.isSummary === true));

  const serializedBytes = Buffer.byteLength(JSON.stringify(dashboard.jobs), "utf8");
  assert.ok(
    serializedBytes < 512 * 1024,
    `Expected cached summary payload < 512 KB, got ${serializedBytes} bytes`
  );
});

test("Slice 2: queryPublicJobs and GET /api/jobs paginate cleanly past 200 active postings with summary mode and hasMore", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  const rows: TableInsert<"job_postings">[] = Array.from({ length: 265 }, (_, i) => {
    const day = String((i % 28) + 1).padStart(2, "0");
    const hour = String(Math.floor(i / 28)).padStart(2, "0");
    return {
      id: `mx-page-${String(i).padStart(3, "0")}`,
      source: "greenhouse:clip",
      source_url: `https://boards.greenhouse.io/clip/jobs/${i}`,
      title: `Data Engineer #${i}`,
      company: "Clip",
      location: "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      required_skills: ["SQL", "Python"],
      raw_text: `<p>Full description for job #${i}</p>`,
      status: "active",
      posted_at: `2026-11-${day}T${hour}:00:00.000Z`,
      first_seen_at: "2026-11-30T00:00:00.000Z",
    };
  });

  await service.from("job_postings").insert(rows);
  const anon = store.asAnon();

  const page2 = await queryPublicJobs(
    { offset: 200, limit: 50, summary: true, regionalOnly: true },
    anon
  );
  assert.equal(page2.total, 265);
  assert.equal(page2.offset, 200);
  assert.equal(page2.limit, 50);
  assert.equal(page2.jobs.length, 50);
  assert.equal(page2.hasMore, true);
  assert.ok(page2.jobs.every((j) => j.isSummary === true && j.descriptionHtml === undefined));

  const req = new NextRequest(
    "http://localhost:3000/api/jobs?offset=250&limit=50&summary=true&regionalOnly=true"
  );
  const res = await handleGetPublicJobs(req, anon);
  assert.equal(res.status, 200);
  const page3 = await res.json();
  assert.equal(page3.total, 265);
  assert.equal(page3.offset, 250);
  assert.equal(page3.jobs.length, 15);
  assert.equal(page3.hasMore, false);
  assert.equal(page3.jobs[0].isSummary, true);
  assert.equal(page3.jobs[0].descriptionHtml, undefined);
});

test("Slice 3: handleGetPublicJobById returns full description and descriptionHtml on demand and 404 when missing", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  await service.from("job_postings").insert([
    {
      id: "job-detail-1",
      source: "greenhouse:kavak",
      source_url: "https://boards.greenhouse.io/kavak/jobs/1",
      title: "Analytics Engineer",
      company: "Kavak",
      location: "Mexico City, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      required_skills: ["SQL", "dbt"],
      raw_text:
        "<h2>Role Overview</h2><p>Build dbt models in CDMX.</p><ul><li>SQL</li><li>dbt</li></ul>",
      status: "active",
      posted_at: "2026-11-28T12:00:00.000Z",
    },
  ]);

  const anon = store.asAnon();
  const req = new NextRequest("http://localhost:3000/api/jobs/job-detail-1");
  const res = await handleGetPublicJobById(req, "job-detail-1", anon);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.job.id, "job-detail-1");
  assert.equal(body.job.isSummary, false);
  assert.ok(body.job.description.includes("Role Overview"));
  assert.ok(body.job.description.includes("Build dbt models in CDMX."));
  assert.ok(body.job.descriptionHtml.includes("<h2>Role Overview</h2>"));

  const missingRes = await handleGetPublicJobById(
    new NextRequest("http://localhost:3000/api/jobs/missing-id"),
    "missing-id",
    anon
  );
  assert.equal(missingRes.status, 404);
});

test("Slice 4: mergePaginatedJobPostings & mergeJobPostingDetail preserve filters, Match Score, and saved/applied state across pages", () => {
  const page1 = [
    {
      id: "job-1",
      title: "Data Analyst",
      company: "Kavak",
      location: "Mexico City, Mexico",
      countryCode: "MX",
      remote: false,
      workplaceType: "hybrid" as const,
      source: "greenhouse:kavak",
      postedAt: "2026-11-28T12:00:00.000Z",
      matchScore: 0,
      keySkillsMatched: [],
      keySkillsMissing: ["SQL"],
      requiredSkills: ["SQL"],
      description: "Short summary...",
      isSummary: true,
      sector: "data",
      hub: "cdmx",
      status: "active" as const,
      isLiked: true,
    },
  ];
  const page2 = [
    {
      ...page1[0],
      id: "job-1",
      title: "Duplicate should not overwrite",
    },
    {
      id: "job-201",
      title: "Senior Data Engineer",
      company: "Clip",
      location: "Mexico City, Mexico",
      countryCode: "MX",
      remote: false,
      workplaceType: "hybrid" as const,
      source: "lever:clip",
      postedAt: "2026-11-27T12:00:00.000Z",
      matchScore: 0,
      keySkillsMatched: [],
      keySkillsMissing: ["SQL", "Python", "dbt"],
      requiredSkills: ["SQL", "Python", "dbt"],
      description: "Build dbt pipelines",
      isSummary: true,
      sector: "data",
      hub: "cdmx",
      status: "active" as const,
    },
  ];

  const merged = mergePaginatedJobPostings(page1, page2);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].title, "Data Analyst");
  assert.equal(merged[1].id, "job-201");

  const scored = filterAndScoreDashboardJobs(merged, {
    activeSector: "data",
    locationQuery: "Mexico City",
    activeProfile: {
      id: "res-1",
      name: "Data CV",
      targetRole: "Data Engineer",
      content: "SQL Python dbt Data Engineer",
      parsedSkills: ["SQL", "Python", "dbt"],
      isActive: true,
      isMaster: true,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    },
  });
  assert.equal(scored.length, 2);
  assert.ok(scored.every((j) => j.matchScore > 0));

  const detailed = mergeJobPostingDetail(merged[0], {
    ...merged[0],
    description: "Full description with SQL, Python, and Looker requirements.",
    descriptionHtml: "<p>Full description with SQL, Python, and Looker requirements.</p>",
    isSummary: false,
    isLiked: false,
  });
  assert.equal(detailed.isSummary, false);
  assert.ok(detailed.descriptionHtml?.includes("<p>Full description"));
  assert.equal(detailed.isLiked, true);
});

test("Slice 4: Dashboard UI wires totalCount/totalPages, top-and-bottom numbered pagination, and on-demand job detail cache", () => {
  const pageSource = readFileSync(
    join(process.cwd(), "src/app/(dashboard)/dashboard/page.tsx"),
    "utf8"
  );
  const workspaceSource = readFileSync(
    join(process.cwd(), "src/components/dashboard/DashboardWorkspace.tsx"),
    "utf8"
  );
  const boardSource = readFileSync(
    join(process.cwd(), "src/components/dashboard/JobBoard.tsx"),
    "utf8"
  );
  const detailSource = readFileSync(
    join(process.cwd(), "src/components/dashboard/JobBoardDetail.tsx"),
    "utf8"
  );

  assert.ok(pageSource.includes("totalCount"));
  assert.ok(pageSource.includes("totalPages"));
  assert.ok(pageSource.includes("totalPublicJobs"));
  assert.ok(pageSource.includes("hasMorePublicJobs"));
  assert.ok(workspaceSource.includes("totalCount"));
  assert.ok(workspaceSource.includes("totalPages"));
  assert.ok(workspaceSource.includes("totalPublicJobs"));
  assert.ok(workspaceSource.includes("hasMorePublicJobs"));
  assert.ok(boardSource.includes("JobPaginationBar"));
  assert.ok(boardSource.includes('position="top"'));
  assert.ok(boardSource.includes('position="bottom"'));
  assert.ok(!boardSource.includes('data-testid="load-more-jobs-button"'));
  assert.ok(boardSource.includes("/api/jobs/${encodeURIComponent(selectedId)}"));
  assert.ok(boardSource.includes("isLoadingDescription"));
  assert.ok(detailSource.includes("isLoadingDescription"));
});
