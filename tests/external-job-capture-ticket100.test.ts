import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { handlePostManualJobEntry } from "../src/lib/manual-job-entry-handler";
import { extractJobFromUrl, type DnsResolver } from "../src/lib/job-url-extractor";
import { extractStructuredJobSections } from "../src/lib/job-description";
import { loadDashboardData } from "../src/lib/dashboard-loader";
import { filterAndScoreDashboardJobs } from "../src/lib/dashboard-jobs";
import { filterJobsByFeedTab } from "../src/lib/job-feed-tabs";
import { queryPublicJobs } from "../src/lib/public-jobs";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
  type InMemorySupabaseClient,
} from "./helpers/in-memory-supabase";

function externalJobRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost:3000/api/jobs/manual", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("Slice 1: External Job capture coexists with matching public catalog Job Posting and updates user row without PGRST116 conflict", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "candidate@flowfru.mx",
    createPublicUser: true,
  });

  const sharedUrl = "https://boards.greenhouse.io/clip/jobs/9001";

  // Seed an existing public catalog Job Posting with the same canonical URL
  const seedRes = await store
    .asServiceRole()
    .from("job_postings")
    .insert({
      id: "job:public-clip-9001",
      source: "greenhouse",
      source_url: sharedUrl,
      title: "Public Catalog Data Analyst",
      company: "Clip",
      location: "Mexico City, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      required_skills: ["SQL", "Python"],
      raw_text: "Analyze merchant payments with SQL and Python.",
      status: "active",
      submitted_by_user_id: null,
    });
  assert.equal(seedRes.error, null);

  const client = store.asUser(user.id);

  // 1. First capture of the same URL creates the user's private External Job (201)
  //    without colliding with or overwriting the public catalog row.
  const firstRes = await handlePostManualJobEntry(
    externalJobRequest({
      title: "Senior Data Analyst",
      company: "Clip",
      url: `${sharedUrl}?utm_source=linkedin`,
      location: "Mexico City, Mexico",
      description:
        "Responsibilities:\n- Build SQL and Python analytics pipelines.\nRequirements:\n- 3+ years SQL, Python, and Power BI.",
    }),
    client
  );
  assert.equal(firstRes.status, 201);
  const firstBody = await firstRes.json();
  assert.equal(firstBody.success, true);
  assert.equal(firstBody.job.submittedByUserId, user.id);
  assert.equal(firstBody.job.isExternal, true);
  assert.equal(firstBody.job.title, "Senior Data Analyst");
  assert.equal(store.tables.job_postings.length, 2);

  // Public catalog row must remain untouched
  const publicRow = store.tables.job_postings.find((r) => r.id === "job:public-clip-9001");
  assert.ok(publicRow);
  assert.equal(publicRow.submitted_by_user_id, null);
  assert.equal(publicRow.title, "Public Catalog Data Analyst");

  // 2. Second capture of the same URL when BOTH public and private rows exist must NOT
  //    trigger a multi-row PGRST116 lookup failure — it updates the user's private row (200).
  const secondRes = await handlePostManualJobEntry(
    externalJobRequest({
      title: "Lead Data Analyst",
      company: "Clip",
      url: sharedUrl,
      location: "Mexico City, Mexico",
      description:
        "Responsibilities:\n- Lead SQL, Python, and dbt analytics engineering.",
    }),
    client
  );
  assert.equal(secondRes.status, 200);
  const secondBody = await secondRes.json();
  assert.equal(secondBody.success, true);
  assert.equal(secondBody.job.id, firstBody.job.id);
  assert.equal(secondBody.job.title, "Lead Data Analyst");
  assert.equal(secondBody.job.submittedByUserId, user.id);
  assert.equal(secondBody.job.isExternal, true);
  assert.equal(store.tables.job_postings.length, 2);

  // 3. Verify the saved External Job appears ONLY in the External tab (NOT Recommended / general catalog feed)
  const dashboard = await loadDashboardData(client);
  const allCombined = [...dashboard.jobs, ...dashboard.savedJobs];
  const visibleFeed = filterAndScoreDashboardJobs(allCombined, {
    candidate: dashboard.candidate,
  });
  const recommendedTab = filterJobsByFeedTab(visibleFeed, "recommended");
  const externalTab = filterJobsByFeedTab(visibleFeed, "external");

  assert.ok(
    externalTab.some((j) => j.id === firstBody.job.id && j.title === "Lead Data Analyst"),
    "Saved External Job must appear in the External tab"
  );
  assert.ok(
    !recommendedTab.some((j) => j.id === firstBody.job.id),
    "Saved External Job must NOT appear in the Recommended job feed"
  );

  const feedQuery = await queryPublicJobs({}, client);
  assert.ok(
    !feedQuery.jobs.some((j) => j.id === firstBody.job.id),
    "Saved External Job must NOT appear in the default Recommended queryPublicJobs catalog"
  );
  const externalQuery = await queryPublicJobs({ tab: "external" }, client);
  assert.ok(
    externalQuery.jobs.some((j) => j.id === firstBody.job.id),
    "Saved External Job must be returned by queryPublicJobs({ tab: 'external' }) for its owner"
  );
});

function withMissingJobPostingColumns(
  baseClient: InMemorySupabaseClient,
  missingColumns: readonly string[],
  errorCode: "PGRST204" | "42703"
): InMemorySupabaseClient {
  const makeMissingErr = (col: string) =>
    errorCode === "PGRST204"
      ? {
          code: "PGRST204",
          message: `Could not find the '${col}' column of 'job_postings' in the schema cache`,
        }
      : {
          code: "42703",
          message: `column "${col}" of relation "job_postings" does not exist`,
        };

  return new Proxy(baseClient, {
    get(target, prop, receiver) {
      if (prop === "from") {
        return (table: Parameters<InMemorySupabaseClient["from"]>[0]) => {
          const qb = target.from(table) as unknown as Record<string, unknown>;
          if (table !== "job_postings") return qb;
          return new Proxy(qb, {
            get(qbTarget, qbProp, qbReceiver) {
              if (qbProp === "insert" || qbProp === "update") {
                return (payload: Record<string, unknown>) => {
                  const offending = missingColumns.find((col) =>
                    Object.prototype.hasOwnProperty.call(payload, col)
                  );
                  if (offending) {
                    const err = makeMissingErr(offending);
                    const failChain = {
                      eq: () => failChain,
                      select: () => failChain,
                      single: () => Promise.resolve({ data: null, error: err }),
                    };
                    return failChain;
                  }
                  const fn = qbTarget[qbProp] as (p: Record<string, unknown>) => unknown;
                  return fn.call(qbTarget, payload);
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

function withInjectedJobPostingsError(
  baseClient: InMemorySupabaseClient,
  options: {
    onSelectError?: { code?: string; message: string };
    onWriteError?: { code?: string; message: string };
    onUsersUpsertError?: { code?: string; message: string };
  }
): InMemorySupabaseClient {
  return new Proxy(baseClient, {
    get(target, prop, receiver) {
      if (prop === "from") {
        return (table: Parameters<InMemorySupabaseClient["from"]>[0]) => {
          const qb = target.from(table) as unknown as Record<string, unknown>;
          if (table === "users" && options.onUsersUpsertError) {
            return {
              ...qb,
              upsert: () => Promise.resolve({ error: options.onUsersUpsertError }),
            };
          }
          if (table !== "job_postings") return qb;
          return new Proxy(qb, {
            get(qbTarget, qbProp, qbReceiver) {
              if (qbProp === "select" && options.onSelectError) {
                return () => {
                  const failChain = {
                    eq: () => failChain,
                    maybeSingle: () =>
                      Promise.resolve({ data: null, error: options.onSelectError }),
                  };
                  return failChain;
                };
              }
              if ((qbProp === "insert" || qbProp === "update") && options.onWriteError) {
                return () => {
                  const failChain = {
                    eq: () => failChain,
                    select: () => failChain,
                    single: () =>
                      Promise.resolve({ data: null, error: options.onWriteError }),
                  };
                  return failChain;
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

test("Slice 2: External Job writes gracefully retry without missing optional columns (apply_method, recruiter_email) on insert, update, and first-time user bootstrap", async () => {
  const originalWarn = console.warn;
  const warnings: unknown[][] = [];
  console.warn = (...args: unknown[]) => warnings.push(args);

  try {
    for (const errorCode of ["PGRST204", "42703"] as const) {
      const store = createInMemorySupabaseStore();
      // First-time user without public.users row -> exercises BOTH 23503 user bootstrap AND schema-drift retry
      const user = seedAuthUser(store, {
        email: `drift-${errorCode.toLowerCase()}@flowfru.mx`,
        createPublicUser: false,
      });
      const olderSchemaClient = withMissingJobPostingColumns(
        store.asUser(user.id),
        ["apply_method", "recruiter_email"],
        errorCode
      );

      const url = `https://careers.acme-${errorCode.toLowerCase()}.example/jobs/data-eng`;
      const insertRes = await handlePostManualJobEntry(
        externalJobRequest({
          title: "Data Engineer",
          company: "Acme Drift",
          url,
          location: "Monterrey, Mexico",
          description: "Build Python, SQL, and Airflow pipelines.",
        }),
        olderSchemaClient
      );
      assert.equal(insertRes.status, 201, `insert should succeed on ${errorCode}`);
      const insertBody = await insertRes.json();
      assert.equal(insertBody.success, true);
      assert.equal(insertBody.job.title, "Data Engineer");
      assert.equal(store.tables.users.length, 1);

      // Update path must also gracefully omit missing optional columns
      const updateRes = await handlePostManualJobEntry(
        externalJobRequest({
          title: "Senior Data Engineer",
          company: "Acme Drift",
          url,
          location: "Monterrey, Mexico",
          description: "Lead Python, SQL, and dbt data pipelines.",
        }),
        olderSchemaClient
      );
      assert.equal(updateRes.status, 200, `update should succeed on ${errorCode}`);
      const updateBody = await updateRes.json();
      assert.equal(updateBody.job.title, "Senior Data Engineer");
    }

    assert.ok(warnings.length >= 2, "schema-drift fallback should emit server-side warnings");
  } finally {
    console.warn = originalWarn;
  }
});

test("Slice 2: External Job handler logs database errors server-side and returns distinct, user-friendly error messages instead of generic save errors", async () => {
  const originalError = console.error;
  const loggedErrors: unknown[][] = [];
  console.error = (...args: unknown[]) => loggedErrors.push(args);

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "errors@flowfru.mx",
      createPublicUser: true,
    });
    const baseClient = store.asUser(user.id);
    const samplePayload = {
      title: "Analytics Engineer",
      company: "Kavak",
      url: "https://careers.kavak.example/jobs/42",
      location: "Mexico City, Mexico",
      description: "Build dbt and Snowflake models.",
    };

    // 1. Lookup DB error -> 500 + distinct message + server-side log
    const lookupErrRes = await handlePostManualJobEntry(
      externalJobRequest(samplePayload),
      withInjectedJobPostingsError(baseClient, {
        onSelectError: { code: "08006", message: "connection timeout to database" },
      })
    );
    assert.equal(lookupErrRes.status, 500);
    const lookupErrBody = await lookupErrRes.json();
    assert.equal(lookupErrBody.status, "persistence_failed");
    assert.notEqual(lookupErrBody.error, "Could not save job posting");
    assert.ok(!String(lookupErrBody.error).includes("08006"));

    // 2. Account bootstrap DB error -> 500 + distinct account_sync_failed message
    const firstTimeUser = seedAuthUser(store, {
      email: "broken-bootstrap@flowfru.mx",
      createPublicUser: false,
    });
    const bootstrapErrRes = await handlePostManualJobEntry(
      externalJobRequest(samplePayload),
      withInjectedJobPostingsError(store.asUser(firstTimeUser.id), {
        onUsersUpsertError: { code: "42501", message: "permission denied for table users" },
      })
    );
    assert.equal(bootstrapErrRes.status, 500);
    const bootstrapErrBody = await bootstrapErrRes.json();
    assert.equal(bootstrapErrBody.status, "account_sync_failed");
    assert.notEqual(bootstrapErrBody.error, "Could not save job posting");
    assert.notEqual(bootstrapErrBody.error, lookupErrBody.error);

    // 3. RLS permission denied on write -> 403 + distinct permission_denied message
    const rlsErrRes = await handlePostManualJobEntry(
      externalJobRequest(samplePayload),
      withInjectedJobPostingsError(baseClient, {
        onWriteError: { code: "42501", message: "new row violates row-level security policy" },
      })
    );
    assert.equal(rlsErrRes.status, 403);
    const rlsErrBody = await rlsErrRes.json();
    assert.equal(rlsErrBody.status, "permission_denied");
    assert.notEqual(rlsErrBody.error, "Could not save job posting");

    // 4. Constraint / validation failure on write -> 400 + distinct validation_failed message
    const checkErrRes = await handlePostManualJobEntry(
      externalJobRequest(samplePayload),
      withInjectedJobPostingsError(baseClient, {
        onWriteError: { code: "23514", message: "violates check constraint" },
      })
    );
    assert.equal(checkErrRes.status, 400);
    const checkErrBody = await checkErrRes.json();
    assert.equal(checkErrBody.status, "validation_failed");
    assert.notEqual(checkErrBody.error, "Could not save job posting");

    // 5. Generic write DB failure -> 500 + distinct message (not 409 "Could not save job posting")
    const genericWriteRes = await handlePostManualJobEntry(
      externalJobRequest(samplePayload),
      withInjectedJobPostingsError(baseClient, {
        onWriteError: { code: "XX000", message: "internal database error" },
      })
    );
    assert.equal(genericWriteRes.status, 500);
    const genericWriteBody = await genericWriteRes.json();
    assert.equal(genericWriteBody.status, "persistence_failed");
    assert.notEqual(genericWriteBody.error, "Could not save job posting");

    // 5b. Unrecoverable 23505 duplicate conflict -> 409 + distinct duplicate_conflict message
    const dupErrRes = await handlePostManualJobEntry(
      externalJobRequest(samplePayload),
      withInjectedJobPostingsError(baseClient, {
        onWriteError: { code: "23505", message: "duplicate key value violates unique constraint" },
      })
    );
    assert.equal(dupErrRes.status, 409);
    const dupErrBody = await dupErrRes.json();
    assert.equal(dupErrBody.status, "duplicate_conflict");
    assert.notEqual(dupErrBody.error, "Could not save job posting");

    // 6. Invalid URL -> 400 with invalid_url status and clear message
    const invalidUrlRes = await handlePostManualJobEntry(
      externalJobRequest({ url: "not-a-valid-url" }),
      baseClient
    );
    assert.equal(invalidUrlRes.status, 400);
    const invalidUrlBody = await invalidUrlRes.json();
    assert.equal(invalidUrlBody.status, "invalid_url");
    assert.match(String(invalidUrlBody.error), /URL/i);

    // 7. SSRF blocked URL -> 400 with ssrf_blocked status
    const ssrfRes = await handlePostManualJobEntry(
      externalJobRequest({ url: "https://169.254.169.254/latest/meta-data" }),
      baseClient,
      {
        dnsLookup: async () => [{ address: "169.254.169.254", family: 4 }],
        fetchImpl: (async () => {
          throw new Error("should never fetch SSRF URL");
        }) as typeof fetch,
      }
    );
    assert.equal(ssrfRes.status, 400);
    const ssrfBody = await ssrfRes.json();
    assert.equal(ssrfBody.status, "ssrf_blocked");
    assert.match(String(ssrfBody.error), /private|metadata|local/i);

    assert.ok(
      loggedErrors.length >= 5,
      `expected server-side console.error calls for all DB failures, got ${loggedErrors.length}`
    );
  } finally {
    console.error = originalError;
  }
});

const publicDns: DnsResolver = async () => [{ address: "93.184.216.34", family: 4 }];

test("Slice 3: generic HTML readability fallback extracts <main>, <article>, and heading-structured career pages while stripping chrome and rejecting thin pages", async () => {
  const mainPageHtml = `<!doctype html>
    <html lang="en">
      <head>
        <title>Senior Data Engineer | Clara Careers</title>
        <meta property="og:site_name" content="Clara" />
      </head>
      <body>
        <header>
          <nav><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/login">Sign In</a></nav>
        </header>
        <main>
          <header>
            <h1>Senior Data Engineer</h1>
            <p class="job-location">Location: Mexico City, Mexico (Hybrid)</p>
            <time datetime="2026-04-09">April 9, 2026</time>
          </header>
          <section>
            <h2>About the Role</h2>
            <p>Join Clara's core analytics platform team to scale real-time corporate spend telemetry across Latin America.</p>
            <h2>Responsibilities</h2>
            <ul>
              <li>Design and operate scalable ETL pipelines using Python, SQL, and Airflow.</li>
              <li>Model financial datasets in dbt and Snowflake for product and risk analytics.</li>
              <li>Collaborate with engineering squads to guarantee data freshness and SLA reliability.</li>
            </ul>
            <h2>Requirements</h2>
            <ul>
              <li>4+ years of hands-on experience in Data Engineering with SQL and Python.</li>
              <li>Production experience with Snowflake, dbt, and AWS cloud infrastructure.</li>
            </ul>
          </section>
          <button>Apply Now</button>
        </main>
        <aside>Cookie preferences and newsletter signup</aside>
        <footer>Copyright 2026 Clara Technologies. Privacy Policy.</footer>
        <script>window.__INTERNAL_TRACKER__ = "ignore-me";</script>
      </body>
    </html>`;

  const articleWithShortMetaHtml = `<!doctype html>
    <html lang="en">
      <head>
        <title>Backend Engineer - Stori</title>
        <meta name="description" content="Apply for Backend Engineer at Stori." />
      </head>
      <body>
        <nav><a href="/careers">All Openings</a></nav>
        <article class="role-posting">
          <h1>Backend Engineer</h1>
          <div class="meta"><span>Guadalajara, Jalisco, Mexico</span></div>
          <h2>What You'll Do</h2>
          <ul>
            <li>Build high-throughput TypeScript and Node.js microservices on AWS.</li>
            <li>Design resilient PostgreSQL schemas and event-driven Kafka workflows.</li>
          </ul>
          <h2>Qualifications</h2>
          <ul>
            <li>3+ years building backend APIs with TypeScript, PostgreSQL, and Docker.</li>
            <li>Strong automated testing and observability habits.</li>
          </ul>
        </article>
        <footer>Stori Footer Links</footer>
      </body>
    </html>`;

  const spanishHeadingDivHtml = `<!doctype html>
    <html lang="es">
      <head>
        <title>Analista de Datos | Carreras</title>
      </head>
      <body>
        <header><nav>Inicio | Nosotros | Vacantes</nav></header>
        <div class="job-description">
          <h1>Analista de Datos</h1>
          <p>Ubicación: Ciudad de México, México</p>
          <h2>Responsabilidades</h2>
          <ul>
            <li>Crear tableros ejecutivos en Power BI y SQL para áreas comerciales.</li>
            <li>Automatizar reportes semanales en Python y Excel avanzado.</li>
          </ul>
          <h2>Requisitos</h2>
          <ul>
            <li>2+ años de experiencia en análisis de datos con SQL, Python y Power BI.</li>
            <li>Licenciatura en Ingeniería, Matemáticas o Economía.</li>
          </ul>
        </div>
        <footer>Aviso de privacidad y términos</footer>
      </body>
    </html>`;

  const emptySpaShellHtml = `<!doctype html>
    <html>
      <head><title>Careers</title></head>
      <body><div id="root"></div><script src="/bundle.js"></script></body>
    </html>`;

  const closedStubHtml = `<!doctype html>
    <html>
      <head><title>Position Closed | ExampleCo</title></head>
      <body><main><h1>Position Closed</h1><p>This opening is no longer accepting applications.</p></main></body>
    </html>`;

  const plainBodyJobHtml = `<!doctype html>
    <html lang="en">
      <head><title>Platform Engineer at Nubank</title></head>
      <body>
        <header><nav>Products | About | Blog</nav></header>
        <div class="wrapper">
          <h1>Platform Engineer</h1>
          <p>Location: Remote - LatAm</p>
          <h2>Responsibilities</h2>
          <ul>
            <li>Operate Kubernetes clusters and Terraform infrastructure on AWS.</li>
            <li>Improve deployment velocity and observability across engineering teams.</li>
          </ul>
          <h2>Requirements</h2>
          <ul>
            <li>4+ years with Kubernetes, Docker, Terraform, and AWS or GCP.</li>
            <li>Strong Linux and CI/CD automation skills.</li>
          </ul>
        </div>
        <footer>Nubank Legal</footer>
      </body>
    </html>`;

  const marketingHomepageHtml = `<!doctype html>
    <html>
      <head><title>Welcome | Widget Corp</title></head>
      <body>
        <header><nav>Home | Pricing</nav></header>
        <div class="hero">
          <h1>Welcome</h1>
          <p>Widget Corp builds delightful everyday widgets for modern households and small businesses around the globe with sustainable materials and reliable shipping.</p>
        </div>
      </body>
    </html>`;

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("clara.com")) {
      return new Response(mainPageHtml, { status: 200, headers: { "content-type": "text/html" } });
    }
    if (url.includes("storicard.com")) {
      return new Response(articleWithShortMetaHtml, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.includes("banco-azteca.com.mx")) {
      return new Response(spanishHeadingDivHtml, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.includes("nubank.com.br")) {
      return new Response(plainBodyJobHtml, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.includes("widgetcorp.example")) {
      return new Response(marketingHomepageHtml, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (url.includes("spa-empty.example")) {
      return new Response(emptySpaShellHtml, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    return new Response(closedStubHtml, { status: 200, headers: { "content-type": "text/html" } });
  }) as typeof fetch;

  // 1. Semantic <main> extraction without JSON-LD or og:description
  const mainRes = await extractJobFromUrl("https://careers.clara.com/roles/senior-data-engineer", {
    dnsLookup: publicDns,
    fetchImpl,
  });
  assert.equal(mainRes.status, "extracted");
  assert.equal(mainRes.job.sourceKind, "readability");
  assert.equal(mainRes.job.title, "Senior Data Engineer");
  assert.equal(mainRes.job.company, "Clara");
  assert.equal(mainRes.job.location, "Mexico City, Mexico (Hybrid)");
  assert.equal(mainRes.job.postedAt, "2026-04-09T00:00:00.000Z");
  assert.ok(mainRes.job.description.includes("Python, SQL, and Airflow"));
  assert.ok(mainRes.job.description.includes("Snowflake, dbt, and AWS"));
  assert.ok(!mainRes.job.description.includes("Cookie preferences"));
  assert.ok(!mainRes.job.description.includes("Privacy Policy"));
  assert.ok(!mainRes.job.description.includes("ignore-me"));

  // 2. Semantic <article> preferred over short teaser <meta name="description">
  const articleRes = await extractJobFromUrl("https://careers.storicard.com/openings/backend-eng", {
    dnsLookup: publicDns,
    fetchImpl,
  });
  assert.equal(articleRes.status, "extracted");
  assert.equal(articleRes.job.sourceKind, "readability");
  assert.equal(articleRes.job.title, "Backend Engineer");
  assert.equal(articleRes.job.company, "Stori");
  assert.ok(articleRes.job.location.includes("Guadalajara"));
  assert.ok(articleRes.job.description.includes("TypeScript and Node.js microservices on AWS"));
  assert.ok(articleRes.job.description.includes("PostgreSQL"));
  assert.ok(!articleRes.job.description.includes("Stori Footer Links"));

  // 3. Heading-structured Spanish job-description container with hostname company fallback
  const esRes = await extractJobFromUrl(
    "https://careers.banco-azteca.com.mx/vacantes/analista-datos",
    {
      dnsLookup: publicDns,
      fetchImpl,
    }
  );
  assert.equal(esRes.status, "extracted");
  assert.equal(esRes.job.sourceKind, "readability");
  assert.equal(esRes.job.title, "Analista de Datos");
  assert.equal(esRes.job.company, "Banco Azteca");
  assert.ok(esRes.job.location.includes("Ciudad de México"));
  assert.ok(esRes.job.description.includes("Power BI y SQL"));
  assert.ok(!esRes.job.description.includes("Aviso de privacidad"));

  // 3b. Plain <body> fallback without <main>/<article> or job-description class
  const plainBodyRes = await extractJobFromUrl("https://careers.nubank.com.br/openings/platform-eng", {
    dnsLookup: publicDns,
    fetchImpl,
  });
  assert.equal(plainBodyRes.status, "extracted");
  assert.equal(plainBodyRes.job.sourceKind, "readability");
  assert.equal(plainBodyRes.job.title, "Platform Engineer");
  assert.equal(plainBodyRes.job.company, "Nubank");
  assert.equal(plainBodyRes.job.location, "Remote - LatAm");
  assert.ok(plainBodyRes.job.description.includes("Kubernetes clusters and Terraform"));
  assert.ok(!plainBodyRes.job.description.includes("Nubank Legal"));

  // 4. Empty SPA shell, closed stub, and non-job marketing homepage rejected cleanly as no_job_data
  const marketingRes = await extractJobFromUrl("https://widgetcorp.example/", {
    dnsLookup: publicDns,
    fetchImpl,
  });
  assert.equal(marketingRes.status, "no_job_data");

  const emptyRes = await extractJobFromUrl("https://careers.spa-empty.example/jobs/1", {
    dnsLookup: publicDns,
    fetchImpl,
  });
  assert.equal(emptyRes.status, "no_job_data");

  const closedRes = await extractJobFromUrl("https://careers.closed.example/jobs/2", {
    dnsLookup: publicDns,
    fetchImpl,
  });
  assert.equal(closedRes.status, "no_job_data");

  // 5. SSRF enforcement blocks redirect to private IP before readability runs
  const redirectFetch = (async () =>
    new Response(null, {
      status: 302,
      headers: { location: "https://127.0.0.1/internal-career" },
    })) as typeof fetch;
  const ssrfRedirect = await extractJobFromUrl("https://careers.redirect.example/job/9", {
    dnsLookup: publicDns,
    fetchImpl: redirectFetch,
  });
  assert.equal(ssrfRedirect.status, "ssrf_blocked");
});

test("Slice 4: end-to-end URL-only External Job capture on generic non-ATS HTML page persists skills, structured description, and appears in External tab and general feed", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "e2e@flowfru.mx",
    createPublicUser: true,
  });
  const client = store.asUser(user.id);

  const genericEmployerHtml = `<!doctype html>
    <html>
      <head>
        <title>Analytics Engineer - Konfio</title>
        <meta property="og:site_name" content="Konfio" />
      </head>
      <body>
        <nav>Home | Products | Careers</nav>
        <main>
          <h1>Analytics Engineer</h1>
          <p class="location">Location: Mexico City, Mexico (Hybrid)</p>
          <h2>Responsibilities</h2>
          <ul>
            <li>Build and maintain modular dbt transformation layers on BigQuery.</li>
            <li>Partner with data analysts to deliver trusted SQL and Looker metrics.</li>
            <li>Automate pipeline orchestration with Python and Airflow.</li>
          </ul>
          <h2>Requirements</h2>
          <ul>
            <li>3+ years of experience with SQL, Python, dbt, and BigQuery.</li>
            <li>Experience writing automated data quality tests and CI/CD workflows.</li>
          </ul>
        </main>
        <footer>Konfio Mexico</footer>
      </body>
    </html>`;

  const res = await handlePostManualJobEntry(
    externalJobRequest({ url: "https://careers.konfio.mx/openings/analytics-engineer-2026" }),
    client,
    {
      dnsLookup: publicDns,
      fetchImpl: (async () =>
        new Response(genericEmployerHtml, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        })) as typeof fetch,
    }
  );

  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.job.title, "Analytics Engineer");
  assert.equal(body.job.company, "Konfio");
  assert.equal(body.job.location, "Mexico City, Mexico (Hybrid)");
  assert.equal(body.job.isExternal, true);
  assert.equal(body.job.submittedByUserId, user.id);
  assert.ok(body.job.requiredSkills.includes("SQL"));
  assert.ok(body.job.requiredSkills.includes("Python"));
  assert.ok(body.job.requiredSkills.includes("dbt"));
  assert.ok(body.job.requiredSkills.includes("BigQuery"));

  // Structured description parses cleanly into Responsibilities & Requirements sections
  const structured = extractStructuredJobSections(body.job.descriptionHtml || body.job.description);
  assert.ok(
    structured.sections.some((s) => s.key === "responsibilities" && s.bullets.length >= 2),
    "extracted readability description must parse into structured Responsibilities bullets"
  );
  assert.ok(
    structured.sections.some((s) => s.key === "requirements" && s.bullets.length >= 2),
    "extracted readability description must parse into structured Requirements bullets"
  );

  // Visible in the candidate's External tab and excluded from Recommended
  const dashboard = await loadDashboardData(client);
  const combined = [...dashboard.jobs, ...dashboard.savedJobs];
  const visible = filterAndScoreDashboardJobs(combined, {
    candidate: dashboard.candidate,
  });
  const externalTab = filterJobsByFeedTab(visible, "external");
  const generalFeed = filterJobsByFeedTab(visible, "recommended");

  assert.ok(externalTab.some((j) => j.id === body.job.id));
  assert.ok(!generalFeed.some((j) => j.id === body.job.id));
});
