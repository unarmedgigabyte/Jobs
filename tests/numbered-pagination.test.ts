import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

(globalThis as { React?: typeof React }).React = React;
import {
  ALLOWED_FEED_PAGE_SIZES,
  buildPaginationTokens,
  buildPublicJobsApiUrl,
  computePaginationRange,
  computeTotalPages,
  DEFAULT_FEED_PAGE,
  DEFAULT_FEED_PAGE_SIZE,
  normalizeFeedPage,
  normalizeFeedPageSize,
  resetPaginationForFilterChange,
  updatePaginationPageSize,
} from "../src/lib/feed-pagination";
import {
  handleGetPublicJobById,
  handleGetPublicJobs,
  queryPublicJobs,
} from "../src/lib/public-jobs";
import { loadDashboardData } from "../src/lib/dashboard-loader";
import { createInMemorySupabaseStore } from "./helpers/in-memory-supabase";
import type { TableInsert } from "../src/lib/db-types";

test("Slice 1: feed-pagination normalizes page/pageSize (default 25, selectable 25 or 50), computes totalPages & tokens, and builds filter-preserving API URLs", () => {
  assert.equal(DEFAULT_FEED_PAGE, 1);
  assert.equal(DEFAULT_FEED_PAGE_SIZE, 25);
  assert.deepEqual([...ALLOWED_FEED_PAGE_SIZES], [25, 50]);

  assert.equal(normalizeFeedPage(undefined), 1);
  assert.equal(normalizeFeedPage(""), 1);
  assert.equal(normalizeFeedPage("0"), 1);
  assert.equal(normalizeFeedPage("-4"), 1);
  assert.equal(normalizeFeedPage("abc"), 1);
  assert.equal(normalizeFeedPage("9"), 9);
  assert.equal(normalizeFeedPage(12), 12);

  assert.equal(normalizeFeedPageSize(undefined), 25);
  assert.equal(normalizeFeedPageSize("25"), 25);
  assert.equal(normalizeFeedPageSize("50"), 50);
  assert.equal(normalizeFeedPageSize(50), 50);
  assert.equal(normalizeFeedPageSize("100"), 25);
  assert.equal(normalizeFeedPageSize("10"), 25);
  assert.equal(normalizeFeedPageSize("invalid"), 25);

  // 265 active postings -> 11 pages at 25/page, 6 pages at 50/page
  assert.equal(computeTotalPages(0, 25), 0);
  assert.equal(computeTotalPages(1, 25), 1);
  assert.equal(computeTotalPages(25, 25), 1);
  assert.equal(computeTotalPages(26, 25), 2);
  assert.equal(computeTotalPages(265, 25), 11);
  assert.equal(computeTotalPages(265, 50), 6);

  // Page 9 at 25/page reaches items 201..225 (offset 200..224)
  assert.deepEqual(computePaginationRange(9, 25), {
    offset: 200,
    from: 200,
    to: 224,
  });
  // Page 5 at 50/page reaches items 201..250 (offset 200..249)
  assert.deepEqual(computePaginationRange(5, 50), {
    offset: 200,
    from: 200,
    to: 249,
  });

  // Numbered page tokens with ellipsis
  assert.deepEqual(buildPaginationTokens(1, 0), []);
  assert.deepEqual(buildPaginationTokens(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(buildPaginationTokens(1, 11), [1, 2, 3, 4, 5, "ellipsis", 11]);
  assert.deepEqual(buildPaginationTokens(6, 11), [1, "ellipsis", 5, 6, 7, "ellipsis", 11]);
  assert.deepEqual(buildPaginationTokens(10, 11), [1, "ellipsis", 7, 8, 9, 10, 11]);

  // Filter changes reset page to 1 while preserving pageSize
  assert.deepEqual(resetPaginationForFilterChange({ page: 9, pageSize: 50 }), {
    page: 1,
    pageSize: 50,
  });

  // Switching pageSize 25 -> 50 resets page to 1 and applies validated pageSize
  assert.deepEqual(updatePaginationPageSize({ page: 4, pageSize: 25 }, 50), {
    page: 1,
    pageSize: 50,
  });

  // API URL preserves active filters and regionalOnly for default Mexico City
  const mxUrl = new URL(
    buildPublicJobsApiUrl({
      page: 9,
      pageSize: 25,
      searchQuery: "SQL",
      locationQuery: "Mexico City, Mexico",
      activeSector: "data",
      selectedCompany: "Kavak",
      workplaceType: "hybrid",
      experienceLevel: "mid",
      employmentType: "full-time",
      datePosted: "week",
      includeGlobalRemoteBoards: false,
    }),
    "http://localhost:3000"
  );
  assert.equal(mxUrl.pathname, "/api/jobs");
  assert.equal(mxUrl.searchParams.get("page"), "9");
  assert.equal(mxUrl.searchParams.get("pageSize"), "25");
  assert.equal(mxUrl.searchParams.get("summary"), "true");
  assert.equal(mxUrl.searchParams.get("regionalOnly"), "true");
  assert.equal(mxUrl.searchParams.get("location"), null);
  assert.equal(mxUrl.searchParams.get("q"), "SQL");
  assert.equal(mxUrl.searchParams.get("sector"), "data");
  assert.equal(mxUrl.searchParams.get("company"), "Kavak");
  assert.equal(mxUrl.searchParams.get("workplaceType"), "hybrid");
  assert.equal(mxUrl.searchParams.get("experience"), "mid");
  assert.equal(mxUrl.searchParams.get("employmentType"), "full-time");
  assert.equal(mxUrl.searchParams.get("datePosted"), "week");

  // Worldwide URL omits regionalOnly and sets location=Worldwide
  const globalUrl = new URL(
    buildPublicJobsApiUrl({
      page: 5,
      pageSize: 50,
      locationQuery: "Worldwide",
      includeGlobalRemoteBoards: true,
    }),
    "http://localhost:3000"
  );
  assert.equal(globalUrl.searchParams.get("page"), "5");
  assert.equal(globalUrl.searchParams.get("pageSize"), "50");
  assert.equal(globalUrl.searchParams.get("location"), "Worldwide");
  assert.equal(globalUrl.searchParams.get("regionalOnly"), null);
});

test("Slice 2: queryPublicJobs and GET /api/jobs paginate past 200 Job Postings with page/pageSize (25/50), totalCount/totalPages, filter preservation, and MX global-board exclusion", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  const rows: TableInsert<"job_postings">[] = [];

  // Seed 120 newer global middleman postings that must never crowd out default MX/CDMX pages
  for (let i = 0; i < 120; i++) {
    const source =
      i % 3 === 0
        ? "global-remote:himalayas"
        : i % 3 === 1
          ? "global-remote:remoteok"
          : "remotive";
    rows.push({
      id: `global-mid-${String(i).padStart(3, "0")}`,
      source,
      source_url: `https://remote.example/global/${i}`,
      title: `Global Remote Role ${i}`,
      company: "RemoteMiddleman",
      location: "Remote - Worldwide",
      country_code: "US",
      sector: "data",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      required_skills: ["SQL", "Python"],
      raw_text: `<p>Global middleman role ${i}</p>`,
      status: "active",
      posted_at: `2026-12-05T${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00.000Z`,
      first_seen_at: "2026-12-05T00:00:00.000Z",
    });
  }

  // Seed 275 active Mexico Job Postings across data/tech sectors and hybrid/remote workplaces
  for (let i = 0; i < 275; i++) {
    const day = String(1 + Math.floor(i / 12)).padStart(2, "0");
    const hour = String(i % 12).padStart(2, "0");
    const isData = i % 2 === 0;
    const isRemote = i % 5 === 0;
    const company = i % 4 === 0 ? "Kavak" : "Clip";
    rows.push({
      id: `mx-cat-${String(i).padStart(3, "0")}`,
      source: company === "Kavak" ? "greenhouse:kavak" : "lever:clip",
      source_url: `https://boards.greenhouse.io/${company.toLowerCase()}/jobs/${i}`,
      title: isData ? `Analytics Engineer #${i}` : `Backend Software Engineer #${i}`,
      company,
      location: isRemote ? "Remote, Mexico" : "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: isData ? "data" : "tech",
      hub: isRemote ? "remote_mx_latam" : "cdmx",
      workplace_type: isRemote ? "remote" : "hybrid",
      required_skills: isData ? ["SQL", "dbt"] : ["TypeScript", "Node.js"],
      raw_text: `<h2>Role #${i}</h2><p>Full detailed description for Mexico role #${i} with SQL and Python.</p>`,
      status: "active",
      posted_at: `2026-11-${day}T${hour}:00:00.000Z`,
      first_seen_at: `2026-11-${day}T${hour}:00:00.000Z`,
    });
  }

  await service.from("job_postings").insert(rows);
  const anon = store.asAnon();

  // 1. Default queryPublicJobs uses page=1, pageSize=25 and excludes global middleman boards
  const defaultPage1 = await queryPublicJobs(
    { regionalOnly: true, summary: true },
    anon
  );
  assert.equal(defaultPage1.page, 1);
  assert.equal(defaultPage1.pageSize, 25);
  assert.equal(defaultPage1.totalCount, 275);
  assert.equal(defaultPage1.total, 275);
  assert.equal(defaultPage1.totalPages, 11);
  assert.equal(defaultPage1.jobs.length, 25);
  assert.equal(defaultPage1.hasMore, true);
  assert.ok(defaultPage1.jobs.every((j) => j.id.startsWith("mx-cat-")));
  assert.ok(defaultPage1.jobs.every((j) => j.isSummary === true && j.descriptionHtml === undefined));

  // 2. Page 9 at 25/page traverses past 200 Job Postings (items 201..225) with zero global boards
  const page9Res = await handleGetPublicJobs(
    new NextRequest(
      "http://localhost:3000/api/jobs?page=9&pageSize=25&summary=true&regionalOnly=true"
    ),
    anon
  );
  assert.equal(page9Res.status, 200);
  const page9 = await page9Res.json();
  assert.equal(page9.page, 9);
  assert.equal(page9.pageSize, 25);
  assert.equal(page9.totalCount, 275);
  assert.equal(page9.totalPages, 11);
  assert.equal(page9.jobs.length, 25);
  assert.equal(page9.hasMore, true);
  assert.ok(page9.jobs.every((j: { id: string }) => j.id.startsWith("mx-cat-")));
  assert.notEqual(page9.jobs[0].id, defaultPage1.jobs[0].id);

  // On-demand detail hydration for a Job Posting past index 200 (from page 9)
  const page9JobId = page9.jobs[0].id;
  const detailRes = await handleGetPublicJobById(
    new NextRequest(`http://localhost:3000/api/jobs/${page9JobId}`),
    page9JobId,
    anon
  );
  assert.equal(detailRes.status, 200);
  const detailJson = await detailRes.json();
  assert.equal(detailJson.job.id, page9JobId);
  assert.equal(detailJson.job.isSummary, false);
  assert.ok(detailJson.job.descriptionHtml.includes("<h2>Role #"));
  assert.ok(detailJson.job.description.includes("Full detailed description for Mexico role"));

  // 3. Page-size switch to 50: page 5 reaches items 201..250, page 6 reaches final 25 items
  const page5Size50Res = await handleGetPublicJobs(
    new NextRequest(
      "http://localhost:3000/api/jobs?page=5&pageSize=50&summary=true&regionalOnly=true"
    ),
    anon
  );
  const page5Size50 = await page5Size50Res.json();
  assert.equal(page5Size50.page, 5);
  assert.equal(page5Size50.pageSize, 50);
  assert.equal(page5Size50.totalCount, 275);
  assert.equal(page5Size50.totalPages, 6);
  assert.equal(page5Size50.jobs.length, 50);
  assert.equal(page5Size50.hasMore, true);

  const page6Size50Res = await handleGetPublicJobs(
    new NextRequest(
      "http://localhost:3000/api/jobs?page=6&pageSize=50&summary=true&regionalOnly=true"
    ),
    anon
  );
  const page6Size50 = await page6Size50Res.json();
  assert.equal(page6Size50.page, 6);
  assert.equal(page6Size50.jobs.length, 25);
  assert.equal(page6Size50.hasMore, false);

  // 4. Active filters (sector + company) are preserved across server-side pages
  // Out of 275 MX jobs: i % 4 === 0 -> 69 Kavak jobs (all even -> all sector="data")
  const filteredPage2Res = await handleGetPublicJobs(
    new NextRequest(
      "http://localhost:3000/api/jobs?page=2&pageSize=25&summary=true&regionalOnly=true&sector=data&company=Kavak"
    ),
    anon
  );
  const filteredPage2 = await filteredPage2Res.json();
  assert.equal(filteredPage2.totalCount, 69);
  assert.equal(filteredPage2.totalPages, 3);
  assert.equal(filteredPage2.page, 2);
  assert.equal(filteredPage2.jobs.length, 25);
  assert.ok(
    filteredPage2.jobs.every(
      (j: { company: string; sector?: string }) =>
        j.company === "Kavak" && j.sector === "data"
    )
  );

  // 5. Worldwide unlocks global middleman boards across full catalog (275 + 120 = 395)
  const worldwideRes = await handleGetPublicJobs(
    new NextRequest(
      "http://localhost:3000/api/jobs?page=1&pageSize=50&summary=true&location=Worldwide"
    ),
    anon
  );
  const worldwide = await worldwideRes.json();
  assert.equal(worldwide.totalCount, 395);
  assert.equal(worldwide.totalPages, 8);
  assert.equal(worldwide.jobs.length, 50);
  assert.ok(worldwide.jobs.some((j: { id: string }) => j.id.startsWith("global-mid-")));
});

test("Slice 3: loadDashboardData defaults to page 1 / pageSize 25, supports 25/50 traversal past 200 Job Postings, excludes global middleman boards, and stays well under 2 MB cache limit", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  const heavyHtml =
    "<h2>Role Overview</h2><p>" +
    "Build scalable SQL, Python, dbt, and Airflow analytics pipelines in Mexico City for fintech growth teams. ".repeat(
      110
    ) +
    "</p><ul><li>SQL & Python</li><li>dbt & BigQuery</li></ul>";

  const rows: TableInsert<"job_postings">[] = [];
  for (let i = 0; i < 80; i++) {
    rows.push({
      id: `dash-global-${i}`,
      source: i % 2 === 0 ? "global-remote:himalayas" : "remotive",
      source_url: `https://himalayas.app/jobs/dash-${i}`,
      title: `Global Remote Engineer ${i}`,
      company: "GlobalBoardCo",
      location: "Remote - Worldwide",
      country_code: "US",
      sector: "tech",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      raw_text: heavyHtml,
      status: "active",
      posted_at: `2026-12-06T${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00.000Z`,
      first_seen_at: "2026-12-06T00:00:00.000Z",
    });
  }

  for (let i = 0; i < 260; i++) {
    const day = String(1 + Math.floor(i / 12)).padStart(2, "0");
    const hour = String(i % 12).padStart(2, "0");
    rows.push({
      id: `dash-mx-${String(i).padStart(3, "0")}`,
      source: "greenhouse:kavak",
      source_url: `https://boards.greenhouse.io/kavak/jobs/dash-${i}`,
      title: `Senior Data Engineer ${i}`,
      company: "Kavak",
      location: "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      required_skills: ["SQL", "Python", "dbt"],
      raw_text: heavyHtml,
      status: "active",
      posted_at: `2026-11-${day}T${hour}:00:00.000Z`,
      first_seen_at: `2026-11-${day}T${hour}:00:00.000Z`,
    });
  }

  await service.from("job_postings").insert(rows);

  // Default initial load: page 1, pageSize 25
  const page1 = await loadDashboardData(store.asAnon() as never);
  assert.equal(page1.page, 1);
  assert.equal(page1.pageSize, 25);
  assert.equal(page1.totalCount, 260);
  assert.equal(page1.totalPublicJobs, 260);
  assert.equal(page1.totalPages, 11);
  assert.equal(page1.hasMorePublicJobs, true);
  assert.equal(page1.jobs.length, 25);
  assert.ok(page1.jobs.every((j) => j.id.startsWith("dash-mx-")));
  assert.ok(page1.jobs.every((j) => j.isSummary === true && j.descriptionHtml === undefined));
  const bytes25 = Buffer.byteLength(JSON.stringify(page1.jobs), "utf8");
  assert.ok(
    bytes25 < 128 * 1024,
    `Expected 25-card cached summary payload < 128 KB, got ${bytes25} bytes`
  );

  // Page 9 (items 201..225) past the old 200-job ceiling
  const page9 = await loadDashboardData(store.asAnon() as never, {
    page: 9,
    pageSize: 25,
  });
  assert.equal(page9.page, 9);
  assert.equal(page9.pageSize, 25);
  assert.equal(page9.totalCount, 260);
  assert.equal(page9.totalPages, 11);
  assert.equal(page9.jobs.length, 25);
  assert.ok(page9.jobs.every((j) => j.id.startsWith("dash-mx-")));
  const page1Ids = new Set(page1.jobs.map((j) => j.id));
  assert.ok(page9.jobs.every((j) => !page1Ids.has(j.id)));

  // Page 5 with pageSize=50 (items 201..250) stays well under 2 MB Data Cache limit
  const page5Size50 = await loadDashboardData(store.asAnon() as never, {
    page: 5,
    pageSize: 50,
  });
  assert.equal(page5Size50.page, 5);
  assert.equal(page5Size50.pageSize, 50);
  assert.equal(page5Size50.totalCount, 260);
  assert.equal(page5Size50.totalPages, 6);
  assert.equal(page5Size50.jobs.length, 50);
  const bytes50 = Buffer.byteLength(JSON.stringify(page5Size50.jobs), "utf8");
  assert.ok(
    bytes50 < 256 * 1024,
    `Expected 50-card cached summary payload < 256 KB (well under 2 MB), got ${bytes50} bytes`
  );
});

test("Slice 4: React SSR renders synchronized top and bottom numbered pagination controls (<< < 1 2 3 ... > >>) and 25/50 selector around the Job Posting list", async () => {
  const { JobPaginationBar } = await import(
    "../src/components/dashboard/JobPaginationBar"
  );
  const { JobBoard } = await import("../src/components/dashboard/JobBoard");

  // 1. Standalone JobPaginationBar SSR on page 1 of 11 (265 jobs, 25/page)
  const topHtmlPage1 = renderToStaticMarkup(
    React.createElement(JobPaginationBar, {
      position: "top",
      page: 1,
      pageSize: 25,
      totalCount: 265,
      totalPages: 11,
      onPageChange: () => {},
      onPageSizeChange: () => {},
    })
  );
  assert.ok(topHtmlPage1.includes('data-testid="job-pagination-top"'));
  assert.ok(topHtmlPage1.includes('data-testid="pagination-top-first"'));
  assert.ok(topHtmlPage1.includes('data-testid="pagination-top-prev"'));
  assert.ok(topHtmlPage1.includes('data-testid="pagination-top-next"'));
  assert.ok(topHtmlPage1.includes('data-testid="pagination-top-last"'));
  assert.ok(topHtmlPage1.includes("&lt;&lt;"));
  assert.ok(topHtmlPage1.includes("&gt;&gt;"));
  assert.ok(topHtmlPage1.includes('data-testid="pagination-top-page-1"'));
  assert.ok(topHtmlPage1.includes('aria-current="page"'));
  assert.ok(topHtmlPage1.includes('data-testid="pagination-top-page-11"'));
  assert.ok(topHtmlPage1.includes("…"));
  assert.ok(topHtmlPage1.includes('data-testid="pagination-top-size-25"'));
  assert.ok(topHtmlPage1.includes('data-testid="pagination-top-size-50"'));
  assert.match(
    topHtmlPage1,
    /data-testid="pagination-top-size-25"[^>]*aria-pressed="true"/
  );
  assert.match(
    topHtmlPage1,
    /data-testid="pagination-top-first"[^>]*disabled=""/
  );
  assert.match(
    topHtmlPage1,
    /data-testid="pagination-top-prev"[^>]*disabled=""/
  );

  // 2. Standalone JobPaginationBar SSR on last page (page 6 of 6, 50/page)
  const bottomHtmlLast = renderToStaticMarkup(
    React.createElement(JobPaginationBar, {
      position: "bottom",
      page: 6,
      pageSize: 50,
      totalCount: 265,
      totalPages: 6,
      onPageChange: () => {},
      onPageSizeChange: () => {},
    })
  );
  assert.match(
    bottomHtmlLast,
    /data-testid="pagination-bottom-size-50"[^>]*aria-pressed="true"/
  );
  assert.match(
    bottomHtmlLast,
    /data-testid="pagination-bottom-next"[^>]*disabled=""/
  );
  assert.match(
    bottomHtmlLast,
    /data-testid="pagination-bottom-last"[^>]*disabled=""/
  );

  // 3. JobBoard SSR places synchronized top pagination BEFORE cards and bottom pagination AFTER cards
  const pageJobs = Array.from({ length: 25 }, (_, i) => ({
    id: `ssr-mx-${i + 1}`,
    title: `Data Engineer #${i + 1}`,
    company: "Kavak",
    location: "Mexico City, CDMX, Mexico",
    countryCode: "MX",
    remote: false,
    workplaceType: "hybrid" as const,
    source: "greenhouse:kavak",
    postedAt: "2026-11-28T12:00:00.000Z",
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: ["SQL"],
    requiredSkills: ["SQL"],
    description: "Short card summary...",
    isSummary: true,
    sector: "data",
    hub: "cdmx",
    status: "active" as const,
  }));

  const boardHtml = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: pageJobs,
      initialPage: 9,
      initialPageSize: 25,
      totalCount: 265,
      totalPages: 11,
      isGuest: true,
    })
  );

  const topIdx = boardHtml.indexOf('data-testid="job-pagination-top"');
  const firstCardIdx = boardHtml.indexOf("Data Engineer #1");
  const lastCardIdx = boardHtml.indexOf("Data Engineer #25");
  const bottomIdx = boardHtml.indexOf('data-testid="job-pagination-bottom"');

  assert.ok(topIdx > -1, "Top pagination bar must render");
  assert.ok(bottomIdx > -1, "Bottom pagination bar must render");
  assert.ok(
    topIdx < firstCardIdx && firstCardIdx < lastCardIdx && lastCardIdx < bottomIdx,
    "Top pagination must appear before Job Posting cards and bottom pagination after cards"
  );
  assert.ok(boardHtml.includes('data-testid="pagination-top-page-9"'));
  assert.ok(boardHtml.includes('data-testid="pagination-bottom-page-9"'));
  assert.ok(!boardHtml.includes('data-testid="load-more-jobs-button"'));

  // 4. Verify Dashboard page, DashboardWorkspace, and JobBoard wire page/pageSize/totalCount/totalPages and detail hydration
  const pageSrc = readFileSync(
    join(process.cwd(), "src/app/(dashboard)/dashboard/page.tsx"),
    "utf8"
  );
  const workspaceSrc = readFileSync(
    join(process.cwd(), "src/components/dashboard/DashboardWorkspace.tsx"),
    "utf8"
  );
  const boardSrc = readFileSync(
    join(process.cwd(), "src/components/dashboard/JobBoard.tsx"),
    "utf8"
  );
  assert.ok(pageSrc.includes("totalCount") && pageSrc.includes("totalPages"));
  assert.ok(pageSrc.includes("pageSize"));
  assert.ok(workspaceSrc.includes("totalCount") && workspaceSrc.includes("totalPages"));
  assert.ok(workspaceSrc.includes("initialPageSize"));
  assert.ok(boardSrc.includes("JobPaginationBar"));
  assert.ok(boardSrc.includes("/api/jobs/${encodeURIComponent(selectedId)}"));
});
