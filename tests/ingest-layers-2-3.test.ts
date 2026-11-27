import test from "node:test";
import assert from "node:assert/strict";
import {
  createGetOnBoardAdapter,
  createHimalayasAdapter,
  createJobicyAdapter,
  createLayer2Adapters,
  createRemoteOkAdapter,
  createRemotiveAdapter,
  createTorreAdapter,
  createWeWorkRemotelyAdapter,
} from "../src/lib/discovery/adapters/latam-feeds";
import {
  createAdzunaMxAdapter,
  createGoogleJobsMxAdapter,
  createJoobleMxAdapter,
  createLayer3Adapters,
} from "../src/lib/discovery/adapters/mx-aggregators";
import { defaultRegistry } from "../src/lib/discovery/registry";

const NOW = new Date("2026-01-15T00:00:00Z");

type Call = { url: string; init?: RequestInit };

function mockFetch(
  routes: (url: string) => { status?: number; json?: unknown; text?: string } | undefined,
  calls: Call[] = []
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const r = routes(url);
    if (!r) return new Response("not found", { status: 404 });
    const status = r.status ?? 200;
    const body = r.text ?? JSON.stringify(r.json ?? {});
    return new Response(body, { status });
  }) as typeof fetch;
}

const DATA_TITLE = "Senior Data Analyst";
const SW_TITLE = "Software Engineer";

test("Get on Board: normalizes categories, keeps LATAM/MX remote and Mexico roles, drops others", async () => {
  const item = (id: string, title: string, countries: string[], modality: string, zone = "") => ({
    id,
    attributes: {
      title,
      description: "Build analytics dashboards with SQL and Python",
      functions: "",
      countries,
      remote: modality !== "no_remote",
      remote_modality: modality,
      remote_zone: zone,
      published_at: 1767225600,
      company: { data: { attributes: { name: "Acme" } } },
    },
    links: { public_url: `https://www.getonbrd.com/jobs/${id}?utm_source=x` },
  });
  const adapter = createGetOnBoardAdapter({ now: () => NOW });
  const res = await adapter.fetchJobs({
    fetchImpl: mockFetch((url) =>
      url.includes("/programming/")
        ? {
            json: {
              data: [
                item("a1", SW_TITLE, ["Mexico"], "no_remote"),
                item("a2", SW_TITLE, ["Chile"], "no_remote"),
              ],
            },
          }
        : { json: { data: [item("a3", DATA_TITLE, [], "fully_remote", "latam")] } }
    ),
  });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.deepEqual(res.jobs.map((j) => j.id).sort(), ["a1", "a3"]);
  const a1 = res.jobs.find((j) => j.id === "a1")!;
  assert.equal(a1.source, "getonboard");
  assert.equal(a1.externalKey, "getonboard:a1");
  assert.equal(a1.country, "MX");
  assert.equal(a1.company, "Acme");
  assert.ok(a1.sector);
  assert.equal(res.jobs.find((j) => j.id === "a3")!.workplaceType, "remote");
});

test("Torre: POSTs Mexico/LatAm search and normalizes opportunities", async () => {
  const calls: Call[] = [];
  const adapter = createTorreAdapter({ now: () => NOW });
  const res = await adapter.fetchJobs({
    fetchImpl: mockFetch(
      () => ({
        json: {
          results: [
            {
              id: "t1",
              objective: SW_TITLE,
              locations: ["Mexico City, Mexico"],
              remote: false,
              organizations: [{ name: "Startup MX" }],
              tagline: "Backend with TypeScript",
              type: "full-time-employment",
            },
          ],
        },
      }),
      calls
    ),
  });
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 1, "duplicate across Mexico + LatAm searches is deduped");
  assert.equal(res.jobs[0].url, "https://torre.ai/post/t1");
  assert.equal(res.jobs[0].company, "Startup MX");
});

test("RemoteOK: skips legal notice, keeps worldwide/LatAm remote, drops US-only", async () => {
  const adapter = createRemoteOkAdapter({ now: () => NOW });
  const res = await adapter.fetchJobs({
    fetchImpl: mockFetch(() => ({
      json: [
        { legal: "terms" },
        { id: 1, position: SW_TITLE, company: "A", location: "Worldwide", url: "https://remoteok.com/r/1", date: "2026-01-10T00:00:00Z", description: "TypeScript" },
        { id: 2, position: SW_TITLE, company: "B", location: "USA Only", url: "https://remoteok.com/r/2", date: "2026-01-10T00:00:00Z", description: "TypeScript" },
      ],
    })),
  });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.deepEqual(res.jobs.map((j) => j.id), ["1"]);
  assert.equal(res.jobs[0].workplaceType, "remote");
});

test("Remotive: filters by candidate_required_location", async () => {
  const adapter = createRemotiveAdapter({ now: () => NOW });
  const res = await adapter.fetchJobs({
    fetchImpl: mockFetch((url) =>
      url.includes("software-dev")
        ? {
            json: {
              jobs: [
                { id: 1, url: "https://remotive.com/j/1", title: SW_TITLE, company_name: "A", candidate_required_location: "Latin America", publication_date: "2026-01-10T00:00:00", description: "x", job_type: "full_time" },
                { id: 2, url: "https://remotive.com/j/2", title: SW_TITLE, company_name: "B", candidate_required_location: "Europe", publication_date: "2026-01-10T00:00:00", description: "x" },
              ],
            },
          }
        : { json: { jobs: [] } }
    ),
  });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.deepEqual(res.jobs.map((j) => j.id), ["1"]);
  assert.equal(res.jobs[0].employmentType, "full_time");
});

test("Himalayas: empty restrictions = worldwide; Mexico allowed; other countries dropped", async () => {
  const adapter = createHimalayasAdapter({ now: () => NOW });
  const res = await adapter.fetchJobs({
    fetchImpl: mockFetch(() => ({
      json: {
        jobs: [
          { guid: "h1", title: SW_TITLE, companyName: "A", applicationLink: "https://himalayas.app/j/1", pubDate: 1767225600, locationRestrictions: [], description: "x" },
          { guid: "h2", title: SW_TITLE, companyName: "B", applicationLink: "https://himalayas.app/j/2", pubDate: 1767225600, locationRestrictions: ["Mexico"], description: "x" },
          { guid: "h3", title: SW_TITLE, companyName: "C", applicationLink: "https://himalayas.app/j/3", pubDate: 1767225600, locationRestrictions: ["Germany"], description: "x" },
        ],
      },
    })),
  });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.deepEqual(res.jobs.map((j) => j.id).sort(), ["h1", "h2"]);
  assert.equal(res.jobs[0].postedAt, "2026-01-01T00:00:00.000Z");
});

test("Jobicy: filters by jobGeo", async () => {
  const adapter = createJobicyAdapter({ now: () => NOW });
  const res = await adapter.fetchJobs({
    fetchImpl: mockFetch(() => ({
      json: {
        jobs: [
          { id: 1, url: "https://jobicy.com/j/1", jobTitle: DATA_TITLE, companyName: "A", jobGeo: "Anywhere", pubDate: "2026-01-10 10:00:00", jobDescription: "SQL", jobType: ["Full-Time"] },
          { id: 2, url: "https://jobicy.com/j/2", jobTitle: DATA_TITLE, companyName: "B", jobGeo: "USA", pubDate: "2026-01-10 10:00:00", jobDescription: "SQL" },
        ],
      },
    })),
  });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.deepEqual(res.jobs.map((j) => j.id), ["1"]);
});

test("We Work Remotely: parses RSS items, splits company/title, filters region", async () => {
  const rss = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[Acme: ${SW_TITLE}]]></title><region><![CDATA[Anywhere in the World]]></region><link>https://weworkremotely.com/remote-jobs/acme-1</link><guid>https://weworkremotely.com/remote-jobs/acme-1</guid><pubDate>Fri, 09 Jan 2026 10:00:00 +0000</pubDate><description><![CDATA[<p>TypeScript</p>]]></description></item>
<item><title><![CDATA[Beta: ${SW_TITLE}]]></title><region><![CDATA[USA Only]]></region><link>https://weworkremotely.com/remote-jobs/beta-2</link><guid>https://weworkremotely.com/remote-jobs/beta-2</guid><pubDate>Fri, 09 Jan 2026 10:00:00 +0000</pubDate><description>x</description></item>
</channel></rss>`;
  const adapter = createWeWorkRemotelyAdapter({ now: () => NOW });
  const res = await adapter.fetchJobs({ fetchImpl: mockFetch(() => ({ text: rss })) });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0].company, "Acme");
  assert.equal(res.jobs[0].title, SW_TITLE);
  assert.equal(res.jobs[0].postedAt, "2026-01-09T10:00:00.000Z");
});

test("Layer 2 adapters are layer 2, enabled, and zero-auth", () => {
  for (const a of createLayer2Adapters()) {
    assert.equal(a.layer, 2);
    assert.equal(a.enabled, true);
  }
  assert.equal(createLayer2Adapters().length, 7);
});

test("Layer 3 adapters skip gracefully without keys (disabled, no requests)", async () => {
  for (const a of createLayer3Adapters({ env: {} })) {
    assert.equal(a.layer, 3);
    assert.equal(a.enabled, false);
    const calls: Call[] = [];
    const res = await a.fetchJobs({ fetchImpl: mockFetch(() => ({ json: {} }), calls) });
    assert.deepEqual(res, { status: "ok", jobs: [] });
    assert.equal(calls.length, 0);
  }
});

test("Adzuna MX: country=mx, normalizes, defaults location to Mexico", async () => {
  const calls: Call[] = [];
  const adapter = createAdzunaMxAdapter({ env: { ADZUNA_APP_ID: "id", ADZUNA_APP_KEY: "key" }, now: () => NOW });
  assert.equal(adapter.enabled, true);
  const res = await adapter.fetchJobs({
    query: "data analyst",
    fetchImpl: mockFetch(
      () => ({
        json: {
          results: [
            { id: 11, title: DATA_TITLE, company: { display_name: "Banco" }, location: { display_name: "Monterrey, Nuevo León" }, redirect_url: "https://www.adzuna.com.mx/land/ad/11", created: "2026-01-12T00:00:00Z", description: "SQL y Python", contract_time: "full_time" },
            { id: 12, title: DATA_TITLE, company: { display_name: "Banco" }, location: { display_name: "" }, redirect_url: "https://www.adzuna.com.mx/land/ad/12", created: "2026-01-12T00:00:00Z", description: "SQL" },
          ],
        },
      }),
      calls
    ),
  });
  assert.match(calls[0].url, /\/jobs\/mx\/search\/1\?/);
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 2);
  assert.equal(res.jobs[0].source, "adzuna-mx");
  assert.equal(res.jobs[1].location, "Mexico");
  assert.equal(res.jobs[0].country, "MX");
});

test("Jooble MX: POSTs keywords with Mexico location", async () => {
  const calls: Call[] = [];
  const adapter = createJoobleMxAdapter({ env: { JOOBLE_API_KEY: "k" }, now: () => NOW });
  const res = await adapter.fetchJobs({
    query: "software engineer",
    fetchImpl: mockFetch(
      () => ({ json: { jobs: [{ id: 5, title: SW_TITLE, company: "X", location: "Guadalajara", link: "https://jooble.org/desc/5", updated: "2026-01-11T00:00:00", snippet: "Node.js", type: "Full-time" }] } }),
      calls
    ),
  });
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { keywords: "software engineer", location: "Mexico" });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0].employmentType, "Full-time");
});

test("Google Jobs MX: JSearch keeps key in header, not URL", async () => {
  const calls: Call[] = [];
  const adapter = createGoogleJobsMxAdapter({ env: { JSEARCH_API_KEY: "secret-key" }, now: () => NOW });
  const res = await adapter.fetchJobs({
    query: "data analyst",
    fetchImpl: mockFetch(
      () => ({ json: { data: [{ job_id: "g1", job_title: DATA_TITLE, employer_name: "Y", job_city: "Mexico City", job_country: "MX", job_apply_link: "https://example.com/apply/g1", job_description: "SQL", job_posted_at_datetime_utc: "2026-01-13T00:00:00.000Z", job_employment_type: "FULLTIME" }] } }),
      calls
    ),
  });
  assert.ok(!calls[0].url.includes("secret-key"));
  assert.equal((calls[0].init?.headers as Record<string, string>)["X-RapidAPI-Key"], "secret-key");
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0].source, "google-jobs-mx");
});

test("Google Jobs MX: falls back to SerpApi when only SERPAPI_API_KEY is set", async () => {
  const calls: Call[] = [];
  const adapter = createGoogleJobsMxAdapter({ env: { SERPAPI_API_KEY: "s" }, now: () => NOW });
  assert.equal(adapter.enabled, true);
  const res = await adapter.fetchJobs({
    query: "data analyst",
    fetchImpl: mockFetch(
      () => ({ json: { jobs_results: [{ job_id: "s1", title: DATA_TITLE, company_name: "Z", location: "Querétaro, Mexico", description: "SQL", apply_options: [{ link: "https://example.com/apply/s1" }], detected_extensions: { schedule_type: "Full-time" } }] } }),
      calls
    ),
  });
  assert.match(calls[0].url, /serpapi\.com\/search\.json\?.*engine=google_jobs/);
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 1);
});

test("timeout: hung upstream aborts and reports error without throwing", async () => {
  const hanging = ((_: RequestInfo | URL, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    })) as typeof fetch;
  const res = await createRemoteOkAdapter({ timeoutMs: 20 }).fetchJobs({ fetchImpl: hanging });
  assert.equal(res.status, "error");
  if (res.status === "error") assert.match(res.message, /timed out/);
});

test("every request carries an abort signal (15s default timeout)", async () => {
  const calls: Call[] = [];
  await createRemotiveAdapter().fetchJobs({ fetchImpl: mockFetch(() => ({ json: { jobs: [] } }), calls) });
  assert.ok(calls.length > 0);
  for (const c of calls) assert.ok(c.init?.signal instanceof AbortSignal);
});

test("per-request error isolation: one failing category does not drop the other", async () => {
  const adapter = createRemotiveAdapter({ now: () => NOW });
  const res = await adapter.fetchJobs({
    fetchImpl: mockFetch((url) =>
      url.includes("software-dev")
        ? { status: 503 }
        : { json: { jobs: [{ id: 9, url: "https://remotive.com/j/9", title: DATA_TITLE, company_name: "A", candidate_required_location: "Worldwide", publication_date: "2026-01-10T00:00:00", description: "SQL" }] } }
    ),
  });
  assert.equal(res.status, "ok");
  if (res.status === "ok") assert.deepEqual(res.jobs.map((j) => j.id), ["9"]);
});

test("all requests failing returns error status, never throws", async () => {
  const res = await createJobicyAdapter().fetchJobs({ fetchImpl: mockFetch(() => ({ status: 500 })) });
  assert.equal(res.status, "error");
});

test("cross-layer dedupe: same canonical URL appears once within an adapter", async () => {
  const adapter = createRemoteOkAdapter({ now: () => NOW });
  const dup = (id: number, url: string) => ({ id, position: SW_TITLE, company: "A", location: "Worldwide", url, date: "2026-01-10T00:00:00Z", description: "x" });
  const res = await adapter.fetchJobs({
    fetchImpl: mockFetch(() => ({ json: [dup(1, "https://remoteok.com/r/1?utm_source=a"), dup(2, "https://remoteok.com/r/1")] })),
  });
  assert.equal(res.status, "ok");
  if (res.status === "ok") assert.equal(res.jobs.length, 1);
});

test("default registry exposes Layer 2 adapters; Layer 3 filtered out when unconfigured", () => {
  assert.equal(defaultRegistry.filter({ layer: 2, enabledOnly: true }).length, 7);
  const ids3 = defaultRegistry.getByLayer(3).map((a) => a.id).sort();
  assert.deepEqual(ids3, ["adzuna-mx", "fantastic-jobs-mx", "google-jobs-mx", "jooble-mx"]);
});
