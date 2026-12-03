import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AdapterRegistry, defaultRegistry } from "../src/lib/discovery/registry";
import { runJobSync } from "../src/lib/discovery/pipeline";
import { createWorkdayAdapter } from "../src/lib/discovery/adapters/workday";
import { createWorkableAdapter } from "../src/lib/discovery/adapters/workable";
import { createSmartRecruitersAdapter } from "../src/lib/discovery/adapters/smartrecruiters";
import {
  COMPANY_WATCHLIST,
  getWatchlistCompanyDomain,
  registerCompanyWatchlist,
} from "../src/lib/discovery/company-watchlist";
import {
  createFreehireAdapter,
  createLayer2Adapters,
  createTorreAdapter,
  TORRE_FANOUT_QUERIES,
} from "../src/lib/discovery/adapters/latam-feeds";
import { createLayer3Adapters } from "../src/lib/discovery/adapters/mx-aggregators";
import { parsePostedDateToIso } from "../src/lib/discovery/normalize";
import { mapJobPostingRow } from "../src/lib/public-jobs";
import type { JobAdapter } from "../src/lib/discovery/types";
import { createInMemorySupabaseStore } from "./helpers/in-memory-supabase";

test("Slice 1a: mixed-layer batch upserts assign non-null deterministic ids across Layer 1 and Layer 4 rows without PostgREST id:null crashes", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();
  const day1 = new Date("2026-11-20T12:00:00.000Z");

  // Seed one pre-existing row so the batch mixes existingId, externalKey, and brand-new Layer 4 rows
  await service.from("job_postings").insert({
    id: "existing-db-row-1",
    source: "watchlist-nubank",
    source_url: "https://boards.greenhouse.io/nubank/jobs/existing-1",
    title: "Data Engineer",
    company: "Nubank",
    location: "Mexico City, Mexico",
    country_code: "MX",
    sector: "data",
    hub: "cdmx",
    workplace_type: "hybrid",
    raw_text: "SQL Python Spark",
    status: "active",
    posted_at: "2026-11-18T00:00:00.000Z",
    first_seen_at: "2026-11-18T12:00:00.000Z",
    last_seen_at: "2026-11-19T12:00:00.000Z",
    freshness_verdict: "fresh",
  });

  const registry = new AdapterRegistry();
  const layer1Adapter: JobAdapter = {
    id: "open-jobs",
    name: "open-jobs",
    sector: "all",
    country: "MX",
    layer: 1,
    async fetchJobs() {
      return {
        status: "ok",
        jobs: [
          {
            id: "101",
            externalKey: "open-jobs:greenhouse/clara#101",
            source: "open-jobs:greenhouse",
            title: "Senior Data Analyst",
            company: "Clara",
            location: "Mexico City, Mexico",
            url: "https://boards.greenhouse.io/clara/jobs/101",
            departments: ["Data"],
            postedAt: "2026-11-19T00:00:00.000Z",
            content: "SQL, Python, Power BI dashboards.",
            country: "MX",
          },
        ],
      };
    },
  };
  const layer4Adapter: JobAdapter = {
    id: "watchlist-nubank",
    name: "Nubank",
    sector: "data",
    country: "Mexico",
    layer: 4,
    async fetchJobs() {
      return {
        status: "ok",
        jobs: [
          // Brand-new Layer 4 row without externalKey
          {
            id: "gh-202",
            title: "Analytics Engineer",
            company: "Nubank",
            location: "Mexico City, Mexico",
            url: "https://boards.greenhouse.io/nubank/jobs/202",
            departments: ["Analytics"],
            postedAt: "2026-11-19T00:00:00.000Z",
            content: "dbt, Snowflake, SQL, Python.",
            country: "Mexico",
          },
          // Existing Layer 4 row (matched by source_url)
          {
            id: "existing-1",
            title: "Data Engineer",
            company: "Nubank",
            location: "Mexico City, Mexico",
            url: "https://boards.greenhouse.io/nubank/jobs/existing-1",
            departments: ["Data"],
            postedAt: "2026-11-18T00:00:00.000Z",
            content: "SQL Python Spark Airflow",
            country: "Mexico",
          },
        ],
      };
    },
  };

  registry.register(layer1Adapter);
  registry.register(layer4Adapter);

  const res = await runJobSync({ registry, supabase: service, now: day1 });
  assert.equal(res.success, true);
  assert.equal(res.upserted, 3);

  const { data: rows } = await service.from("job_postings").select("*");
  assert.ok(rows);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.ok(typeof row.id === "string" && row.id.trim().length > 0);
  }
  assert.ok(rows.some((r) => r.id === "existing-db-row-1"));
  assert.ok(rows.some((r) => r.id === "open-jobs:greenhouse/clara#101"));
  const newLayer4 = rows.find((r) => r.source_url === "https://boards.greenhouse.io/nubank/jobs/202");
  assert.ok(newLayer4 && newLayer4.id.length > 0);
});

test("Slice 1b: reconciles rotating upstream URLs and colliding external keys without job_postings_pkey violations", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();
  const day1 = new Date("2026-11-20T12:00:00.000Z");
  const day2 = new Date("2026-11-21T12:00:00.000Z");

  // Seed existing row with an old redirect URL under deterministic external key
  await service.from("job_postings").insert({
    id: "open-jobs:greenhouse/clip#101",
    source: "open-jobs:greenhouse",
    source_url: "https://redirect-v1.clip.mx/jobs/101",
    title: "Data Scientist",
    company: "Clip",
    location: "Mexico City, Mexico",
    country_code: "MX",
    sector: "data",
    hub: "cdmx",
    workplace_type: "hybrid",
    raw_text: "Python SQL Machine Learning",
    status: "active",
    posted_at: "2026-11-18T00:00:00.000Z",
    first_seen_at: "2026-11-18T12:00:00.000Z",
    last_seen_at: day1.toISOString(),
    freshness_verdict: "fresh",
  });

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
        jobs: [
          // Same externalKey as existing DB row, but upstream rotated source_url!
          {
            id: "101",
            externalKey: "open-jobs:greenhouse/clip#101",
            source: "open-jobs:greenhouse",
            title: "Data Scientist",
            company: "Clip",
            location: "Mexico City, Mexico",
            url: "https://boards.greenhouse.io/clip/jobs/101",
            departments: ["Data"],
            postedAt: "2026-11-18T00:00:00.000Z",
            content: "Python SQL Machine Learning",
            country: "MX",
          },
          // Duplicate externalKey within the same incoming batch pointing at another URL alias
          {
            id: "101-dup",
            externalKey: "open-jobs:greenhouse/clip#101",
            source: "open-jobs:greenhouse",
            title: "Data Scientist",
            company: "Clip",
            location: "Mexico City, Mexico",
            url: "https://boards.greenhouse.io/clip/jobs/101-alias",
            departments: ["Data"],
            postedAt: "2026-11-18T00:00:00.000Z",
            content: "Python SQL Machine Learning",
            country: "MX",
          },
          // Distinct new posting in the same mixed batch
          {
            id: "202",
            title: "Backend Software Engineer",
            company: "Kueski",
            location: "Guadalajara, Mexico",
            url: "https://jobs.ashbyhq.com/kueski/202",
            departments: ["Engineering"],
            postedAt: "2026-11-20T00:00:00.000Z",
            content: "TypeScript Node.js PostgreSQL AWS",
            country: "MX",
          },
        ],
      };
    },
  });

  const res = await runJobSync({ registry, supabase: service, now: day2 });
  assert.equal(res.success, true);
  assert.equal(res.upserted, 2);

  const { data: rows } = await service.from("job_postings").select("*");
  assert.ok(rows);
  assert.equal(rows.length, 2);

  const clipRow = rows.find((r) => r.id === "open-jobs:greenhouse/clip#101");
  assert.ok(clipRow);
  assert.equal(clipRow.source_url, "https://boards.greenhouse.io/clip/jobs/101");
  assert.equal(clipRow.first_seen_at, "2026-11-18T12:00:00.000Z");
  assert.equal(clipRow.last_seen_at, day2.toISOString());
  assert.equal(clipRow.freshness_verdict, "fresh");
});

test("Slice 2a: parses English and Spanish Workday/ATS relative dates accurately and returns null for 30+ / missing dates", () => {
  const now = new Date("2026-11-25T16:45:00.000Z");

  assert.equal(parsePostedDateToIso("Posted Today", now), "2026-11-25T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("Just Posted", now), "2026-11-25T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("Posted Yesterday", now), "2026-11-24T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("Posted 3 Days Ago", now), "2026-11-22T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("Posted 2 Weeks Ago", now), "2026-11-11T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("Posted 30+ Days Ago", now), null);

  // Spanish relative dates (with and without accents)
  assert.equal(parsePostedDateToIso("Publicado hoy", now), "2026-11-25T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("hoy", now), "2026-11-25T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("Publicado ayer", now), "2026-11-24T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("ayer", now), "2026-11-24T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("Publicado hace 3 días", now), "2026-11-22T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("hace 1 dia", now), "2026-11-24T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("Publicado hace 2 semanas", now), "2026-11-11T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("Publicado hace más de 30 días", now), null);
  assert.equal(parsePostedDateToIso("Hace 30+ días", now), null);

  // Exact calendar ISO & missing values
  assert.equal(parsePostedDateToIso("2026-11-18", now), "2026-11-18T00:00:00.000Z");
  assert.equal(parsePostedDateToIso("2026-11-18T14:30:00Z", now), "2026-11-18T14:30:00.000Z");
  assert.equal(parsePostedDateToIso(null, now), null);
  assert.equal(parsePostedDateToIso("", now), null);
  assert.equal(parsePostedDateToIso("date unknown", now), null);
});

test("Slice 2b: Workday relative dates stay stable across re-syncs without false Re-stamped verdicts, and missing dates store NULL", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  const day1 = new Date("2026-11-22T12:00:00.000Z");
  const day4 = new Date("2026-11-25T12:00:00.000Z");
  const day35 = new Date("2026-12-26T12:00:00.000Z");

  let phase: 1 | 2 | 3 = 1;
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST") {
      const postedOn =
        phase === 1
          ? "Posted 3 Days Ago"
          : phase === 2
            ? "Posted 6 Days Ago"
            : "Posted 30+ Days Ago";
      return new Response(
        JSON.stringify({
          total: 3,
          jobPostings: [
            {
              title: "Senior Data Analyst",
              externalPath: "/job/CDMX/Data-Analyst_1",
              locationsText: "Mexico City, Mexico",
              postedOn,
            },
            {
              title: "Data Engineer",
              externalPath: "/job/CDMX/Data-Engineer_2",
              locationsText: "Mexico City, Mexico",
              postedOn: "Posted 30+ Days Ago",
            },
            {
              title: "Analytics Engineer",
              externalPath: "/job/CDMX/Analytics-Engineer_3",
              locationsText: "Mexico City, Mexico",
              // No postedOn at all
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.includes("Data-Engineer_2")) {
      // Detail endpoint carries exact startDate even though list said 30+ Days Ago
      return new Response(
        JSON.stringify({
          jobPostingInfo: {
            jobDescription: "Python, SQL, Spark, Airflow pipelines.",
            startDate: "2026-10-15",
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        jobPostingInfo: {
          jobDescription: "SQL, Python, Power BI, dbt analytics.",
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;

  const registry = new AdapterRegistry();
  registry.register(
    createWorkdayAdapter({
      id: "watchlist-bbva",
      name: "BBVA",
      sector: "data",
      country: "Mexico",
      tenant: "bbva",
      site: "BBVA",
      dataCenter: "wd3",
    })
  );

  // Day 1 sync
  phase = 1;
  const r1 = await runJobSync({ registry, supabase: service, fetchImpl: mockFetch, now: day1 });
  assert.equal(r1.success, true);
  assert.equal(r1.upserted, 3);

  // Day 4 sync (3 days later — previously would falsely mark every Workday role "restamped"!)
  phase = 2;
  const r2 = await runJobSync({ registry, supabase: service, fetchImpl: mockFetch, now: day4 });
  assert.equal(r2.success, true);

  const { data: rowsDay4 } = await service.from("job_postings").select("*");
  assert.ok(rowsDay4);
  const analystDay4 = rowsDay4.find((r) => r.title === "Senior Data Analyst")!;
  const deDay4 = rowsDay4.find((r) => r.title === "Data Engineer")!;
  const aeDay4 = rowsDay4.find((r) => r.title === "Analytics Engineer")!;

  assert.equal(analystDay4.posted_at, "2026-11-19T00:00:00.000Z");
  assert.equal(analystDay4.freshness_verdict, "fresh");
  assert.equal(deDay4.posted_at, "2026-10-15T00:00:00.000Z");
  assert.equal(aeDay4.posted_at, null, "missing upstream posted date must store NULL, never sync now");
  assert.equal(aeDay4.freshness_verdict, "fresh");

  // mapJobPostingRow exposes firstSeenAt and preserves null postedAt
  const mappedAe = mapJobPostingRow(aeDay4);
  assert.equal(mappedAe.postedAt, null);
  assert.equal(mappedAe.firstSeenAt, day1.toISOString());

  // Day 35 sync: Workday rolls over to "Posted 30+ Days Ago" -> preserves recorded posted_at and marks stale (not restamped)
  phase = 3;
  const r3 = await runJobSync({ registry, supabase: service, fetchImpl: mockFetch, now: day35 });
  assert.equal(r3.success, true);
  const { data: rowsDay35 } = await service.from("job_postings").select("*");
  const analystDay35 = rowsDay35!.find((r) => r.title === "Senior Data Analyst")!;
  assert.equal(analystDay35.posted_at, "2026-11-19T00:00:00.000Z");
  assert.equal(analystDay35.freshness_verdict, "stale");

  // Additive SQL migration exists and makes posted_at nullable
  const migrationPath = join(
    process.cwd(),
    "supabase",
    "migrations",
    "20261130000001_nullable_job_posted_at.sql"
  );
  assert.equal(existsSync(migrationPath), true);
  const sql = readFileSync(migrationPath, "utf8");
  assert.match(sql, /ALTER TABLE\s+job_postings/i);
  assert.match(sql, /ALTER COLUMN\s+posted_at\s+DROP NOT NULL/i);
});

test("Slice 3a: zero-key freehire.me adapter queries MX and LATAM with full descriptions, preserves null posted_at, and registers in Layer 2", async () => {
  const now = new Date("2026-11-25T12:00:00.000Z");
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const adapter = createFreehireAdapter({ now: () => now });

  assert.equal(adapter.id, "freehire");
  assert.equal(adapter.layer, 2);
  assert.equal(adapter.cadence, "direct");
  assert.equal(adapter.sourceKind, "latam_feed");
  assert.equal(adapter.enabled, true);

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes("countries=mx")) {
      return new Response(
        JSON.stringify({
          data: [
            {
              public_slug: "senior-data-analyst-kueski-1",
              source: "ashby",
              url: "https://jobs.ashbyhq.com/kueski/fh-1",
              title: "Senior Data Analyst",
              company: "Kueski",
              location: "Guadalajara, Mexico",
              description: "Full description: Build SQL, Python, and dbt models for lending risk.",
              skills: ["SQL", "Python", "dbt"],
              work_mode: "hybrid",
              regions: ["latam"],
              countries: ["mx"],
              cities: ["Guadalajara"],
              posted_at: "2026-11-23T00:00:00Z",
              created_at: "2026-11-23T05:00:00Z",
              enrichment: { employment_type: "full_time" },
            },
            {
              public_slug: "backend-eng-unlisted-2",
              source: "greenhouse",
              url: "https://boards.greenhouse.io/clara/jobs/fh-2",
              title: "Backend Software Engineer",
              company: "Clara",
              location: "Mexico City, Mexico",
              description: "Full description: Go, TypeScript, PostgreSQL, Kubernetes.",
              skills: ["Go", "TypeScript"],
              work_mode: "onsite",
              regions: ["latam"],
              countries: ["mx"],
              cities: ["Mexico City"],
              posted_at: null,
              created_at: "2026-11-24T08:00:00Z",
              enrichment: {},
            },
          ],
          meta: { total: 2, limit: 100, offset: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.includes("regions=latam")) {
      return new Response(
        JSON.stringify({
          data: [
            // Duplicate of MX role -> must dedupe
            {
              public_slug: "senior-data-analyst-kueski-1",
              source: "ashby",
              url: "https://jobs.ashbyhq.com/kueski/fh-1",
              title: "Senior Data Analyst",
              company: "Kueski",
              location: "Guadalajara, Mexico",
              description: "Full description: Build SQL, Python, and dbt models.",
              skills: ["SQL"],
              work_mode: "hybrid",
              regions: ["latam"],
              countries: ["mx"],
              cities: ["Guadalajara"],
              posted_at: "2026-11-23T00:00:00Z",
              created_at: "2026-11-23T05:00:00Z",
              enrichment: {},
            },
            // LATAM remote role -> keep
            {
              public_slug: "analytics-eng-latam-3",
              source: "lever",
              url: "https://jobs.lever.co/dlocal/fh-3",
              title: "Analytics Engineer",
              company: "dLocal",
              location: "Remote - LATAM",
              description: "Full description: Snowflake, dbt, Airflow, SQL across Latin America.",
              skills: ["Snowflake", "dbt", "SQL"],
              work_mode: "remote",
              regions: ["latam"],
              countries: [],
              cities: [],
              posted_at: "2026-11-22T00:00:00Z",
              created_at: "2026-11-22T01:00:00Z",
              enrichment: { employment_type: "full_time" },
            },
            // Onsite São Paulo only -> drop
            {
              public_slug: "brazil-onsite-4",
              source: "greenhouse",
              url: "https://boards.greenhouse.io/brco/jobs/fh-4",
              title: "Software Engineer",
              company: "BrCo",
              location: "São Paulo, Brazil",
              description: "Onsite only in São Paulo. React TypeScript.",
              skills: ["React"],
              work_mode: "onsite",
              regions: ["latam"],
              countries: ["br"],
              cities: ["São Paulo"],
              posted_at: "2026-11-22T00:00:00Z",
              created_at: "2026-11-22T01:00:00Z",
              enrichment: {},
            },
          ],
          meta: { total: 3, limit: 100, offset: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  const res = await adapter.fetchJobs({ fetchImpl: mockFetch });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;

  assert.equal(calls.length, 2);
  assert.ok(calls.some((c) => c.url.includes("/api/v1/agent/jobs/search") && c.url.includes("countries=mx") && c.url.includes("include_description=true")));
  assert.ok(calls.some((c) => c.url.includes("/api/v1/agent/jobs/search") && c.url.includes("regions=latam") && c.url.includes("include_description=true")));
  assert.ok(calls.every((c) => c.init?.signal instanceof AbortSignal));

  assert.equal(res.jobs.length, 3);
  const kueski = res.jobs.find((j) => j.id === "senior-data-analyst-kueski-1")!;
  assert.match(kueski.content ?? "", /Full description: Build SQL/);
  assert.equal(kueski.workplaceType, "hybrid");
  assert.equal(kueski.employmentType, "full_time");
  assert.deepEqual(kueski.requiredSkills, ["SQL", "Python", "dbt"]);

  const clara = res.jobs.find((j) => j.id === "backend-eng-unlisted-2")!;
  assert.equal(clara.postedAt, null);
  assert.equal(clara.firstSeenAt, "2026-11-24T08:00:00.000Z");

  const dlocal = res.jobs.find((j) => j.id === "analytics-eng-latam-3")!;
  assert.equal(dlocal.workplaceType, "remote");

  assert.ok(createLayer2Adapters().some((a) => a.id === "freehire"));
  assert.ok(defaultRegistry.get("freehire"));
});

test("Slice 3b: Torre adapter fans out multi-query searches capped at size=20 with required experience companion and drops closed roles", async () => {
  const now = new Date("2026-11-25T12:00:00.000Z");
  const calls: Array<{ url: string; body: Record<string, unknown>; signal?: AbortSignal | null }> = [];
  const adapter = createTorreAdapter({ now: () => now });

  assert.ok(TORRE_FANOUT_QUERIES.length >= 6);

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ url, body, signal: init?.signal });
    const term = String((body["skill/role"] as { text?: string } | undefined)?.text ?? "");
    const results =
      term === "data analyst"
        ? [
            {
              id: "TorreOpen1",
              objective: "Senior Data Analyst",
              status: "open",
              locations: ["Mexico City, Mexico"],
              remote: false,
              organizations: [{ name: "Fintech MX" }],
              tagline: "SQL Python Power BI dashboards",
              created: "2026-11-20T00:00:00Z",
            },
            {
              id: "TorreClosed1",
              objective: "Data Analyst",
              status: "closed",
              locations: ["Mexico City, Mexico"],
              remote: false,
              organizations: [{ name: "Old Co" }],
              tagline: "SQL",
              created: "2026-11-10T00:00:00Z",
            },
          ]
        : term === "backend engineer"
          ? [
              {
                id: "TorreOpen2",
                objective: "Backend Software Engineer",
                status: "open",
                locations: ["Latin America"],
                remote: true,
                organizations: [{ name: "LatAm Tech" }],
                tagline: "Node.js TypeScript PostgreSQL",
                created: "2026-11-22T00:00:00Z",
              },
              // Duplicate across queries -> deduped
              {
                id: "TorreOpen1",
                objective: "Senior Data Analyst",
                status: "open",
                locations: ["Mexico City, Mexico"],
                remote: false,
                organizations: [{ name: "Fintech MX" }],
                tagline: "SQL Python Power BI dashboards",
                created: "2026-11-20T00:00:00Z",
              },
            ]
          : [];
    return new Response(JSON.stringify({ results }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const res = await adapter.fetchJobs({ fetchImpl: mockFetch });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;

  const searchCalls = calls.filter((c) => c.url.includes("/opportunities/_search"));
  assert.equal(searchCalls.length, TORRE_FANOUT_QUERIES.length);
  for (const call of searchCalls) {
    assert.match(call.url, /^https:\/\/search\.torre\.co\/opportunities\/_search\?.*size=20/);
    const skillRole = call.body["skill/role"] as { text?: string; experience?: string } | undefined;
    assert.ok(skillRole?.text);
    assert.ok(skillRole?.experience, "Torre requires experience companion alongside skill/role");
    assert.ok(call.signal instanceof AbortSignal);
  }

  assert.deepEqual(res.jobs.map((j) => j.id).sort(), ["TorreOpen1", "TorreOpen2"]);
});

test("Slice 4a: Workable ATS Adapter reads public widget API, filters location before limit, attaches timeout signal, and maps 404 to gone", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return new Response(
      JSON.stringify({
        jobs: [
          {
            title: "Senior Engineer",
            shortcode: "US01",
            url: "https://apply.workable.com/platzi/j/US01/",
            country: "United States",
            city: "Austin",
            telecommuting: false,
            published_on: "2026-11-20",
            description: "<p>Austin only</p>",
          },
          {
            title: "Senior Data Analyst",
            shortcode: "MX01",
            url: "https://apply.workable.com/platzi/j/MX01/",
            department: "Data",
            employment_type: "Full-time",
            telecommuting: true,
            published_on: "2026-11-21",
            locations: [
              { city: "Mexico City", region: "CDMX", country: "Mexico", hidden: false },
              { city: "Secret", country: "Nowhere", hidden: true },
            ],
            description: "<p>SQL, Python, Looker dashboards for LATAM learners.</p>",
          },
          {
            title: "Backend Software Engineer",
            shortcode: "MX02",
            url: "https://apply.workable.com/platzi/j/MX02/",
            country: "Mexico",
            city: "Monterrey",
            telecommuting: false,
            description: "<p>TypeScript, Node.js, PostgreSQL</p>",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;

  const adapter = createWorkableAdapter({
    id: "watchlist-platzi",
    name: "Platzi",
    sector: "tech",
    country: "Mexico",
    account: "platzi",
  });
  assert.equal(adapter.layer, 4);

  const res = await adapter.fetchJobs({ limit: 1, fetchImpl: mockFetch });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://apply.workable.com/api/v1/widget/accounts/platzi?details=true");
  assert.ok(calls[0].init?.signal instanceof AbortSignal);

  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0].id, "MX01");
  assert.equal(res.jobs[0].company, "Platzi");
  assert.equal(res.jobs[0].postedAt, "2026-11-21T00:00:00.000Z");
  assert.equal(res.jobs[0].workplaceType, "remote");
  assert.equal(res.jobs[0].employmentType, "Full-time");
  assert.deepEqual(res.jobs[0].departments, ["Data"]);
  assert.ok(!(res.jobs[0].location ?? "").includes("Secret"));

  const gone = await adapter.fetchJobs({
    fetchImpl: (async () => new Response("Not Found", { status: 404 })) as typeof fetch,
  });
  assert.deepEqual(gone, { status: "gone" });
});

test("Slice 4b: SmartRecruiters ATS Adapter paginates, filters MX/LATAM before detail fetches with bounded concurrency, and renders sections", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let activeDetails = 0;
  let peakDetails = 0;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });

    if (url.includes("/postings?")) {
      const offset = Number(new URL(url).searchParams.get("offset") ?? "0");
      if (offset === 0) {
        return new Response(
          JSON.stringify({
            offset: 0,
            limit: 100,
            totalFound: 108,
            content: [
              // 100 European roles on page 1 -> all filtered out before detail fetch
              ...Array.from({ length: 100 }, (_, i) => ({
                id: `eu-${i}`,
                name: `EU Engineer ${i}`,
                company: { identifier: "Visa", name: "Visa" },
                location: { city: "London", country: "gb", remote: false },
                releasedDate: "2026-11-20T00:00:00.000Z",
              })),
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          offset: 100,
          limit: 100,
          totalFound: 108,
          content: Array.from({ length: 8 }, (_, i) => ({
            id: `mx-${i}`,
            name: `Data Engineer ${i}`,
            company: { identifier: "Visa", name: "Visa" },
            location: { city: "Mexico City", region: "CDMX", country: "mx", fullLocation: "Mexico City, Mexico", hybrid: true },
            department: { label: "Data Platform" },
            typeOfEmployment: { label: "Full-time" },
            releasedDate: "2026-11-22T00:00:00.000Z",
          })),
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    // Detail request
    activeDetails += 1;
    peakDetails = Math.max(peakDetails, activeDetails);
    await new Promise((resolve) => setTimeout(resolve, 6));
    activeDetails -= 1;

    const id = url.split("/postings/")[1];
    return new Response(
      JSON.stringify({
        postingUrl: `https://jobs.smartrecruiters.com/Visa/${id}`,
        releasedDate: "2026-11-22T00:00:00.000Z",
        jobAd: {
          sections: {
            jobDescription: { title: "Job Description", text: "<p>Build Spark and SQL pipelines.</p>" },
            qualifications: { title: "Qualifications", text: "<ul><li>Python</li><li>AWS</li></ul>" },
          },
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;

  const adapter = createSmartRecruitersAdapter({
    id: "watchlist-visa",
    name: "Visa",
    sector: "data",
    country: "Mexico",
    companyId: "Visa",
  });
  assert.equal(adapter.layer, 4);

  const res = await adapter.fetchJobs({ fetchImpl: mockFetch });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;

  assert.equal(res.jobs.length, 8);
  assert.ok(peakDetails <= 5 && peakDetails > 1, `expected bounded detail concurrency <= 5, got ${peakDetails}`);
  const detailCalls = calls.filter((c) => !c.url.includes("/postings?"));
  assert.equal(detailCalls.length, 8, "must not fetch details for filtered-out European roles");
  assert.ok(calls.every((c) => c.init?.signal instanceof AbortSignal));

  assert.equal(res.jobs[0].id, "mx-0");
  assert.equal(res.jobs[0].url, "https://jobs.smartrecruiters.com/Visa/mx-0");
  assert.equal(res.jobs[0].workplaceType, "hybrid");
  assert.equal(res.jobs[0].employmentType, "Full-time");
  assert.match(res.jobs[0].content ?? "", /Job Description/);
  assert.match(res.jobs[0].content ?? "", /Spark and SQL pipelines/);

  const gone = await adapter.fetchJobs({
    fetchImpl: (async () => new Response("Not Found", { status: 404 })) as typeof fetch,
  });
  assert.deepEqual(gone, { status: "gone" });
});

test("Slice 4c: expanded Company Watchlist covers all 6 ATS Adapters with verified company domains and registers in defaultRegistry", () => {
  const active = COMPANY_WATCHLIST.filter((e) => !e.dormant);
  assert.ok(active.length >= 55, `expected expanded Watchlist >= 55 active entries, got ${active.length}`);

  const adapters = new Set(active.map((e) => e.adapter));
  for (const ats of ["workday", "greenhouse", "lever", "ashby", "workable", "smartrecruiters"] as const) {
    assert.ok(adapters.has(ats), `expected active Watchlist coverage for ${ats}`);
  }

  // Every active entry has a verified non-empty domain
  for (const entry of active) {
    assert.ok(
      typeof entry.domain === "string" && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(entry.domain),
      `expected verified domain on Watchlist entry ${entry.company}, got ${String(entry.domain)}`
    );
  }

  assert.equal(getWatchlistCompanyDomain("BBVA"), "bbva.mx");
  assert.equal(getWatchlistCompanyDomain("  platzi "), "platzi.com");
  assert.equal(getWatchlistCompanyDomain("Visa"), "visa.com");
  assert.equal(getWatchlistCompanyDomain("Nonexistent Co XYZ"), null);

  const registry = new AdapterRegistry();
  registerCompanyWatchlist(registry);
  assert.equal(registry.getByLayer(4).length, active.length);
  assert.ok(defaultRegistry.get("watchlist-platzi"));
  assert.ok(defaultRegistry.get("watchlist-visa"));
});

test("Slice 5: Jooble truncated snippet adapter is removed and Layer 3 quota workflow is disabled by default in scheduled CI", () => {
  const layer3 = createLayer3Adapters({ env: {} });
  const ids = layer3.map((a) => a.id).sort();
  assert.deepEqual(ids, ["adzuna-mx", "fantastic-jobs-mx", "google-jobs-mx"]);
  assert.ok(!ids.includes("jooble-mx"));
  assert.equal(defaultRegistry.get("jooble-mx"), undefined);
  assert.ok(layer3.every((a) => a.enabled === false));

  const root = process.cwd();
  const quotaWfPath = join(root, ".github", "workflows", "ingest-jobs-quota.yml");
  const quotaWf = readFileSync(quotaWfPath, "utf8");
  assert.ok(!/^\s*schedule:/m.test(quotaWf), "Layer 3 quota workflow must not run on an automatic schedule by default");
  assert.ok(!/^\s*-\s*cron:/m.test(quotaWf), "Layer 3 quota workflow must not define an active cron schedule");
  assert.ok(!quotaWf.includes("JOOBLE_API_KEY"), "JOOBLE_API_KEY must be removed from CI workflow");
  assert.match(quotaWf, /workflow_dispatch:/);
});
