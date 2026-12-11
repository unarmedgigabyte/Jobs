import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import {
  GLOBAL_MIDDLEMAN_BOARD_IDS,
  GLOBAL_MIDDLEMAN_REMOTE_PREFIX,
  isDirectEmployerUrl,
  isGlobalMiddlemanRemoteJob,
  selectPreferredApplyUrl,
} from "../src/lib/discovery/source-classification";
import {
  COMPANY_WATCHLIST,
  registerCompanyWatchlist,
} from "../src/lib/discovery/company-watchlist";
import {
  createAdzunaMxAdapter,
  createFantasticJobsMxAdapter,
  createGoogleJobsMxAdapter,
  createLayer3Adapters,
  MAX_LAYER3_QUERIES_PER_RUN,
} from "../src/lib/discovery/adapters/mx-aggregators";
import {
  createGetOnBoardAdapter,
  createHimalayasAdapter,
  createLayer2Adapters,
  createRemoteOkAdapter,
} from "../src/lib/discovery/adapters/latam-feeds";
import { createOpenJobsAdapter } from "../src/lib/discovery/adapters/open-jobs";
import { filterAndScoreDashboardJobs } from "../src/lib/dashboard-jobs";
import { queryPublicJobs } from "../src/lib/public-jobs";
import { AdapterRegistry } from "../src/lib/discovery/registry";
import { runJobSync } from "../src/lib/discovery/pipeline";
import { handlePostJobSync } from "../src/lib/jobs-sync-handler";
import { createInMemorySupabaseStore } from "./helpers/in-memory-supabase";

test("selectPreferredApplyUrl prefers direct ATS and corporate career URLs over middleman aggregators", () => {
  // Prefers Workday ATS over Indeed and LinkedIn
  const wdUrl = selectPreferredApplyUrl(
    [
      { title: "Apply on Indeed", link: "https://mx.indeed.com/viewjob?jk=123" },
      { title: "Apply on LinkedIn", link: "https://mx.linkedin.com/jobs/view/456" },
      {
        title: "Apply on BBVA Careers",
        link: "https://bbva.wd3.myworkdayjobs.com/BBVA/job/CDMX/Data-Analyst_123",
      },
      { title: "Apply on OCC", link: "https://www.occ.com.mx/empleo/oferta/789" },
    ],
    { companyName: "BBVA", fallbackUrl: "https://www.google.com/search?ibp=htl;jobs" }
  );
  assert.equal(
    wdUrl,
    "https://bbva.wd3.myworkdayjobs.com/BBVA/job/CDMX/Data-Analyst_123"
  );
  assert.equal(isDirectEmployerUrl(wdUrl), true);

  // Prefers Greenhouse / Lever / Ashby / SuccessFactors over aggregators
  for (const atsUrl of [
    "https://boards.greenhouse.io/nubank/jobs/101",
    "https://jobs.lever.co/stori/202",
    "https://jobs.ashbyhq.com/clara/303",
    "https://career4.successfactors.com/career?company=banorte&jobId=404",
  ]) {
    const picked = selectPreferredApplyUrl([
      { title: "Apply on Computrabajo", link: "https://mx.computrabajo.com/trabajo/1" },
      { title: "Apply on Jooble", link: "https://mx.jooble.org/desc/1" },
      { title: "Apply directly", link: atsUrl },
    ]);
    assert.equal(picked, atsUrl);
    assert.equal(isDirectEmployerUrl(picked), true);
  }

  // Prefers corporate careers subdomain over aggregators when no ATS link exists
  const corpUrl = selectPreferredApplyUrl(
    [
      { title: "Apply on Glassdoor", link: "https://www.glassdoor.com.mx/job-listing/abc" },
      { title: "Apply on Banorte", link: "https://careers.banorte.com/vacantes/data-engineer-42" },
    ],
    { companyName: "Banorte" }
  );
  assert.equal(corpUrl, "https://careers.banorte.com/vacantes/data-engineer-42");
  assert.equal(isDirectEmployerUrl(corpUrl), true);

  // Falls back to first aggregator link if no direct URL is present, and share_link if options empty
  assert.equal(
    selectPreferredApplyUrl([
      { title: "Apply on Indeed", link: "https://mx.indeed.com/viewjob?jk=999" },
      { title: "Apply on LinkedIn", link: "https://www.linkedin.com/jobs/view/999" },
    ]),
    "https://mx.indeed.com/viewjob?jk=999"
  );
  assert.equal(
    selectPreferredApplyUrl([], { fallbackUrl: "https://www.google.com/search?q=fallback" }),
    "https://www.google.com/search?q=fallback"
  );
});

test("isGlobalMiddlemanRemoteJob flags global remote boards by prefixed source, legacy source, or URL host", () => {
  assert.equal(GLOBAL_MIDDLEMAN_REMOTE_PREFIX, "global-remote:");
  assert.deepEqual(
    [...GLOBAL_MIDDLEMAN_BOARD_IDS].sort(),
    ["himalayas", "jobicy", "remoteok", "remotive", "weworkremotely"]
  );

  // Tagged source prefix
  assert.equal(isGlobalMiddlemanRemoteJob({ source: "global-remote:himalayas" }), true);
  assert.equal(isGlobalMiddlemanRemoteJob({ source: "global-remote:remoteok" }), true);
  // Legacy untagged source IDs
  assert.equal(isGlobalMiddlemanRemoteJob({ source: "himalayas" }), true);
  assert.equal(isGlobalMiddlemanRemoteJob({ source: "remotive" }), true);
  assert.equal(isGlobalMiddlemanRemoteJob({ source: "jobicy" }), true);
  assert.equal(isGlobalMiddlemanRemoteJob({ source: "weworkremotely" }), true);
  // URL host fallback
  assert.equal(
    isGlobalMiddlemanRemoteJob({
      source: "unknown",
      url: "https://himalayas.app/companies/acme/jobs/data-analyst",
    }),
    true
  );

  // Direct ATS, open-jobs, LATAM feeds, and Mexico APIs are NOT global middleman boards
  assert.equal(
    isGlobalMiddlemanRemoteJob({
      source: "watchlist-bbva",
      url: "https://bbva.wd3.myworkdayjobs.com/BBVA/job/1",
    }),
    false
  );
  assert.equal(
    isGlobalMiddlemanRemoteJob({
      source: "open-jobs:greenhouse",
      url: "https://boards.greenhouse.io/nubank/jobs/1",
    }),
    false
  );
  assert.equal(
    isGlobalMiddlemanRemoteJob({
      source: "getonboard",
      url: "https://www.getonbrd.com/jobs/1",
    }),
    false
  );
  assert.equal(
    isGlobalMiddlemanRemoteJob({
      source: "torre",
      url: "https://torre.ai/post/1",
    }),
    false
  );
});

test("expanded Company Watchlist has 55+ active Mexico/CDMX employers across Workday, Greenhouse, Lever, Ashby, Workable, and SmartRecruiters", () => {
  const active = COMPANY_WATCHLIST.filter((e) => !e.dormant);
  assert.ok(
    active.length >= 55,
    `expected >= 55 active Watchlist entries, got ${active.length}`
  );

  // Unique company names and adapter slugs
  const uniqueNames = new Set(active.map((e) => e.company.toLowerCase()));
  assert.equal(uniqueNames.size, active.length);

  // All six direct ATS adapters represented
  const adaptersPresent = new Set(active.map((e) => e.adapter));
  for (const ats of ["workday", "greenhouse", "lever", "ashby", "workable", "smartrecruiters"] as const) {
    assert.ok(adaptersPresent.has(ats), `expected active Watchlist coverage for ${ats}`);
  }

  // Every active entry targets Mexico, active Sectors (data/tech), verified domain, and valid ATS params
  for (const entry of active) {
    assert.equal(entry.country, "Mexico");
    assert.ok(entry.domain?.trim());
    assert.ok(
      entry.sector === "data" || entry.sector === "tech",
      `unexpected active sector "${entry.sector}" on ${entry.company}`
    );
    if (entry.adapter === "greenhouse") assert.ok(entry.params.slug?.trim());
    if (entry.adapter === "lever") assert.ok(entry.params.site?.trim());
    if (entry.adapter === "ashby") assert.ok(entry.params.board?.trim());
    if (entry.adapter === "workable") assert.ok(entry.params.account?.trim());
    if (entry.adapter === "smartrecruiters") assert.ok(entry.params.companyId?.trim());
    if (entry.adapter === "workday") {
      assert.ok(entry.params.tenant?.trim());
      assert.ok(entry.params.site?.trim());
      assert.ok(entry.params.dataCenter?.trim());
    }
  }

  // Includes major Mexico/CDMX banks, fintechs, consultancies, and tech employers
  const names = new Set(active.map((e) => e.company.toLowerCase()));
  for (const expected of ["bbva", "santander", "clara", "kavak", "accenture", "stripe"]) {
    assert.ok(
      Array.from(names).some((n) => n.includes(expected)),
      `expected Watchlist to include employer matching "${expected}"`
    );
  }
});

test("Watchlist sync persists only Mexico/LatAm roles in active Sectors with direct employer ATS URLs", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();
  const registry = new AdapterRegistry();

  // Register a 4-adapter subset (one per ATS) from COMPANY_WATCHLIST
  const subset = [
    COMPANY_WATCHLIST.find((e) => !e.dormant && e.adapter === "workday")!,
    COMPANY_WATCHLIST.find((e) => !e.dormant && e.adapter === "greenhouse")!,
    COMPANY_WATCHLIST.find((e) => !e.dormant && e.adapter === "lever")!,
    COMPANY_WATCHLIST.find((e) => !e.dormant && e.adapter === "ashby")!,
  ];
  registerCompanyWatchlist(registry, { entries: subset });

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("myworkdayjobs.com") && init?.method === "POST") {
      return new Response(
        JSON.stringify({
          total: 3,
          jobPostings: [
            { title: "Senior Data Analyst", externalPath: "/job/CDMX/Data-Analyst_1", locationsText: "Mexico City, Mexico" },
            { title: "Branch Teller", externalPath: "/job/CDMX/Teller_2", locationsText: "Mexico City, Mexico" },
            { title: "Data Engineer", externalPath: "/job/Madrid/DE_3", locationsText: "Madrid, Spain" },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("myworkdayjobs.com")) {
      const isTeller = url.includes("Teller_2");
      return new Response(
        JSON.stringify({
          jobPostingInfo: {
            jobDescription: isTeller
              ? "Cash handling and branch customer service."
              : "SQL, Python, Power BI dashboards in CDMX.",
          },
        }),
        { status: 200 }
      );
    }
    if (url.includes("boards-api.greenhouse.io")) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: 101,
              title: "Backend Software Engineer",
              absolute_url: "https://boards.greenhouse.io/bitso/jobs/101",
              location: { name: "CDMX, Mexico" },
              content: "<p>TypeScript, Node.js, PostgreSQL, AWS</p>",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("api.lever.co")) {
      return new Response(
        JSON.stringify([
          {
            id: "lv1",
            text: "Analytics Engineer",
            hostedUrl: "https://jobs.lever.co/stori/lv1",
            categories: { location: "Mexico City, Mexico" },
            description: "dbt, Snowflake, SQL, Airflow",
          },
        ]),
        { status: 200 }
      );
    }
    if (url.includes("api.ashbyhq.com")) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: "ab1",
              title: "Full Stack Engineer",
              location: "Remote - Mexico",
              jobUrl: "https://jobs.ashbyhq.com/clara/ab1",
              descriptionPlain: "React, TypeScript, Next.js",
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  const result = await runJobSync({
    registry,
    supabase: service,
    fetchImpl: mockFetch,
    now: new Date("2026-11-26T12:00:00Z"),
  });

  assert.equal(result.success, true);
  assert.equal(result.upserted, 4);

  const { data: rows } = await service.from("job_postings").select("*");
  assert.ok(rows);
  assert.equal(rows.length, 4);
  for (const row of rows) {
    assert.equal(isDirectEmployerUrl(row.source_url), true);
    assert.equal(row.country_code, "MX");
    assert.ok(row.sector === "data" || row.sector === "tech");
    assert.notEqual(row.title, "Branch Teller");
  }
});

test("Google Jobs MX (SerpApi) inspects all apply_options and prefers direct employer/ATS URLs over middleman aggregators", async () => {
  const adapter = createGoogleJobsMxAdapter({
    env: { SERPAPI_API_KEY: "test-serp-key" },
    now: () => new Date("2026-11-26T12:00:00Z"),
  });

  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        jobs_results: [
          {
            job_id: "serp-1",
            title: "Senior Data Analyst",
            company_name: "BBVA",
            location: "Mexico City, Mexico",
            description: "SQL, Python, Power BI dashboards.",
            apply_options: [
              { title: "Apply on Indeed", link: "https://mx.indeed.com/viewjob?jk=abc" },
              { title: "Apply on LinkedIn", link: "https://mx.linkedin.com/jobs/view/123" },
              {
                title: "Apply on BBVA Careers",
                link: "https://bbva.wd3.myworkdayjobs.com/BBVA/job/CDMX/Data-Analyst_1",
              },
            ],
            detected_extensions: { schedule_type: "Full-time" },
          },
          {
            job_id: "serp-2",
            title: "Backend Software Engineer",
            company_name: "Banorte",
            location: "Monterrey, Mexico",
            description: "Java, Spring Boot, Kubernetes, AWS.",
            apply_options: [
              { title: "Apply on OCC", link: "https://www.occ.com.mx/empleo/oferta/999" },
              { title: "Apply on Banorte", link: "https://careers.banorte.com/jobs/backend-999" },
            ],
            detected_extensions: { schedule_type: "Full-time" },
          },
        ],
      }),
      { status: 200 }
    )) as typeof fetch;

  const res = await adapter.fetchJobs({ query: "data analyst", fetchImpl: mockFetch });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 2);

  const bbva = res.jobs.find((j) => j.id === "serp-1")!;
  assert.equal(bbva.url, "https://bbva.wd3.myworkdayjobs.com/BBVA/job/CDMX/Data-Analyst_1");

  const banorte = res.jobs.find((j) => j.id === "serp-2")!;
  assert.equal(banorte.url, "https://careers.banorte.com/jobs/backend-999");
});

test("Fantastic.jobs direct-ATS adapter self-enables only with FANTASTIC_JOBS_API_KEY, keeps key in header, targets Mexico, and enforces quota budget", async () => {
  // Disabled when key missing -> zero outbound calls
  const disabledCalls: string[] = [];
  const disabled = createFantasticJobsMxAdapter({ env: {} });
  assert.equal(disabled.layer, 3);
  assert.equal(disabled.cadence, "quota");
  assert.equal(disabled.enabled, false);
  const disabledRes = await disabled.fetchJobs({
    fetchImpl: (async (input: RequestInfo | URL) => {
      disabledCalls.push(String(input));
      return new Response("[]", { status: 200 });
    }) as typeof fetch,
  });
  assert.deepEqual(disabledRes, { status: "ok", jobs: [] });
  assert.equal(disabledCalls.length, 0);

  // Enabled when FANTASTIC_JOBS_API_KEY is present
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const enabled = createFantasticJobsMxAdapter({
    env: { FANTASTIC_JOBS_API_KEY: "fant-secret-key" },
    now: () => new Date("2026-11-26T12:00:00Z"),
  });
  assert.equal(enabled.enabled, true);

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return new Response(
      JSON.stringify([
        {
          id: "fj-1",
          title: "Data Engineer",
          organization: "Nu Mexico",
          locations_derived: ["Mexico City, Mexico"],
          url: "https://boards.greenhouse.io/nubank/jobs/fj-1",
          date_posted: "2026-11-25T10:00:00Z",
          description_text: "Python, SQL, Spark, Airflow pipelines.",
          employment_type: ["FULL_TIME"],
          remote_derived: false,
        },
        {
          id: "fj-2",
          title: "Data Engineer",
          organization: "US Only Co",
          locations_derived: ["Austin, Texas, United States"],
          url: "https://boards.greenhouse.io/usco/jobs/fj-2",
          date_posted: "2026-11-25T10:00:00Z",
          description_text: "Python, SQL.",
        },
      ]),
      { status: 200 }
    );
  }) as typeof fetch;

  const res = await enabled.fetchJobs({ maxQueries: 1, fetchImpl: mockFetch });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;

  // Strictly respected maxQueries=1, API key in header only (never URL), Mexico location filter
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].url.includes("fant-secret-key"));
  assert.match(calls[0].url, /location_filter=Mexico/i);
  assert.equal(
    (calls[0].init?.headers as Record<string, string>)["X-RapidAPI-Key"],
    "fant-secret-key"
  );
  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0].source, "fantastic-jobs-mx");
  assert.equal(res.jobs[0].url, "https://boards.greenhouse.io/nubank/jobs/fj-1");
  assert.equal(isDirectEmployerUrl(res.jobs[0].url), true);

  // Wired into createLayer3Adapters and capped at MAX_LAYER3_QUERIES_PER_RUN (<= 5/run = <=150/month)
  assert.ok(MAX_LAYER3_QUERIES_PER_RUN <= 5);
  const layer3Ids = createLayer3Adapters({ env: {} }).map((a) => a.id).sort();
  assert.ok(layer3Ids.includes("fantastic-jobs-mx"));

  // Attempting maxQueries=20 on any Layer 3 adapter never exceeds MAX_LAYER3_QUERIES_PER_RUN
  const adzunaCalls: string[] = [];
  const adzuna = createAdzunaMxAdapter({
    env: { ADZUNA_APP_ID: "id", ADZUNA_APP_KEY: "key" },
  });
  await adzuna.fetchJobs({
    maxQueries: 20,
    fetchImpl: (async (input: RequestInfo | URL) => {
      adzunaCalls.push(String(input));
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }) as typeof fetch,
  });
  assert.ok(
    adzunaCalls.length >= 1 && adzunaCalls.length <= MAX_LAYER3_QUERIES_PER_RUN,
    `expected <= ${MAX_LAYER3_QUERIES_PER_RUN} queries, got ${adzunaCalls.length}`
  );
});

test("global middleman remote boards are tagged global-remote:<board> while LATAM feeds remain latam_feed", async () => {
  const layer2 = createLayer2Adapters();
  const byId = new Map(layer2.map((a) => [a.id, a]));

  for (const id of GLOBAL_MIDDLEMAN_BOARD_IDS) {
    assert.equal(byId.get(id)?.sourceKind, "global_remote_board");
  }
  assert.equal(byId.get("getonboard")?.sourceKind, "latam_feed");
  assert.equal(byId.get("torre")?.sourceKind, "latam_feed");

  const himRes = await createHimalayasAdapter({ now: () => new Date("2026-11-26T12:00:00Z") }).fetchJobs({
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          jobs: [
            {
              guid: "h1",
              title: "Software Engineer",
              companyName: "RemoteCo",
              applicationLink: "https://himalayas.app/jobs/h1",
              pubDate: 1764158400,
              locationRestrictions: [],
              description: "TypeScript React Node.js",
            },
          ],
        }),
        { status: 200 }
      )) as typeof fetch,
  });
  assert.equal(himRes.status, "ok");
  if (himRes.status === "ok") {
    assert.equal(himRes.jobs[0].source, "global-remote:himalayas");
    assert.equal(isGlobalMiddlemanRemoteJob(himRes.jobs[0]), true);
  }

  const rokRes = await createRemoteOkAdapter({ now: () => new Date("2026-11-26T12:00:00Z") }).fetchJobs({
    fetchImpl: (async () =>
      new Response(
        JSON.stringify([
          { legal: "terms" },
          {
            id: 9,
            position: "Data Analyst",
            company: "GlobalCo",
            location: "Worldwide",
            url: "https://remoteok.com/r/9",
            date: "2026-11-25T00:00:00Z",
            description: "SQL Python",
          },
        ]),
        { status: 200 }
      )) as typeof fetch,
  });
  assert.equal(rokRes.status, "ok");
  if (rokRes.status === "ok") {
    assert.equal(rokRes.jobs[0].source, "global-remote:remoteok");
  }

  const gobRes = await createGetOnBoardAdapter({ now: () => new Date("2026-11-26T12:00:00Z") }).fetchJobs({
    fetchImpl: (async (input: RequestInfo | URL) =>
      new Response(
        JSON.stringify({
          data: String(input).includes("/programming/")
            ? [
                {
                  id: "g1",
                  attributes: {
                    title: "Software Engineer",
                    description: "TypeScript Node.js",
                    countries: ["Mexico"],
                    remote: false,
                    remote_modality: "no_remote",
                    published_at: 1764158400,
                    company: { data: { attributes: { name: "MX Co" } } },
                  },
                  links: { public_url: "https://www.getonbrd.com/jobs/g1" },
                },
              ]
            : [],
        }),
        { status: 200 }
      )) as typeof fetch,
  });
  assert.equal(gobRes.status, "ok");
  if (gobRes.status === "ok") {
    assert.equal(gobRes.jobs[0].source, "getonboard");
    assert.equal(isGlobalMiddlemanRemoteJob(gobRes.jobs[0]), false);
  }
});

test("default Mexico/CDMX feed queries exclude global middleman remote boards unless Worldwide is selected", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  await service.from("job_postings").insert([
    {
      id: "direct-mx",
      source: "watchlist-bbva",
      source_url: "https://bbva.wd3.myworkdayjobs.com/BBVA/job/CDMX/Data_1",
      title: "Data Analyst",
      company: "BBVA",
      location: "Mexico City, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      raw_text: "SQL Python",
      status: "active",
      posted_at: "2026-11-25T10:00:00.000Z",
    },
    {
      id: "latam-remote",
      source: "open-jobs:greenhouse",
      source_url: "https://boards.greenhouse.io/stripe/jobs/2",
      title: "Backend Software Engineer",
      company: "Stripe",
      location: "Remote - LatAm",
      country_code: "MX",
      sector: "tech",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      raw_text: "TypeScript AWS",
      status: "active",
      posted_at: "2026-11-25T09:00:00.000Z",
    },
    {
      id: "him-tagged",
      source: "global-remote:himalayas",
      source_url: "https://himalayas.app/jobs/3",
      title: "Remote Data Analyst",
      company: "MiddlemanCo",
      location: "Worldwide",
      country_code: "MX",
      sector: "data",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      raw_text: "SQL Python",
      status: "active",
      posted_at: "2026-11-25T08:00:00.000Z",
    },
    {
      id: "rok-legacy",
      source: "remoteok",
      source_url: "https://remoteok.com/remote-jobs/4",
      title: "Remote Software Engineer",
      company: "LegacyRemoteCo",
      location: "Worldwide",
      country_code: "MX",
      sector: "tech",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      raw_text: "React TypeScript",
      status: "active",
      posted_at: "2026-11-25T07:00:00.000Z",
    },
  ]);

  // 1. Public jobs query: default (Mexico scope) excludes Himalayas/RemoteOK; Worldwide includes them
  const defaultPublic = await queryPublicJobs({}, store.asAnon());
  assert.deepEqual(
    defaultPublic.jobs.map((j) => j.id),
    ["direct-mx", "latam-remote"]
  );

  const worldwidePublic = await queryPublicJobs({ location: "Worldwide" }, store.asAnon());
  assert.deepEqual(
    worldwidePublic.jobs.map((j) => j.id),
    ["direct-mx", "latam-remote", "him-tagged", "rok-legacy"]
  );

  // 2. Dashboard pure filter: default MX scope excludes global middleman boards; Worldwide includes them
  const allJobs = worldwidePublic.jobs;
  const mxDashboard = filterAndScoreDashboardJobs(allJobs, {
    candidate: {
      primaryCitizenship: "MX",
      secondaryCitizenship: null,
      applyScope: "specific",
      applyCountries: ["MX"],
      hideRestrictedCitizenshipJobs: false,
    },
  });
  assert.deepEqual(
    mxDashboard.map((j) => j.id),
    ["direct-mx", "latam-remote"]
  );

  const guestDashboard = filterAndScoreDashboardJobs(allJobs, { candidate: null });
  assert.deepEqual(
    guestDashboard.map((j) => j.id),
    ["direct-mx", "latam-remote"]
  );

  const worldwideDashboard = filterAndScoreDashboardJobs(allJobs, {
    candidate: {
      primaryCitizenship: "MX",
      secondaryCitizenship: null,
      applyScope: "worldwide",
      applyCountries: ["MX"],
      hideRestrictedCitizenshipJobs: false,
    },
  });
  assert.deepEqual(
    worldwideDashboard.map((j) => j.id),
    ["direct-mx", "latam-remote", "him-tagged", "rok-legacy"]
  );
});

test("cadence separation: direct sync runs Layers 1/2/4 without quota APIs; quota sync runs only enabled Layer 3 adapters within budget", async () => {
  const registry = new AdapterRegistry();
  registry.register(createOpenJobsAdapter());
  for (const a of createLayer2Adapters()) registry.register(a);
  registerCompanyWatchlist(registry, {
    entries: [COMPANY_WATCHLIST.find((e) => !e.dormant && e.adapter === "greenhouse")!],
  });
  for (const a of createLayer3Adapters({
    env: {
      ADZUNA_APP_ID: "id",
      ADZUNA_APP_KEY: "key",
      SERPAPI_API_KEY: "serp",
      FANTASTIC_JOBS_API_KEY: "fant",
    },
  })) {
    registry.register(a);
  }

  const directCalls: string[] = [];
  const directFetch = (async (input: RequestInfo | URL) => {
    directCalls.push(String(input));
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  // Direct cadence must NEVER invoke Layer 3 quota APIs (Adzuna, Jooble, SerpApi, Fantastic.jobs)
  const directRes = await runJobSync({
    registry,
    cadence: "direct",
    persist: false,
    fetchImpl: directFetch,
  });
  assert.ok(directRes.adaptersRun.includes("open-jobs"));
  assert.ok(directRes.adaptersRun.includes("getonboard"));
  assert.ok(directRes.adaptersRun.some((id) => id.startsWith("watchlist-")));
  assert.ok(!directRes.adaptersRun.includes("adzuna-mx"));
  assert.ok(!directRes.adaptersRun.includes("google-jobs-mx"));
  assert.ok(!directRes.adaptersRun.includes("fantastic-jobs-mx"));
  assert.ok(
    directCalls.every(
      (u) => !u.includes("adzuna.com") && !u.includes("serpapi.com") && !u.includes("rapidapi.com")
    )
  );

  // Direct cadence can also exclude global middleman remote boards if requested
  const directNoMiddleman = await runJobSync({
    registry,
    cadence: "direct",
    excludeGlobalRemoteBoards: true,
    persist: false,
    fetchImpl: directFetch,
  });
  assert.ok(directNoMiddleman.adaptersRun.includes("getonboard"));
  assert.ok(!directNoMiddleman.adaptersRun.includes("himalayas"));
  assert.ok(!directNoMiddleman.adaptersRun.includes("remoteok"));

  // Quota cadence runs ONLY enabled Layer 3 adapters and enforces maxQueries budget
  const quotaCalls: string[] = [];
  const quotaFetch = (async (input: RequestInfo | URL) => {
    quotaCalls.push(String(input));
    return new Response(JSON.stringify({ results: [], jobs_results: [] }), { status: 200 });
  }) as typeof fetch;

  const quotaRes = await runJobSync({
    registry,
    cadence: "quota",
    maxQueries: 1,
    persist: false,
    fetchImpl: quotaFetch,
  });
  assert.deepEqual(
    [...quotaRes.adaptersRun].sort(),
    ["adzuna-mx", "fantastic-jobs-mx", "google-jobs-mx"]
  );
  // 3 enabled Layer 3 adapters * maxQueries(1) = exactly 3 outbound calls
  assert.equal(quotaCalls.length, 3);
});

test("POST /api/jobs/sync forwards cadence and maxQueries under CRON_SECRET auth, workflows define dual cadences, and Sync Now is removed from JobBoard", async () => {
  const capturedOptions: Array<Record<string, unknown>> = [];
  const res = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-cron-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        persist: true,
        cadence: "quota",
        maxQueries: 99,
        excludeGlobalRemoteBoards: true,
      }),
    }),
    {
      cronSecret: "test-cron-secret",
      runSync: async (options) => {
        capturedOptions.push(options as Record<string, unknown>);
        return {
          success: true,
          total: 0,
          sector: null,
          location: null,
          syncedAt: "2026-11-26T12:00:00.000Z",
          adaptersRun: [],
          jobs: [],
          coverage: { covered: 0, total: 0 },
          errors: [],
          upserted: 0,
          removedClosed: 0,
          staleClosed: 0,
        };
      },
    }
  );
  assert.equal(res.status, 200);
  assert.equal(capturedOptions.length, 1);
  assert.equal(capturedOptions[0].cadence, "quota");
  assert.equal(capturedOptions[0].maxQueries, MAX_LAYER3_QUERIES_PER_RUN);
  assert.equal(capturedOptions[0].excludeGlobalRemoteBoards, true);

  // Split zero-cost GitHub Actions workflows exist with 2h fast, 12h full, and manual quota schedules
  const root = process.cwd();
  const fastWfPath = join(root, ".github", "workflows", "ingest-jobs.yml");
  const fullWfPath = join(root, ".github", "workflows", "ingest-jobs-full.yml");
  const quotaWfPath = join(root, ".github", "workflows", "ingest-jobs-quota.yml");
  assert.equal(existsSync(fastWfPath), true);
  assert.equal(existsSync(fullWfPath), true);
  assert.equal(existsSync(quotaWfPath), true);

  const fastWf = readFileSync(fastWfPath, "utf8");
  assert.match(fastWf, /0 \*\/2 \* \* \*/);
  assert.match(fastWf, /CADENCE_INPUT:-fast|--cadence fast/);

  const fullWf = readFileSync(fullWfPath, "utf8");
  assert.match(fullWf, /0 \*\/12 \* \* \*/);
  assert.match(fullWf, /cadence.*full|--cadence full/);

  const quotaWf = readFileSync(quotaWfPath, "utf8");
  assert.match(quotaWf, /workflow_dispatch:/);
  assert.ok(!/^\s*-\s*cron:/m.test(quotaWf));
  assert.match(quotaWf, /cadence.*quota|--cadence quota/);
  assert.match(quotaWf, /max-queries|maxQueries/);

  // Manual Sync Now button removed from JobBoard UI
  const jobBoardSrc = readFileSync(
    join(root, "src", "components", "dashboard", "JobBoard.tsx"),
    "utf8"
  );
  assert.ok(!/Sync Now/i.test(jobBoardSrc), "JobBoard.tsx must not render Sync Now");
  assert.ok(!/\/api\/jobs\/sync/.test(jobBoardSrc), "JobBoard.tsx must not call /api/jobs/sync");
});
