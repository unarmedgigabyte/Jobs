import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { canonicalizeSourceUrl } from "../src/lib/discovery/url";
import {
  computeFreshnessVerdict,
  isStaleForClosure,
} from "../src/lib/discovery/freshness";
import {
  createOpenJobsAdapter,
  DEFAULT_OPEN_JOBS_BASE_URL,
  DEFAULT_OPEN_JOBS_TIMEOUT_MS,
} from "../src/lib/discovery/adapters/open-jobs";
import { AdapterRegistry } from "../src/lib/discovery/registry";
import { runJobSync } from "../src/lib/discovery/pipeline";
import type { JobAdapter } from "../src/lib/discovery/types";
import {
  handleGetJobSync,
  handlePostJobSync,
} from "../src/lib/jobs-sync-handler";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

test("canonicalizeSourceUrl normalizes host, ports, trailing slashes, fragments, and strips tracking params while preserving job IDs", () => {
  assert.equal(
    canonicalizeSourceUrl(
      "  HTTPS://Boards.Greenhouse.IO:443/Stripe/jobs/789012/?utm_source=linkedin&gh_jid=789012&utm_medium=social&fbclid=abc#apply  "
    ),
    "https://boards.greenhouse.io/Stripe/jobs/789012?gh_jid=789012"
  );

  assert.equal(
    canonicalizeSourceUrl("https://jobs.lever.co/nubank/AbCd-123/?lever-origin=applied&lever-source=LinkedIn"),
    "https://jobs.lever.co/nubank/AbCd-123"
  );

  // Query parameters are sorted deterministically regardless of original order
  assert.equal(
    canonicalizeSourceUrl("https://careers.example.com/openings/?role=data&id=42&gclid=xyz&ref=home"),
    canonicalizeSourceUrl("https://CAREERS.EXAMPLE.COM/openings?id=42&role=data&utm_campaign=q4")
  );

  // Root URLs with and without trailing slash match
  assert.equal(
    canonicalizeSourceUrl("https://careers.kavak.com/"),
    canonicalizeSourceUrl("https://careers.kavak.com")
  );

  // Default HTTP port 80 stripped, non-default port preserved
  assert.equal(
    canonicalizeSourceUrl("http://Example.com:80/jobs/1/"),
    "http://example.com/jobs/1"
  );
  assert.equal(
    canonicalizeSourceUrl("https://Example.com:8443/jobs/1/"),
    "https://example.com:8443/jobs/1"
  );
});

test("computeFreshnessVerdict assigns fresh, stale, restamped, and ghost accurately and checks 30-day stale closure", () => {
  const now = new Date("2026-11-25T12:00:00.000Z");

  // Brand-new role (5 days old) -> fresh
  assert.equal(
    computeFreshnessVerdict({
      firstSeenAt: "2026-11-20T12:00:00.000Z",
      lastSeenAt: "2026-11-25T12:00:00.000Z",
      postedAt: "2026-11-20T12:00:00.000Z",
      now,
    }),
    "fresh"
  );

  // Small timezone jitter (<48h) between first_seen_at and published_at stays fresh
  assert.equal(
    computeFreshnessVerdict({
      firstSeenAt: "2026-11-20T12:00:00.000Z",
      lastSeenAt: "2026-11-25T12:00:00.000Z",
      postedAt: "2026-11-21T00:00:00.000Z",
      now,
    }),
    "fresh"
  );

  // Observed for 45 days without re-stamping -> stale
  assert.equal(
    computeFreshnessVerdict({
      firstSeenAt: "2026-10-11T12:00:00.000Z",
      lastSeenAt: "2026-11-25T12:00:00.000Z",
      postedAt: "2026-10-11T12:00:00.000Z",
      now,
    }),
    "stale"
  );

  // Published date jumped 10 days ahead of first_seen_at -> restamped
  assert.equal(
    computeFreshnessVerdict({
      firstSeenAt: "2026-10-15T12:00:00.000Z",
      lastSeenAt: "2026-11-25T12:00:00.000Z",
      postedAt: "2026-11-24T12:00:00.000Z",
      now,
    }),
    "restamped"
  );

  // Re-posted on repeated sighting (postedAt advanced >= 2 days over previousPostedAt) -> restamped
  assert.equal(
    computeFreshnessVerdict({
      firstSeenAt: "2026-11-10T12:00:00.000Z",
      lastSeenAt: "2026-11-25T12:00:00.000Z",
      postedAt: "2026-11-24T12:00:00.000Z",
      previousPostedAt: "2026-11-10T12:00:00.000Z",
      now,
    }),
    "restamped"
  );

  // Open continuously for 200+ / 400+ days -> ghost
  assert.equal(
    computeFreshnessVerdict({
      firstSeenAt: "2025-10-01T12:00:00.000Z",
      lastSeenAt: "2026-11-25T12:00:00.000Z",
      postedAt: "2026-11-20T12:00:00.000Z",
      now,
    }),
    "ghost"
  );

  // Stale-to-closed boundary: unseen 29 days = false, unseen 30+ days = true
  assert.equal(isStaleForClosure("2026-10-27T12:00:00.000Z", now), false);
  assert.equal(isStaleForClosure("2026-10-26T12:00:00.000Z", now), true);
  assert.equal(isStaleForClosure("2026-09-01T12:00:00.000Z", now), true);
});

test("Layer 1 open-jobs adapter consumes paged NDJSON changes, filters Mexico/LatAm active sectors, maps freshness, and extracts removals", async () => {
  const now = new Date("2026-11-25T12:00:00.000Z");
  const generation = "a".repeat(64);
  const requestedUrls: string[] = [];
  const seenHeaders: Array<{ url: string; userAgent: string | null; hasSignal: boolean }> = [];

  const ndjsonLines = [
    // 1. Mexico Data Analyst (CDMX, fresh) -> KEEP (sector: data, country: MX)
    JSON.stringify({
      op: "upsert",
      key: "greenhouse/mercado-libre#101",
      job: {
        ats: "greenhouse",
        slug: "mercado-libre",
        id: "101",
        title: "Senior Data Analyst",
        location: "Ciudad de México, Mexico",
        url: "https://boards.greenhouse.io/mercadolibre/jobs/101?utm_source=feed",
        content: "<p>Build dashboards with SQL, Power BI, and Python. 3+ years experience.</p>",
        published_at: "2026-11-22T00:00:00Z",
        first_seen_at: "2026-11-22T01:00:00Z",
      },
    }),
    // 2. LatAm Remote Backend Engineer (restamped: published_at > first_seen_at by 12 days) -> KEEP (sector: tech, remote)
    JSON.stringify({
      op: "upsert",
      key: "lever/stripe#202",
      job: {
        ats: "lever",
        slug: "stripe",
        id: "202",
        title: "Backend Software Engineer",
        location: "Remote - LatAm",
        url: "https://jobs.lever.co/stripe/202/",
        content: "TypeScript, Node.js, PostgreSQL, and AWS microservices.",
        published_at: "2026-11-24T00:00:00Z",
        first_seen_at: "2026-11-12T00:00:00Z",
      },
    }),
    // 3. Worldwide Remote Analytics Engineer (ghost: >180d open) -> KEEP (sector: data, ghost)
    JSON.stringify({
      op: "upsert",
      key: "ashby/kavak#303",
      job: {
        ats: "ashby",
        slug: "kavak",
        id: "303",
        title: "Analytics Engineer",
        location: "Remote (Worldwide)",
        url: "https://jobs.ashbyhq.com/kavak/303",
        content: "dbt, Snowflake, SQL, Airflow data modeling.",
        published_at: "2025-10-01T00:00:00Z",
        first_seen_at: "2025-10-01T00:00:00Z",
      },
    }),
    // 4. US New Mexico role -> DROP (New Mexico is NOT Mexico!)
    JSON.stringify({
      op: "upsert",
      key: "greenhouse/sandia#404",
      job: {
        ats: "greenhouse",
        slug: "sandia",
        id: "404",
        title: "Data Engineer",
        location: "Albuquerque, New Mexico, USA",
        url: "https://boards.greenhouse.io/sandia/jobs/404",
        content: "Python, SQL, Spark.",
        published_at: "2026-11-20T00:00:00Z",
        first_seen_at: "2026-11-20T00:00:00Z",
      },
    }),
    // 5. US-Only Remote -> DROP
    JSON.stringify({
      op: "upsert",
      key: "greenhouse/uscorp#405",
      job: {
        ats: "greenhouse",
        slug: "uscorp",
        id: "405",
        title: "Full Stack Software Engineer",
        location: "Remote - US Only",
        url: "https://boards.greenhouse.io/uscorp/jobs/405",
        content: "React, TypeScript, Node.js.",
        published_at: "2026-11-20T00:00:00Z",
        first_seen_at: "2026-11-20T00:00:00Z",
      },
    }),
    // 6. Dormant Aerospace sector in Querétaro -> DROP (enabledSectorsOnly=true)
    JSON.stringify({
      op: "upsert",
      key: "workday/safran#406",
      job: {
        ats: "workday",
        slug: "safran",
        id: "406",
        title: "Aerospace Propulsion Stress Engineer",
        location: "Querétaro, Mexico",
        url: "https://safran.wd3.myworkdayjobs.com/jobs/406",
        content: "CATIA, AS9100, turbine aerostructures, NADCAP.",
        published_at: "2026-11-20T00:00:00Z",
        first_seen_at: "2026-11-20T00:00:00Z",
      },
    }),
    // 7. Upstream removal by key
    JSON.stringify({
      op: "remove",
      key: "greenhouse/clip#999",
      removal: "closed",
      removed_at_crawler: "2026-11-25T00:00:00Z",
    }),
    // 8. Upstream removal with explicit url
    JSON.stringify({
      op: "remove",
      key: "lever/konfio#888",
      removal: "closed",
      url: "https://jobs.lever.co/konfio/888/?utm_source=tracker",
    }),
    // 9. Malformed line should be skipped gracefully
    "{not-valid-json",
  ].join("\n");

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    const headers = new Headers(init?.headers);
    seenHeaders.push({
      url,
      userAgent: headers.get("user-agent"),
      hasSignal: Boolean(init?.signal),
    });

    if (url.endsWith("/data/changes/latest.json")) {
      return new Response(
        JSON.stringify({
          version: 2,
          kind: "delta",
          cursor: "2026-11-25",
          previous: null,
          generation,
          pages: [{ file: "000000.ndjson", rows: 8, bytes: ndjsonLines.length }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    if (url.endsWith(`/data/changes/${generation}/000000.ndjson`)) {
      return new Response(ndjsonLines, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      });
    }

    return new Response("Not Found", { status: 404 });
  };

  assert.equal(DEFAULT_OPEN_JOBS_TIMEOUT_MS, 15_000);
  const adapter = createOpenJobsAdapter({
    fetchImpl: mockFetch,
    now: () => now,
  });

  const result = await adapter.fetchJobs();
  assert.equal(result.status, "ok");
  assert.equal(requestedUrls.length, 2);
  assert.equal(requestedUrls[0], `${DEFAULT_OPEN_JOBS_BASE_URL}/data/changes/latest.json`);
  assert.equal(
    requestedUrls[1],
    `${DEFAULT_OPEN_JOBS_BASE_URL}/data/changes/${generation}/000000.ndjson`
  );
  assert.ok(seenHeaders.every((h) => h.hasSignal && Boolean(h.userAgent)));

  assert.equal(result.jobs.length, 3);

  const [dataAnalyst, backendEng, analyticsEng] = result.jobs;
  assert.equal(dataAnalyst.company, "Mercado Libre");
  assert.equal(dataAnalyst.sector, "data");
  assert.equal(dataAnalyst.externalKey, "open-jobs:greenhouse/mercado-libre#101");
  assert.equal(dataAnalyst.freshnessVerdict, "fresh");
  assert.equal(dataAnalyst.workplaceType, "onsite");

  assert.equal(backendEng.company, "Stripe");
  assert.equal(backendEng.sector, "tech");
  assert.equal(backendEng.workplaceType, "remote");
  assert.equal(backendEng.freshnessVerdict, "restamped");

  assert.equal(analyticsEng.company, "Kavak");
  assert.equal(analyticsEng.sector, "data");
  assert.equal(analyticsEng.workplaceType, "remote");
  assert.equal(analyticsEng.freshnessVerdict, "ghost");

  assert.deepEqual(result.removedIds, [
    "open-jobs:greenhouse/clip#999",
    "open-jobs:lever/konfio#888",
  ]);
  assert.deepEqual(result.removedUrls, ["https://jobs.lever.co/konfio/888"]);
});

test("Layer 1 open-jobs adapter returns error cleanly on HTTP failure or timeout", async () => {
  const failingFetch: typeof fetch = async () =>
    new Response("Service Unavailable", { status: 503 });

  const adapter503 = createOpenJobsAdapter({ fetchImpl: failingFetch });
  const res503 = await adapter503.fetchJobs();
  assert.equal(res503.status, "error");
  assert.match(res503.message, /503/);

  const timeoutFetch: typeof fetch = async (_input, init) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("The operation was aborted.", "TimeoutError"));
      });
    });
  };

  const adapterTimeout = createOpenJobsAdapter({
    fetchImpl: timeoutFetch,
    timeoutMs: 25,
  });
  const resTimeout = await adapterTimeout.fetchJobs();
  assert.equal(resTimeout.status, "error");
  assert.match(resTimeout.message, /timeout|abort/i);
});

test("Ingest Pipeline upserts normalized postings into Supabase, deduplicates canonical source_url preserving first_seen_at, and detects re-stamping", async () => {
  const store = createInMemorySupabaseStore();
  const serviceClient = store.asServiceRole();

  const day1 = new Date("2026-11-01T10:00:00.000Z");
  const day10 = new Date("2026-11-11T10:00:00.000Z");

  // Run 1: initial sighting with tracking params and trailing slash
  const registryRun1 = new AdapterRegistry();
  const adapterRun1: JobAdapter = {
    id: "mock-layer1",
    name: "Mock Layer 1",
    sector: "all",
    country: "MX",
    layer: 1,
    async fetchJobs() {
      return {
        status: "ok",
        jobs: [
          {
            id: "job-1",
            externalKey: "open-jobs:greenhouse/clip#job-1",
            source: "open-jobs:greenhouse",
            title: "Senior BI & Data Analyst",
            company: "Clip",
            location: "Monterrey, Nuevo León, Mexico",
            url: "HTTPS://Boards.Greenhouse.io/clip/jobs/job-1/?utm_source=linkedin&gh_jid=999",
            departments: ["Data"],
            postedAt: "2026-10-31T10:00:00.000Z",
            firstSeenAt: "2026-10-31T12:00:00.000Z",
            content: "<p>Requires SQL, Power BI, Python, and 4+ years of analytics experience.</p>",
            country: "MX",
            workplaceType: "hybrid",
          },
          // Duplicate canonical URL in the same batch should deduplicate cleanly
          {
            id: "job-1-dup",
            source: "open-jobs:greenhouse",
            title: "Senior BI & Data Analyst",
            company: "Clip",
            location: "Monterrey, Nuevo León, Mexico",
            url: "https://boards.greenhouse.io/clip/jobs/job-1?gh_jid=999&fbclid=xyz",
            departments: ["Data"],
            postedAt: "2026-10-31T10:00:00.000Z",
            content: "SQL, Power BI, Python.",
            country: "MX",
            workplaceType: "hybrid",
          },
        ],
      };
    },
  };
  registryRun1.register(adapterRun1);

  const hadLocalJobsFile = existsSync(join(process.cwd(), "data", "jobs.json"));
  const res1 = await runJobSync({
    registry: registryRun1,
    supabase: serviceClient,
    now: day1,
  });

  assert.equal(res1.success, true);
  assert.equal(res1.upserted, 1);
  if (!hadLocalJobsFile) {
    assert.equal(existsSync(join(process.cwd(), "data", "jobs.json")), false);
  }

  const { data: rowsAfterRun1 } = await serviceClient.from("job_postings").select("*");
  assert.ok(rowsAfterRun1);
  assert.equal(rowsAfterRun1.length, 1);
  const firstRow = rowsAfterRun1[0];
  assert.equal(firstRow.source_url, "https://boards.greenhouse.io/clip/jobs/job-1?gh_jid=999");
  assert.equal(firstRow.sector, "data");
  assert.equal(firstRow.hub, "monterrey");
  assert.equal(firstRow.workplace_type, "hybrid");
  assert.equal(firstRow.country_code, "MX");
  assert.equal(firstRow.itar_restricted, false);
  assert.equal(firstRow.experience_years, 4);
  assert.ok(firstRow.required_skills.includes("SQL"));
  assert.ok(firstRow.required_skills.includes("Power BI"));
  assert.ok(firstRow.required_skills.includes("Python"));
  assert.equal(firstRow.status, "active");
  assert.equal(firstRow.first_seen_at, "2026-10-31T12:00:00.000Z");
  assert.equal(firstRow.last_seen_at, day1.toISOString());
  assert.equal(firstRow.freshness_verdict, "fresh");

  // Run 2 (10 days later): same canonical URL with different tracking params & refreshed postedAt
  const registryRun2 = new AdapterRegistry();
  const adapterRun2: JobAdapter = {
    id: "mock-layer1",
    name: "Mock Layer 1",
    sector: "all",
    country: "MX",
    layer: 1,
    async fetchJobs() {
      return {
        status: "ok",
        jobs: [
          {
            id: "job-1-again",
            source: "open-jobs:greenhouse",
            title: "Senior BI & Data Analyst",
            company: "Clip",
            location: "Monterrey, Nuevo León, Mexico",
            url: "https://boards.greenhouse.io/clip/jobs/job-1?gh_jid=999&utm_campaign=repost",
            departments: ["Data"],
            // Posted date jumped forward 10 days -> should be flagged restamped!
            postedAt: "2026-11-10T10:00:00.000Z",
            content: "Requires SQL, Power BI, Python, and 4+ years of analytics experience.",
            country: "MX",
            workplaceType: "hybrid",
          },
        ],
      };
    },
  };
  registryRun2.register(adapterRun2);

  const res2 = await runJobSync({
    registry: registryRun2,
    supabase: serviceClient,
    now: day10,
  });

  assert.equal(res2.success, true);
  assert.equal(res2.upserted, 1);

  const { data: rowsAfterRun2 } = await serviceClient.from("job_postings").select("*");
  assert.ok(rowsAfterRun2);
  assert.equal(rowsAfterRun2.length, 1);
  const updatedRow = rowsAfterRun2[0];
  assert.equal(updatedRow.id, firstRow.id);
  // first_seen_at MUST be preserved from Run 1
  assert.equal(updatedRow.first_seen_at, "2026-10-31T12:00:00.000Z");
  // last_seen_at MUST advance to Run 2
  assert.equal(updatedRow.last_seen_at, day10.toISOString());
  // Re-stamped because posted_at jumped 10 days ahead of first_seen_at/previous posted_at
  assert.equal(updatedRow.freshness_verdict, "restamped");
});

test("Ingest Pipeline closes postings flagged removed upstream and postings unseen for 30+ days", async () => {
  const store = createInMemorySupabaseStore();
  const serviceClient = store.asServiceRole();
  const now = new Date("2026-11-25T12:00:00.000Z");

  // Seed 4 active postings:
  // 1. Removed upstream by external ID
  // 2. Removed upstream by canonical URL
  // 3. Unseen for 31 days -> should auto-close
  // 4. Seen 10 days ago -> should stay active
  await serviceClient.from("job_postings").insert([
    {
      id: "open-jobs:greenhouse/bitso#rem-1",
      source: "open-jobs:greenhouse",
      source_url: "https://boards.greenhouse.io/bitso/jobs/rem-1",
      title: "Data Engineer",
      company: "Bitso",
      location: "CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "remote",
      raw_text: "SQL Python dbt",
      status: "active",
      first_seen_at: "2026-11-15T12:00:00.000Z",
      last_seen_at: "2026-11-24T12:00:00.000Z",
      freshness_verdict: "fresh",
    },
    {
      id: "job-rem-url",
      source: "open-jobs:lever",
      source_url: "https://jobs.lever.co/konfio/rem-2",
      title: "Software Engineer",
      company: "Konfio",
      location: "Guadalajara, Mexico",
      country_code: "MX",
      sector: "tech",
      hub: "guadalajara",
      workplace_type: "hybrid",
      raw_text: "TypeScript Node.js",
      status: "active",
      first_seen_at: "2026-11-15T12:00:00.000Z",
      last_seen_at: "2026-11-24T12:00:00.000Z",
      freshness_verdict: "fresh",
    },
    {
      id: "job-stale-31d",
      source: "open-jobs:ashby",
      source_url: "https://jobs.ashbyhq.com/kavak/stale-31",
      title: "BI Analyst",
      company: "Kavak",
      location: "Mexico City",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "onsite",
      raw_text: "SQL Power BI",
      status: "active",
      first_seen_at: "2026-10-01T12:00:00.000Z",
      last_seen_at: "2026-10-25T12:00:00.000Z", // 31 days ago
      freshness_verdict: "stale",
    },
    {
      id: "job-recent-10d",
      source: "open-jobs:greenhouse",
      source_url: "https://boards.greenhouse.io/nubank/recent-10",
      title: "Analytics Engineer",
      company: "Nubank",
      location: "Remote - Mexico",
      country_code: "MX",
      sector: "data",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      raw_text: "dbt SQL Snowflake",
      status: "active",
      first_seen_at: "2026-11-10T12:00:00.000Z",
      last_seen_at: "2026-11-15T12:00:00.000Z", // 10 days ago
      freshness_verdict: "fresh",
    },
    {
      id: "job-external-45d",
      source: "manual",
      source_url: "https://jobs.lever.co/stripe/ext-45",
      title: "Staff Data Engineer",
      company: "Stripe",
      location: "Austin, TX",
      country_code: "US",
      sector: "data",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      raw_text: "Spark Kafka SQL",
      status: "active",
      first_seen_at: "2026-10-10T12:00:00.000Z",
      last_seen_at: "2026-10-11T12:00:00.000Z", // 45 days ago, must NOT be closed
      freshness_verdict: "fresh",
      submitted_by_user_id: seedAuthUser(store, {
        email: "ext-owner@flowfru.mx",
        createPublicUser: true,
      }).id,
    },
  ]);

  const registry = new AdapterRegistry();
  registry.register({
    id: "open-jobs",
    name: "open-jobs",
    sector: "all",
    country: "MX",
    layer: 1,
    async fetchJobs() {
      return {
        status: "ok",
        jobs: [],
        removedIds: ["open-jobs:greenhouse/bitso#rem-1"],
        removedUrls: ["https://jobs.lever.co/konfio/rem-2/?utm_source=x"],
      };
    },
  });

  const result = await runJobSync({
    registry,
    supabase: serviceClient,
    now,
  });

  assert.equal(result.success, true);
  assert.equal(result.removedClosed, 2);
  assert.equal(result.staleClosed, 1);

  const { data: allRows } = await serviceClient.from("job_postings").select("*");
  assert.ok(allRows);
  const byId = new Map(allRows.map((r) => [r.id, r]));
  assert.equal(byId.get("open-jobs:greenhouse/bitso#rem-1")?.status, "closed");
  assert.equal(byId.get("job-rem-url")?.status, "closed");
  assert.equal(byId.get("job-stale-31d")?.status, "closed");
  assert.equal(byId.get("job-recent-10d")?.status, "active");
  assert.equal(byId.get("job-external-45d")?.status, "active");
});

test("POST /api/jobs/sync enforces auth (405 GET, 401 anon/bad bearer) and runs end-to-end Layer 1 sync for CRON_SECRET and signed-in users", async () => {
  const store = createInMemorySupabaseStore();
  const authedUser = seedAuthUser(store, {
    email: "analyst@flowfru.mx",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole();
  const now = new Date("2026-11-25T16:00:00.000Z");
  const generation = "b".repeat(64);
  let fetchCount = 0;

  const mockFetch: typeof fetch = async (input) => {
    fetchCount += 1;
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith("/data/changes/latest.json")) {
      return new Response(
        JSON.stringify({
          version: 2,
          kind: "delta",
          cursor: "2026-11-25",
          previous: null,
          generation,
          pages: [{ file: "000000.ndjson", rows: 1 }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.endsWith(`/data/changes/${generation}/000000.ndjson`)) {
      return new Response(
        JSON.stringify({
          op: "upsert",
          key: "greenhouse/nu-mexico#555",
          job: {
            ats: "greenhouse",
            slug: "nu-mexico",
            id: "555",
            title: "Data Scientist",
            location: "Mexico City, Mexico",
            url: "https://boards.greenhouse.io/numexico/jobs/555?utm_source=cron",
            content: "Python, SQL, Machine Learning, BigQuery.",
            published_at: "2026-11-24T00:00:00Z",
            first_seen_at: "2026-11-24T00:00:00Z",
          },
        }),
        { status: 200, headers: { "content-type": "application/x-ndjson" } }
      );
    }
    return new Response("Not Found", { status: 404 });
  };

  // GET returns 405 Method Not Allowed
  const getRes = await handleGetJobSync();
  assert.equal(getRes.status, 405);
  assert.equal(getRes.headers.get("allow"), "POST");

  // Anonymous POST -> 401 and zero fetch calls
  const anonRes = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", { method: "POST" }),
    {
      supabase: store.asAnon(),
      serviceSupabase: serviceClient,
      cronSecret: "cron-secret-value",
      fetchImpl: mockFetch,
      now,
    }
  );
  assert.equal(anonRes.status, 401);
  assert.equal(fetchCount, 0);

  // Invalid bearer token -> 401 and zero fetch calls
  const badBearerRes = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", {
      method: "POST",
      headers: { Authorization: "Bearer wrong-token" },
    }),
    {
      supabase: store.asAnon(),
      serviceSupabase: serviceClient,
      cronSecret: "cron-secret-value",
      fetchImpl: mockFetch,
      now,
    }
  );
  assert.equal(badBearerRes.status, 401);
  assert.equal(fetchCount, 0);

  // Valid CRON_SECRET bearer token -> 200 and persists Layer 1 job via service-role client
  const cronRes = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", {
      method: "POST",
      headers: { Authorization: "Bearer cron-secret-value" },
    }),
    {
      supabase: store.asAnon(),
      serviceSupabase: serviceClient,
      cronSecret: "cron-secret-value",
      fetchImpl: mockFetch,
      now,
    }
  );
  assert.equal(cronRes.status, 200);
  const cronBody = await cronRes.json();
  assert.equal(cronBody.success, true);
  assert.equal(cronBody.upserted, 1);
  assert.ok(cronBody.adaptersRun.includes("open-jobs"));
  // Layer 4 Company Watchlist adapters also run on scheduled syncs (mock 404s are non-fatal)
  assert.ok(cronBody.adaptersRun.some((id: string) => id.startsWith("watchlist-")));
  // Layer 2 feeds are also registered by default (#32); unconfigured Layer 3 adapters are skipped.
  assert.ok(!cronBody.adaptersRun.includes("adzuna-mx"));

  // Signed-in user session (manual Sync Now) -> 200 and updates last_seen_at without duplicating row
  const later = new Date("2026-11-26T16:00:00.000Z");
  const manualRes = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", { method: "POST" }),
    {
      supabase: store.asUser(authedUser.id),
      serviceSupabase: serviceClient,
      cronSecret: "cron-secret-value",
      fetchImpl: mockFetch,
      now: later,
    }
  );
  assert.equal(manualRes.status, 200);
  const manualBody = await manualRes.json();
  assert.equal(manualBody.success, true);
  assert.equal(manualBody.upserted, 1);

  const { data: persisted } = await serviceClient.from("job_postings").select("*");
  assert.ok(persisted);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].source_url, "https://boards.greenhouse.io/numexico/jobs/555");
  assert.equal(persisted[0].company, "Nu Mexico");
  assert.equal(persisted[0].sector, "data");
  assert.equal(persisted[0].hub, "cdmx");
  assert.equal(persisted[0].first_seen_at, "2026-11-24T00:00:00.000Z");
  assert.equal(persisted[0].last_seen_at, later.toISOString());
});
