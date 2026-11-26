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
import { deduplicateRawJobs } from "../src/lib/discovery/pipeline";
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
  assert.ok(active.every((e) => ["greenhouse", "lever", "ashby", "workday"].includes(e.adapter)));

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
