import test from "node:test";
import assert from "node:assert/strict";
import { createTorreAdapter } from "../src/lib/discovery/adapters/latam-feeds";
import { WorkdayJobAdapter } from "../src/lib/discovery/adapters/workday";
import { SmartRecruitersJobAdapter } from "../src/lib/discovery/adapters/smartrecruiters";
import { SafranDrupalJobAdapter } from "../src/lib/discovery/adapters/safran-drupal";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as { React?: typeof React }).React = React;
import { normalizeToDbJobPosting } from "../src/lib/discovery/normalize";
import { mapJobPostingRow } from "../src/lib/public-jobs";
import { extractStructuredJobSections } from "../src/lib/job-description";
import { JobBoardDetail } from "../src/components/dashboard/JobBoardDetail";
import { buildKeywordChecklist, extractKeywordsFromJob } from "../src/lib/llm/tailoring-engine";
import type { TableRow } from "../src/lib/db-types";
import type { JobPosting } from "../src/lib/types";

const NOW = new Date("2026-12-01T12:00:00.000Z");

test("Slice 1.1: TorreAdapter fetches full opportunity details and drops rows when detail fetch fails", async () => {
  const adapter = createTorreAdapter({ now: () => NOW });

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("search.torre.co/opportunities/_search")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: "torre-full-1",
              objective: "Senior Data Analyst",
              status: "open",
              locations: ["Mexico City, Mexico"],
              remote: false,
              organizations: [{ name: "Fintech MX" }],
              tagline: "Short 1-line tagline",
              created: "2026-11-28T00:00:00Z",
            },
            {
              id: "torre-fail-2",
              objective: "Analytics Engineer",
              status: "open",
              locations: ["Mexico City, Mexico"],
              remote: true,
              organizations: [{ name: "Broken Co" }],
              tagline: "Tagline only",
              created: "2026-11-28T00:00:00Z",
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("torre.co/api/suite/opportunities/torre-full-1")) {
      return new Response(
        JSON.stringify({
          objective: "Senior Data Analyst",
          details: [
            { code: "responsibilities", content: "Build SQL and dbt models for executive reporting." },
            { code: "requirements", content: "3+ years with Python, BigQuery, and Looker." },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("torre.co/api/suite/opportunities/torre-fail-2")) {
      return new Response("Upstream Error", { status: 500 });
    }
    return new Response("Not Found", { status: 404 });
  };

  const res = await adapter.fetchJobs({ query: "data analyst", fetchImpl: mockFetch });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;

  assert.equal(res.jobs.length, 1, "failed detail fetch must not emit a title/tagline-only row");
  assert.equal(res.jobs[0].id, "torre-full-1");
  assert.ok(res.jobs[0].content?.includes("Build SQL and dbt models"));
  assert.ok(res.jobs[0].content?.includes("Python, BigQuery, and Looker"));
});

test("Slice 1.2: WorkdayJobAdapter and SmartRecruitersJobAdapter drop postings when detail fetch fails instead of writing title-only rows", async () => {
  const wd = new WorkdayJobAdapter({
    id: "bbva-wd",
    name: "BBVA",
    sector: "data",
    country: "Mexico",
    tenant: "bbva",
    site: "BBVA",
    dataCenter: "wd3",
  });

  const wdFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") {
      return new Response(
        JSON.stringify({
          total: 2,
          jobPostings: [
            { title: "Data Analyst", externalPath: "/job/CDMX/DA_1", locationsText: "Mexico City, Mexico" },
            { title: "Broken Detail Role", externalPath: "/job/CDMX/Broken_2", locationsText: "Mexico City, Mexico" },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.includes("DA_1")) {
      return new Response(
        JSON.stringify({
          jobPostingInfo: {
            jobDescription: "<h3>Responsibilities</h3><ul><li>Build SQL dashboards</li></ul>",
            startDate: "2026-11-25",
          },
        }),
        { status: 200 }
      );
    }
    return new Response("Timeout", { status: 504 });
  };

  const wdRes = await wd.fetchJobs({ fetchImpl: wdFetch });
  assert.equal(wdRes.status, "ok");
  if (wdRes.status !== "ok") return;
  assert.equal(wdRes.jobs.length, 1);
  assert.equal(wdRes.jobs[0].title, "Data Analyst");
  assert.ok(wdRes.jobs[0].content?.includes("Build SQL dashboards"));

  const sr = new SmartRecruitersJobAdapter({
    id: "sr-test",
    name: "TestCo",
    sector: "tech",
    country: "Mexico",
    companyId: "testco",
  });

  const srFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/postings?limit=100&offset=0")) {
      return new Response(
        JSON.stringify({
          totalFound: 2,
          content: [
            { id: "sr-1", name: "Backend Engineer", location: { city: "Monterrey", country: "mx" } },
            { id: "sr-2", name: "Failing Detail Engineer", location: { city: "Monterrey", country: "mx" } },
          ],
        }),
        { status: 200 }
      );
    }
    if (url.endsWith("/postings/sr-1")) {
      return new Response(
        JSON.stringify({
          jobAd: {
            sections: {
              jobDescription: { title: "Responsibilities", text: "<p>Design TypeScript APIs</p>" },
            },
          },
        }),
        { status: 200 }
      );
    }
    return new Response("Error", { status: 502 });
  };

  const srRes = await sr.fetchJobs({ fetchImpl: srFetch });
  assert.equal(srRes.status, "ok");
  if (srRes.status !== "ok") return;
  assert.equal(srRes.jobs.length, 1);
  assert.equal(srRes.jobs[0].id, "sr-1");
});

test("Slice 1.3: SafranDrupalJobAdapter fetches detail pages for full descriptions and skips failed detail fetches", async () => {
  const safran = new SafranDrupalJobAdapter({ sector: "Aerospace", country: "Mexico" });
  const safranFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/jobs?page=0")) {
      return new Response(
        `<html><body>
          <a href="https://www.safran-group.com/jobs/mexico/quality-engineer-101">Quality Engineer</a>
          <a href="https://www.safran-group.com/jobs/mexico/broken-role-102">Broken Role</a>
        </body></html>`,
        { status: 200 }
      );
    }
    if (url.includes("/jobs?page=")) {
      return new Response("<html><body></body></html>", { status: 200 });
    }
    if (url.endsWith("quality-engineer-101")) {
      return new Response(
        `<html><body><main>
          <h2>Responsibilities</h2>
          <ul><li>Lead AS9100 quality audits and root-cause analysis.</li></ul>
          <h2>Requirements</h2>
          <ul><li>Bachelor in Industrial Engineering and 3+ years in aerospace manufacturing.</li></ul>
        </main></body></html>`,
        { status: 200 }
      );
    }
    return new Response("Server Error", { status: 500 });
  };

  const res = await safran.fetchJobs({ fetchImpl: safranFetch });
  assert.equal(res.status, "ok");
  if (res.status !== "ok") return;
  assert.equal(res.jobs.length, 1);
  assert.equal(res.jobs[0].id, "101");
  assert.ok(res.jobs[0].content?.includes("AS9100 quality audits"));
});

test("Slice 1.4: normalizeToJobPostingRow preserves safe semantic HTML headings and lists in raw_text", () => {
  const row = normalizeToDbJobPosting(
    {
      id: "html-1",
      title: "Data Engineer",
      company: "Kavak",
      location: "Mexico City, Mexico",
      url: "https://jobs.example.com/1",
      departments: [],
      postedAt: "2026-11-30T00:00:00Z",
      content:
        "<script>alert(1)</script><h3>Responsibilities</h3><ul><li>Build dbt &amp; SQL pipelines</li></ul><h3>Requirements</h3><p>3+ years Python</p>",
    },
    { source: "greenhouse", now: NOW }
  );
  assert.ok(row);
  assert.ok(!row.raw_text.includes("<script>"));
  assert.ok(row.raw_text.includes("<h3>Responsibilities</h3>"));
  assert.ok(row.raw_text.includes("<ul><li>Build dbt & SQL pipelines</li></ul>"));
});

test("Slice 2.1: mapJobPostingRow preserves semantic HTML in descriptionHtml while keeping plain description", () => {
  const dbRow: TableRow<"job_postings"> = {
    id: "job-html-1",
    source: "greenhouse",
    source_url: "https://boards.greenhouse.io/acme/jobs/1",
    title: "Analytics Engineer",
    company: "Acme MX",
    location: "Mexico City, Mexico",
    country_code: "MX",
    sector: "data",
    hub: "cdmx",
    workplace_type: "hybrid",
    employment_type: "Full-time",
    requires_citizenship: [],
    itar_restricted: false,
    required_skills: ["SQL", "dbt"],
    experience_years: 3,
    raw_text:
      "<script>bad()</script><h3>Responsibilities</h3><ul><li>Build dbt models</li></ul><h3>Requirements</h3><ul><li>3+ years SQL</li></ul>",
    status: "active",
    posted_at: "2026-11-30T00:00:00Z",
    first_seen_at: "2026-11-30T00:00:00Z",
    last_seen_at: "2026-12-01T00:00:00Z",
    freshness_verdict: "fresh",
    submitted_by_user_id: null,
    created_at: "2026-11-30T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };

  const mapped = mapJobPostingRow(dbRow);
  assert.ok(!mapped.description?.includes("<h3>"), "plain description stays plain text");
  assert.ok(mapped.descriptionHtml?.includes("<h3>Responsibilities</h3>"));
  assert.ok(mapped.descriptionHtml?.includes("<ul><li>Build dbt models</li></ul>"));
  assert.ok(!mapped.descriptionHtml?.includes("<script>"));
});

test("Slice 2.2: extractStructuredJobSections classifies EN and ES HTML + plain-text JDs into 4 scannable blocks and collapses boilerplate", () => {
  const enHtml = `
    <h3>About Us</h3>
    <p>Acme is a global leader transforming payments across Latin America.</p>
    <h3>What You'll Do</h3>
    <ul>
      <li>Design and maintain Snowflake data warehouses and dbt pipelines.</li>
      <li>Partner with product teams on A/B testing metrics.</li>
    </ul>
    <h3>Requirements</h3>
    <ul>
      <li>4+ years of experience with SQL, Python, and Airflow.</li>
    </ul>
    <h3>Nice to Have</h3>
    <ul>
      <li>Experience with Looker or Kubernetes.</li>
    </ul>
    <h3>Compensation &amp; Benefits</h3>
    <ul>
      <li>Competitive salary, equity, and major medical insurance.</li>
    </ul>
    <p>Acme is an equal opportunity employer without regard to race or gender.</p>
  `;

  const enSummary = extractStructuredJobSections(enHtml);
  assert.equal(enSummary.hasStructuredBullets, true);
  assert.deepEqual(
    enSummary.sections.map((s) => s.title),
    ["Tasks / Responsibilities", "Requirements", "Nice to Have", "Compensation & Benefits"]
  );
  assert.equal(enSummary.sections[0].bullets.length, 2);
  assert.ok(enSummary.sections[1].bullets[0].includes("SQL, Python, and Airflow"));
  assert.ok(enSummary.sections[2].bullets[0].includes("Looker"));
  assert.ok(enSummary.sections[3].bullets[0].includes("Competitive salary"));
  assert.ok(enSummary.boilerplateCount >= 1);

  const esPlain = `
    Somos una empresa líder en tecnología financiera en México.
    Funciones principales:
    - Desarrollar modelos en SQL y Python para análisis de riesgo.
    Requisitos indispensables:
    - 3+ años de experiencia con Power BI y BigQuery.
    Deseables:
    - Conocimientos en Terraform o Docker.
    Prestaciones:
    - Seguro de gastos médicos mayores y vales de despensa.
  `;
  const esSummary = extractStructuredJobSections(esPlain);
  assert.equal(esSummary.hasStructuredBullets, true);
  assert.equal(esSummary.sections.length, 4);
  assert.ok(esSummary.sections[0].bullets[0].includes("SQL y Python"));
  assert.ok(esSummary.sections[1].bullets[0].includes("Power BI y BigQuery"));
  assert.ok(esSummary.sections[2].bullets[0].includes("Terraform"));
  assert.ok(esSummary.sections[3].bullets[0].includes("vales de despensa"));
});

test("Slice 3: JobBoardDetail renders scannable zero-AI bullet blocks from descriptionHtml and collapses full description under Show full original description", () => {
  const job: JobPosting = {
    id: "job-ui-1",
    title: "Senior Data Engineer",
    company: "Fintech MX",
    location: "Mexico City, Mexico",
    countryCode: "MX",
    remote: false,
    workplaceType: "hybrid",
    source: "greenhouse",
    postedAt: "2026-11-30T00:00:00Z",
    firstSeenAt: "2026-11-30T00:00:00Z",
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: ["Snowflake", "dbt"],
    requiredSkills: ["Snowflake", "dbt"],
    description: "Build Snowflake pipelines. Equal opportunity employer.",
    descriptionHtml: [
      "<h3>About Us</h3><p>Fintech MX is a leading payments company.</p>",
      "<h3>Responsibilities</h3><ul><li>Build Snowflake and dbt pipelines.</li></ul>",
      "<h3>Requirements</h3><ul><li>4+ years with SQL and Python.</li></ul>",
      "<h3>Nice to Have</h3><ul><li>Kubernetes experience.</li></ul>",
      "<h3>Benefits</h3><ul><li>Major medical insurance and equity.</li></ul>",
      "<p>Equal opportunity employer without regard to race.</p>",
    ].join("\n"),
    url: "https://boards.greenhouse.io/fintech/jobs/1",
  };

  const html = renderToStaticMarkup(
    React.createElement(JobBoardDetail, {
      job,
      allJobs: [job],
      onBack: () => {},
      isGuest: true,
    })
  );

  assert.ok(html.includes("Tasks / Responsibilities"));
  assert.ok(html.includes("Requirements"));
  assert.ok(html.includes("Nice to Have"));
  assert.ok(html.includes("Compensation &amp; Benefits") || html.includes("Compensation & Benefits"));
  assert.ok(html.includes("Build Snowflake and dbt pipelines."));
  assert.ok(html.includes("Show full original description"));
  // Boilerplate is collapsed by default until toggled
  assert.ok(!html.includes("Equal opportunity employer without regard to race."));
});

test("Slice 4.1: extractKeywordsFromJob unifies catalog, domain standards, bilingual EN/ES aliases, and dynamic requirement-section tech phrases", () => {
  const spanishJob: Partial<JobPosting> = {
    title: "Ingeniero de Datos",
    description: "Requisitos: modelado de datos, pruebas A/B, microservicios, gobierno de datos, DuckDB, Dagster, ClickHouse.",
    descriptionHtml: `
      <h3>Responsabilidades</h3>
      <ul><li>Diseñar flujos de información.</li></ul>
      <h3>Requisitos</h3>
      <ul>
        <li>Experiencia en modelado de datos, pruebas A/B, microservicios y gobierno de datos.</li>
        <li>Experiencia con DuckDB, Dagster, ClickHouse y LangChain.</li>
      </ul>
    `,
  };

  const keywords = extractKeywordsFromJob(spanishJob);
  assert.ok(keywords.includes("Data Modeling"), "should match bilingual alias 'modelado de datos'");
  assert.ok(keywords.includes("A/B Testing"), "should match bilingual alias 'pruebas A/B'");
  assert.ok(keywords.includes("Microservices"), "should match bilingual alias 'microservicios'");
  assert.ok(keywords.includes("Data Governance"), "should match bilingual alias 'gobierno de datos'");
  assert.ok(keywords.some((k) => k.toLowerCase() === "duckdb"), "should extract dynamic tool DuckDB");
  assert.ok(keywords.some((k) => k.toLowerCase() === "dagster"), "should extract dynamic tool Dagster");
  assert.ok(keywords.some((k) => k.toLowerCase() === "clickhouse"), "should extract dynamic tool ClickHouse");
});

test("Slice 4.2: buildKeywordChecklist surfaces missing keywords reliably with zero AI Connection", () => {
  const checklist = buildKeywordChecklist(
    {
      content: "Data Analyst skilled in SQL, Python, and modelado de datos.",
      parsedSkills: ["SQL", "Python"],
    },
    {
      title: "Senior Analytics Engineer",
      description:
        "Requirements: 4+ years with SQL, dbt, Snowflake, Looker, Data Modeling, and A/B Testing.",
      descriptionHtml: `
        <h3>Requirements</h3>
        <ul>
          <li>4+ years with SQL, dbt, Snowflake, Looker, Data Modeling, and A/B Testing.</li>
          <li>Experience with Dagster and Grafana.</li>
        </ul>
      `,
    }
  );

  assert.ok(checklist.presentKeywords.includes("SQL"));
  assert.ok(checklist.presentKeywords.includes("Data Modeling"), "bilingual alias in CV should count as present");
  assert.ok(checklist.missingKeywords.includes("dbt"));
  assert.ok(checklist.missingKeywords.includes("Snowflake"));
  assert.ok(checklist.missingKeywords.includes("Looker"));
  assert.ok(checklist.missingKeywords.includes("A/B Testing"));
  assert.ok(checklist.missingKeywords.some((k) => k.toLowerCase() === "dagster"));
  assert.ok(checklist.missingKeywords.length >= 5);
});
