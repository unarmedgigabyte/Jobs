import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { handleGetLocations } from "../src/lib/locations-handler";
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
