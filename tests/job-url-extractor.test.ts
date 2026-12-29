import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import {
  extractJobFromUrl,
  type DnsResolver,
} from "../src/lib/job-url-extractor";
import { handlePostParseJobUrl } from "../src/lib/parse-job-url-handler";
import { handlePostManualJobEntry } from "../src/lib/manual-job-entry-handler";
import { upsertJobPostingInFeed } from "../src/lib/dashboard-jobs";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

const publicDns: DnsResolver = async () => [{ address: "93.184.216.34", family: 4 }];

function createNeverCalledFetch(): { fetchImpl: typeof fetch; getCalls: () => string[] } {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    throw new Error(`Unexpected outbound fetch: ${String(input)}`);
  }) as typeof fetch;
  return { fetchImpl, getCalls: () => calls };
}

test("Slice 1: rejects non-HTTPS schemes, embedded credentials, and non-443 ports without fetching", async () => {
  const { fetchImpl, getCalls } = createNeverCalledFetch();

  for (const badUrl of [
    "http://careers.example.com/jobs/123",
    "file:///etc/passwd",
    "ftp://files.example.com/job.html",
    "javascript:alert(1)",
    "data:text/html,<h1>Job</h1>",
    "https://user:pass@careers.example.com/jobs/123",
    "https://careers.example.com:8080/jobs/123",
    "not-a-valid-url",
    "",
  ]) {
    const res = await extractJobFromUrl(badUrl, {
      dnsLookup: publicDns,
      fetchImpl,
    });
    assert.equal(res.status, "invalid_url", `expected invalid_url for ${badUrl}`);
  }

  assert.equal(getCalls().length, 0);
});

test("Slice 1: blocks loopback, private IPv4/IPv6, link-local, and cloud metadata IPs via raw literals and DNS resolution", async () => {
  const { fetchImpl, getCalls } = createNeverCalledFetch();

  // Direct IP literals and local hostnames
  for (const literalUrl of [
    "https://127.0.0.1/job",
    "https://10.0.0.5/job",
    "https://172.16.12.1/job",
    "https://192.168.1.10/job",
    "https://169.254.169.254/latest/meta-data/",
    "https://100.64.0.1/job",
    "https://0.0.0.0/job",
    "https://[::1]/job",
    "https://[fc00::1]/job",
    "https://[fe80::1]/job",
    "https://[::ffff:169.254.169.254]/job",
    "https://[::ffff:0:127.0.0.1]/job",
    "https://[::127.0.0.1]/job",
    "https://[::169.254.169.254]/job",
    "https://localhost/job",
    "https://metadata.google.internal/computeMetadata/v1/",
  ]) {
    const res = await extractJobFromUrl(literalUrl, {
      dnsLookup: publicDns,
      fetchImpl,
    });
    assert.equal(res.status, "ssrf_blocked", `expected ssrf_blocked for ${literalUrl}`);
  }

  // DNS resolution returning private / metadata / dual-stack mixed private IPs
  for (const resolvedIps of [
    [{ address: "127.0.0.1", family: 4 }],
    [{ address: "10.20.30.40", family: 4 }],
    [{ address: "172.31.255.254", family: 4 }],
    [{ address: "192.168.0.1", family: 4 }],
    [{ address: "169.254.169.254", family: 4 }],
    [{ address: "::1", family: 6 }],
    [{ address: "fd12:3456:789a::1", family: 6 }],
    [{ address: "fe80::1234", family: 6 }],
    [{ address: "::ffff:127.0.0.1", family: 6 }],
    [{ address: "::ffff:a9fe:a9fe", family: 6 }],
    [{ address: "::ffff:0:127.0.0.1", family: 6 }],
    [{ address: "::127.0.0.1", family: 6 }],
    [{ address: "::169.254.169.254", family: 6 }],
    // Mixed public + private DNS records must fail closed
    [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.8", family: 4 },
    ],
  ]) {
    const res = await extractJobFromUrl("https://evil.careers-test.example/job/1", {
      dnsLookup: async () => resolvedIps,
      fetchImpl,
    });
    assert.equal(
      res.status,
      "ssrf_blocked",
      `expected ssrf_blocked for resolved IPs ${JSON.stringify(resolvedIps)}`
    );
  }

  assert.equal(getCalls().length, 0);
});

test("Slice 1: validates every redirect hop against HTTPS and SSRF IP rules before fetching", async () => {
  const fetchedUrls: string[] = [];
  const dnsLookup: DnsResolver = async (hostname) => {
    if (hostname === "internal.attacker.test") {
      return [{ address: "169.254.169.254", family: 4 }];
    }
    return [{ address: "93.184.216.34", family: 4 }];
  };

  // Redirect to internal metadata IP via hostname
  const fetchRedirectPrivate = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(init?.redirect, "manual", "fetch must always disable automatic redirects");
    fetchedUrls.push(String(input));
    return new Response(null, {
      status: 302,
      headers: { location: "https://internal.attacker.test/latest/meta-data" },
    });
  }) as typeof fetch;

  const blockedRedirect = await extractJobFromUrl("https://public.careers.example/apply/1", {
    dnsLookup,
    fetchImpl: fetchRedirectPrivate,
  });
  assert.equal(blockedRedirect.status, "ssrf_blocked");
  assert.deepEqual(fetchedUrls, ["https://public.careers.example/apply/1"]);

  // Redirect downgrade to HTTP
  const fetchRedirectHttp = (async () =>
    new Response(null, {
      status: 301,
      headers: { location: "http://public.careers.example/jobs/1" },
    })) as typeof fetch;

  const downgraded = await extractJobFromUrl("https://public.careers.example/apply/2", {
    dnsLookup: publicDns,
    fetchImpl: fetchRedirectHttp,
  });
  assert.equal(downgraded.status, "invalid_url");
});

test("Slice 1: enforces timeout and 1 MB response body size cap", async () => {
  // Timeout test using a short injected timeoutMs
  const slowFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      });
    });
  }) as typeof fetch;

  const timedOut = await extractJobFromUrl("https://slow.careers.example/jobs/1", {
    dnsLookup: publicDns,
    fetchImpl: slowFetch,
    timeoutMs: 25,
  });
  assert.equal(timedOut.status, "timeout");

  // 1 MB cap via streaming body exceeding limit even without content-length
  const oversizedChunk = new Uint8Array(600 * 1024).fill(65); // 600 KB x 2 = 1.2 MB
  const bigStreamFetch = (async () => {
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 2) {
          controller.close();
          return;
        }
        sent += 1;
        controller.enqueue(oversizedChunk);
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }) as typeof fetch;

  const tooLarge = await extractJobFromUrl("https://huge.careers.example/jobs/1", {
    dnsLookup: publicDns,
    fetchImpl: bigStreamFetch,
    maxBytes: 1024 * 1024,
  });
  assert.equal(tooLarge.status, "too_large");

  // Content-Length header over 1 MB short-circuits immediately
  const headerCapFetch = (async () =>
    new Response("small", {
      status: 200,
      headers: { "content-length": String(2 * 1024 * 1024) },
    })) as typeof fetch;

  const tooLargeHeader = await extractJobFromUrl("https://huge.careers.example/jobs/2", {
    dnsLookup: publicDns,
    fetchImpl: headerCapFetch,
    maxBytes: 1024 * 1024,
  });
  assert.equal(tooLargeHeader.status, "too_large");
});

test("Slice 2: extracts Greenhouse, Lever, Ashby, Workable, SmartRecruiters, and Workday via official public JSON APIs", async () => {
  const requestedUrls: string[] = [];
  const fixedNow = new Date("2026-04-15T12:00:00.000Z");

  const atsFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requestedUrls.push(url);

    // Greenhouse single-job API
    if (url === "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/5544332") {
      return Response.json({
        id: 5544332,
        title: "Senior Data Analyst",
        company_name: "Stripe",
        location: { name: "Mexico City, Mexico" },
        first_published: "2026-04-10T15:30:00-04:00",
        absolute_url: "https://boards.greenhouse.io/stripe/jobs/5544332",
        content: "&lt;p&gt;Build SQL and Python analytics pipelines.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Own KPI dashboards&lt;/li&gt;&lt;/ul&gt;",
      });
    }

    // Lever single-posting API
    if (url === "https://api.lever.co/v0/postings/clip/abc-123-def") {
      return Response.json({
        id: "abc-123-def",
        text: "Analytics Engineer",
        hostedUrl: "https://jobs.lever.co/clip/abc-123-def",
        createdAt: Date.parse("2026-04-12T00:00:00.000Z"),
        categories: { location: "CDMX, Mexico", team: "Data" },
        description: "<p>Model financial datasets in dbt and Snowflake.</p>",
        lists: [{ text: "Requirements", content: "<li>3+ years SQL</li><li>Python &amp; dbt</li>" }],
      });
    }

    // Ashby public job-board API
    if (url === "https://api.ashbyhq.com/posting-api/job-board/kavak?includeCompensation=false") {
      return Response.json({
        organizationName: "Kavak",
        jobs: [
          {
            id: "ashby-job-99",
            title: "BI Analyst",
            location: "Mexico City (Hybrid)",
            publishedAt: "2026-04-11T09:00:00.000Z",
            jobUrl: "https://jobs.ashbyhq.com/kavak/ashby-job-99",
            descriptionHtml: "<p>Deliver executive BI dashboards in Looker and SQL.</p>",
          },
        ],
      });
    }

    // Workable lightweight single-job v2 API
    if (url === "https://apply.workable.com/api/v2/accounts/bitso/jobs/AB12CD34") {
      return Response.json({
        title: "Data Scientist",
        published: "2026-04-08",
        company: { name: "Bitso" },
        location: { city: "Mexico City", country: "Mexico" },
        url: "https://apply.workable.com/bitso/j/AB12CD34/",
        description: "<p>Build risk models in Python and SQL.</p>",
      });
    }

    // Workable public widget API (fallback)
    if (url === "https://apply.workable.com/api/v1/widget/accounts/bitso?details=true") {
      return Response.json({
        name: "Bitso",
        jobs: [
          {
            title: "Data Scientist",
            shortcode: "AB12CD34",
            published_on: "2026-04-08",
            city: "Mexico City",
            country: "Mexico",
            url: "https://apply.workable.com/bitso/j/AB12CD34/",
            description: "<p>Build risk models in Python and SQL.</p>",
          },
        ],
      });
    }

    // SmartRecruiters public posting detail API
    if (url === "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/743999123456") {
      return Response.json({
        id: "743999123456",
        name: "Data Engineer",
        company: { identifier: "BoschGroup", name: "Bosch" },
        releasedDate: "2026-04-09T10:00:00.000Z",
        postingUrl: "https://jobs.smartrecruiters.com/BoschGroup/743999123456-data-engineer",
        location: { fullLocation: "Guadalajara, Jalisco, Mexico" },
        jobAd: {
          sections: {
            jobDescription: { title: "Job Description", text: "<p>Design Spark ETL workflows.</p>" },
            qualifications: { title: "Qualifications", text: "<ul><li>Python and Azure</li></ul>" },
          },
        },
      });
    }

    // Workday public CXS detail API
    if (
      url ===
      "https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/job/Mexico-City/Data-Analyst_R9988"
    ) {
      return Response.json({
        jobPostingInfo: {
          title: "Data Analyst",
          location: "Mexico City, MX",
          postedOn: "Posted 3 Days Ago",
          externalUrl: "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Mexico-City/Data-Analyst_R9988",
          jobDescription: "<p>Analyze supply-chain telemetry using SQL and Power BI.</p>",
        },
      });
    }

    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  // 1. Greenhouse
  const gh = await extractJobFromUrl("https://job-boards.greenhouse.io/stripe/jobs/5544332?gh_src=abc", {
    dnsLookup: publicDns,
    fetchImpl: atsFetch,
    now: fixedNow,
  });
  assert.equal(gh.status, "extracted");
  assert.equal(gh.job.sourceKind, "greenhouse");
  assert.equal(gh.job.title, "Senior Data Analyst");
  assert.equal(gh.job.company, "Stripe");
  assert.equal(gh.job.location, "Mexico City, Mexico");
  assert.equal(gh.job.postedAt, "2026-04-10T19:30:00.000Z");
  assert.ok(gh.job.description.includes("Build SQL and Python analytics pipelines."));
  assert.ok(!gh.job.description.includes("<p>"));

  // 2. Lever
  const lever = await extractJobFromUrl("https://jobs.lever.co/clip/abc-123-def/apply", {
    dnsLookup: publicDns,
    fetchImpl: atsFetch,
    now: fixedNow,
  });
  assert.equal(lever.status, "extracted");
  assert.equal(lever.job.sourceKind, "lever");
  assert.equal(lever.job.title, "Analytics Engineer");
  assert.equal(lever.job.company, "Clip");
  assert.equal(lever.job.location, "CDMX, Mexico");
  assert.equal(lever.job.postedAt, "2026-04-12T00:00:00.000Z");
  assert.ok(lever.job.description.includes("Python & dbt"));

  // 3. Ashby
  const ashby = await extractJobFromUrl("https://jobs.ashbyhq.com/kavak/ashby-job-99/application", {
    dnsLookup: publicDns,
    fetchImpl: atsFetch,
    now: fixedNow,
  });
  assert.equal(ashby.status, "extracted");
  assert.equal(ashby.job.sourceKind, "ashby");
  assert.equal(ashby.job.title, "BI Analyst");
  assert.equal(ashby.job.company, "Kavak");
  assert.equal(ashby.job.location, "Mexico City (Hybrid)");
  assert.equal(ashby.job.postedAt, "2026-04-11T09:00:00.000Z");
  assert.ok(ashby.job.description.includes("Looker and SQL"));

  // 4. Workable
  const workable = await extractJobFromUrl("https://apply.workable.com/bitso/j/AB12CD34/", {
    dnsLookup: publicDns,
    fetchImpl: atsFetch,
    now: fixedNow,
  });
  assert.equal(workable.status, "extracted");
  assert.equal(workable.job.sourceKind, "workable");
  assert.equal(workable.job.title, "Data Scientist");
  assert.equal(workable.job.company, "Bitso");
  assert.equal(workable.job.location, "Mexico City, Mexico");
  assert.equal(workable.job.postedAt, "2026-04-08T00:00:00.000Z");
  assert.ok(workable.job.description.includes("risk models in Python and SQL"));

  // 5. SmartRecruiters
  const sr = await extractJobFromUrl(
    "https://jobs.smartrecruiters.com/BoschGroup/743999123456-data-engineer",
    {
      dnsLookup: publicDns,
      fetchImpl: atsFetch,
      now: fixedNow,
    }
  );
  assert.equal(sr.status, "extracted");
  assert.equal(sr.job.sourceKind, "smartrecruiters");
  assert.equal(sr.job.title, "Data Engineer");
  assert.equal(sr.job.company, "Bosch");
  assert.equal(sr.job.location, "Guadalajara, Jalisco, Mexico");
  assert.equal(sr.job.postedAt, "2026-04-09T10:00:00.000Z");
  assert.ok(sr.job.description.includes("Spark ETL workflows"));

  // 6. Workday
  const wd = await extractJobFromUrl(
    "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Mexico-City/Data-Analyst_R9988",
    {
      dnsLookup: publicDns,
      fetchImpl: atsFetch,
      now: fixedNow,
    }
  );
  assert.equal(wd.status, "extracted");
  assert.equal(wd.job.sourceKind, "workday");
  assert.equal(wd.job.title, "Data Analyst");
  assert.equal(wd.job.company, "Acme");
  assert.equal(wd.job.location, "Mexico City, MX");
  assert.equal(wd.job.postedAt, "2026-04-12T00:00:00.000Z");
  assert.ok(wd.job.description.includes("supply-chain telemetry"));

  assert.equal(requestedUrls.length, 6, "each ATS URL should resolve in a single official API request");
});

test("Slice 3: extracts schema.org/JobPosting JSON-LD (including @graph and TELECOMMUTE) and falls back to OpenGraph metadata", async () => {
  const jsonLdHtml = `<!doctype html>
    <html>
      <head>
        <title>Careers | Nu Mexico</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@graph": [
              { "@type": "WebSite", "name": "Nu Mexico" },
              {
                "@type": "JobPosting",
                "title": "Senior Analytics Engineer",
                "datePosted": "2026-04-05",
                "hiringOrganization": { "@type": "Organization", "name": "Nu Mexico" },
                "jobLocationType": "TELECOMMUTE",
                "jobLocation": {
                  "@type": "Place",
                  "address": {
                    "@type": "PostalAddress",
                    "addressLocality": "Mexico City",
                    "addressRegion": "CDMX",
                    "addressCountry": "MX"
                  }
                },
                "description": "&lt;p&gt;Own dbt models and Airflow DAGs for credit analytics.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;SQL &amp;amp; Python&lt;/li&gt;&lt;/ul&gt;"
              }
            ]
          }
        </script>
      </head>
      <body><h1>Senior Analytics Engineer</h1></body>
    </html>`;

  const ogOnlyHtml = `<!doctype html>
    <html>
      <head>
        <meta property="og:title" content="Data Platform Engineer" />
        <meta property="og:site_name" content="Konfio" />
        <meta property="og:description" content="Build reliable data pipelines in Python, Spark, and AWS for Mexican SMB lending." />
      </head>
      <body></body>
    </html>`;

  const htmlFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("nu.com.mx")) {
      return new Response(jsonLdHtml, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    return new Response(ogOnlyHtml, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }) as typeof fetch;

  const jsonLdRes = await extractJobFromUrl("https://careers.nu.com.mx/roles/analytics-eng", {
    dnsLookup: publicDns,
    fetchImpl: htmlFetch,
  });
  assert.equal(jsonLdRes.status, "extracted");
  assert.equal(jsonLdRes.job.sourceKind, "jsonld");
  assert.equal(jsonLdRes.job.title, "Senior Analytics Engineer");
  assert.equal(jsonLdRes.job.company, "Nu Mexico");
  assert.equal(jsonLdRes.job.location, "Mexico City, CDMX, MX (Remote)");
  assert.equal(jsonLdRes.job.postedAt, "2026-04-05T00:00:00.000Z");
  assert.ok(jsonLdRes.job.description.includes("Own dbt models and Airflow DAGs"));
  assert.ok(jsonLdRes.job.description.includes("SQL & Python"));

  const ogRes = await extractJobFromUrl("https://careers.konfio.mx/jobs/data-platform", {
    dnsLookup: publicDns,
    fetchImpl: htmlFetch,
  });
  assert.equal(ogRes.status, "extracted");
  assert.equal(ogRes.job.sourceKind, "opengraph");
  assert.equal(ogRes.job.title, "Data Platform Engineer");
  assert.equal(ogRes.job.company, "Konfio");
  assert.ok(ogRes.job.description.includes("Python, Spark, and AWS"));
});

test("Slice 3: returns graceful manual-paste fallback for LinkedIn, Indeed, Glassdoor, and Cloudflare/403 bot blocks", async () => {
  const { fetchImpl: neverFetch, getCalls } = createNeverCalledFetch();

  for (const portalUrl of [
    "https://www.linkedin.com/jobs/view/3987654321/",
    "https://mx.indeed.com/viewjob?jk=abcdef123456",
    "https://www.glassdoor.com.mx/job-listing/data-analyst-JV_IC123.htm",
  ]) {
    const res = await extractJobFromUrl(portalUrl, {
      dnsLookup: publicDns,
      fetchImpl: neverFetch,
    });
    assert.equal(res.status, "blocked", `expected blocked for ${portalUrl}`);
    assert.equal(res.url, portalUrl);
    assert.ok(res.reason.length > 10);
  }
  assert.equal(getCalls().length, 0, "known bot-blocked portals should fall back immediately without fetching");

  // Cloudflare / 403 challenge on an arbitrary public employer domain
  const cloudflareFetch = (async () =>
    new Response("<html><title>Just a moment...</title><body>Enable JavaScript and cookies to continue</body></html>", {
      status: 403,
      headers: { server: "cloudflare", "cf-mitigated": "challenge" },
    })) as typeof fetch;

  const cfRes = await extractJobFromUrl("https://careers.protected-company.example/jobs/99", {
    dnsLookup: publicDns,
    fetchImpl: cloudflareFetch,
  });
  assert.equal(cfRes.status, "blocked");
  assert.equal(cfRes.url, "https://careers.protected-company.example/jobs/99");
});

function parseUrlRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost:3000/api/jobs/parse-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("Slice 4: POST /api/jobs/parse-url enforces auth (401), SSRF (400), ATS extraction (200), and bot-blocked fallback (200)", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "candidate@flowfru.mx", createPublicUser: true });
  const { fetchImpl: neverFetch, getCalls } = createNeverCalledFetch();

  // Unauthenticated -> 401 and zero outbound calls
  const unauthRes = await handlePostParseJobUrl(
    parseUrlRequest({ url: "https://boards.greenhouse.io/stripe/jobs/123" }),
    store.asAnon(),
    { dnsLookup: publicDns, fetchImpl: neverFetch }
  );
  assert.equal(unauthRes.status, 401);
  assert.equal(getCalls().length, 0);

  // Authenticated SSRF attempt -> 400 ssrf_blocked
  const ssrfRes = await handlePostParseJobUrl(
    parseUrlRequest({ url: "https://169.254.169.254/latest/meta-data" }),
    store.asUser(user.id),
    { dnsLookup: publicDns, fetchImpl: neverFetch }
  );
  assert.equal(ssrfRes.status, 400);
  const ssrfBody = await ssrfRes.json();
  assert.equal(ssrfBody.success, false);
  assert.equal(ssrfBody.status, "ssrf_blocked");

  // Authenticated bot-blocked portal -> 200 graceful fallback keeping URL
  const linkedInUrl = "https://www.linkedin.com/jobs/view/4000123456/";
  const blockedRes = await handlePostParseJobUrl(
    parseUrlRequest({ url: linkedInUrl }),
    store.asUser(user.id),
    { dnsLookup: publicDns, fetchImpl: neverFetch }
  );
  assert.equal(blockedRes.status, 200);
  const blockedBody = await blockedRes.json();
  assert.equal(blockedBody.success, false);
  assert.equal(blockedBody.status, "blocked");
  assert.equal(blockedBody.blocked, true);
  assert.equal(blockedBody.url, linkedInUrl);
  assert.ok(typeof blockedBody.message === "string" && blockedBody.message.length > 0);

  // Authenticated valid ATS URL -> 200 extracted job
  const ghFetch = (async () =>
    Response.json({
      id: 777,
      title: "Data Analyst",
      company_name: "Clip",
      location: { name: "Mexico City, Mexico" },
      first_published: "2026-04-10T00:00:00.000Z",
      absolute_url: "https://boards.greenhouse.io/clip/jobs/777",
      content: "<p>SQL and Python reporting for Mexican merchants.</p>",
    })) as typeof fetch;

  const okRes = await handlePostParseJobUrl(
    parseUrlRequest({ url: "https://boards.greenhouse.io/clip/jobs/777" }),
    store.asUser(user.id),
    { dnsLookup: publicDns, fetchImpl: ghFetch }
  );
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.success, true);
  assert.equal(okBody.status, "extracted");
  assert.equal(okBody.job.title, "Data Analyst");
  assert.equal(okBody.job.postedAt, "2026-04-10T00:00:00.000Z");

  // Timeout -> 504 and oversized body -> 413
  const slowFetch = (async (_input: RequestInfo | URL, init?: RequestInit) =>
    await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      });
    })) as typeof fetch;

  const timeoutRes = await handlePostParseJobUrl(
    parseUrlRequest({ url: "https://slow.employer.example/jobs/1" }),
    store.asUser(user.id),
    { dnsLookup: publicDns, fetchImpl: slowFetch, timeoutMs: 20 }
  );
  assert.equal(timeoutRes.status, 504);

  const bigFetch = (async () =>
    new Response("x", {
      status: 200,
      headers: { "content-length": String(2 * 1024 * 1024) },
    })) as typeof fetch;

  const largeRes = await handlePostParseJobUrl(
    parseUrlRequest({ url: "https://huge.employer.example/jobs/1" }),
    store.asUser(user.id),
    { dnsLookup: publicDns, fetchImpl: bigFetch }
  );
  assert.equal(largeRes.status, 413);
});

test("Slice 4: POST /api/jobs/manual preserves extracted employer postedAt and upsertJobPostingInFeed updates dashboard feed immediately", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "candidate@flowfru.mx", createPublicUser: true });

  const saveRes = await handlePostManualJobEntry(
    new NextRequest("http://localhost:3000/api/jobs/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Data Analyst",
        company: "Clip",
        url: "https://boards.greenhouse.io/clip/jobs/777",
        location: "Mexico City, Mexico",
        postedAt: "2026-04-10T00:00:00.000Z",
        description: "SQL and Python reporting for Mexican merchants.",
      }),
    }),
    store.asUser(user.id)
  );
  assert.equal(saveRes.status, 201);
  const savedBody = await saveRes.json();
  assert.equal(savedBody.job.postedAt, "2026-04-10T00:00:00.000Z");

  // Feed state helper prepends new posting and deduplicates on update
  const existingFeed = [
    {
      id: "job:older",
      title: "Older Role",
      company: "OldCo",
      location: "Mexico City, Mexico",
      remote: false,
      source: "greenhouse",
      postedAt: "2026-04-01T00:00:00.000Z",
      matchScore: 0,
      keySkillsMatched: [],
      keySkillsMissing: [],
    },
  ];
  const withNew = upsertJobPostingInFeed(existingFeed, savedBody.job);
  assert.equal(withNew.length, 2);
  assert.equal(withNew[0].id, savedBody.job.id);

  const updatedJob = { ...savedBody.job, title: "Senior Data Analyst" };
  const afterUpdate = upsertJobPostingInFeed(withNew, updatedJob);
  assert.equal(afterUpdate.length, 2);
  assert.equal(afterUpdate[0].title, "Senior Data Analyst");
});

test("Slice 5: HTTP 429 retries with backoff, falls back from ATS API 429 to HTML/JSON-LD, and maps persistent 429 to blocked Extension capture", async () => {
  // 1. Transient 429 on first ATS API attempt succeeds on retry
  let retryAttempts = 0;
  const retryFetch = (async () => {
    retryAttempts += 1;
    if (retryAttempts === 1) {
      return new Response("Too Many Requests", { status: 429, headers: { "retry-after": "0" } });
    }
    return Response.json({
      title: "Staff Data Engineer",
      company_name: "Stripe",
      location: { name: "Mexico City" },
      content: "<p>Build streaming data pipelines with SQL, Python, and Spark.</p>",
    });
  }) as typeof fetch;

  const retried = await extractJobFromUrl("https://boards.greenhouse.io/stripe/jobs/999", {
    dnsLookup: publicDns,
    fetchImpl: retryFetch,
    retryDelayMs: 0,
  });
  assert.equal(retried.status, "extracted");
  assert.equal(retried.job.title, "Staff Data Engineer");
  assert.equal(retryAttempts, 2);

  // 2. Persistent ATS API 429 falls back cleanly to HTML page JSON-LD extraction
  const fallbackFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("api.ashbyhq.com")) {
      return new Response("Rate limited", { status: 429 });
    }
    return new Response(
      `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@type": "JobPosting",
        title: "Analytics Engineer",
        hiringOrganization: { "@type": "Organization", name: "Kavak" },
        jobLocation: { address: { addressLocality: "Mexico City", addressCountry: "MX" } },
        description: "<p>Own dbt transformation layers and Snowflake models.</p>",
      })}</script></head><body><h1>Analytics Engineer</h1></body></html>`,
      { status: 200, headers: { "content-type": "text/html" } }
    );
  }) as typeof fetch;

  const fellBack = await extractJobFromUrl("https://jobs.ashbyhq.com/kavak/role-429", {
    dnsLookup: publicDns,
    fetchImpl: fallbackFetch,
    retryDelayMs: 0,
  });
  assert.equal(fellBack.status, "extracted");
  assert.equal(fellBack.job.title, "Analytics Engineer");
  assert.equal(fellBack.job.company, "Kavak");

  // 3. Persistent 429 on BOTH ATS API and HTML maps to blocked (never raw 'ATS API returned HTTP 429.')
  const all429Fetch = (async () => new Response("Rate limited", { status: 429 })) as typeof fetch;
  const blockedRes = await extractJobFromUrl("https://apply.workable.com/nubank/j/ABC123/", {
    dnsLookup: publicDns,
    fetchImpl: all429Fetch,
    retryDelayMs: 0,
  });
  assert.equal(blockedRes.status, "blocked");
  assert.ok(!blockedRes.reason.includes("ATS API returned HTTP 429"));
});
