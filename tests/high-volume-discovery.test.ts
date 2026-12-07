import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeToDbJobPosting,
  normalizeToJobPosting,
} from "../src/lib/discovery/normalize";
import {
  mapJobPostingRow,
  mapJobPostingSummaryRow,
} from "../src/lib/public-jobs";
import { createInMemorySupabaseStore } from "./helpers/in-memory-supabase";

test("Slice 1: normalize and mapJobPostingRow preserve applyMethod ('email' | 'ats') and recruiterEmail", () => {
  const now = new Date("2026-12-07T12:00:00.000Z");

  const emailDbRow = normalizeToDbJobPosting(
    {
      id: "li-post-1",
      title: "Senior Data Engineer",
      company: "Acme Fintech",
      location: "Mexico City, Mexico",
      url: "https://www.linkedin.com/posts/recruiter_hiring-data-engineer-activity-12345",
      departments: [],
      postedAt: "2026-12-06T10:00:00.000Z",
      content: "We are hiring a Senior Data Engineer in CDMX. Send CV to talent@acmefintech.mx",
      sector: "data",
      country: "MX",
      applyMethod: "email",
      recruiterEmail: "talent@acmefintech.mx",
    },
    { source: "search-api:linkedin-posts", now }
  );

  assert.ok(emailDbRow);
  assert.equal(emailDbRow.apply_method, "email");
  assert.equal(emailDbRow.recruiter_email, "talent@acmefintech.mx");

  const mapped = mapJobPostingRow({
    ...emailDbRow,
    id: emailDbRow.id!,
    country_code: emailDbRow.country_code!,
    sector: emailDbRow.sector!,
    hub: emailDbRow.hub ?? null,
    workplace_type: emailDbRow.workplace_type!,
    employment_type: emailDbRow.employment_type ?? null,
    requires_citizenship: emailDbRow.requires_citizenship!,
    itar_restricted: emailDbRow.itar_restricted!,
    required_skills: emailDbRow.required_skills!,
    experience_years: emailDbRow.experience_years ?? null,
    status: emailDbRow.status!,
    posted_at: emailDbRow.posted_at ?? null,
    first_seen_at: emailDbRow.first_seen_at!,
    last_seen_at: emailDbRow.last_seen_at!,
    freshness_verdict: emailDbRow.freshness_verdict!,
    submitted_by_user_id: null,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  });
  assert.equal(mapped.applyMethod, "email");
  assert.equal(mapped.recruiterEmail, "talent@acmefintech.mx");

  const mappedSummary = mapJobPostingSummaryRow({
    ...emailDbRow,
    id: emailDbRow.id!,
    country_code: emailDbRow.country_code!,
    sector: emailDbRow.sector!,
    hub: emailDbRow.hub ?? null,
    workplace_type: emailDbRow.workplace_type!,
    employment_type: emailDbRow.employment_type ?? null,
    requires_citizenship: emailDbRow.requires_citizenship!,
    itar_restricted: emailDbRow.itar_restricted!,
    required_skills: emailDbRow.required_skills!,
    experience_years: emailDbRow.experience_years ?? null,
    status: emailDbRow.status!,
    posted_at: emailDbRow.posted_at ?? null,
    first_seen_at: emailDbRow.first_seen_at!,
    last_seen_at: emailDbRow.last_seen_at!,
    freshness_verdict: emailDbRow.freshness_verdict!,
    submitted_by_user_id: null,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  });
  assert.equal(mappedSummary.applyMethod, "email");
  assert.equal(mappedSummary.recruiterEmail, "talent@acmefintech.mx");

  const atsPosting = normalizeToJobPosting(
    {
      id: "gh-1",
      title: "Data Analyst",
      company: "Bitso",
      location: "Mexico City",
      url: "https://boards.greenhouse.io/bitso/jobs/1",
      departments: [],
      postedAt: "2026-12-06T10:00:00.000Z",
      content: "SQL and Python",
    },
    "greenhouse"
  );
  assert.equal(atsPosting.applyMethod, "ats");
  assert.equal(atsPosting.recruiterEmail, undefined);
});

test("Slice 1: InMemorySupabaseStore supports company_watchlist persistence and deduplication", async () => {
  const store = createInMemorySupabaseStore();
  const db = store.asServiceRole();

  const { data, error } = await db
    .from("company_watchlist")
    .upsert(
      [
        {
          company: "Kavak",
          adapter: "lever",
          slug: "kavak",
          params: { site: "kavak" },
          domain: "kavak.com",
          sector: "data",
          country: "MX",
          discovery_source: "common_crawl",
          verified: false,
          active: true,
        },
      ],
      { onConflict: "adapter,slug" }
    )
    .select("*");

  assert.equal(error, null);
  assert.equal(data?.length, 1);
  assert.equal(data?.[0].slug, "kavak");
});

test("Slice 2: parseAtsBoardUrl, deduplication, and company_watchlist persistence work across all 6 ATS vendors", async () => {
  const {
    parseAtsBoardUrl,
    deduplicateWatchlistEntries,
    persistDiscoveredWatchlistEntries,
    loadDynamicWatchlistEntries,
    buildWatchlistAdapter,
  } = await import("../src/lib/discovery/board-discovery");

  assert.deepEqual(
    parseAtsBoardUrl("https://boards.greenhouse.io/newco-mx/jobs/12345"),
    {
      adapter: "greenhouse",
      slug: "newco-mx",
      company: "Newco Mx",
      params: { slug: "newco-mx" },
    }
  );
  assert.deepEqual(
    parseAtsBoardUrl("https://jobs.lever.co/rappi/abcdef-123"),
    {
      adapter: "lever",
      slug: "rappi",
      company: "Rappi",
      params: { site: "rappi" },
    }
  );
  assert.deepEqual(
    parseAtsBoardUrl("https://jobs.ashbyhq.com/stori/role-1"),
    {
      adapter: "ashby",
      slug: "stori",
      company: "Stori",
      params: { board: "stori" },
    }
  );
  assert.deepEqual(
    parseAtsBoardUrl("https://apply.workable.com/clip-mx/j/ABC123/"),
    {
      adapter: "workable",
      slug: "clip-mx",
      company: "Clip Mx",
      params: { account: "clip-mx" },
    }
  );
  assert.deepEqual(
    parseAtsBoardUrl("https://jobs.smartrecruiters.com/MercadoLibre/74400001"),
    {
      adapter: "smartrecruiters",
      slug: "mercadolibre",
      company: "MercadoLibre",
      params: { companyId: "MercadoLibre" },
    }
  );
  assert.deepEqual(
    parseAtsBoardUrl("https://acme.wd5.myworkdayjobs.com/en-US/Acme_Careers/job/CDMX/Data-Analyst_R1"),
    {
      adapter: "workday",
      slug: "acme:acme_careers:wd5",
      company: "Acme",
      params: { tenant: "acme", site: "Acme_Careers", dataCenter: "wd5" },
    }
  );
  assert.equal(parseAtsBoardUrl("https://www.linkedin.com/jobs/view/123"), null);

  // Deduplicate against static COMPANY_WATCHLIST (e.g., nubank is already in static watchlist)
  const deduped = deduplicateWatchlistEntries(
    [
      {
        adapter: "greenhouse",
        slug: "nubank",
        company: "Nubank",
        params: { slug: "nubank" },
        discoverySource: "common_crawl",
      },
      {
        adapter: "greenhouse",
        slug: "newco-mx",
        company: "Newco Mx",
        params: { slug: "newco-mx" },
        discoverySource: "common_crawl",
      },
      {
        adapter: "greenhouse",
        slug: "newco-mx",
        company: "Newco Mx Duplicate",
        params: { slug: "newco-mx" },
        discoverySource: "github_directory",
      },
    ],
    []
  );
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].slug, "newco-mx");

  const store = createInMemorySupabaseStore();
  const db = store.asServiceRole();
  const inserted = await persistDiscoveredWatchlistEntries(db, deduped);
  assert.equal(inserted.length, 1);

  const loaded = await loadDynamicWatchlistEntries(db);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].slug, "newco-mx");

  const adapter = buildWatchlistAdapter(loaded[0]);
  assert.ok(adapter);
  assert.equal(adapter.layer, 4);
});

test("Slice 3: $0 ATS board discovery harvests slugs from Common Crawl CDX, open-jobs, and GitHub directories, deduplicates, persists, and hydrates via ATS adapters with bounded concurrency", async () => {
  const { runZeroCostBoardDiscovery } = await import("../src/lib/discovery/board-discovery");
  const store = createInMemorySupabaseStore();
  const db = store.asServiceRole();

  let inFlight = 0;
  let maxInFlight = 0;
  const requestedUrls: string[] = [];

  const stubFetch: typeof fetch = async (input) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    await new Promise((r) => setTimeout(r, 5));

    try {
      // Common Crawl CDX
      if (url.includes("index.commoncrawl.org")) {
        if (url.includes("boards.greenhouse.io")) {
          return new Response(
            [
              JSON.stringify({ url: "https://boards.greenhouse.io/konfio/jobs/101" }),
              JSON.stringify({ url: "https://boards.greenhouse.io/nubank/jobs/202" }), // already in static watchlist
            ].join("\n"),
            { status: 200 }
          );
        }
        return new Response("", { status: 200 });
      }

      // open-jobs
      if (url.endsWith("/data/changes/latest.json")) {
        return new Response(
          JSON.stringify({
            generation: "gen-1",
            pages: [{ file: "page-000.ndjson" }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/data/changes/gen-1/page-000.ndjson")) {
        return new Response(
          JSON.stringify({
            op: "upsert",
            key: "ashby/stori#1",
            job: {
              ats: "ashby",
              slug: "stori",
              url: "https://jobs.ashbyhq.com/stori/role-1",
            },
          }),
          { status: 200 }
        );
      }

      // GitHub ATS directory
      if (url.includes("raw.githubusercontent.com")) {
        return new Response(
          "https://apply.workable.com/clip-mx/\nhttps://jobs.smartrecruiters.com/MercadoLibre/74400001\n",
          { status: 200 }
        );
      }

      // Official Greenhouse API for konfio
      if (url.includes("boards-api.greenhouse.io/v1/boards/konfio/jobs")) {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 101,
                title: "Senior Data Analyst",
                absolute_url: "https://boards.greenhouse.io/konfio/jobs/101",
                location: { name: "Mexico City, Mexico" },
                first_published: "2026-12-05T10:00:00.000Z",
                content: "SQL, Python, dbt",
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Official Ashby API for stori
      if (url.includes("api.ashbyhq.com/posting-api/job-board/stori")) {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: "stori-1",
                title: "Data Engineer",
                jobUrl: "https://jobs.ashbyhq.com/stori/stori-1",
                location: "CDMX, Mexico",
                publishedAt: "2026-12-06T10:00:00.000Z",
                descriptionHtml: "<p>Airflow and Snowflake</p>",
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Official Workable / SmartRecruiters return empty lists for simplicity
      if (url.includes("apply.workable.com/api/v3/accounts/clip-mx/jobs")) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      if (url.includes("api.smartrecruiters.com/v1/companies/MercadoLibre/postings")) {
        return new Response(JSON.stringify({ content: [], totalFound: 0 }), { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    } finally {
      inFlight -= 1;
    }
  };

  const result = await runZeroCostBoardDiscovery({
    fetchImpl: stubFetch,
    supabase: db,
    githubDirectoryUrls: ["https://raw.githubusercontent.com/example/ats-boards/main/boards.txt"],
    maxPollEntries: 10,
  });

  assert.ok(maxInFlight <= 5, `Expected bounded concurrency <= 5, got ${maxInFlight}`);
  assert.equal(result.newEntries.length, 4);
  const slugs = result.newEntries.map((e) => `${e.adapter}:${e.slug}`).sort();
  assert.deepEqual(slugs, [
    "ashby:stori",
    "greenhouse:konfio",
    "smartrecruiters:mercadolibre",
    "workable:clip-mx",
  ]);
  assert.equal(result.jobs.length, 2);
  assert.ok(result.jobs.some((j) => j.title === "Senior Data Analyst" && j.company === "Konfio"));
  assert.ok(result.jobs.some((j) => j.title === "Data Engineer" && j.company === "Stori"));
  assert.equal(store.tables.company_watchlist.length, 4);
});

test("Slice 4: SearchApiDiscoveryAdapter runs Brave/Serper site: ATS + LinkedIn hiring email queries, hydrates via ATS adapters, registers watchlist, and emits email-apply postings", async () => {
  const { SearchApiDiscoveryAdapter } = await import(
    "../src/lib/discovery/adapters/search-api-discovery"
  );
  const { runJobSync } = await import("../src/lib/discovery/pipeline");
  const { AdapterRegistry } = await import("../src/lib/discovery/registry");
  const store = createInMemorySupabaseStore();
  const db = store.asServiceRole();

  // Disabled when no API key is configured
  const disabledAdapter = new SearchApiDiscoveryAdapter({ env: {} });
  assert.equal(disabledAdapter.enabled, false);

  // Enabled with Brave Search API key
  const braveAdapter = new SearchApiDiscoveryAdapter({
    env: { BRAVE_SEARCH_API_KEY: "test-brave-key" },
    supabase: db,
    maxQueriesPerRun: 5,
  });
  assert.equal(braveAdapter.enabled, true);

  const stubFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    if (url.startsWith("https://api.search.brave.com/res/v1/web/search")) {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("X-Subscription-Token"), "test-brave-key");
      const q = new URL(url).searchParams.get("q") ?? "";

      if (q.includes("site:linkedin.com/posts")) {
        return new Response(
          JSON.stringify({
            web: {
              results: [
                {
                  title: "Hiring Senior Analytics Engineer at PayFlow Mexico",
                  url: "https://www.linkedin.com/posts/maria-recruiter_hiring-analytics-engineer-activity-999",
                  description:
                    "We are hiring an Analytics Engineer in CDMX (Hybrid). Send your CV to maria.talent@payflow.mx! Also ignore noreply@linkedin.com.",
                },
              ],
            },
          }),
          { status: 200 }
        );
      }

      if (q.includes("site:boards.greenhouse.io")) {
        return new Response(
          JSON.stringify({
            web: {
              results: [
                {
                  title: "Data Engineer - FinTechCo",
                  url: "https://boards.greenhouse.io/fintechco-mx/jobs/555",
                  description: "Join FinTechCo in Mexico City.",
                },
              ],
            },
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({ web: { results: [] } }), { status: 200 });
    }

    if (url.includes("boards-api.greenhouse.io/v1/boards/fintechco-mx/jobs")) {
      return new Response(
        JSON.stringify({
          jobs: [
            {
              id: 555,
              title: "Data Engineer",
              absolute_url: "https://boards.greenhouse.io/fintechco-mx/jobs/555",
              location: { name: "Mexico City, Mexico" },
              first_published: "2026-12-06T12:00:00.000Z",
              content: "Python, SQL, Snowflake",
            },
          ],
        }),
        { status: 200 }
      );
    }

    return new Response("Not Found", { status: 404 });
  };

  const registry = new AdapterRegistry();
  registry.register(braveAdapter);

  const syncResult = await runJobSync({
    registry,
    supabase: db,
    fetchImpl: stubFetch,
    persist: true,
    now: new Date("2026-12-07T12:00:00.000Z"),
  });

  assert.equal(syncResult.success, true);
  assert.equal(store.tables.company_watchlist.length, 1);
  assert.equal(store.tables.company_watchlist[0].slug, "fintechco-mx");
  assert.equal(store.tables.company_watchlist[0].discovery_source, "search_api");

  const atsJob = syncResult.jobs.find((j) => j.company === "Fintechco Mx");
  assert.ok(atsJob);
  assert.equal(atsJob.applyMethod, "ats");

  const emailJob = syncResult.jobs.find((j) => j.applyMethod === "email");
  assert.ok(emailJob);
  assert.equal(emailJob.recruiterEmail, "maria.talent@payflow.mx");
});

test("Slice 5: JobBoardDetail renders 1-click Email Recruiter mailto action for email-apply postings and standard ATS link for regular postings", async () => {
  const React = await import("react");
  (globalThis as unknown as { React?: typeof React }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { JobBoardDetail } = await import("../src/components/dashboard/JobBoardDetail");

  const emailHtml = renderToStaticMarkup(
    React.createElement(JobBoardDetail, {
      job: {
        id: "email-job-1",
        title: "Senior Analytics Engineer",
        company: "PayFlow",
        location: "Mexico City",
        remote: false,
        source: "search-api:linkedin-posts",
        postedAt: "2026-12-06T12:00:00.000Z",
        matchScore: 80,
        keySkillsMatched: ["SQL"],
        keySkillsMissing: [],
        url: "https://www.linkedin.com/posts/maria-recruiter_hiring-1",
        applyMethod: "email",
        recruiterEmail: "maria.talent@payflow.mx",
        description: "Hiring in CDMX.",
      },
      onBack: () => {},
      isGuest: true,
    })
  );

  assert.match(emailHtml, /Email Recruiter/);
  assert.match(emailHtml, /href="mailto:maria\.talent@payflow\.mx\?subject=/);

  const atsHtml = renderToStaticMarkup(
    React.createElement(JobBoardDetail, {
      job: {
        id: "ats-job-1",
        title: "Data Engineer",
        company: "Bitso",
        location: "Mexico City",
        remote: true,
        source: "greenhouse",
        postedAt: "2026-12-06T12:00:00.000Z",
        matchScore: 80,
        keySkillsMatched: ["Python"],
        keySkillsMissing: [],
        url: "https://boards.greenhouse.io/bitso/jobs/1",
        applyMethod: "ats",
        description: "Remote MX.",
      },
      onBack: () => {},
      isGuest: true,
    })
  );

  assert.doesNotMatch(atsHtml, /Email Recruiter/);
  assert.match(atsHtml, /Apply on employer site/);
});




