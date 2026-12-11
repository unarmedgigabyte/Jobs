import test from "node:test";
import assert from "node:assert/strict";
import { AdapterRegistry } from "../src/lib/discovery/registry";
import { runJobSync } from "../src/lib/discovery/pipeline";
import type { JobAdapter } from "../src/lib/discovery/types";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
  type InMemorySupabaseClient,
} from "./helpers/in-memory-supabase";

test("Slice 1a: InMemorySupabaseStore enforces partial unique index on job_postings and rejects onConflict source_url with 42P10", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  const res = await service
    .from("job_postings")
    .upsert(
      {
        id: "public-1",
        source: "open-jobs:greenhouse",
        source_url: "https://boards.greenhouse.io/clara/jobs/101",
        title: "Senior Data Analyst",
        company: "Clara",
        location: "Mexico City, Mexico",
        raw_text: "SQL and Python",
      },
      { onConflict: "source_url" }
    )
    .select("*");

  assert.equal(res.error?.code, "42P10");
  assert.match(
    res.error?.message ?? "",
    /no unique or exclusion constraint matching the ON CONFLICT specification/i
  );

  // Upserting on primary key `id` succeeds and updates the existing row cleanly
  const firstInsert = await service
    .from("job_postings")
    .upsert(
      {
        id: "public-1",
        source: "open-jobs:greenhouse",
        source_url: "https://boards.greenhouse.io/clara/jobs/101",
        title: "Senior Data Analyst",
        company: "Clara",
        location: "Mexico City, Mexico",
        raw_text: "SQL and Python",
        first_seen_at: "2026-12-01T10:00:00.000Z",
      },
      { onConflict: "id" }
    )
    .select("*")
    .single();
  assert.equal(firstInsert.error, null);
  assert.equal(firstInsert.data?.id, "public-1");

  const secondUpdate = await service
    .from("job_postings")
    .upsert(
      {
        id: "public-1",
        source: "open-jobs:greenhouse",
        source_url: "https://boards.greenhouse.io/clara/jobs/101",
        title: "Senior Data Analyst (Updated)",
        company: "Clara",
        location: "Mexico City, Mexico",
        raw_text: "SQL, Python, dbt",
        first_seen_at: "2026-12-01T10:00:00.000Z",
      },
      { onConflict: "id" }
    )
    .select("*")
    .single();
  assert.equal(secondUpdate.error, null);
  assert.equal(secondUpdate.data?.title, "Senior Data Analyst (Updated)");
});

test("Slice 1b: mixed-layer Ingest Pipeline sync upserts by primary key id alongside private External Jobs sharing the same URL", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();
  const candidate = seedAuthUser(store, {
    email: "candidate@flowfru.mx",
    createPublicUser: true,
  });

  const sharedUrl = "https://boards.greenhouse.io/clara/jobs/501";
  const day1 = new Date("2026-12-08T10:00:00.000Z");
  const day2 = new Date("2026-12-09T10:00:00.000Z");

  // Candidate saved a private External Job with the exact same URL before public ingest runs
  const privateInsert = await service.from("job_postings").insert({
    id: "ext-private-501",
    source: "manual",
    source_url: sharedUrl,
    title: "My Saved Clara Role",
    company: "Clara",
    location: "Mexico City, Mexico",
    country_code: "MX",
    sector: "data",
    hub: "cdmx",
    workplace_type: "hybrid",
    raw_text: "Private notes and description",
    status: "active",
    first_seen_at: "2026-12-05T10:00:00.000Z",
    last_seen_at: "2026-12-05T10:00:00.000Z",
    submitted_by_user_id: candidate.id,
  });
  assert.equal(privateInsert.error, null);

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
            id: "501",
            externalKey: "open-jobs:greenhouse/clara#501",
            source: "open-jobs:greenhouse",
            title: "Senior Analytics Engineer",
            company: "Clara",
            location: "Mexico City, Mexico",
            url: `${sharedUrl}?utm_source=linkedin`,
            departments: ["Data"],
            postedAt: "2026-12-07T00:00:00.000Z",
            content: "SQL, Python, dbt, Snowflake in CDMX.",
            country: "MX",
          },
        ],
      };
    },
  };
  const layer4Adapter: JobAdapter = {
    id: "watchlist-bitso",
    name: "Bitso",
    sector: "data",
    country: "Mexico",
    layer: 4,
    async fetchJobs() {
      return {
        status: "ok",
        jobs: [
          {
            id: "bitso-900",
            title: "Data Engineer",
            company: "Bitso",
            location: "Mexico City, Mexico",
            url: "https://boards.greenhouse.io/bitso/jobs/900",
            departments: ["Data"],
            postedAt: "2026-12-07T00:00:00.000Z",
            content: "Spark, Airflow, Python, SQL.",
            country: "Mexico",
          },
        ],
      };
    },
  };
  registry.register(layer1Adapter);
  registry.register(layer4Adapter);

  // Run 1: inserts public catalog rows alongside existing private External Job
  const run1 = await runJobSync({ registry, supabase: service, now: day1 });
  assert.equal(run1.success, true);
  assert.equal(run1.upserted, 2);

  const afterRun1 = (await service.from("job_postings").select("*")).data ?? [];
  assert.equal(afterRun1.length, 3);

  const privateRow = afterRun1.find((r) => r.id === "ext-private-501");
  const publicClara = afterRun1.find(
    (r) => r.source_url === sharedUrl && r.submitted_by_user_id === null
  );
  assert.ok(privateRow, "Candidate private External Job must remain untouched");
  assert.equal(privateRow.title, "My Saved Clara Role");
  assert.equal(privateRow.submitted_by_user_id, candidate.id);
  assert.ok(publicClara, "Public Job Posting must exist separately with submitted_by_user_id IS NULL");
  assert.equal(publicClara.id, "open-jobs:greenhouse/clara#501");
  assert.equal(publicClara.title, "Senior Analytics Engineer");

  // Run 2: re-syncs same URLs without creating duplicates or touching private External Job
  const run2 = await runJobSync({ registry, supabase: service, now: day2 });
  assert.equal(run2.success, true);
  assert.equal(run2.upserted, 2);

  const afterRun2 = (await service.from("job_postings").select("*")).data ?? [];
  assert.equal(afterRun2.length, 3);
  const publicClaraRun2 = afterRun2.find(
    (r) => r.source_url === sharedUrl && r.submitted_by_user_id === null
  );
  assert.equal(publicClaraRun2?.id, publicClara.id);
  assert.equal(publicClaraRun2?.first_seen_at, day1.toISOString());
  assert.equal(publicClaraRun2?.last_seen_at, day2.toISOString());
  assert.equal(
    afterRun2.find((r) => r.id === "ext-private-501")?.title,
    "My Saved Clara Role"
  );

  // Run 3: upstream removal of sharedUrl closes ONLY the public catalog row, not the private External Job
  const removalRegistry = new AdapterRegistry();
  removalRegistry.register({
    id: "open-jobs",
    name: "open-jobs",
    sector: "all",
    country: "MX",
    layer: 1,
    async fetchJobs() {
      return {
        status: "ok",
        jobs: [],
        removedUrls: [sharedUrl],
      };
    },
  });
  const run3 = await runJobSync({ registry: removalRegistry, supabase: service, now: day2 });
  assert.equal(run3.success, true);
  assert.equal(run3.removedClosed, 1);

  const afterRun3 = (await service.from("job_postings").select("*")).data ?? [];
  assert.equal(
    afterRun3.find((r) => r.id === "open-jobs:greenhouse/clara#501")?.status,
    "closed"
  );
  assert.equal(
    afterRun3.find((r) => r.id === "ext-private-501")?.status,
    "active",
    "Public upstream removal must never close a candidate's private External Job"
  );
});

function withMissingJobPostingColumns(
  baseClient: InMemorySupabaseClient,
  missingColumns: readonly string[],
  errorCode: "PGRST204" | "42703"
): InMemorySupabaseClient {
  return new Proxy(baseClient, {
    get(target, prop, receiver) {
      if (prop === "from") {
        return (table: Parameters<InMemorySupabaseClient["from"]>[0]) => {
          const qb = target.from(table) as unknown as Record<string, unknown>;
          if (table !== "job_postings") return qb;
          return new Proxy(qb, {
            get(qbTarget, qbProp, qbReceiver) {
              if (qbProp === "upsert") {
                return (
                  payload: Record<string, unknown> | Record<string, unknown>[],
                  options?: Record<string, unknown>
                ) => {
                  const rows = Array.isArray(payload) ? payload : [payload];
                  const offending = missingColumns.find((col) =>
                    rows.some((row) => Object.prototype.hasOwnProperty.call(row, col))
                  );
                  if (offending) {
                    const err =
                      errorCode === "PGRST204"
                        ? {
                            code: "PGRST204",
                            message: `Could not find the '${offending}' column of 'job_postings' in the schema cache`,
                          }
                        : {
                            code: "42703",
                            message: `column "${offending}" of relation "job_postings" does not exist`,
                          };
                    const failBuilder = {
                      select: () => Promise.resolve({ data: null, error: err }),
                      then: (
                        onFulfilled?: (v: { data: null; error: typeof err }) => unknown,
                        onRejected?: (e: unknown) => unknown
                      ) => Promise.resolve({ data: null, error: err }).then(onFulfilled, onRejected),
                    };
                    return failBuilder;
                  }
                  const fn = qbTarget[qbProp] as (
                    p: Record<string, unknown> | Record<string, unknown>[],
                    o?: Record<string, unknown>
                  ) => unknown;
                  return fn.call(qbTarget, payload, options);
                };
              }
              return Reflect.get(qbTarget, qbProp, qbReceiver);
            },
          });
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

test("Slice 2: Ingest Pipeline gracefully falls back when apply_method or recruiter_email columns are missing on older schemas", async () => {
  for (const errorCode of ["PGRST204", "42703"] as const) {
    const store = createInMemorySupabaseStore();
    const olderSchemaClient = withMissingJobPostingColumns(
      store.asServiceRole(),
      ["apply_method", "recruiter_email"],
      errorCode
    );

    const registry = new AdapterRegistry();
    registry.register({
      id: "watchlist-clara",
      name: "Clara",
      sector: "data",
      country: "Mexico",
      layer: 4,
      async fetchJobs() {
        return {
          status: "ok",
          jobs: [
            {
              id: "clara-1",
              title: "Data Analyst",
              company: "Clara",
              location: "Mexico City, Mexico",
              url: "https://boards.greenhouse.io/clara/jobs/701",
              departments: ["Data"],
              postedAt: "2026-12-08T00:00:00.000Z",
              content: "SQL, Python, dbt.",
              country: "MX",
            },
            {
              id: "li-1",
              title: "Analytics Engineer",
              company: "PayFlow",
              location: "Mexico City, Mexico",
              url: "https://www.linkedin.com/posts/maria_hiring-702",
              departments: ["Data"],
              postedAt: "2026-12-08T00:00:00.000Z",
              content: "Send CV to talent@payflow.mx",
              country: "MX",
              applyMethod: "email",
              recruiterEmail: "talent@payflow.mx",
            },
          ],
        };
      },
    });

    const res = await runJobSync({
      registry,
      supabase: olderSchemaClient as never,
      now: new Date("2026-12-08T12:00:00.000Z"),
    });

    assert.equal(res.success, true, `Expected fallback sync success under ${errorCode}`);
    assert.equal(res.upserted, 2, `Expected 2 persisted rows under ${errorCode}`);
    assert.equal(store.tables.job_postings.length, 2);
  }
});

test("Slice 3: setup-supabase-db registers every SQL migration file in supabase/migrations in chronological order", async () => {
  const { readdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { SUPABASE_MIGRATION_FILES } = await import("../scripts/setup-supabase-db");

  const diskMigrations = readdirSync(join(process.cwd(), "supabase", "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => `supabase/migrations/${f}`);

  assert.deepEqual([...SUPABASE_MIGRATION_FILES], diskMigrations);
  assert.ok(
    (SUPABASE_MIGRATION_FILES as readonly string[]).includes(
      "supabase/migrations/20261207000001_screening_defaults.sql"
    )
  );
  assert.ok(
    (SUPABASE_MIGRATION_FILES as readonly string[]).includes(
      "supabase/migrations/20261207000002_high_volume_discovery_and_email_apply.sql"
    )
  );
});

test("Slice 4a: split cadence 'fast' selects Mexico/LatAm feeds plus priority Company Watchlist while excluding open-jobs, global middleman boards, and heavy discovery", async () => {
  const { defaultRegistry } = await import("../src/lib/discovery/registry");
  const { COMPANY_WATCHLIST } = await import("../src/lib/discovery/company-watchlist");

  const fastAdapters = defaultRegistry.filter({
    cadence: "fast",
    enabledOnly: true,
  });
  const fastIds = new Set(fastAdapters.map((a) => a.id));

  // Fast Mexico/LatAm Layer 2 feeds included
  assert.ok(fastIds.has("freehire"), "fast cadence must include freehire");
  assert.ok(fastIds.has("getonboard"), "fast cadence must include getonboard");
  assert.ok(fastIds.has("torre"), "fast cadence must include torre");

  // Priority Company Watchlist employers included, non-priority excluded
  const activeWatchlist = COMPANY_WATCHLIST.filter((e) => !e.dormant);
  const priorityWatchlist = activeWatchlist.filter((e) => e.priority === true);
  assert.ok(
    priorityWatchlist.length >= 15 && priorityWatchlist.length < activeWatchlist.length,
    `Expected a strict priority subset of active Company Watchlist (>=15 and <${activeWatchlist.length}), got ${priorityWatchlist.length}`
  );
  const fastWatchlistCount = fastAdapters.filter((a) => a.layer === 4).length;
  assert.equal(fastWatchlistCount, priorityWatchlist.length);

  // Heavy Layer 1 open-jobs, global middleman remote boards, and Layer 3 quota APIs excluded
  assert.ok(!fastIds.has("open-jobs"), "fast cadence must skip heavy open-jobs feed");
  assert.ok(!fastIds.has("himalayas"), "fast cadence must skip global middleman boards");
  assert.ok(!fastIds.has("remoteok"), "fast cadence must skip global middleman boards");
  assert.ok(!fastIds.has("adzuna-mx"), "fast cadence must skip Layer 3 quota adapters");

  // Running fast sync on default registry with stub fetch does NOT invoke open-jobs or zero-cost board discovery
  const requestedUrls: string[] = [];
  const stubFetch: typeof fetch = async (input) => {
    requestedUrls.push(String(input));
    return new Response("Not Found", { status: 404 });
  };
  const fastRes = await runJobSync({
    cadence: "fast",
    persist: false,
    fetchImpl: stubFetch,
  });
  assert.ok(!fastRes.adaptersRun.includes("open-jobs"));
  assert.ok(!fastRes.adaptersRun.includes("zero-cost-board-discovery"));
  assert.ok(fastRes.adaptersRun.includes("freehire"));
  assert.ok(
    requestedUrls.every((u) => !u.includes("index.commoncrawl.org")),
    "fast cadence must not query Common Crawl"
  );
});

test("Slice 4b: split cadence 'full' runs open-jobs, full Company Watchlist, zero-cost board discovery, and preserves optional Search API discovery", async () => {
  const { defaultRegistry } = await import("../src/lib/discovery/registry");
  const { COMPANY_WATCHLIST } = await import("../src/lib/discovery/company-watchlist");

  const fullAdapters = defaultRegistry.filter({
    cadence: "full",
    enabledOnly: true,
  });
  const fullIds = new Set(fullAdapters.map((a) => a.id));
  const activeWatchlistCount = COMPANY_WATCHLIST.filter((e) => !e.dormant).length;

  assert.ok(fullIds.has("open-jobs"), "full cadence must include Layer 1 open-jobs");
  assert.ok(fullIds.has("freehire"), "full cadence must include Layer 2 feeds");
  assert.ok(fullIds.has("himalayas"), "full cadence must include global remote feeds");
  assert.equal(
    fullAdapters.filter((a) => a.layer === 4).length,
    activeWatchlistCount,
    "full cadence must include all active static Company Watchlist employers"
  );
  assert.ok(!fullIds.has("adzuna-mx"), "full cadence must exclude Layer 3 quota aggregators");

  // Full cadence executes open-jobs + zero-cost board discovery (Common Crawl / open-jobs / GitHub directories)
  const requestedUrls: string[] = [];
  const stubFetch: typeof fetch = async (input) => {
    requestedUrls.push(String(input));
    return new Response("Not Found", { status: 404 });
  };
  const fullRes = await runJobSync({
    cadence: "full",
    persist: false,
    fetchImpl: stubFetch,
  });
  assert.ok(fullRes.adaptersRun.includes("open-jobs"));
  assert.ok(fullRes.adaptersRun.includes("zero-cost-board-discovery"));
  assert.ok(
    requestedUrls.some((u) => u.includes("index.commoncrawl.org")),
    "full cadence must run zero-cost public-index board discovery"
  );
});

test("Slice 4c: /api/jobs/sync and GitHub Actions workflows enforce split 2h fast and 12h full cadences with optional Search API discovery preserved", async () => {
  const { existsSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { NextRequest } = await import("next/server");
  const { handlePostJobSync } = await import("../src/lib/jobs-sync-handler");

  const seenCadences: Array<string | undefined> = [];
  for (const cadence of ["fast", "full"] as const) {
    const res = await handlePostJobSync(
      new NextRequest("http://localhost:3000/api/jobs/sync", {
        method: "POST",
        headers: {
          Authorization: "Bearer test-cron-secret",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ persist: true, cadence }),
      }),
      {
        cronSecret: "test-cron-secret",
        runSync: async (options) => {
          seenCadences.push(options.cadence);
          return {
            success: true,
            total: 0,
            sector: null,
            location: null,
            syncedAt: "2026-12-08T12:00:00.000Z",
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
  }
  assert.deepEqual(seenCadences, ["fast", "full"]);

  const root = process.cwd();
  const fastWfPath = join(root, ".github", "workflows", "ingest-jobs.yml");
  const fullWfPath = join(root, ".github", "workflows", "ingest-jobs-full.yml");
  const quotaWfPath = join(root, ".github", "workflows", "ingest-jobs-quota.yml");

  assert.equal(existsSync(fastWfPath), true);
  assert.equal(existsSync(fullWfPath), true);
  assert.equal(existsSync(quotaWfPath), true);

  const fastWf = readFileSync(fastWfPath, "utf8");
  assert.match(fastWf, /0 \*\/2 \* \* \*/);
  assert.match(fastWf, /--cadence fast|ci-trigger-sync\.sh fast/);

  const fullWf = readFileSync(fullWfPath, "utf8");
  assert.match(fullWf, /0 \*\/12 \* \* \*/);
  assert.match(fullWf, /--cadence full|ci-trigger-sync\.sh full/);
  assert.match(fullWf, /BRAVE_SEARCH_API_KEY/);
  assert.match(fullWf, /SERPER_API_KEY/);

  const quotaWf = readFileSync(quotaWfPath, "utf8");
  assert.match(quotaWf, /BRAVE_SEARCH_API_KEY/);
  assert.match(quotaWf, /SERPER_API_KEY/);
});

test("Slice 5: Dashboard JobBoard no longer renders manual Search ATS in Google links", async () => {
  const React = await import("react");
  (globalThis as unknown as { React?: typeof React }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { JobBoard } = await import("../src/components/dashboard/JobBoard");

  const html = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: [
        {
          id: "job-mx-1",
          title: "Senior Data Analyst",
          company: "Clara",
          location: "Mexico City, CDMX, Mexico",
          countryCode: "MX",
          remote: false,
          workplaceType: "hybrid",
          source: "greenhouse:clara",
          postedAt: "2026-12-07T12:00:00.000Z",
          matchScore: 85,
          keySkillsMatched: ["SQL", "Python"],
          keySkillsMissing: [],
          url: "https://boards.greenhouse.io/clara/jobs/101",
          description: "SQL, Python, dbt analytics in CDMX.",
          sector: "data",
          hub: "cdmx",
          status: "active",
        },
      ],
      isGuest: true,
    })
  );

  assert.doesNotMatch(html, /Search ATS in Google/i);
  assert.doesNotMatch(html, /https:\/\/www\.google\.com\/search\?q=/i);
  assert.doesNotMatch(html, /site:boards\.greenhouse\.io/i);

  const boardSrc = readFileSync(
    join(process.cwd(), "src", "components", "dashboard", "JobBoard.tsx"),
    "utf8"
  );
  assert.doesNotMatch(boardSrc, /buildAtsBrowserSearchLinks/);
  assert.doesNotMatch(boardSrc, /Search ATS in Google/i);
});
