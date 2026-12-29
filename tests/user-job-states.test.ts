import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import { SUPABASE_MIGRATION_FILES } from "../scripts/setup-supabase-db";
import { handleToggleUserJobState } from "../src/lib/user-job-states";
import { loadDashboardData } from "../src/lib/dashboard-loader";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;

const USER_JOB_STATES_MIGRATION_REL =
  "supabase/migrations/20261203000001_user_job_states.sql";

test("Slice 1: user_job_states SQL migration exists, defines RLS + unique constraint, and is registered in setup-supabase-db.ts", () => {
  const migrationPath = join(process.cwd(), USER_JOB_STATES_MIGRATION_REL);
  assert.equal(
    existsSync(migrationPath),
    true,
    `Missing migration file: ${USER_JOB_STATES_MIGRATION_REL}`
  );

  const sql = readFileSync(migrationPath, "utf8");
  assert.match(sql, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+user_job_states\b/i);
  assert.match(sql, /user_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+users\s*\(\s*id\s*\)\s+ON\s+DELETE\s+CASCADE/i);
  assert.match(sql, /job_posting_id\s+TEXT\s+NOT\s+NULL\s+REFERENCES\s+job_postings\s*\(\s*id\s*\)\s+ON\s+DELETE\s+CASCADE/i);
  assert.match(sql, /is_liked\s+BOOLEAN\s+NOT\s+NULL\s+DEFAULT\s+FALSE/i);
  assert.match(sql, /liked_at\s+TIMESTAMPTZ/i);
  assert.match(sql, /is_applied\s+BOOLEAN\s+NOT\s+NULL\s+DEFAULT\s+FALSE/i);
  assert.match(sql, /applied_at\s+TIMESTAMPTZ/i);
  assert.match(sql, /UNIQUE\s*\(\s*user_id\s*,\s*job_posting_id\s*\)/i);
  assert.match(sql, /ALTER\s+TABLE\s+user_job_states\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i);
  assert.match(sql, /CREATE\s+POLICY\s+user_job_states_own\s+ON\s+user_job_states/i);
  assert.match(sql, /USING\s*\(\s*user_id\s*=\s*auth\.uid\(\)\s*\)/i);
  assert.match(sql, /WITH\s+CHECK\s*\(\s*user_id\s*=\s*auth\.uid\(\)\s*\)/i);

  assert.ok(
    (SUPABASE_MIGRATION_FILES as readonly string[]).includes(
      USER_JOB_STATES_MIGRATION_REL
    ),
    "SUPABASE_MIGRATION_FILES must include user_job_states migration"
  );
});

test("Slice 1: InMemorySupabaseClient enforces RLS isolation, unique (user_id, job_posting_id), FK checks, and cascade delete on user_job_states", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice@flowfru.test",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob@flowfru.test",
    createPublicUser: true,
  });

  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);
  const anonClient = store.asAnon();
  const svcClient = store.asServiceRole();

  await svcClient.from("job_postings").insert({
    id: "job-state-1",
    source: "greenhouse",
    source_url: "https://example.com/jobs/state-1",
    title: "Data Analyst",
    company: "Clip",
    location: "Mexico City",
    raw_text: "SQL Python dbt",
  });

  // Anon cannot read or write user_job_states
  const anonInsert = await anonClient.from("user_job_states").insert({
    user_id: alice.id,
    job_posting_id: "job-state-1",
    is_liked: true,
  });
  assert.ok(anonInsert.error, "anon insert must fail");

  // Alice can upsert her state
  const { data: upserted, error: upsertErr } = await aliceClient
    .from("user_job_states")
    .upsert(
      {
        user_id: alice.id,
        job_posting_id: "job-state-1",
        is_liked: true,
        liked_at: "2026-12-02T12:00:00.000Z",
      },
      { onConflict: "user_id,job_posting_id" }
    )
    .select("*")
    .single();
  assert.equal(upsertErr, null);
  assert.equal(upserted?.is_liked, true);
  assert.equal(upserted?.is_applied, false);

  // Duplicate insert for same (user_id, job_posting_id) fails with 23505
  const dupInsert = await aliceClient.from("user_job_states").insert({
    user_id: alice.id,
    job_posting_id: "job-state-1",
    is_liked: false,
  });
  assert.equal(dupInsert.error?.code, "23505");

  // Bob cannot see Alice's rows or write under Alice's user_id
  const { data: bobRows } = await bobClient.from("user_job_states").select("*");
  assert.equal(bobRows?.length ?? 0, 0);

  const bobSpoof = await bobClient.from("user_job_states").insert({
    user_id: alice.id,
    job_posting_id: "job-state-1",
    is_applied: true,
  });
  assert.equal(bobSpoof.error?.code, "42501");

  // FK check rejects unknown job_posting_id
  const badFk = await aliceClient.from("user_job_states").insert({
    user_id: alice.id,
    job_posting_id: "non-existent-job",
    is_liked: true,
  });
  assert.equal(badFk.error?.code, "23503");

  // Cascade delete when job_posting is deleted
  await svcClient.from("job_postings").delete().eq("id", "job-state-1");
  const { data: afterJobDelete } = await aliceClient
    .from("user_job_states")
    .select("*");
  assert.equal(afterJobDelete?.length ?? 0, 0);
});

function stateRequest(jobId: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000/api/jobs/${jobId}/state`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("Slice 2: POST /api/jobs/[jobId]/state enforces auth, validates jobId & payload, persists Like/Applied independently, and hydrates loadDashboardData", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice@flowfru.test",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob@flowfru.test",
    createPublicUser: true,
  });

  const svc = store.asServiceRole();
  await svc.from("job_postings").insert([
    {
      id: "job-pub-1",
      source: "greenhouse",
      source_url: "https://example.com/jobs/pub-1",
      title: "Analytics Engineer",
      company: "Kavak",
      location: "Mexico City",
      country_code: "MX",
      raw_text: "SQL dbt Python",
    },
    {
      id: "job-ext-1",
      source: "manual",
      source_url: "https://example.com/jobs/ext-1",
      title: "Staff Data Analyst",
      company: "Clip",
      location: "Mexico City",
      country_code: "MX",
      raw_text: "SQL Looker",
      submitted_by_user_id: alice.id,
    },
  ]);

  // Unauthenticated -> 401
  const anonRes = await handleToggleUserJobState(
    stateRequest("job-pub-1", { isLiked: true }),
    "job-pub-1",
    store.asAnon()
  );
  assert.equal(anonRes.status, 401);

  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);

  // Unknown jobId -> 404
  const missingJobRes = await handleToggleUserJobState(
    stateRequest("job-unknown", { isLiked: true }),
    "job-unknown",
    aliceClient
  );
  assert.equal(missingJobRes.status, 404);

  // Invalid body -> 400
  const badBodyRes = await handleToggleUserJobState(
    stateRequest("job-pub-1", {}),
    "job-pub-1",
    aliceClient
  );
  assert.equal(badBodyRes.status, 400);

  // Alice likes job-pub-1
  const likeRes = await handleToggleUserJobState(
    stateRequest("job-pub-1", { isLiked: true }),
    "job-pub-1",
    aliceClient
  );
  assert.equal(likeRes.status, 200);
  const likeJson = await likeRes.json();
  assert.equal(likeJson.state.isLiked, true);
  assert.ok(likeJson.state.likedAt);
  assert.equal(likeJson.state.isApplied, false);
  assert.equal(likeJson.state.appliedAt, null);

  // Alice marks job-pub-1 applied (preserves isLiked: true!)
  const applyRes = await handleToggleUserJobState(
    stateRequest("job-pub-1", { isApplied: true }),
    "job-pub-1",
    aliceClient
  );
  assert.equal(applyRes.status, 200);
  const applyJson = await applyRes.json();
  assert.equal(applyJson.state.isLiked, true);
  assert.ok(applyJson.state.likedAt);
  assert.equal(applyJson.state.isApplied, true);
  assert.ok(applyJson.state.appliedAt);

  // Alice unlikes job-pub-1 (preserves isApplied: true!)
  const unlikeRes = await handleToggleUserJobState(
    stateRequest("job-pub-1", { isLiked: false }),
    "job-pub-1",
    aliceClient
  );
  assert.equal(unlikeRes.status, 200);
  const unlikeJson = await unlikeRes.json();
  assert.equal(unlikeJson.state.isLiked, false);
  assert.equal(unlikeJson.state.likedAt, null);
  assert.equal(unlikeJson.state.isApplied, true);
  assert.ok(unlikeJson.state.appliedAt);

  // loadDashboardData hydrates Alice's states + External Job flag, while Bob sees clean defaults
  const aliceDash = await loadDashboardData(aliceClient);
  const alicePubJob = aliceDash.jobs.find((j) => j.id === "job-pub-1");
  const aliceExtJob = aliceDash.jobs.find((j) => j.id === "job-ext-1");
  assert.equal(alicePubJob?.isLiked, false);
  assert.equal(alicePubJob?.isApplied, true);
  assert.ok(alicePubJob?.appliedAt);
  assert.equal(alicePubJob?.isExternal, false);
  assert.equal(aliceExtJob?.isExternal, true);
  assert.equal(aliceExtJob?.submittedByUserId, alice.id);

  const bobDash = await loadDashboardData(bobClient);
  const bobPubJob = bobDash.jobs.find((j) => j.id === "job-pub-1");
  assert.equal(bobPubJob?.isLiked, false);
  assert.equal(bobPubJob?.isApplied, false);
});

import {
  computeFeedTabCounts,
  filterJobsByFeedTab,
  isExternalJobPosting,
  type FeedJobState,
} from "../src/lib/job-feed-tabs";
import type { JobPosting } from "../src/lib/types";

function makeJob(overrides: Partial<JobPosting>): JobPosting {
  return {
    id: "j-1",
    title: "Data Analyst",
    company: "Kavak",
    location: "Mexico City",
    remote: false,
    source: "greenhouse",
    postedAt: "2026-12-01T00:00:00Z",
    matchScore: 70,
    keySkillsMatched: ["SQL"],
    keySkillsMissing: [],
    ...overrides,
  };
}

test("Slice 3: job-feed-tabs filters Recommended (hiding applied), Liked, Applied, and External with accurate live counts", () => {
  const pubActive = makeJob({ id: "pub-1" });
  const pubLiked = makeJob({ id: "pub-2", isLiked: true });
  const pubApplied = makeJob({ id: "pub-3", isApplied: true, isLiked: true });
  const extActive = makeJob({
    id: "ext-1",
    source: "manual",
    isExternal: true,
    submittedByUserId: "u-1",
  });
  const extApplied = makeJob({
    id: "ext-2",
    source: "extension",
    isApplied: true,
  });

  const allJobs = [pubActive, pubLiked, pubApplied, extActive, extApplied];
  const stateMap = new Map<string, FeedJobState>([
    ["pub-2", { isLiked: true, isApplied: false }],
    ["pub-3", { isLiked: true, isApplied: true }],
    ["ext-2", { isLiked: false, isApplied: true }],
  ]);

  assert.equal(isExternalJobPosting(pubActive), false);
  assert.equal(isExternalJobPosting(extActive), true);
  assert.equal(isExternalJobPosting(extApplied), true);

  const counts = computeFeedTabCounts(allJobs, stateMap);
  assert.deepEqual(counts, {
    recommended: 2, // pub-1, pub-2 (excludes applied pub-3 and all External Jobs ext-1/ext-2)
    liked: 2, // pub-2, pub-3
    applied: 2, // pub-3, ext-2
    external: 2, // ext-1, ext-2
  });

  assert.deepEqual(
    filterJobsByFeedTab(allJobs, "recommended", stateMap).map((j) => j.id),
    ["pub-1", "pub-2"]
  );
  assert.deepEqual(
    filterJobsByFeedTab(allJobs, "liked", stateMap).map((j) => j.id),
    ["pub-2", "pub-3"]
  );
  assert.deepEqual(
    filterJobsByFeedTab(allJobs, "applied", stateMap).map((j) => j.id),
    ["pub-3", "ext-2"]
  );
  assert.deepEqual(
    filterJobsByFeedTab(allJobs, "external", stateMap).map((j) => j.id),
    ["ext-1", "ext-2"]
  );
});

import { JobBoard } from "../src/components/dashboard/JobBoard";
import { JobBoardCard } from "../src/components/dashboard/JobBoardCard";
import { JobBoardDetail } from "../src/components/dashboard/JobBoardDetail";

test("Slice 4: JobBoard renders Recommended, Liked, Applied, External tabs with live counts and viewport-locked split-pane scroll containers", () => {
  const jobs: JobPosting[] = [
    makeJob({ id: "rec-1", title: "Data Analyst", location: "Mexico City, Mexico" }),
    makeJob({
      id: "liked-1",
      title: "BI Engineer",
      location: "Mexico City, Mexico",
      isLiked: true,
    }),
    makeJob({
      id: "applied-1",
      title: "Analytics Lead",
      location: "Mexico City, Mexico",
      isApplied: true,
    }),
    makeJob({
      id: "ext-1",
      title: "External Data Role",
      location: "Mexico City, Mexico",
      source: "manual",
      isExternal: true,
    }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs,
      initialSelectedJobId: "rec-1",
      isGuest: false,
    })
  );

  // 4 top-level tabs with live counts
  assert.ok(html.includes('role="tablist"'));
  assert.ok(html.includes("Recommended"));
  assert.ok(html.includes("Liked"));
  assert.ok(html.includes("Applied"));
  assert.ok(html.includes("External"));

  // Split-pane viewport-locked independent scroll structure
  assert.ok(html.includes('data-testid="split-pane-container"'));
  assert.ok(html.includes("lg:overflow-hidden"));
  assert.ok(html.includes('data-testid="job-list-scroll-pane"'));
  assert.ok(html.includes("lg:overflow-y-auto"));
  assert.ok(html.includes('data-testid="job-detail-scroll-pane"'));

  // Applied and External roles are hidden from Recommended tab list, while public unapplied roles appear
  assert.ok(html.includes("Data Analyst"));
  assert.ok(html.includes("BI Engineer"));
  assert.ok(!html.includes("External Data Role"));
  assert.ok(!html.includes("Analytics Lead"));

  // External tab renders the External Job cleanly
  const externalHtml = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs,
      initialFeedTab: "external",
      isGuest: false,
    })
  );
  assert.ok(externalHtml.includes("External Data Role"));
});

test("Slice 4: JobBoardCard and JobBoardDetail render Like heart toggles, Mark Applied toggle, and pinned card footer with border", () => {
  const job = makeJob({
    id: "detail-1",
    title: "Senior Data Engineer",
    url: "https://boards.greenhouse.io/kavak/jobs/123",
    isLiked: true,
    isApplied: false,
  });

  const cardHtml = renderToStaticMarkup(
    React.createElement(JobBoardCard, {
      job,
      isLiked: true,
      isApplied: false,
      onSelect: () => {},
      onToggleLike: () => {},
    })
  );
  assert.ok(cardHtml.includes('data-testid="job-card-like-btn"'));
  assert.ok(cardHtml.includes('aria-pressed="true"'));

  const detailHtml = renderToStaticMarkup(
    React.createElement(JobBoardDetail, {
      job,
      isLiked: true,
      isApplied: false,
      onBack: () => {},
      onToggleLike: () => {},
      onToggleApplied: () => {},
    })
  );
  assert.ok(detailHtml.includes('data-testid="job-detail-like-btn"'));
  assert.ok(detailHtml.includes('data-testid="job-detail-applied-btn"'));
  assert.ok(detailHtml.includes("Mark Applied"));
  assert.ok(detailHtml.includes('data-testid="job-detail-footer"'));
  assert.ok(detailHtml.includes("Apply on employer site"));
  assert.ok(detailHtml.includes("Customize Your Resume"));

  // Pinned footer must appear AFTER the scrollable body closes, with a crisp top border
  const footerIdx = detailHtml.indexOf('data-testid="job-detail-footer"');
  const scrollBodyIdx = detailHtml.indexOf("overflow-y-auto");
  assert.ok(footerIdx > scrollBodyIdx && scrollBodyIdx > 0);
});
