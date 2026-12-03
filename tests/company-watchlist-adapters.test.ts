import test from "node:test";
import assert from "node:assert/strict";
import { createWorkdayAdapter } from "../src/lib/discovery/adapters/workday";
import { createLeverAdapter } from "../src/lib/discovery/adapters/lever";
import { createGreenhouseAdapter } from "../src/lib/discovery/adapters/greenhouse";
import { createAshbyAdapter } from "../src/lib/discovery/adapters/ashby";
import {
  ATS_FETCH_TIMEOUT_MS,
  ATS_MAX_CONCURRENCY,
  mapWithConcurrency,
} from "../src/lib/discovery/adapters/ats-http";
import {
  COMPANY_WATCHLIST,
  registerCompanyWatchlist,
} from "../src/lib/discovery/company-watchlist";
import { AdapterRegistry } from "../src/lib/discovery/registry";
import { deduplicateRawJobs, runJobSync } from "../src/lib/discovery/pipeline";
import { normalizeCountryCode } from "../src/lib/discovery/normalize";
import { createSafranAdapter } from "../src/lib/discovery/adapters/safran-drupal";
import { createSuccessFactorsAdapter } from "../src/lib/discovery/adapters/successfactors";
import type { JobAdapter } from "../src/lib/discovery/types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

type Recorded = { url: string; init?: RequestInit };

function recordingFetch(
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response
) {
  const calls: Recorded[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("mapWithConcurrency never runs more than the limit at once and keeps result order", async () => {
  let active = 0;
  let peak = 0;
  const results = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 5, async (n) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return n * 2;
  });
  assert.equal(peak, 5);
  assert.deepEqual(results, [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24]);
  assert.equal(ATS_MAX_CONCURRENCY, 5);
  assert.equal(ATS_FETCH_TIMEOUT_MS, 15_000);
});

function workdayPage(offset: number, size: number, total: number, mexicoFrom: number) {
  return {
    total,
    jobPostings: Array.from({ length: size }, (_, i) => {
      const n = offset + i;
      return {
        title: `Data Analyst ${n}`,
        externalPath: `/job/${n}`,
        locationsText: n >= mexicoFrom ? "Mexico City, Mexico" : "Austin, USA",
        postedOn: "Posted Today",
      };
    }),
  };
}

test("Workday applies the pagination limit after location filtering so later-page Mexico roles survive", async () => {
  const { fetchImpl, calls } = recordingFetch((url, init) => {
    if (url.endsWith("/jobs") && init?.method === "POST") {
      const { offset, limit } = JSON.parse(String(init.body)) as { offset: number; limit: number };
      return jsonResponse(workdayPage(offset, Math.min(limit, 60 - offset), 60, 45));
    }
    return jsonResponse({ jobPostingInfo: { jobDescription: "SQL role" } });
  });
  const adapter = createWorkdayAdapter({
    id: "wd",
    name: "Acme",
    sector: "data",
    tenant: "acme",
    site: "Careers",
    dataCenter: "wd5",
  });

  const res = await adapter.fetchJobs({ location: "mexico", limit: 3, fetchImpl });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.deepEqual(
    res.jobs.map((j) => j.title),
    ["Data Analyst 45", "Data Analyst 46", "Data Analyst 47"]
  );
  assert.ok(res.jobs.every((j) => (j.location ?? "").includes("Mexico")));
  // Detail requests only for the 3 kept postings, not for the 45 filtered-out ones.
  assert.equal(calls.filter((c) => c.init?.method !== "POST").length, 3);
});

test("Workday detail requests run at most 5 at a time and every request carries a 15s timeout signal", async () => {
  let active = 0;
  let peak = 0;
  const { fetchImpl, calls } = recordingFetch(async (url, init) => {
    if (init?.method === "POST") {
      return jsonResponse(workdayPage(0, 12, 12, 0));
    }
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return jsonResponse({ jobPostingInfo: { jobDescription: "desc" } });
  });
  const adapter = createWorkdayAdapter({
    id: "wd",
    name: "Acme",
    sector: "data",
    tenant: "acme",
    site: "Careers",
  });
  const res = await adapter.fetchJobs({ fetchImpl });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 12);
  assert.ok(peak <= 5 && peak > 1, `peak concurrency was ${peak}`);
  assert.ok(calls.length >= 13);
  for (const call of calls) {
    assert.ok(call.init?.signal instanceof AbortSignal, `no timeout signal on ${call.url}`);
  }
});

test("Workday pagination is bounded when the upstream keeps returning pages", async () => {
  const { fetchImpl, calls } = recordingFetch((url, init) => {
    if (init?.method === "POST") {
      const { offset } = JSON.parse(String(init.body)) as { offset: number };
      return jsonResponse(workdayPage(offset, 20, 1_000_000, 10_000_000));
    }
    return jsonResponse({});
  });
  const adapter = createWorkdayAdapter({ id: "wd", name: "Acme", sector: "data", tenant: "t", site: "s" });
  const res = await adapter.fetchJobs({ location: "mexico", fetchImpl });
  assert.equal(res.status, "ok");
  assert.ok(calls.length <= 100, `made ${calls.length} requests`);
});

test("Workday maps 404 to gone and non-OK to error", async () => {
  const adapter = createWorkdayAdapter({ id: "wd", name: "Acme", sector: "data", tenant: "t", site: "s" });
  const gone = await adapter.fetchJobs({ fetchImpl: recordingFetch(() => new Response("", { status: 404 })).fetchImpl });
  assert.deepEqual(gone, { status: "gone" });
  const bad = await adapter.fetchJobs({ fetchImpl: recordingFetch(() => new Response("", { status: 500 })).fetchImpl });
  assert.equal(bad.status, "error");
});

test("Lever keeps paging past the limit until enough location-matching roles are found", async () => {
  const { fetchImpl, calls } = recordingFetch((url) => {
    const skip = Number(new URL(url).searchParams.get("skip"));
    const page = Array.from({ length: 100 }, (_, i) => {
      const n = skip + i;
      return {
        id: `p${n}`,
        text: `Engineer ${n}`,
        hostedUrl: `https://jobs.lever.co/acme/p${n}`,
        categories: { location: n >= 150 ? "Mexico City" : "Berlin" },
      };
    });
    return jsonResponse(skip >= 200 ? [] : page);
  });
  const adapter = createLeverAdapter({ id: "lv", name: "Acme", sector: "tech", site: "acme" });
  const res = await adapter.fetchJobs({ location: "mexico", limit: 2, fetchImpl });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.deepEqual(res.jobs.map((j) => j.id), ["p150", "p151"]);
  for (const call of calls) assert.ok(call.init?.signal instanceof AbortSignal);
});

test("Greenhouse filters by location before applying the limit and uses a timeout signal", async () => {
  const { fetchImpl, calls } = recordingFetch(() =>
    jsonResponse({
      jobs: [
        ...Array.from({ length: 10 }, (_, i) => ({
          id: i,
          title: `Role ${i}`,
          absolute_url: `https://boards.greenhouse.io/acme/jobs/${i}`,
          location: { name: "Remote - US" },
        })),
        ...Array.from({ length: 2 }, (_, i) => ({
          id: 100 + i,
          title: `MX Role ${i}`,
          absolute_url: `https://boards.greenhouse.io/acme/jobs/${100 + i}`,
          location: { name: "Mexico City" },
        })),
      ],
    })
  );
  const adapter = createGreenhouseAdapter({ id: "gh", name: "Acme", sector: "tech", slug: "acme" });
  const res = await adapter.fetchJobs({ location: "mexico", limit: 2, fetchImpl });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.deepEqual(res.jobs.map((j) => j.id), ["100", "101"]);
  assert.ok(calls[0].init?.signal instanceof AbortSignal);
});

test("Ashby adapter reads the public job board, filters location, applies limit afterwards, and times out", async () => {
  const { fetchImpl, calls } = recordingFetch(() =>
    jsonResponse({
      jobs: [
        { id: "a1", title: "Data Engineer", location: "Berlin", jobUrl: "https://jobs.ashbyhq.com/acme/a1", descriptionHtml: "<p>SQL</p>", publishedAt: "2026-01-02T00:00:00Z", department: "Data" },
        { id: "a2", title: "Data Analyst", location: "Mexico City", jobUrl: "https://jobs.ashbyhq.com/acme/a2", descriptionHtml: "<p>Python</p>", publishedAt: "2026-01-03T00:00:00Z", department: "Data", team: "BI" },
        { id: "a3", title: "Analytics Engineer", location: "Guadalajara, Mexico", jobUrl: "https://jobs.ashbyhq.com/acme/a3", descriptionHtml: "<p>dbt</p>" },
      ],
    })
  );
  const adapter = createAshbyAdapter({ id: "ab", name: "Acme", sector: "data", board: "acme" });
  const res = await adapter.fetchJobs({ location: "mexico", limit: 1, fetchImpl });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0].id, "a2");
  assert.equal(res.jobs[0].company, "Acme");
  assert.deepEqual(res.jobs[0].departments, ["Data", "BI"]);
  assert.match(calls[0].url, /api\.ashbyhq\.com\/posting-api\/job-board\/acme/);
  assert.ok(calls[0].init?.signal instanceof AbortSignal);

  const gone = await adapter.fetchJobs({ fetchImpl: recordingFetch(() => new Response("", { status: 404 })).fetchImpl });
  assert.deepEqual(gone, { status: "gone" });
});

test("Company Watchlist is the single canonical list: unique entries, Mexico tech/data focus, dormant aerospace retained", () => {
  const names = COMPANY_WATCHLIST.map((e) => e.company.toLowerCase());
  assert.equal(new Set(names).size, names.length);

  const active = COMPANY_WATCHLIST.filter((e) => !e.dormant);
  assert.ok(active.length > 0);
  assert.ok(active.every((e) => e.sector === "tech" || e.sector === "data"));
  assert.ok(
    active.every((e) =>
      ["greenhouse", "lever", "ashby", "workday", "workable", "smartrecruiters"].includes(e.adapter)
    )
  );
  // Every active entry has been probed live against its public ATS endpoint.
  assert.deepEqual(
    active.filter((e) => !e.verified).map((e) => e.company),
    []
  );

  const dormant = COMPANY_WATCHLIST.filter((e) => e.dormant);
  assert.ok(dormant.some((e) => e.company === "Safran"));
  assert.ok(dormant.every((e) => e.sector === "aerospace" || e.sector === "automotive"));
});

test("registerCompanyWatchlist registers only active entries as Layer 4 adapters and skips dormant ones", () => {
  const registry = new AdapterRegistry();
  registerCompanyWatchlist(registry);
  const layer4 = registry.getByLayer(4);
  const activeCount = COMPANY_WATCHLIST.filter((e) => !e.dormant).length;
  assert.equal(layer4.length, activeCount);
  assert.equal(registry.getAll().length, activeCount);
  assert.ok(layer4.every((a: JobAdapter) => a.country === "Mexico"));

  registerCompanyWatchlist(registry, { includeDormant: true });
  assert.equal(registry.getAll().length, COMPANY_WATCHLIST.length);
});

test("deduplicateRawJobs collapses Watchlist postings that share a canonical URL", () => {
  const base = {
    id: "1",
    title: "Data Analyst",
    company: "Acme",
    location: "Mexico City",
    departments: [],
    postedAt: null,
    content: null,
  };
  const deduped = deduplicateRawJobs([
    { ...base, url: "https://jobs.lever.co/acme/1?lever-source=x" },
    { ...base, id: "2", url: "https://jobs.lever.co/acme/1/" },
  ]);
  assert.equal(deduped.length, 1);
});

test("Layer 4 ATS adapters filter out non-Mexico domestic roles by default and keep Mexico/LatAm/Worldwide remote roles", async () => {
  // Greenhouse: US-only and Brazil-only filtered out before limit; MX + Remote LatAm kept
  const ghFetch = recordingFetch(() =>
    jsonResponse({
      jobs: [
        { id: 1, title: "Data Engineer", absolute_url: "https://boards.greenhouse.io/x/jobs/1", location: { name: "San Francisco, CA" } },
        { id: 2, title: "Data Analyst", absolute_url: "https://boards.greenhouse.io/x/jobs/2", location: { name: "São Paulo, Brazil" } },
        { id: 3, title: "Backend Engineer", absolute_url: "https://boards.greenhouse.io/x/jobs/3", location: { name: "Remote - US" } },
        { id: 4, title: "Analytics Engineer", absolute_url: "https://boards.greenhouse.io/x/jobs/4", location: { name: "Guadalajara, Mexico" } },
        { id: 5, title: "ML Engineer", absolute_url: "https://boards.greenhouse.io/x/jobs/5", location: { name: "Remote - LatAm" } },
        { id: 6, title: "Staff Engineer", absolute_url: "https://boards.greenhouse.io/x/jobs/6", location: { name: "Remote - Worldwide" } },
      ],
    })
  );
  const ghRes = await createGreenhouseAdapter({ id: "gh", name: "X", sector: "tech", slug: "x" }).fetchJobs({
    limit: 3,
    fetchImpl: ghFetch.fetchImpl,
  });
  assert.equal(ghRes.status, "ok");
  if (ghRes.status === "ok") {
    assert.deepEqual(ghRes.jobs.map((j) => j.id), ["4", "5", "6"]);
  }

  // Lever: filters out London/SF before limit
  const lvFetch = recordingFetch(() =>
    jsonResponse([
      { id: "l1", text: "Role 1", hostedUrl: "https://jobs.lever.co/x/l1", categories: { location: "London, UK" } },
      { id: "l2", text: "Role 2", hostedUrl: "https://jobs.lever.co/x/l2", categories: { location: "San Francisco, CA" } },
      { id: "l3", text: "Role 3", hostedUrl: "https://jobs.lever.co/x/l3", categories: { location: "Monterrey, Mexico" } },
      { id: "l4", text: "Role 4", hostedUrl: "https://jobs.lever.co/x/l4", categories: { location: "Remote - Latin America" } },
    ])
  );
  const lvRes = await createLeverAdapter({ id: "lv", name: "X", sector: "tech", site: "x" }).fetchJobs({
    limit: 2,
    fetchImpl: lvFetch.fetchImpl,
  });
  assert.equal(lvRes.status, "ok");
  if (lvRes.status === "ok") {
    assert.deepEqual(lvRes.jobs.map((j) => j.id), ["l3", "l4"]);
  }

  // Ashby: filters out US-only/Brazil-only before limit
  const abFetch = recordingFetch(() =>
    jsonResponse({
      jobs: [
        { id: "a1", title: "SWE", location: "New York, NY", jobUrl: "https://jobs.ashbyhq.com/x/a1" },
        { id: "a2", title: "SWE", location: "São Paulo, Brazil", jobUrl: "https://jobs.ashbyhq.com/x/a2" },
        { id: "a3", title: "Data Analyst", location: "CDMX", jobUrl: "https://jobs.ashbyhq.com/x/a3" },
        { id: "a4", title: "Data Engineer", location: "Remote (Worldwide)", jobUrl: "https://jobs.ashbyhq.com/x/a4" },
      ],
    })
  );
  const abRes = await createAshbyAdapter({ id: "ab", name: "X", sector: "data", board: "x" }).fetchJobs({
    limit: 2,
    fetchImpl: abFetch.fetchImpl,
  });
  assert.equal(abRes.status, "ok");
  if (abRes.status === "ok") {
    assert.deepEqual(abRes.jobs.map((j) => j.id), ["a3", "a4"]);
  }

  // Workday: skips non-MX roles BEFORE fetching detail pages
  const wdFetch = recordingFetch((url, init) => {
    if (init?.method === "POST") {
      return jsonResponse({
        total: 4,
        jobPostings: [
          { title: "US Role", externalPath: "/job/us", locationsText: "Austin, TX" },
          { title: "BR Role", externalPath: "/job/br", locationsText: "São Paulo, Brazil" },
          { title: "MX Role", externalPath: "/job/mx", locationsText: "Querétaro, Mexico" },
          { title: "LatAm Role", externalPath: "/job/latam", locationsText: "Remote - LatAm" },
        ],
      });
    }
    return jsonResponse({ jobPostingInfo: { jobDescription: "SQL Python" } });
  });
  const wdRes = await createWorkdayAdapter({ id: "wd", name: "X", sector: "data", tenant: "x", site: "Careers" }).fetchJobs({
    fetchImpl: wdFetch.fetchImpl,
  });
  assert.equal(wdRes.status, "ok");
  if (wdRes.status === "ok") {
    assert.deepEqual(wdRes.jobs.map((j) => j.title), ["MX Role", "LatAm Role"]);
  }
  const detailCalls = wdFetch.calls.filter((c) => c.init?.method !== "POST");
  assert.equal(detailCalls.length, 2, "must not fetch detail pages for non-Mexico roles");
});

test("normalizeCountryCode detects non-Mexico locations accurately instead of defaulting them to MX", () => {
  assert.equal(normalizeCountryCode("San Francisco, CA"), "US");
  assert.equal(normalizeCountryCode("Austin, TX"), "US");
  assert.equal(normalizeCountryCode("New Mexico, USA"), "US");
  assert.equal(normalizeCountryCode("São Paulo, Brazil"), "BR");
  assert.equal(normalizeCountryCode("London, UK"), "GB");
  assert.equal(normalizeCountryCode("Berlin, Germany"), "DE");
  assert.equal(normalizeCountryCode("Toronto, Canada"), "CA");
  assert.equal(normalizeCountryCode("Bogotá, Colombia"), "CO");
  assert.equal(normalizeCountryCode("Mexico City, Mexico"), "MX");
  assert.equal(normalizeCountryCode("Querétaro, México"), "MX");
  assert.equal(normalizeCountryCode("Remote - LatAm"), "MX");
  assert.equal(normalizeCountryCode("Global", "London, UK"), "GB");
  assert.equal(normalizeCountryCode(undefined, "San Francisco, CA"), "US");
});

test("runJobSync bounds adapter execution concurrency to at most 5", async () => {
  const registry = new AdapterRegistry();
  let active = 0;
  let peak = 0;
  for (let i = 0; i < 12; i += 1) {
    registry.register({
      id: `mock-${i}`,
      name: `Mock ${i}`,
      sector: "tech",
      country: "MX",
      layer: 4,
      async fetchJobs() {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 8));
        active -= 1;
        return { status: "ok", jobs: [] };
      },
    });
  }

  const res = await runJobSync({ registry, persist: false });
  assert.equal(res.adaptersRun.length, 12);
  assert.ok(peak <= ATS_MAX_CONCURRENCY, `expected peak concurrency <= ${ATS_MAX_CONCURRENCY}, got ${peak}`);
});

test("Safran and SuccessFactors adapters use atsFetch with timeout signal and injectable fetchImpl", async () => {
  const safranRec = recordingFetch(
    () =>
      new Response(
        `<a href="https://www.safran-group.com/jobs/mexico/data-engineer-101">Data Engineer</a>`,
        { status: 200 }
      )
  );
  const safranRes = await createSafranAdapter().fetchJobs({
    limit: 5,
    fetchImpl: safranRec.fetchImpl,
  });
  assert.equal(safranRes.status, "ok");
  assert.equal(safranRec.calls.length, 2);
  for (const call of safranRec.calls) {
    assert.ok(call.init?.signal instanceof AbortSignal);
  }

  const sfRec = recordingFetch(() =>
    jsonResponse({
      jobs: [{ jobReqId: "42", jobTitle: "Data Analyst", location: "Querétaro, Mexico" }],
    })
  );
  const sfRes = await createSuccessFactorsAdapter({
    id: "sf",
    name: "SF Corp",
    sector: "data",
    companyId: "sfcorp",
  }).fetchJobs({ fetchImpl: sfRec.fetchImpl });
  assert.equal(sfRes.status, "ok");
  assert.equal(sfRec.calls.length, 1);
  assert.ok(sfRec.calls[0].init?.signal instanceof AbortSignal);
});
