import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { handleGetLocations } from "../src/lib/locations-handler";
import {
  getLocationIndexDiagnostics,
  searchWorldwideLocations,
} from "../src/lib/locations-search";
import { buildInstantLocationFallback } from "../src/lib/location-instant-fallback";
import type { LocationOption } from "../src/lib/location-types";

interface LocationsApiResponse {
  query: string;
  total: number;
  results: LocationOption[];
}

async function fetchLocations(queryString: string): Promise<{
  status: number;
  body: LocationsApiResponse;
}> {
  const url = `http://localhost:3000/api/locations${queryString ? `?${queryString}` : ""}`;
  const req = new NextRequest(url, { method: "GET" });
  const res = await handleGetLocations(req);
  const body = (await res.json()) as LocationsApiResponse;
  return { status: res.status, body };
}

test("CDMX, Mexico City, and Ciudad de México aliases rank Mexico City #1 without duplicates", async () => {
  for (const q of ["CDMX", "cdmx", "Mexico City", "Ciudad de México", "Ciudad de Mexico"]) {
    const { status, body } = await fetchLocations(`q=${encodeURIComponent(q)}&limit=10`);
    assert.equal(status, 200);
    assert.ok(body.results.length > 0, `Expected matches for "${q}"`);
    const top = body.results[0];
    assert.equal(top.kind, "city", `Expected city top result for "${q}"`);
    assert.equal(top.city, "Mexico City", `Expected Mexico City top result for "${q}"`);
    assert.equal(top.countryCode, "MX");
    assert.equal(top.countryName, "Mexico");

    const cdmxDuplicates = body.results.filter(
      (r) => r.kind === "city" && r.countryCode === "MX" && (r.city === "Mexico City" || r.city === "Ciudad de México")
    );
    assert.equal(cdmxDuplicates.length, 1, `Expected single canonical Mexico City entry for "${q}"`);
  }
});

test("diacritic and Spanish alias matching works for España / Spain and Querétaro / Queretaro", async () => {
  for (const q of ["España", "Espana", "Spain"]) {
    const { status, body } = await fetchLocations(`q=${encodeURIComponent(q)}&limit=10`);
    assert.equal(status, 200);
    assert.ok(body.results.length > 0);
    assert.equal(body.results[0].kind, "country");
    assert.equal(body.results[0].countryCode, "ES");
    assert.equal(body.results[0].countryName, "Spain");
  }

  for (const q of ["Querétaro", "Queretaro"]) {
    const { status, body } = await fetchLocations(`q=${encodeURIComponent(q)}&limit=10`);
    assert.equal(status, 200);
    assert.ok(
      body.results.some((r) => r.countryCode === "MX" && /quer[eé]taro/i.test(r.label)),
      `Expected Querétaro, Mexico match for "${q}"`
    );
  }
});

test("Monterrey prioritizes Nuevo León hub ahead of smaller namesakes", async () => {
  const { status, body } = await fetchLocations("q=Monterrey&limit=8");
  assert.equal(status, 200);
  assert.ok(body.results.length > 0);
  assert.equal(body.results[0].city, "Monterrey");
  assert.equal(body.results[0].countryCode, "MX");
  assert.match(body.results[0].region, /Nuevo Le[oó]n/i);
});

test("supports worldwide cities beyond curated list (Oaxaca, Kyoto, Reykjavik, Bilbao, Nairobi)", async () => {
  const cases: Array<{ q: string; expectedCountryCode: string }> = [
    { q: "Oaxaca", expectedCountryCode: "MX" },
    { q: "Kyoto", expectedCountryCode: "JP" },
    { q: "Reykjavik", expectedCountryCode: "IS" },
    { q: "Bilbao", expectedCountryCode: "ES" },
    { q: "Nairobi", expectedCountryCode: "KE" },
  ];

  for (const { q, expectedCountryCode } of cases) {
    const { status, body } = await fetchLocations(`q=${encodeURIComponent(q)}&limit=10`);
    assert.equal(status, 200);
    assert.ok(
      body.results.some((r) => r.kind === "city" && r.countryCode === expectedCountryCode),
      `Expected worldwide city match for "${q}" in ${expectedCountryCode}`
    );
  }
});

test("handles Worldwide and Remote presets and optional exclusion flags", async () => {
  const worldwide = await fetchLocations("q=Worldwide&limit=5");
  assert.equal(worldwide.status, 200);
  assert.equal(worldwide.body.results[0]?.kind, "worldwide");
  assert.equal(worldwide.body.results[0]?.label, "Worldwide");
  assert.equal(worldwide.body.results[0]?.countryCode, "");

  const remote = await fetchLocations("q=Remote&limit=5");
  assert.equal(remote.status, 200);
  assert.equal(remote.body.results[0]?.kind, "remote");
  assert.equal(remote.body.results[0]?.label, "Remote");
  assert.equal(remote.body.results[0]?.countryCode, "");

  const withoutPresets = await fetchLocations("q=Worldwide&includeWorldwide=false&includeRemote=false");
  assert.equal(withoutPresets.status, 200);
  assert.equal(
    withoutPresets.body.results.some((r) => r.kind === "worldwide" || r.kind === "remote"),
    false
  );
});

test("handles empty queries, invalid limits, and non-matching queries gracefully", async () => {
  const empty = await fetchLocations("q=&limit=6");
  assert.equal(empty.status, 200);
  assert.equal(empty.body.results.length, 6);
  assert.ok(empty.body.results.some((r) => r.kind === "worldwide"));
  assert.ok(empty.body.results.some((r) => r.city === "Mexico City"));

  const unmatched = await fetchLocations("q=zzzzzz99999notaplace");
  assert.equal(unmatched.status, 200);
  assert.deepEqual(unmatched.body.results, []);
  assert.equal(unmatched.body.total, 0);

  const badLimits = await Promise.all([
    fetchLocations("q=Mexico&limit=-10"),
    fetchLocations("q=Mexico&limit=abc"),
    fetchLocations("q=a&limit=9999"),
  ]);
  for (const res of badLimits) {
    assert.equal(res.status, 200);
    assert.ok(res.body.results.length >= 1);
    assert.ok(res.body.results.length <= 50);
  }

  const punctuationOnly = await fetchLocations(`q=${encodeURIComponent("   !!!   ")}`);
  assert.equal(punctuationOnly.status, 200);
  assert.ok(Array.isArray(punctuationOnly.body.results));
});

test("single-letter prefix, country+cities ordering, and kinds=city filtering work cleanly", async () => {
  const spain = await fetchLocations("q=Spain&limit=8");
  assert.equal(spain.status, 200);
  assert.equal(spain.body.results[0]?.kind, "country");
  assert.equal(spain.body.results[0]?.countryCode, "ES");
  assert.ok(
    spain.body.results.some((r) => r.kind === "city" && r.city === "Madrid" && r.countryCode === "ES"),
    "Expected Madrid surfaced when searching Spain"
  );

  const mexico = await fetchLocations("q=Mexico&limit=8");
  assert.equal(mexico.status, 200);
  assert.equal(mexico.body.results[0]?.kind, "country");
  assert.equal(mexico.body.results[0]?.countryCode, "MX");
  assert.ok(
    mexico.body.results.some((r) => r.kind === "city" && r.city === "Mexico City"),
    "Expected Mexico City surfaced when searching Mexico"
  );

  const singleLetter = await fetchLocations("q=M&limit=10");
  assert.equal(singleLetter.status, 200);
  assert.ok(singleLetter.body.results.length > 0);
  assert.ok(
    singleLetter.body.results.some((r) => r.countryCode === "MX"),
    "Expected Mexico or Mexican hub on single-letter 'M'"
  );

  const citiesOnly = await fetchLocations("q=Spain&kinds=city&limit=5");
  assert.equal(citiesOnly.status, 200);
  assert.ok(citiesOnly.body.results.length > 0);
  assert.ok(citiesOnly.body.results.every((r) => r.kind === "city"));
});

test("Guadalajara, Querétaro, multi-word, and region queries rank accurately", async () => {
  const gdl = await fetchLocations("q=Guadalajara&limit=8");
  assert.equal(gdl.status, 200);
  assert.equal(gdl.body.results[0]?.city, "Guadalajara");
  assert.equal(gdl.body.results[0]?.countryCode, "MX");

  const qro = await fetchLocations(`q=${encodeURIComponent("Querétaro")}&limit=8`);
  assert.equal(qro.status, 200);
  assert.equal(qro.body.results[0]?.city, "Querétaro");
  assert.equal(qro.body.results[0]?.countryCode, "MX");

  const multiWord = await fetchLocations(`q=${encodeURIComponent("Guadalajara Jalisco")}&limit=8`);
  assert.equal(multiWord.status, 200);
  assert.equal(multiWord.body.results[0]?.city, "Guadalajara");
  assert.equal(multiWord.body.results[0]?.countryCode, "MX");

  const austinTx = await fetchLocations(`q=${encodeURIComponent("Austin Texas")}&limit=8`);
  assert.equal(austinTx.status, 200);
  assert.equal(austinTx.body.results[0]?.city, "Austin");
  assert.equal(austinTx.body.results[0]?.countryCode, "US");

  const sanFran = await fetchLocations(`q=${encodeURIComponent("San Francisco")}&limit=8`);
  assert.equal(sanFran.status, 200);
  assert.equal(sanFran.body.results[0]?.city, "San Francisco");
  assert.equal(sanFran.body.results[0]?.countryCode, "US");

  const region = await fetchLocations("q=Jalisco&limit=8");
  assert.equal(region.status, 200);
  assert.ok(
    region.body.results.some((r) => r.city === "Guadalajara" && r.countryCode === "MX"),
    "Expected Jalisco region query to surface Guadalajara"
  );
});

test("2-character prefix bucket index narrows candidate scans far below linear dataset size and stays fast after warm-up", () => {
  // Warm up index once
  searchWorldwideLocations({ q: "CDMX", limit: 12 });

  const queries = [
    "CDMX",
    "Ciudad de México",
    "Monterrey",
    "Guadalajara",
    "Querétaro",
    "San Francisco",
    "Spain",
    "Oaxaca",
    "Kyoto",
    "M",
    "zzzzzz99999notaplace",
  ];

  // Deterministic algorithmic check: prefix-indexed buckets scan a small fraction of all cities
  for (const q of queries) {
    const diag = getLocationIndexDiagnostics(q);
    assert.ok(diag.totalCities > 100_000, `Expected full worldwide city index, got ${diag.totalCities}`);
    assert.ok(diag.prefix2BucketCount > 200, `Expected populated 2-char prefix buckets, got ${diag.prefix2BucketCount}`);
    assert.ok(
      diag.candidateCount < diag.totalCities * 0.15,
      `Expected indexed lookup for "${q}" to scan < 15% of cities (${diag.candidateCount} / ${diag.totalCities})`
    );
  }
  assert.ok(
    getLocationIndexDiagnostics("zzzzzz99999notaplace").candidateCount < 500,
    "Expected unmatched prefix query to inspect near-zero candidates"
  );

  const iterations = 5;
  const start = performance.now();
  for (let i = 0; i < iterations; i++) {
    for (const q of queries) {
      const results = searchWorldwideLocations({ q, limit: 12 });
      if (q === "zzzzzz99999notaplace") {
        assert.equal(results.length, 0);
      } else {
        assert.ok(results.length > 0, `Expected non-empty results for "${q}"`);
      }
    }
  }
  const elapsedMs = performance.now() - start;
  const avgMs = elapsedMs / (iterations * queries.length);
  assert.ok(
    avgMs < 15,
    `Expected warm average query latency < 15ms (CI-safe ceiling), got ${avgMs.toFixed(3)}ms`
  );
});

test("buildInstantLocationFallback refreshes cleanly across queries and supports Spanish aliases and diacritics", () => {
  const empty = buildInstantLocationFallback({
    query: "",
    limit: 8,
    includeWorldwide: true,
    includeRemote: true,
  });
  assert.equal(empty[0]?.kind, "worldwide");
  assert.equal(empty[1]?.kind, "remote");

  const cdmx = buildInstantLocationFallback({ query: "CDMX", limit: 8 });
  assert.equal(cdmx[0]?.city, "Mexico City");
  assert.equal(cdmx[0]?.countryCode, "MX");

  const ciudadDeMexico = buildInstantLocationFallback({ query: "Ciudad de México", limit: 8 });
  assert.equal(ciudadDeMexico[0]?.city, "Mexico City");
  assert.equal(ciudadDeMexico[0]?.countryCode, "MX");

  const monterrey = buildInstantLocationFallback({ query: "Monterrey", limit: 8 });
  assert.equal(monterrey[0]?.city, "Monterrey");
  assert.equal(monterrey[0]?.countryCode, "MX");

  const monPrefix = buildInstantLocationFallback({ query: "Mon", limit: 8 });
  assert.equal(monPrefix[0]?.city, "Monterrey");
  assert.equal(monPrefix[0]?.countryCode, "MX");

  const guadalajara = buildInstantLocationFallback({ query: "Guadalajara", limit: 8 });
  assert.equal(guadalajara[0]?.city, "Guadalajara");
  assert.equal(guadalajara[0]?.countryCode, "MX");

  const queretaro = buildInstantLocationFallback({ query: "Querétaro", limit: 8 });
  assert.equal(queretaro[0]?.city, "Querétaro");
  assert.equal(queretaro[0]?.countryCode, "MX");

  const spain = buildInstantLocationFallback({ query: "España", limit: 8 });
  assert.equal(spain[0]?.kind, "country");
  assert.equal(spain[0]?.countryCode, "ES");

  // Unlisted city returns empty instant fallback (never stale prior suggestions)
  const oaxaca = buildInstantLocationFallback({ query: "Oaxaca", limit: 8 });
  assert.deepEqual(oaxaca, []);

  // Respects kind and preset exclusions
  const citiesOnly = buildInstantLocationFallback({
    query: "",
    limit: 6,
    includeWorldwide: false,
    includeRemote: false,
    kinds: ["city"],
  });
  assert.ok(citiesOnly.length > 0);
  assert.ok(citiesOnly.every((item) => item.kind === "city"));
});

test("LocationSearchInput always refreshes instant fallback instead of freezing on stale previous results", () => {
  const src = readFileSync(
    join(process.cwd(), "src", "components", "geo", "LocationSearchInput.tsx"),
    "utf8"
  );
  assert.ok(
    src.includes("buildInstantLocationFallback"),
    "LocationSearchInput must compute fresh suggestions via buildInstantLocationFallback"
  );
  assert.equal(
    /prev\.length\s*>\s*0\s*\?\s*prev/.test(src),
    false,
    "LocationSearchInput must not freeze results on stale prev.length > 0 state while fetching"
  );
});
