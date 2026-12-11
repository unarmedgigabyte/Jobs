import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import { handleToggleUserJobState } from "../src/lib/user-job-states";
import { persistUserJobStateToggle } from "../src/lib/job-feed-tabs";
import { loadDashboardData } from "../src/lib/dashboard-loader";
import { handleGetPublicJobs } from "../src/lib/public-jobs";
import { JobBoard } from "../src/components/dashboard/JobBoard";
import { JobBoardDetail } from "../src/components/dashboard/JobBoardDetail";
import { CvPanel } from "../src/components/dashboard/CvPanel";
import { SideRail } from "../src/components/layout/SideRail";
import { filterAndScoreDashboardJobs } from "../src/lib/dashboard-jobs";
import type { TableInsert } from "../src/lib/db-types";
import type { CloudResumeProfile, JobPosting } from "../src/lib/types";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;

function stateRequest(jobId: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000/api/jobs/${jobId}/state`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeJob(overrides: Partial<JobPosting>): JobPosting {
  return {
    id: "j-104-1",
    title: "Senior Data Analyst",
    company: "Kavak",
    location: "Mexico City, Mexico",
    countryCode: "MX",
    remote: false,
    workplaceType: "hybrid",
    source: "greenhouse:kavak",
    postedAt: "2026-12-01T12:00:00.000Z",
    firstSeenAt: "2026-12-01T12:00:00.000Z",
    matchScore: 78,
    keySkillsMatched: ["SQL"],
    keySkillsMissing: ["dbt"],
    url: "https://boards.greenhouse.io/kavak/jobs/104",
    ...overrides,
  };
}

test("Ticket #104 Slice 1: toggling Liked or Mark Applied auto-bootstraps missing public.users row instead of failing with FK 23503", async () => {
  const store = createInMemorySupabaseStore();
  // Seed auth user WITHOUT a public.users row (reproduces the FK 23503 failure)
  const newcomer = seedAuthUser(store, {
    email: "newcomer@flowfru.test",
    createPublicUser: false,
  });

  const svc = store.asServiceRole();
  await svc.from("job_postings").insert({
    id: "job-fk-1",
    source: "greenhouse:kavak",
    source_url: "https://boards.greenhouse.io/kavak/jobs/fk-1",
    title: "Analytics Engineer",
    company: "Kavak",
    location: "Mexico City, Mexico",
    country_code: "MX",
    raw_text: "SQL dbt Python",
  });

  assert.equal(
    store.tables.users.some((u) => u.id === newcomer.id),
    false,
    "Precondition: public.users row must be absent before first toggle"
  );

  const client = store.asUser(newcomer.id);

  const likeRes = await handleToggleUserJobState(
    stateRequest("job-fk-1", { isLiked: true }),
    "job-fk-1",
    client
  );
  assert.equal(likeRes.status, 200);
  const likeJson = await likeRes.json();
  assert.equal(likeJson.state.isLiked, true);
  assert.ok(likeJson.state.likedAt);

  // public.users row was auto-bootstrapped with the user's email
  const createdUser = store.tables.users.find((u) => u.id === newcomer.id);
  assert.ok(createdUser, "Expected missing public.users row to be auto-bootstrapped");
  assert.equal(createdUser?.email, "newcomer@flowfru.test");

  // Subsequent Mark Applied toggle persists cleanly as well
  const applyRes = await handleToggleUserJobState(
    stateRequest("job-fk-1", { isApplied: true }),
    "job-fk-1",
    client
  );
  assert.equal(applyRes.status, 200);
  const applyJson = await applyRes.json();
  assert.equal(applyJson.state.isLiked, true);
  assert.equal(applyJson.state.isApplied, true);
  assert.ok(applyJson.state.appliedAt);
});

test("Ticket #104 Slice 1: persistUserJobStateToggle surfaces API and network failures clearly, and JobBoard renders an explicit error notice", async () => {
  // Server 500 with JSON error message
  const serverFailure = await persistUserJobStateToggle(
    "job-err-1",
    { isApplied: true },
    async () =>
      new Response(JSON.stringify({ error: "Database connection unavailable." }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      })
  );
  assert.equal(serverFailure.ok, false);
  if (!serverFailure.ok) {
    assert.match(serverFailure.error, /Database connection unavailable/i);
  }

  // Network error
  const networkFailure = await persistUserJobStateToggle(
    "job-err-1",
    { isLiked: true },
    async () => {
      throw new Error("Network down");
    }
  );
  assert.equal(networkFailure.ok, false);
  if (!networkFailure.ok) {
    assert.ok(networkFailure.error.length > 0);
  }

  // Success path
  const okRes = await persistUserJobStateToggle(
    "job-err-1",
    { isApplied: true },
    async () =>
      new Response(
        JSON.stringify({
          state: {
            isLiked: false,
            likedAt: null,
            isApplied: true,
            appliedAt: "2026-12-11T00:00:00.000Z",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
  );
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.state.isApplied, true);
  }

  // JobBoard surfaces explicit alert notice when state save fails
  const html = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: [makeJob({ id: "job-err-1" })],
      initialStateSaveError: "Could not save Applied status. Please try again.",
      isGuest: false,
    })
  );
  assert.ok(html.includes('role="alert"'));
  assert.ok(html.includes('data-testid="job-state-error"'));
  assert.ok(html.includes("Could not save Applied status. Please try again."));
});

test("Ticket #104 Slice 2: Liked and Applied hydrate across page 2+, non-MX regions, and global-remote boards, and paginated /api/jobs joins user job states", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-tabs@flowfru.test",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob-tabs@flowfru.test",
    createPublicUser: true,
  });

  const svc = store.asServiceRole();
  const rows: TableInsert<"job_postings">[] = [];

  // 30 MX active roles -> page 1 holds 0..24 (newest), page 2 holds 25..29 (older)
  for (let i = 0; i < 30; i++) {
    const day = String(30 - i).padStart(2, "0");
    rows.push({
      id: `mx-role-${i}`,
      source: "greenhouse:kavak",
      source_url: `https://boards.greenhouse.io/kavak/jobs/mx-${i}`,
      title: `MX Data Analyst ${i}`,
      company: "Kavak",
      location: "Mexico City, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      raw_text: `<p>MX role ${i} requiring SQL and Python.</p>`,
      status: "active",
      posted_at: `2026-11-${day}T12:00:00.000Z`,
      first_seen_at: `2026-11-${day}T12:00:00.000Z`,
    });
  }

  // Domestic US role outside the default MX regional slice
  rows.push({
    id: "us-domestic-1",
    source: "lever:stripe",
    source_url: "https://jobs.lever.co/stripe/us-domestic-1",
    title: "US Staff Analytics Engineer",
    company: "Stripe",
    location: "San Francisco, CA, United States",
    country_code: "US",
    sector: "data",
    hub: "other_mx",
    workplace_type: "onsite",
    raw_text: "<p>San Francisco onsite analytics role.</p>",
    status: "active",
    posted_at: "2026-12-01T12:00:00.000Z",
    first_seen_at: "2026-12-01T12:00:00.000Z",
  });

  // Global middleman remote board role excluded from default MX feed
  rows.push({
    id: "global-remote-1",
    source: "global-remote:remotive",
    source_url: "https://remotive.com/remote-jobs/global-remote-1",
    title: "Worldwide Remote BI Lead",
    company: "RemoteCorp",
    location: "Worldwide",
    country_code: "US",
    sector: "data",
    hub: "remote_mx_latam",
    workplace_type: "remote",
    raw_text: "<p>Worldwide remote BI role.</p>",
    status: "active",
    posted_at: "2026-12-02T12:00:00.000Z",
    first_seen_at: "2026-12-02T12:00:00.000Z",
  });

  await svc.from("job_postings").insert(rows);

  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);

  // Alice likes a page-2 MX role (mx-role-28), marks applied on the US role, and both likes+applies on the global-remote role
  assert.equal(
    (
      await handleToggleUserJobState(
        stateRequest("mx-role-28", { isLiked: true }),
        "mx-role-28",
        aliceClient
      )
    ).status,
    200
  );
  assert.equal(
    (
      await handleToggleUserJobState(
        stateRequest("us-domestic-1", { isApplied: true }),
        "us-domestic-1",
        aliceClient
      )
    ).status,
    200
  );
  assert.equal(
    (
      await handleToggleUserJobState(
        stateRequest("global-remote-1", { isLiked: true, isApplied: true }),
        "global-remote-1",
        aliceClient
      )
    ).status,
    200
  );

  // 1. loadDashboardData returns page 1 (25 MX roles) AND hydrates all 3 cross-page/cross-region savedJobs
  const aliceDash = await loadDashboardData(aliceClient, { page: 1, pageSize: 25 });
  assert.equal(aliceDash.jobs.length, 25);
  assert.ok(
    !aliceDash.jobs.some((j) => j.id === "mx-role-28"),
    "mx-role-28 is on page 2, not page 1"
  );
  assert.ok(Array.isArray(aliceDash.savedJobs), "DashboardPageData must expose savedJobs");

  const savedById = new Map(aliceDash.savedJobs.map((j) => [j.id, j]));
  assert.equal(savedById.get("mx-role-28")?.isLiked, true);
  assert.equal(savedById.get("mx-role-28")?.isApplied, false);
  assert.equal(savedById.get("us-domestic-1")?.isApplied, true);
  assert.equal(savedById.get("us-domestic-1")?.isLiked, false);
  assert.equal(savedById.get("global-remote-1")?.isLiked, true);
  assert.equal(savedById.get("global-remote-1")?.isApplied, true);

  // Bob sees no savedJobs
  const bobDash = await loadDashboardData(bobClient, { page: 1, pageSize: 25 });
  assert.equal(bobDash.savedJobs.length, 0);

  // 2. Paginated GET /api/jobs (page 2) joins Alice's current Liked / Applied status
  const page2Req = new NextRequest(
    "http://localhost:3000/api/jobs?page=2&pageSize=25&summary=true&regionalOnly=true"
  );
  const alicePage2Res = await handleGetPublicJobs(page2Req, aliceClient as never);
  assert.equal(alicePage2Res.status, 200);
  const alicePage2Json = (await alicePage2Res.json()) as { jobs: JobPosting[] };
  const page2LikedRole = alicePage2Json.jobs.find((j) => j.id === "mx-role-28");
  assert.ok(page2LikedRole, "Expected mx-role-28 on page 2");
  assert.equal(page2LikedRole?.isLiked, true);
  assert.equal(page2LikedRole?.isApplied, false);

  // Bob on page 2 sees isLiked: false for the same role
  const bobPage2Res = await handleGetPublicJobs(page2Req, bobClient as never);
  const bobPage2Json = (await bobPage2Res.json()) as { jobs: JobPosting[] };
  const bobPage2Role = bobPage2Json.jobs.find((j) => j.id === "mx-role-28");
  assert.equal(bobPage2Role?.isLiked, false);
  assert.equal(bobPage2Role?.isApplied, false);

  // 3. Direct tab hydration via GET /api/jobs?tab=liked and ?tab=applied across full catalog
  const likedTabRes = await handleGetPublicJobs(
    new NextRequest("http://localhost:3000/api/jobs?tab=liked&summary=true"),
    aliceClient as never
  );
  assert.equal(likedTabRes.status, 200);
  const likedTabJson = (await likedTabRes.json()) as {
    jobs: JobPosting[];
    totalCount: number;
  };
  assert.equal(likedTabJson.totalCount, 2);
  assert.deepEqual(
    likedTabJson.jobs.map((j) => j.id).sort(),
    ["global-remote-1", "mx-role-28"]
  );

  const appliedTabRes = await handleGetPublicJobs(
    new NextRequest("http://localhost:3000/api/jobs?tab=applied&summary=true"),
    aliceClient as never
  );
  assert.equal(appliedTabRes.status, 200);
  const appliedTabJson = (await appliedTabRes.json()) as {
    jobs: JobPosting[];
    totalCount: number;
  };
  assert.equal(appliedTabJson.totalCount, 2);
  assert.deepEqual(
    appliedTabJson.jobs.map((j) => j.id).sort(),
    ["global-remote-1", "us-domestic-1"]
  );

  // Anon user gets empty tab results
  const anonLikedRes = await handleGetPublicJobs(
    new NextRequest("http://localhost:3000/api/jobs?tab=liked&summary=true"),
    store.asAnon() as never
  );
  const anonLikedJson = (await anonLikedRes.json()) as { jobs: JobPosting[] };
  assert.equal(anonLikedJson.jobs.length, 0);

  // 4. JobBoard renders cross-page & cross-region roles in Liked and Applied tabs from savedJobs
  const likedHtml = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: aliceDash.jobs,
      savedJobs: aliceDash.savedJobs,
      initialFeedTab: "liked",
      isGuest: false,
    })
  );
  assert.ok(likedHtml.includes("MX Data Analyst 28"));
  assert.ok(likedHtml.includes("Worldwide Remote BI Lead"));

  const appliedHtml = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: aliceDash.jobs,
      savedJobs: aliceDash.savedJobs,
      initialFeedTab: "applied",
      isGuest: false,
    })
  );
  assert.ok(appliedHtml.includes("US Staff Analytics Engineer"));
  assert.ok(appliedHtml.includes("Worldwide Remote BI Lead"));
});

test("Ticket #104 Slice 3: Mark Applied sits in the top utility bar beside Direct employer and stays persistently green as Applied once toggled", () => {
  const job = makeJob({
    id: "top-bar-job-1",
    title: "Staff Data Scientist",
    company: "Kavak",
    url: "https://boards.greenhouse.io/kavak/jobs/999",
  });

  // Unapplied state
  const unappliedHtml = renderToStaticMarkup(
    React.createElement(JobBoardDetail, {
      job,
      isApplied: false,
      isGuest: false,
      onBack: () => {},
      onToggleApplied: () => {},
    })
  );

  const topBarIdx = unappliedHtml.indexOf('data-testid="job-detail-top-bar"');
  const directBadgeIdx = unappliedHtml.indexOf("Direct employer");
  const appliedBtnIdx = unappliedHtml.indexOf('data-testid="job-detail-applied-btn"');
  const scrollBodyIdx = unappliedHtml.indexOf("overflow-y-auto");
  const footerIdx = unappliedHtml.indexOf('data-testid="job-detail-footer"');

  assert.ok(topBarIdx >= 0, "Expected data-testid='job-detail-top-bar'");
  assert.ok(directBadgeIdx > topBarIdx, "Expected Direct employer badge inside top utility bar");
  assert.ok(
    appliedBtnIdx > directBadgeIdx && appliedBtnIdx < scrollBodyIdx,
    "Expected Mark Applied button inside the top utility bar beside Direct employer, before the scrollable body"
  );
  assert.equal(
    unappliedHtml.slice(footerIdx).includes('data-testid="job-detail-applied-btn"'),
    false,
    "Mark Applied must no longer be duplicated inside the bottom footer"
  );
  assert.ok(unappliedHtml.includes('aria-pressed="false"'));
  assert.ok(unappliedHtml.includes(">Mark Applied</button>"));

  // Applied state -> persistently green displaying "Applied"
  const appliedHtml = renderToStaticMarkup(
    React.createElement(JobBoardDetail, {
      job: { ...job, isApplied: true },
      isApplied: true,
      isGuest: false,
      onBack: () => {},
      onToggleApplied: () => {},
    })
  );

  const appliedBtnMatch = appliedHtml.match(
    /<button[^>]*data-testid="job-detail-applied-btn"[^>]*>([\s\S]*?)<\/button>/
  );
  assert.ok(appliedBtnMatch, "Expected rendered Mark Applied toggle button");
  assert.ok(appliedBtnMatch[0].includes('aria-pressed="true"'));
  assert.ok(
    /bg-emerald-600|bg-emerald-500/.test(appliedBtnMatch[0]),
    `Expected persistent green styling on Applied button, got: ${appliedBtnMatch[0]}`
  );
  assert.equal(appliedBtnMatch[1].trim(), "Applied");
});

test("Ticket #104 Slice 4: split-pane keeps Job Posting detail pane fixed in view with independent vertical scroll containment", () => {
  const job = makeJob({
    id: "split-scroll-1",
    title: "Principal Analytics Engineer",
    description: "Long role description\n".repeat(40),
  });

  const html = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: [job],
      initialSelectedJobId: "split-scroll-1",
      isGuest: false,
    })
  );

  // Split-pane container constrains height to viewport and clips outer overflow
  const splitContainerMatch = html.match(
    /<div[^>]*data-testid="split-pane-container"[^>]*>/
  );
  assert.ok(splitContainerMatch, "Expected split-pane-container");
  assert.ok(splitContainerMatch[0].includes("lg:overflow-hidden"));
  assert.ok(splitContainerMatch[0].includes("min-h-0"));

  // Detail wrapper stays sticky and bounds max height inside the grid cell
  const detailPaneMatch = html.match(
    /<div[^>]*data-testid="job-detail-scroll-pane"[^>]*>/
  );
  assert.ok(detailPaneMatch, "Expected job-detail-scroll-pane");
  assert.ok(detailPaneMatch[0].includes("min-h-0"));
  assert.ok(detailPaneMatch[0].includes("lg:sticky"));
  assert.ok(detailPaneMatch[0].includes("lg:max-h-full"));
  assert.ok(detailPaneMatch[0].includes("lg:overflow-hidden"));

  // JobBoardDetail motion card wrapper has min-h-0 + flex-1 + max-h-full + overflow-hidden so inner body scrolls independently
  const detailHtml = renderToStaticMarkup(
    React.createElement(JobBoardDetail, {
      job,
      isGuest: false,
      onBack: () => {},
    })
  );
  const detailCardMatch = detailHtml.match(
    /<div[^>]*data-testid="job-detail-card"[^>]*>/
  );
  assert.ok(detailCardMatch, "Expected data-testid='job-detail-card' on JobBoardDetail root");
  assert.ok(detailCardMatch[0].includes("min-h-0"));
  assert.ok(detailCardMatch[0].includes("max-h-full"));
  assert.ok(detailCardMatch[0].includes("flex-1"));
  assert.ok(detailCardMatch[0].includes("overflow-hidden"));
  assert.ok(detailHtml.includes('data-testid="job-detail-body-scroll"'));
  assert.ok(detailHtml.includes("min-h-0 flex-1 overflow-y-auto"));
});

test("Ticket #104 Slice 4: Active Resume name truncates cleanly while Active badge stays shrink-0 and unclipped", () => {
  const longProfile: CloudResumeProfile = {
    id: "prof-long-1",
    name: "Senior_Data_Analytics_Engineering_Resume_Mexico_City_2026_Final_v4_Tailored.pdf",
    targetRole: "Staff Analytics Engineer & Platform Lead",
    content: "SQL Python dbt",
    parsedSkills: ["SQL", "Python", "dbt"],
    isActive: true,
    isMaster: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  const cvPanelHtml = renderToStaticMarkup(
    React.createElement(CvPanel, {
      fullName: "Ana Morales",
      profiles: [longProfile],
      activeProfile: longProfile,
    })
  );

  const nameMatch = cvPanelHtml.match(
    /<p[^>]*data-testid="active-resume-name"[^>]*>([\s\S]*?)<\/p>/
  );
  assert.ok(nameMatch, "Expected data-testid='active-resume-name' in CvPanel");
  assert.ok(nameMatch[0].includes("min-w-0"), "Active Resume name must have min-w-0");
  assert.ok(nameMatch[0].includes("truncate"), "Active Resume name must have truncate");

  const badgeMatch = cvPanelHtml.match(
    /<span[^>]*data-testid="active-resume-badge"[^>]*>Active<\/span>/
  );
  assert.ok(badgeMatch, "Expected data-testid='active-resume-badge' in CvPanel");
  assert.ok(badgeMatch[0].includes("shrink-0"), "Active badge must have shrink-0");

  // Dashboard JobBoard header also truncates Active Resume name cleanly
  const boardHtml = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: [makeJob({ id: "j-trunc-1" })],
      activeProfile: longProfile,
      profiles: [longProfile],
      isGuest: false,
    })
  );
  const headerNameMatch = boardHtml.match(
    /<strong[^>]*data-testid="job-feed-active-resume-name"[^>]*>[\s\S]*?<\/strong>/
  );
  assert.ok(headerNameMatch, "Expected data-testid='job-feed-active-resume-name' in JobBoard header");
  assert.ok(headerNameMatch[0].includes("truncate"));
  assert.ok(headerNameMatch[0].includes("min-w-0"));
});

test("Ticket #104 Slice 4: Include unlisted experience checkbox is removed from dashboard UI while unlisted roles still rank below explicit matches internally", () => {
  const explicitJunior = makeJob({
    id: "exp-junior-1",
    title: "Junior Data Analyst",
    experienceYears: 2,
    description: "2+ years of SQL experience required.",
  });
  const unlistedRole = makeJob({
    id: "exp-unlisted-1",
    title: "Data Analyst",
    experienceYears: undefined,
    description: "Work with SQL, Looker, and cross-functional teams.",
  });
  const seniorMismatch = makeJob({
    id: "exp-senior-1",
    title: "Principal Data Engineer",
    experienceYears: 8,
    description: "8+ years of experience required.",
  });

  // Even when an experience level is active, the checkbox is removed from the dashboard UI
  const html = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: [unlistedRole, explicitJunior, seniorMismatch],
      initialExperienceLevel: "junior",
      isGuest: false,
    })
  );
  assert.equal(
    /Include unlisted experience/i.test(html),
    false,
    "JobBoard must NOT render the Include unlisted experience checkbox"
  );

  // Internally, unlisted-experience roles remain quietly ranked below explicit experience matches
  const ranked = filterAndScoreDashboardJobs(
    [unlistedRole, explicitJunior, seniorMismatch],
    {
      experienceLevel: "junior",
      locationQuery: "Mexico City",
    }
  );
  assert.deepEqual(
    ranked.map((j) => j.id),
    ["exp-junior-1", "exp-unlisted-1"],
    "Explicit experience match must rank first, unlisted below it, and senior mismatch excluded"
  );
});

test("Ticket #104 Slice 4: SideRail stays sticky at viewport height across workspace pages", () => {
  const html = renderToStaticMarkup(React.createElement(SideRail, { isGuest: false }));
  const asideMatch = html.match(/<aside[^>]*>/);
  assert.ok(asideMatch, "Expected <aside> in SideRail");
  assert.ok(asideMatch[0].includes("sticky"), `Expected sticky on SideRail, got: ${asideMatch[0]}`);
  assert.ok(asideMatch[0].includes("top-0"), `Expected top-0 on SideRail, got: ${asideMatch[0]}`);
  assert.ok(asideMatch[0].includes("h-screen"), `Expected h-screen on SideRail, got: ${asideMatch[0]}`);
});
