import test from "node:test";
import assert from "node:assert/strict";
import {
  getAllSectors,
  getEnabledSectors,
  getSectorById,
  getMexicoHubs,
  getHubById,
  getHubName,
  normalizeSectorId,
  normalizeHubId,
  classifyJobHub,
  classifyJobSector,
  classifyJobSectorAndHub,
} from "../src/lib/sectors";

test("sector config activates data and tech while keeping aerospace and automotive dormant", () => {
  const allSectors = getAllSectors();
  const enabledSectors = getEnabledSectors();

  assert.deepEqual(
    enabledSectors.map((s) => s.id),
    ["data", "tech"]
  );

  const byId = new Map(allSectors.map((s) => [s.id, s]));
  assert.equal(byId.get("data")?.enabled, true);
  assert.equal(byId.get("data")?.name, "Data & Analytics");
  assert.equal(byId.get("tech")?.enabled, true);
  assert.equal(byId.get("tech")?.name, "Software & Tech");
  assert.equal(byId.get("aerospace")?.enabled, false);
  assert.equal(byId.get("automotive")?.enabled, false);
  assert.equal(byId.has("software"), false);

  const dataKeywords = new Set(
    (byId.get("data")?.defaultKeywords ?? []).map((kw) => kw.toLowerCase())
  );
  for (const required of [
    "sql",
    "python",
    "power bi",
    "tableau",
    "looker",
    "excel",
    "dbt",
    "etl",
    "bigquery",
    "snowflake",
  ]) {
    assert.ok(
      dataKeywords.has(required),
      `Expected Data & Analytics keywords to include "${required}"`
    );
  }

  // Legacy "software" alias resolves to canonical "tech"
  assert.equal(getSectorById("software")?.id, "tech");
  assert.equal(normalizeSectorId("software"), "tech");
  assert.equal(normalizeSectorId("Data & Analytics"), "data");
  assert.equal(normalizeSectorId(""), null);
});

test("unified Mexico Hubs have canonical unique IDs with zero duplicates across sectors", () => {
  const hubs = getMexicoHubs();
  assert.deepEqual(
    hubs.map((h) => h.id),
    ["remote_mx_latam", "cdmx", "monterrey", "guadalajara", "queretaro", "other_mx"]
  );

  const hubIds = hubs.map((h) => h.id);
  assert.equal(new Set(hubIds).size, hubIds.length);

  // Across all sectors (including dormant ones), every sector's hub list has unique IDs
  // and no hub ID is redefined inconsistently across sectors.
  const allSectors = getAllSectors();
  const seenAcrossSectors = new Map<string, string>();
  for (const sector of allSectors) {
    const localIds = new Set<string>();
    for (const hub of sector.hubs) {
      assert.equal(
        localIds.has(hub.id),
        false,
        `Duplicate hub id "${hub.id}" inside sector "${sector.id}"`
      );
      localIds.add(hub.id);
      if (seenAcrossSectors.has(hub.id)) {
        assert.equal(
          seenAcrossSectors.get(hub.id),
          hub.name,
          `Hub id "${hub.id}" has conflicting names across sectors`
        );
      } else {
        seenAcrossSectors.set(hub.id, hub.name);
      }
    }
  }

  assert.equal(getHubById("queretaro")?.name, "Querétaro");
  assert.equal(getHubName("remote_mx_latam"), "Remote (Mexico/LatAm)");
  assert.equal(normalizeHubId("nuevo_leon"), "monterrey");
  assert.equal(normalizeHubId("cdmx_central"), "cdmx");
  assert.equal(normalizeHubId("remote"), "remote_mx_latam");
  assert.equal(normalizeHubId("Querétaro"), "queretaro");
});

test("classifyJobHub and classifyJobSector classify Mexico Data & Tech postings cleanly", () => {
  assert.equal(classifyJobHub("Remote - Mexico / LatAm", "remote"), "remote_mx_latam");
  assert.equal(classifyJobHub("Ciudad de México, Mexico", "hybrid"), "cdmx");
  assert.equal(classifyJobHub("San Pedro Garza García, Nuevo León", "onsite"), "monterrey");
  assert.equal(classifyJobHub("Zapopan, Jalisco", "hybrid"), "guadalajara");
  assert.equal(classifyJobHub("Querétaro, QRO", "onsite"), "queretaro");
  assert.equal(classifyJobHub("Mérida, Yucatán, Mexico", "onsite"), "other_mx");
  assert.equal(classifyJobHub("Mexico", "remote"), "remote_mx_latam");
  // "pdf" must not match "df" (CDMX)
  assert.equal(classifyJobHub("Puebla (PDF brochure)", "onsite"), "other_mx");

  assert.equal(
    classifyJobSector({
      title: "Senior Analytics Engineer",
      description: "Build dbt models in BigQuery and Snowflake with SQL, Python, Airflow, and Looker.",
    }),
    "data"
  );

  assert.equal(
    classifyJobSector({
      title: "Full Stack Software Engineer",
      description: "TypeScript, React, Next.js, Node.js, PostgreSQL, AWS, Docker.",
    }),
    "tech"
  );

  // Dormant aerospace role should not be misclassified into active data/tech when enabledOnly=true
  assert.equal(
    classifyJobSector({
      title: "Aerospace Propulsion Manufacturing Engineer",
      description: "AS9100, NADCAP, CATIA V5, GD&T turbine blades.",
    }),
    null
  );

  assert.equal(
    classifyJobSector(
      {
        title: "Aerospace Propulsion Manufacturing Engineer",
        description: "AS9100, NADCAP, CATIA V5, GD&T turbine blades.",
      },
      { enabledOnly: false }
    ),
    "aerospace"
  );

  const combined = classifyJobSectorAndHub({
    title: "BI Analyst (Power BI & SQL)",
    location: "Remote - LATAM",
    workplaceType: "remote",
    description: "SQL, Power BI, DAX, Excel, ETL pipelines.",
  });
  assert.deepEqual(combined, { sector: "data", hub: "remote_mx_latam" });
});
