import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { handlePostManualJobEntry } from "../src/lib/manual-job-entry-handler";
import { queryPublicJobs } from "../src/lib/public-jobs";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

function manualRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost:3000/api/jobs/manual", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const validEntry = {
  title: "Data Analyst",
  company: "Clip",
  url: "https://jobs.lever.co/clip/abc-123/?utm_source=linkedin",
  description:
    "Build dashboards with SQL, Python and Power BI for our Mexico City analytics team.",
  location: "Mexico City, Mexico",
};

async function withFetchSpy<T>(run: () => Promise<T>) {
  const calls: unknown[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (...args: unknown[]) => {
    calls.push(args);
    throw new Error("unexpected outbound fetch");
  }) as typeof fetch;
  try {
    return { result: await run(), calls };
  } finally {
    globalThis.fetch = original;
  }
}

test("Manual Job Entry rejects anonymous requests with 401 and writes nothing", async () => {
  const store = createInMemorySupabaseStore();
  const res = await handlePostManualJobEntry(manualRequest(validEntry), store.asAnon());
  assert.equal(res.status, 401);
  assert.equal(store.tables.job_postings.length, 0);
});

test("Manual Job Entry stores a pasted posting with zero outbound fetches and shows it on the dashboard feed", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "member@flowfru.mx", createPublicUser: true });
  const client = store.asUser(user.id);

  const { result: res, calls } = await withFetchSpy(() =>
    handlePostManualJobEntry(manualRequest(validEntry), client)
  );

  assert.equal(res.status, 201);
  assert.equal(calls.length, 0, "manual paste must never fetch server-side");

  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.job.title, "Data Analyst");

  assert.equal(store.tables.job_postings.length, 1);
  const row = store.tables.job_postings[0];
  assert.equal(row.source, "manual");
  assert.equal(row.submitted_by_user_id, user.id);
  assert.equal(row.source_url, "https://jobs.lever.co/clip/abc-123");
  assert.equal(row.status, "active");
  assert.ok(row.sector);
  assert.ok(row.hub);
  assert.ok(row.required_skills.includes("SQL"));

  const feed = await queryPublicJobs({}, client);
  assert.ok(feed.jobs.some((job) => job.id === row.id));
});

test("Manual Job Entry never fetches the submitted URL, even for private-network addresses", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "member@flowfru.mx", createPublicUser: true });
  const { result: res, calls } = await withFetchSpy(() =>
    handlePostManualJobEntry(
      manualRequest({ ...validEntry, url: "http://169.254.169.254/latest/meta-data" }),
      store.asUser(user.id)
    )
  );
  assert.equal(calls.length, 0);
  assert.equal(res.status, 201);
});

test("Manual Job Entry validates required fields and http(s) URLs", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "member@flowfru.mx", createPublicUser: true });
  const client = store.asUser(user.id);

  for (const bad of [
    { ...validEntry, title: "  " },
    { ...validEntry, company: "" },
    { ...validEntry, description: "" },
    { ...validEntry, url: "javascript:alert(1)" },
    { ...validEntry, url: "not a url" },
  ]) {
    const res = await handlePostManualJobEntry(manualRequest(bad), client);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }

  const malformed = await handlePostManualJobEntry(
    new NextRequest("http://localhost:3000/api/jobs/manual", { method: "POST", body: "{nope" }),
    client
  );
  assert.equal(malformed.status, 400);
  assert.equal(store.tables.job_postings.length, 0);
});

test("Manual Job Entry deduplicates on canonical URL and never overwrites another user's or system posting", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, { email: "alice@flowfru.mx", createPublicUser: true });
  const bob = seedAuthUser(store, { email: "bob@flowfru.mx", createPublicUser: true });

  const first = await handlePostManualJobEntry(manualRequest(validEntry), store.asUser(alice.id));
  assert.equal(first.status, 201);

  // Same job, differently decorated URL, by the same user: updated in place.
  const again = await handlePostManualJobEntry(
    manualRequest({
      ...validEntry,
      url: "HTTPS://jobs.lever.co/clip/abc-123?utm_campaign=x#apply",
      description: validEntry.description + " Updated.",
    }),
    store.asUser(alice.id)
  );
  assert.equal(again.status, 200);
  assert.equal(store.tables.job_postings.length, 1);

  // Another user pasting the same URL gets the existing posting back, with no overwrite.
  const other = await handlePostManualJobEntry(
    manualRequest({ ...validEntry, title: "Hijacked" }),
    store.asUser(bob.id)
  );
  assert.equal(other.status, 200);
  const otherBody = await other.json();
  assert.equal(otherBody.duplicate, true);
  assert.equal(store.tables.job_postings.length, 1);
  assert.equal(store.tables.job_postings[0].title, "Data Analyst");
  assert.equal(store.tables.job_postings[0].submitted_by_user_id, alice.id);
});

test("Manual Job Entry accepts unclassified roles without rejecting with 400 and honors optional user-supplied sector", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "ops@flowfru.mx", createPublicUser: true });
  const client = store.asUser(user.id);

  // Role with zero tech/data/aerospace keywords -> falls back safely to "tech"
  const fallbackRes = await handlePostManualJobEntry(
    manualRequest({
      title: "Operations Coordinator",
      company: "Mercado Local",
      url: "https://careers.mercadolocal.mx/jobs/ops-1",
      description: "Coordinate weekly vendor schedules, office logistics, and team calendars in CDMX.",
      location: "Mexico City, Mexico",
    }),
    client
  );
  assert.equal(fallbackRes.status, 201);
  const fallbackBody = await fallbackRes.json();
  assert.equal(fallbackBody.success, true);
  assert.equal(fallbackBody.job.sector, "tech");

  // Unclassified role with optional user-supplied sector -> honors supplied sector
  const hintedRes = await handlePostManualJobEntry(
    manualRequest({
      title: "Business Operations Lead",
      company: "Mercado Local",
      url: "https://careers.mercadolocal.mx/jobs/ops-2",
      description: "Lead quarterly planning and stakeholder reviews across regional teams.",
      location: "Monterrey, Mexico",
      sector: "data",
    }),
    client
  );
  assert.equal(hintedRes.status, 201);
  const hintedBody = await hintedRes.json();
  assert.equal(hintedBody.success, true);
  assert.equal(hintedBody.job.sector, "data");
});

test("Manual Job Entry upserts public.users row for first-time users before inserting job_postings", async () => {
  const store = createInMemorySupabaseStore();
  const firstTimeUser = seedAuthUser(store, {
    email: "firsttime@flowfru.mx",
    createPublicUser: false,
  });
  assert.equal(store.tables.users.length, 0);

  const res = await handlePostManualJobEntry(
    manualRequest(validEntry),
    store.asUser(firstTimeUser.id)
  );
  assert.equal(res.status, 201);
  assert.equal(store.tables.users.length, 1);
  assert.equal(store.tables.users[0].id, firstTimeUser.id);
  assert.equal(store.tables.users[0].email, "firsttime@flowfru.mx");
  assert.equal(store.tables.job_postings.length, 1);
  assert.equal(store.tables.job_postings[0].submitted_by_user_id, firstTimeUser.id);
});
