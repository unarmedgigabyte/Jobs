import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildClipJobPayload,
  extractJobPostingFromPage,
  mergeExtractedJobFrames,
} from "../extension/lib/clipper.js";

interface MockElementSpec {
  selector: string;
  textContent?: string;
  innerText?: string;
  attrs?: Record<string, string>;
}

function createMockDocument({
  url,
  title = "",
  jsonLdScripts = [],
  meta = {},
  canonicalUrl = "",
  elements = [],
}: {
  url: string;
  title?: string;
  jsonLdScripts?: string[];
  meta?: Record<string, string>;
  canonicalUrl?: string;
  elements?: MockElementSpec[];
}) {
  const makeEl = (spec: {
    textContent?: string;
    innerText?: string;
    attrs?: Record<string, string>;
  }) => ({
    textContent: spec.textContent ?? "",
    innerText: spec.innerText ?? spec.textContent ?? "",
    getAttribute(name: string) {
      return spec.attrs?.[name] ?? null;
    },
  });

  const scriptEls = jsonLdScripts.map((raw) => makeEl({ textContent: raw }));

  const findAll = (selector: string) => {
    if (selector === 'script[type="application/ld+json"]') {
      return scriptEls;
    }
    if (selector === 'link[rel="canonical"]' && canonicalUrl) {
      return [makeEl({ attrs: { href: canonicalUrl } })];
    }
    const metaPropMatch = selector.match(/^meta\[property="([^"]+)"\]$/);
    if (metaPropMatch && metaPropMatch[1] in meta) {
      return [makeEl({ attrs: { content: meta[metaPropMatch[1]] } })];
    }
    const metaNameMatch = selector.match(/^meta\[name="([^"]+)"\]$/);
    if (metaNameMatch && metaNameMatch[1] in meta) {
      return [makeEl({ attrs: { content: meta[metaNameMatch[1]] } })];
    }

    const selectors = selector.split(",").map((s) => s.trim());
    const matches = [];
    for (const spec of elements) {
      if (selectors.includes(spec.selector)) {
        matches.push(makeEl(spec));
      }
    }
    return matches;
  };

  return {
    title,
    location: { href: url },
    querySelectorAll(selector: string) {
      return findAll(selector);
    },
    querySelector(selector: string) {
      return findAll(selector)[0] ?? null;
    },
  };
}

test("Slice 4: extractJobPostingFromPage is 100% self-contained for chrome.scripting.executeScript", () => {
  // Load raw browser JS source (untranspiled) and extract the function alone
  // into an isolated scope with zero outer module bindings.
  const rawSource = readFileSync(
    path.join(process.cwd(), "extension", "lib", "clipper.js"),
    "utf8"
  );
  const startIdx = rawSource.indexOf("export function extractJobPostingFromPage");
  const nextExportIdx = rawSource.indexOf("\nexport function buildClipJobPayload", startIdx);
  assert.ok(startIdx >= 0 && nextExportIdx > startIdx);
  const fnSource = rawSource
    .slice(startIdx, nextExportIdx)
    .replace(/^export\s+/, "");
  const isolatedFn = new Function(
    `"use strict"; ${fnSource}; return extractJobPostingFromPage;`
  )() as typeof extractJobPostingFromPage;

  const doc = createMockDocument({
    url: "https://boards.greenhouse.io/acme/jobs/101",
    jsonLdScripts: [
      JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", name: "Acme" },
          {
            "@type": "JobPosting",
            title: "Senior Data Engineer",
            hiringOrganization: { "@type": "Organization", name: "Acme Corp" },
            jobLocation: {
              "@type": "Place",
              address: {
                addressLocality: "Mexico City",
                addressRegion: "CDMX",
                addressCountry: "MX",
              },
            },
            jobLocationType: "TELECOMMUTE",
            datePosted: "2026-11-28",
            description:
              "<p>Build <strong>BigQuery</strong> &amp; dbt pipelines.</p><ul><li>Python &amp; SQL</li></ul>",
            url: "https://boards.greenhouse.io/acme/jobs/101",
          },
        ],
      }),
    ],
  });

  const result = isolatedFn(doc, "https://boards.greenhouse.io/acme/jobs/101");
  assert.equal(result.method, "json-ld");
  assert.equal(result.source, "greenhouse");
  assert.equal(result.title, "Senior Data Engineer");
  assert.equal(result.company, "Acme Corp");
  assert.equal(result.location, "Mexico City, CDMX, MX (Remote)");
  assert.equal(result.postedAt, "2026-11-28");
  assert.equal(result.remote, true);
  assert.ok(result.description.includes("Build BigQuery & dbt pipelines."));
  assert.ok(result.description.includes("Python & SQL"));
  assert.ok(!result.description.includes("<p>"));
});

test("Slice 4: handles root-array JSON-LD with @type array", () => {
  const doc = createMockDocument({
    url: "https://jobs.lever.co/kavak/abc-123",
    jsonLdScripts: [
      JSON.stringify([
        { "@type": "BreadcrumbList" },
        {
          "@type": ["JobPosting"],
          name: "Analytics Engineer",
          hiringOrganization: "Kavak",
          jobLocation: [
            { address: { addressLocality: "Monterrey", addressCountry: "MX" } },
          ],
          datePosted: "2026-11-25T10:00:00Z",
          description: "Own Snowflake data models.",
        },
      ]),
    ],
  });

  const result = extractJobPostingFromPage(doc, doc.location.href);
  assert.equal(result.method, "json-ld");
  assert.equal(result.source, "lever");
  assert.equal(result.title, "Analytics Engineer");
  assert.equal(result.company, "Kavak");
  assert.equal(result.location, "Monterrey, MX");
  assert.equal(result.postedAt, "2026-11-25T10:00:00Z");
  assert.equal(result.description, "Own Snowflake data models.");
});

test("Slice 4: extracts live DOM from logged-in/bot-protected portals (LinkedIn, Indeed, Glassdoor, OCCMundial, Computrabajo)", () => {
  // LinkedIn logged-in job view
  const linkedinDoc = createMockDocument({
    url: "https://www.linkedin.com/jobs/view/4012345678/",
    elements: [
      {
        selector: ".job-details-jobs-unified-top-card__job-title",
        textContent: "Staff Machine Learning Engineer",
      },
      {
        selector: ".job-details-jobs-unified-top-card__company-name a",
        textContent: "Mercado Libre",
      },
      {
        selector: ".jobs-unified-top-card__bullet",
        textContent: "Ciudad de México, México (Híbrido)",
      },
      {
        selector: "#job-details",
        textContent: "Lead ML ranking pipelines using Python, Spark, and BigQuery.",
      },
    ],
  });
  const li = extractJobPostingFromPage(linkedinDoc, linkedinDoc.location.href);
  assert.equal(li.source, "linkedin");
  assert.equal(li.method, "site-dom");
  assert.equal(li.title, "Staff Machine Learning Engineer");
  assert.equal(li.company, "Mercado Libre");
  assert.equal(li.location, "Ciudad de México, México (Híbrido)");
  assert.ok(li.description.includes("Spark, and BigQuery"));

  // Indeed
  const indeedDoc = createMockDocument({
    url: "https://mx.indeed.com/viewjob?jk=abcdef1234",
    elements: [
      {
        selector: '[data-testid="jobsearch-JobInfoHeader-title"]',
        textContent: "BI Analyst",
      },
      {
        selector: '[data-testid="inlineHeader-companyName"]',
        textContent: "Clip",
      },
      {
        selector: '[data-testid="inlineHeader-companyLocation"]',
        textContent: "Guadalajara, Jal.",
      },
      {
        selector: "#jobDescriptionText",
        textContent: "Build Looker dashboards and SQL KPIs.",
      },
    ],
  });
  const ind = extractJobPostingFromPage(indeedDoc, indeedDoc.location.href);
  assert.equal(ind.source, "indeed");
  assert.equal(ind.title, "BI Analyst");
  assert.equal(ind.company, "Clip");
  assert.equal(ind.location, "Guadalajara, Jal.");
  assert.ok(ind.description.includes("Looker dashboards"));

  // Glassdoor
  const glassdoorDoc = createMockDocument({
    url: "https://www.glassdoor.com.mx/job-listing/data-scientist-JV_IC123.htm",
    elements: [
      { selector: '[data-test="job-title"]', textContent: "Data Scientist" },
      { selector: '[data-test="employer-name"]', textContent: "Bitso" },
      { selector: '[data-test="location"]', textContent: "Remote - Mexico" },
      {
        selector: '[data-test="jobDescriptionContent"]',
        textContent: "Develop risk forecasting models in Python.",
      },
    ],
  });
  const gd = extractJobPostingFromPage(glassdoorDoc, glassdoorDoc.location.href);
  assert.equal(gd.source, "glassdoor");
  assert.equal(gd.title, "Data Scientist");
  assert.equal(gd.company, "Bitso");
  assert.equal(gd.location, "Remote - Mexico");

  // OCCMundial
  const occDoc = createMockDocument({
    url: "https://www.occ.com.mx/empleo/oferta/18881234",
    elements: [
      { selector: '[data-testid="job-title"]', textContent: "Ingeniero de Datos" },
      { selector: '[data-testid="company-name"]', textContent: "BBVA México" },
      { selector: '[data-testid="job-location"]', textContent: "CDMX" },
      {
        selector: '[data-testid="job-description"]',
        textContent: "Diseño de arquitectura ETL en AWS y PySpark.",
      },
    ],
  });
  const occ = extractJobPostingFromPage(occDoc, occDoc.location.href);
  assert.equal(occ.source, "occmundial");
  assert.equal(occ.title, "Ingeniero de Datos");
  assert.equal(occ.company, "BBVA México");
  assert.equal(occ.location, "CDMX");

  // Computrabajo
  const ctDoc = createMockDocument({
    url: "https://mx.computrabajo.com/ofertas-de-trabajo/oferta-de-trabajo-de-analista-123",
    elements: [
      { selector: "h1.title_offer", textContent: "Analista de Datos Senior" },
      { selector: ".info_company a", textContent: "Grupo Bimbo" },
      { selector: ".location", textContent: "Querétaro, Qro." },
      {
        selector: "div.box_detail",
        textContent: "Análisis de inventarios con Power BI y SQL Server.",
      },
    ],
  });
  const ct = extractJobPostingFromPage(ctDoc, ctDoc.location.href);
  assert.equal(ct.source, "computrabajo");
  assert.equal(ct.title, "Analista de Datos Senior");
  assert.equal(ct.company, "Grupo Bimbo");
  assert.equal(ct.location, "Querétaro, Qro.");
});

test("Slice 4: extracts live DOM from direct ATS pages (Greenhouse, Lever, Workday, Ashby, Workable)", () => {
  // Workday
  const wdDoc = createMockDocument({
    url: "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/CDMX/Data-Lead_JR123",
    elements: [
      {
        selector: '[data-automation-id="jobPostingHeader"]',
        textContent: "Data Platform Lead",
      },
      {
        selector: '[data-automation-id="locations"] dd',
        textContent: "Mexico City",
      },
      {
        selector: '[data-automation-id="postedOn"] dd',
        textContent: "Posted 2 Days Ago",
      },
      {
        selector: '[data-automation-id="jobPostingDescription"]',
        textContent: "Architect modern lakehouse infrastructure.",
      },
    ],
    meta: { "og:site_name": "Acme Global" },
  });
  const wd = extractJobPostingFromPage(wdDoc, wdDoc.location.href);
  assert.equal(wd.source, "workday");
  assert.equal(wd.title, "Data Platform Lead");
  assert.equal(wd.company, "Acme Global");
  assert.equal(wd.location, "Mexico City");
  assert.equal(wd.postedAt, "Posted 2 Days Ago");

  // Ashby
  const ashbyDoc = createMockDocument({
    url: "https://jobs.ashbyhq.com/ramp/role-999",
    elements: [
      {
        selector: "h1.ashby-job-posting-heading",
        textContent: "Analytics Engineer",
      },
      {
        selector: ".ashby-job-posting-brief-list",
        textContent: "Remote (LATAM)",
      },
      {
        selector: ".ashby-job-posting-description",
        textContent: "Partner with product teams on dbt metrics.",
      },
    ],
    meta: { "og:site_name": "Ramp" },
  });
  const ashby = extractJobPostingFromPage(ashbyDoc, ashbyDoc.location.href);
  assert.equal(ashby.source, "ashby");
  assert.equal(ashby.title, "Analytics Engineer");
  assert.equal(ashby.company, "Ramp");

  // Workable
  const workableDoc = createMockDocument({
    url: "https://apply.workable.com/konfio/j/AB123456/",
    elements: [
      { selector: '[data-ui="job-title"]', textContent: "Senior Backend Engineer" },
      { selector: '[data-ui="company-name"]', textContent: "Konfio" },
      { selector: '[data-ui="job-location"]', textContent: "CDMX, Mexico" },
      {
        selector: '[data-ui="job-description"]',
        textContent: "Build TypeScript & PostgreSQL fintech APIs.",
      },
    ],
  });
  const wk = extractJobPostingFromPage(workableDoc, workableDoc.location.href);
  assert.equal(wk.source, "workable");
  assert.equal(wk.title, "Senior Backend Engineer");
  assert.equal(wk.company, "Konfio");
  assert.equal(wk.location, "CDMX, Mexico");
});

test("Slice 4: falls back cleanly to OpenGraph / <title> / meta and validates clip payload", () => {
  const ogDoc = createMockDocument({
    url: "https://careers.nu.com.mx/openings/42?utm_source=test",
    title: "Principal Data Engineer at Nu Mexico | Careers",
    canonicalUrl: "https://careers.nu.com.mx/openings/42",
    meta: {
      "og:title": "Principal Data Engineer at Nu Mexico",
      "og:description": "Own streaming Kafka and Flink data pipelines across Mexico.",
      "og:site_name": "Nu Mexico",
    },
  });

  const og = extractJobPostingFromPage(ogDoc, ogDoc.location.href);
  assert.equal(og.method, "opengraph");
  assert.equal(og.title, "Principal Data Engineer");
  assert.equal(og.company, "Nu Mexico");
  assert.equal(og.url, "https://careers.nu.com.mx/openings/42");
  assert.ok(og.description.includes("Kafka and Flink"));

  const built = buildClipJobPayload(og, { location: "Mexico City (Remote)" });
  assert.equal(built.ok, true);
  assert.ok(built.payload);
  assert.equal(built.payload.location, "Mexico City (Remote)");

  const invalid = buildClipJobPayload({
    title: "",
    company: "Nu",
    url: "https://careers.nu.com.mx/openings/42",
    description: "Desc",
  });
  assert.equal(invalid.ok, false);
});

test("Slice 3 (Ticket #78): short og:description never preempts full live DOM / Shadow DOM description, and clean HTML headings/lists are preserved in descriptionHtml", () => {
  const fullHtml =
    "<h2>Responsibilities</h2><ul><li>Build <strong>dbt</strong> pipelines</li><li>Own Snowflake models</li></ul><h3>Requirements</h3><p>3+ years SQL &amp; Python</p><script>alert(1)</script>";

  const doc = createMockDocument({
    url: "https://careers.example.com/jobs/senior-analytics-engineer",
    title: "Senior Analytics Engineer at ExampleTech | Careers",
    meta: {
      "og:title": "Senior Analytics Engineer at ExampleTech",
      "og:description": "Apply now for Senior Analytics Engineer at ExampleTech.",
      "og:site_name": "ExampleTech",
    },
    elements: [
      {
        selector: "main",
        textContent:
          "Responsibilities Build dbt pipelines Own Snowflake models Requirements 3+ years SQL & Python",
        innerText:
          "Responsibilities\n- Build dbt pipelines\n- Own Snowflake models\n\nRequirements\n3+ years SQL & Python",
        attrs: {},
      },
    ],
  }) as Record<string, any>;

  // Attach innerHTML to the <main> mock element
  const origQuerySelector = doc.querySelector;
  doc.querySelector = (sel: string) => {
    const found = origQuerySelector(sel);
    if (found && sel.includes("main")) {
      found.innerHTML = fullHtml;
    }
    return found;
  };

  const result = extractJobPostingFromPage(doc, doc.location.href) as Record<
    string,
    any
  >;
  assert.equal(result.title, "Senior Analytics Engineer");
  assert.equal(result.company, "ExampleTech");
  // Must NOT be preempted by short og:description
  assert.ok(result.description.includes("Own Snowflake models"));
  assert.ok(result.description.includes("3+ years SQL & Python"));
  assert.ok(!result.description.startsWith("Apply now for Senior"));
  // Clean semantic HTML preserved in descriptionHtml without <script>
  assert.ok(result.descriptionHtml.includes("<h2>Responsibilities</h2>"));
  assert.ok(result.descriptionHtml.includes("<ul>"));
  assert.ok(result.descriptionHtml.includes("<li>"));
  assert.ok(!result.descriptionHtml.includes("<script>"));

  const built = buildClipJobPayload(result);
  assert.equal(built.ok, true);
  assert.ok(built.payload?.descriptionHtml?.includes("<h2>Responsibilities</h2>"));
});

test("Slice 3 (Ticket #78): extracts job fields from open Shadow DOM panels", () => {
  const shadowHost = {
    shadowRoot: {
      querySelector(sel: string) {
        if (sel === "h1") {
          return { textContent: "Staff Data Engineer", innerText: "Staff Data Engineer" };
        }
        if (sel === ".job-description") {
          return {
            textContent: "Architect real-time Kafka and Flink ingestion pipelines.",
            innerText: "Architect real-time Kafka and Flink ingestion pipelines.",
            innerHTML: "<p>Architect real-time <strong>Kafka</strong> and Flink ingestion pipelines.</p>",
          };
        }
        return null;
      },
      querySelectorAll() {
        return [];
      },
    },
    querySelectorAll() {
      return [];
    },
  };

  const shadowDoc = {
    title: "Careers",
    location: { href: "https://jobs.shadowcorp.io/role/99" },
    body: shadowHost,
    querySelectorAll(sel: string) {
      if (sel === "*") return [shadowHost];
      return [];
    },
    querySelector() {
      return null;
    },
  };

  const res = extractJobPostingFromPage(shadowDoc, shadowDoc.location.href) as Record<
    string,
    any
  >;
  assert.equal(res.title, "Staff Data Engineer");
  assert.ok(res.description.includes("Kafka and Flink ingestion pipelines"));
  assert.ok(res.descriptionHtml.includes("<strong>Kafka</strong>"));
});

test("Ticket #85: extracts company from <title>/og:title even when <h1> already sets job title", () => {
  const doc1 = createMockDocument({
    url: "https://example.com/jobs/123",
    title: "Senior Data Engineer at Stripe | Stripe Careers",
    elements: [
      { selector: "h1", textContent: "Senior Data Engineer" },
      { selector: ".job-description", textContent: "Build payment data pipelines." },
    ],
  });
  const res1 = extractJobPostingFromPage(doc1, doc1.location.href);
  assert.equal(res1.title, "Senior Data Engineer");
  assert.equal(res1.company, "Stripe");

  const doc2 = createMockDocument({
    url: "https://example.com/jobs/456",
    meta: { "og:title": "Data Scientist - Mercado Libre" },
    elements: [
      { selector: "h1", textContent: "Data Scientist" },
      { selector: "main", textContent: "Train ranking models." },
    ],
  });
  const res2 = extractJobPostingFromPage(doc2, doc2.location.href);
  assert.equal(res2.title, "Data Scientist");
  assert.equal(res2.company, "Mercado Libre");
});

test("Ticket #85: extracts company from Organization JSON-LD, application-name meta, and logo img[alt]", () => {
  const orgJsonLdDoc = createMockDocument({
    url: "https://example.com/role/1",
    title: "Platform Engineer",
    jsonLdScripts: [
      JSON.stringify({ "@type": "Organization", name: "Kavak" }),
    ],
    elements: [
      { selector: "h1", textContent: "Platform Engineer" },
      { selector: "main", textContent: "Scale platform infrastructure." },
    ],
  });
  assert.equal(extractJobPostingFromPage(orgJsonLdDoc, orgJsonLdDoc.location.href).company, "Kavak");

  const appNameDoc = createMockDocument({
    url: "https://example.com/role/2",
    title: "ML Engineer",
    meta: { "application-name": "Anthropic" },
    elements: [
      { selector: "h1", textContent: "ML Engineer" },
      { selector: "main", textContent: "Train safe models." },
    ],
  });
  assert.equal(extractJobPostingFromPage(appNameDoc, appNameDoc.location.href).company, "Anthropic");

  const logoAltDoc = createMockDocument({
    url: "https://example.com/role/3",
    title: "Backend Engineer",
    elements: [
      { selector: "h1", textContent: "Backend Engineer" },
      { selector: 'header img[alt]', attrs: { alt: "Clip Mexico logo" } },
      { selector: "main", textContent: "Build APIs." },
    ],
  });
  assert.equal(extractJobPostingFromPage(logoAltDoc, logoAltDoc.location.href).company, "Clip Mexico");
});

test("Ticket #85: extracts company from Workday, Greenhouse, Ashby, Lever, Workable, SmartRecruiters, and careers.<company> URLs", () => {
  const cases: Array<[string, string]> = [
    ["https://nubank.wd5.myworkdayjobs.com/en-US/Nubank_Careers/job/Data-Engineer", "Nubank"],
    ["https://boards.greenhouse.io/airbnb/jobs/123", "Airbnb"],
    ["https://job-boards.greenhouse.io/stripe/jobs/456", "Stripe"],
    ["https://jobs.ashbyhq.com/linear/123", "Linear"],
    ["https://jobs.lever.co/netflix/123", "Netflix"],
    ["https://apply.workable.com/kavak/j/123", "Kavak"],
    ["https://rappi.workable.com/j/123", "Rappi"],
    ["https://jobs.smartrecruiters.com/Visa/123", "Visa"],
    ["https://careers.spotify.com/jobs/123", "Spotify"],
  ];

  for (const [url, expectedCompany] of cases) {
    const doc = createMockDocument({
      url,
      title: "Data Engineer",
      elements: [
        { selector: "h1", textContent: "Data Engineer" },
        { selector: "main", textContent: "Build reliable systems." },
      ],
    });
    const res = extractJobPostingFromPage(doc, url);
    assert.equal(res.company, expectedCompany, `Expected ${expectedCompany} for ${url}`);
  }
});

test("Ticket #85: merges multi-frame extraction results (allFrames: true) and popup.js scans allFrames", () => {
  const merged = mergeExtractedJobFrames(
    [
      {
        frameId: 0,
        result: {
          title: "Senior Data Engineer",
          company: "",
          location: "",
          postedAt: "",
          url: "https://careers.acme.com/jobs/42",
          description: "",
          descriptionHtml: "",
          source: "web",
          method: "site-dom",
          remote: false,
        },
      },
      {
        frameId: 12,
        result: {
          title: "Senior Data Engineer",
          company: "Acme Corp",
          location: "Mexico City",
          postedAt: "2026-12-01",
          url: "https://boards.greenhouse.io/acmecorp/jobs/42",
          description: "Design lakehouse tables and streaming pipelines.",
          descriptionHtml: "<p>Design lakehouse tables and streaming pipelines.</p>",
          source: "greenhouse",
          method: "site-dom",
          remote: false,
        },
      },
    ],
    "https://careers.acme.com/jobs/42"
  );

  assert.equal(merged?.title, "Senior Data Engineer");
  assert.equal(merged?.company, "Acme Corp");
  assert.equal(merged?.location, "Mexico City");
  assert.ok(merged?.description.includes("Design lakehouse tables"));
  assert.equal(merged?.url, "https://careers.acme.com/jobs/42");

  const popupSrc = readFileSync(path.join(process.cwd(), "extension", "popup.js"), "utf8");
  const bgSrc = readFileSync(
    path.join(process.cwd(), "extension", "lib", "background-controller.js"),
    "utf8"
  );
  const scanSection = popupSrc.slice(
    popupSrc.indexOf("async function scanActiveTabJobPosting"),
    popupSrc.indexOf("async function renderByStatus")
  );
  assert.ok(scanSection.includes('sendBackgroundMessage("SCAN_JOB_POSTING"'));
  assert.ok(bgSrc.includes("allFrames: true"));
});
