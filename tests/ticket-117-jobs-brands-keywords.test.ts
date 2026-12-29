import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import {
  extractStructuredJobSections,
  parseJobDescriptionBlocks,
  sanitizeJobDescriptionHtml,
} from "../src/lib/job-description";
import {
  extractJobFromUrl,
  type DnsResolver,
} from "../src/lib/job-url-extractor";
import { handlePostManualJobEntry } from "../src/lib/manual-job-entry-handler";
import {
  buildCompanyLogoUrl,
  normalizeCompanyName,
  resolveCompanyDomain,
} from "../src/lib/company-logo";
import { createSkillMatcher, hasSkillToken } from "../src/lib/skill-match";
import {
  evaluateUnifiedJobMatch,
  extractClassifiedJobKeywords,
  extractJobKeywords,
} from "../src/lib/scoring";
import {
  addCustomKeywordToSelection,
  buildKeywordChecklist,
} from "../src/lib/llm/tailoring-engine";
import { KeywordChecklistGroups } from "../src/components/cv/KeywordChecklistGroups";
import { TailoringSessionDrawer } from "../src/components/cv/TailoringSessionDrawer";
import type { CloudResumeProfile, JobPosting, ResumeProfile } from "../src/lib/types";
import { normalizeToDbJobPosting } from "../src/lib/discovery/normalize";
import { mapJobPostingRow } from "../src/lib/public-jobs";
import { extractJobPostingFromPage } from "../extension/lib/clipper.js";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

const publicDns: DnsResolver = async () => [{ address: "93.184.216.34", family: 4 }];

test("Slice 1.1: External Job URL capture preserves sanitized semantic HTML (h1-h6, p, ul, ol, li, strong, b, br) in storage and response", async () => {
  const workdayDescriptionHtml = `
    <div class="wd-rich" style="color:red" onclick="evil()">
      <h2>Clinical Data Operations</h2>
      <p><b>Role Summary:</b><br/>Manage end-to-end trial datasets across Phase II–III studies.</p>
      <ul>
        <li><p>Design and validate <strong>eCRF</strong> edit checks in Medidata Rave.</p></li>
        <li><p>Perform ongoing data cleaning and query resolution.</p></li>
      </ul>
      <script>alert("xss")</script>
      <p><a href="javascript:alert(1)">Apply here</a></p>
    </div>
  `;

  const fetchImpl = (async () =>
    Response.json({
      hiringOrganization: { name: "Fortrea" },
      jobPostingInfo: {
        title: "Clinical Data Coordinator",
        location: "Mexico City, Mexico",
        postedOn: "Posted 2 Days Ago",
        externalUrl:
          "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/Clinical-Data-Coordinator_R100",
        jobDescription: workdayDescriptionHtml,
      },
    })) as typeof fetch;

  const extracted = await extractJobFromUrl(
    "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/Clinical-Data-Coordinator_R100",
    { dnsLookup: publicDns, fetchImpl }
  );
  assert.equal(extracted.status, "extracted");
  assert.ok(extracted.job.descriptionHtml, "ExtractedJobData must include descriptionHtml");
  assert.match(extracted.job.descriptionHtml!, /<h2>Clinical Data Operations<\/h2>/i);
  assert.match(extracted.job.descriptionHtml!, /<ul>/i);
  assert.match(extracted.job.descriptionHtml!, /<li>/i);
  assert.match(extracted.job.descriptionHtml!, /<strong>eCRF<\/strong>/i);
  assert.match(extracted.job.descriptionHtml!, /<b>Role Summary:<\/b>/i);
  assert.match(extracted.job.descriptionHtml!, /<br\s*\/?>/i);
  assert.equal(extracted.job.descriptionHtml!.includes("<script"), false);
  assert.equal(extracted.job.descriptionHtml!.includes("onclick"), false);
  assert.equal(extracted.job.descriptionHtml!.includes("javascript:"), false);
  assert.equal(extracted.job.descriptionHtml!.includes("style="), false);

  // End-to-end External Job URL capture stores semantic HTML in raw_text and returns descriptionHtml
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "clinical@flowfru.mx",
    createPublicUser: true,
  });

  const res = await handlePostManualJobEntry(
    new NextRequest("http://localhost:3000/api/jobs/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/Clinical-Data-Coordinator_R100",
      }),
    }),
    store.asUser(user.id),
    { dnsLookup: publicDns, fetchImpl }
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.ok(body.job.descriptionHtml, "Saved External Job must return descriptionHtml");
  assert.match(body.job.descriptionHtml, /<ul>/i);
  assert.match(body.job.descriptionHtml, /<li>/i);
  assert.match(body.job.descriptionHtml, /<h2>Clinical Data Operations<\/h2>/i);

  const storedRow = store.tables.job_postings.find((r) => r.id === body.job.id);
  assert.ok(storedRow);
  assert.match(storedRow.raw_text, /<ul>/i);
  assert.match(storedRow.raw_text, /<li>/i);

  // sanitizeJobDescriptionHtml strips unsafe tags/attributes while keeping semantic markup
  const cleaned = sanitizeJobDescriptionHtml(
    `<section class="x"><h3 id="h">Title</h3><p style="font-size:12px"><b>Bold</b> and <img src="x" onerror="boom()"/> text<br/>line 2</p><ol><li>Item 1</li></ol></section>`
  );
  assert.match(cleaned, /<h3>Title<\/h3>/);
  assert.match(cleaned, /<b>Bold<\/b>/);
  assert.match(cleaned, /<br>/);
  assert.match(cleaned, /<ol><li>Item 1<\/li><\/ol>/);
  assert.equal(cleaned.includes("<img"), false);
  assert.equal(cleaned.includes("onerror"), false);
  assert.equal(cleaned.includes("style="), false);
});

test("Slice 1.2: JD block & section parsing handles <li><p>, inline bold headings, extra bullet glyphs, <br>, and retains content under unrecognized headings", () => {
  const complexHtml = `
    <p><strong>Study Delivery Highlights:</strong><br/>Coordinate global trial data milestones across clinical teams.</p>
    <ul>
      <li><p>Build and maintain eCRF specifications and edit check logic.</p></li>
      <li><div><p>Lead database lock readiness reviews with biostatistics.</p></div></li>
    </ul>
    <p><b>Clinical Governance &amp; Audit Readiness</b></p>
    <p>– Maintain ICH-GCP audit trails across sponsor portals.<br/>— Reconcile SAE safety listings weekly.<br/>· Track protocol deviations in CTMS.<br/>o Support vendor data transfers.<br/>•Validate MedDRA and WHODrug coding outputs.</p>
    <p>• Review EDC metrics • Escalate overdue queries • Prepare site reports</p>
    <h3>Sponsor Collaboration Standards</h3>
    <p>Partner closely with regulatory affairs teams during agency inspections and submissions.</p>
  `;

  const blocks = parseJobDescriptionBlocks(complexHtml);

  // 1. Inline bold heading recognized
  const headings = blocks.filter((b) => b.type === "heading").map((b) => b.text);
  assert.ok(
    headings.includes("Study Delivery Highlights"),
    `Expected inline bold heading "Study Delivery Highlights", got: ${JSON.stringify(headings)}`
  );
  assert.ok(headings.includes("Clinical Governance & Audit Readiness"));
  assert.ok(headings.includes("Sponsor Collaboration Standards"));

  // 2. <li><p>...</p></li> and <li><div><p>...</p></div></li> parsed as list items, NOT standalone paragraphs
  const allListItems = blocks
    .filter((b): b is { type: "list"; items: string[] } => b.type === "list")
    .flatMap((b) => b.items);
  assert.ok(
    allListItems.some((item) => item.includes("eCRF specifications")),
    `Expected <li><p> item in list items, got: ${JSON.stringify(allListItems)}`
  );
  assert.ok(
    allListItems.some((item) => item.includes("database lock readiness")),
    `Expected <li><div><p> item in list items, got: ${JSON.stringify(allListItems)}`
  );

  // 3. Extra bullet glyphs (–, —, ·, o , missing-space •, inline multi-bullet runs) parsed as list items
  assert.ok(allListItems.some((item) => item.includes("ICH-GCP audit trails")));
  assert.ok(allListItems.some((item) => item.includes("SAE safety listings")));
  assert.ok(allListItems.some((item) => item.includes("protocol deviations in CTMS")));
  assert.ok(allListItems.some((item) => item.includes("vendor data transfers")));
  assert.ok(allListItems.some((item) => item.includes("Validate MedDRA and WHODrug")));
  assert.ok(allListItems.some((item) => item.includes("Review EDC metrics")));
  assert.ok(allListItems.some((item) => item.includes("Escalate overdue queries")));
  assert.ok(allListItems.some((item) => item.includes("Prepare site reports")));

  // 4. Content under unrecognized headings is RETAINED in extractStructuredJobSections (never discarded!)
  const summary = extractStructuredJobSections(complexHtml);
  const allBulletsJoined = summary.sections.flatMap((s) => s.bullets).join("\n");
  assert.ok(
    allBulletsJoined.includes("eCRF specifications"),
    "Unrecognized heading bullets must not be dropped"
  );
  assert.ok(
    allBulletsJoined.includes("ICH-GCP audit trails"),
    "Unrecognized heading bullets under Clinical Governance must not be dropped"
  );
  assert.ok(
    allBulletsJoined.includes("regulatory affairs teams"),
    "Unrecognized heading paragraph under Sponsor Collaboration Standards must not be dropped"
  );
});

test("Slice 2.1: normalizeCompanyName cleans raw legal entities, leading region/entity codes, and subsidiary tails while preserving clean brand names", async () => {
  // Exact spec example with and without Workday URL
  assert.equal(
    normalizeCompanyName(
      "FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.",
      "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/Clinical-Data_R123"
    ),
    "Fortrea"
  );
  assert.equal(
    normalizeCompanyName("FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V."),
    "Fortrea"
  );

  // Other noisy Workday / Mexican / international corporate legal entities
  assert.equal(
    normalizeCompanyName(
      "MX01 IQVIA RDS Mexico S. de R.L. de C.V.",
      "https://iqvia.wd1.myworkdayjobs.com/IQVIA/job/CDMX/Data-Manager_R55"
    ),
    "IQVIA"
  );
  assert.equal(
    normalizeCompanyName("Acme Cloud Technologies S.A.P.I. de C.V."),
    "Acme Cloud"
  );
  assert.equal(
    normalizeCompanyName("Stripe Payments Mexico, S.A. de C.V."),
    "Stripe Payments"
  );
  assert.equal(
    normalizeCompanyName("Datadog, Inc."),
    "Datadog"
  );
  assert.equal(
    normalizeCompanyName("Siemens Mobility GmbH"),
    "Siemens Mobility"
  );
  assert.equal(
    normalizeCompanyName("BBVA México S.A., Institución de Banca Múltiple"),
    "BBVA"
  );

  // Clean names without legal noise remain untouched
  assert.equal(normalizeCompanyName("Nu Mexico"), "Nu Mexico");
  assert.equal(normalizeCompanyName("Plata Card"), "Plata Card");
  assert.equal(normalizeCompanyName("Banco Azteca"), "Banco Azteca");
  assert.equal(normalizeCompanyName("Capital One"), "Capital One");
  assert.equal(normalizeCompanyName("Mercado Libre"), "Mercado Libre");

  // Workday URL extraction normalizes company name end-to-end
  const wdFetch = (async () =>
    Response.json({
      hiringOrganization: {
        name: "FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.",
      },
      jobPostingInfo: {
        title: "Clinical Data Manager",
        location: "Mexico City, Mexico",
        externalUrl:
          "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/CDM_R77",
        jobDescription: "<p>Manage clinical data pipelines and EDC edit checks.</p>",
      },
    })) as typeof fetch;

  const wdRes = await extractJobFromUrl(
    "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/CDM_R77",
    { dnsLookup: publicDns, fetchImpl: wdFetch }
  );
  assert.equal(wdRes.status, "extracted");
  assert.equal(wdRes.job.company, "Fortrea");

  // Ingest normalization and public-jobs row mapping both normalize legacy/noisy legal entities
  const dbRow = normalizeToDbJobPosting(
    {
      id: "ext-1",
      title: "Clinical Data Manager",
      company: "FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.",
      location: "Mexico City, Mexico",
      url: "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/CDM_R77",
      departments: [],
      postedAt: null,
      content: "<p>Manage SQL and Python clinical reporting.</p>",
      source: "manual",
    },
    { source: "manual", enabledSectorsOnly: false, fallbackSector: "data" }
  );
  assert.ok(dbRow);
  assert.equal(dbRow.company, "Fortrea");

  const mappedLegacy = mapJobPostingRow({
    id: "legacy-wd-1",
    source: "manual",
    source_url: "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/CDM_R77",
    title: "Clinical Data Manager",
    company: "FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.",
    location: "Mexico City, Mexico",
    country_code: "MX",
    sector: "data",
    hub: "cdmx",
    workplace_type: "remote",
    employment_type: null,
    requires_citizenship: [],
    itar_restricted: false,
    required_skills: ["SQL"],
    experience_years: 3,
    raw_text: "<p>SQL and EDC reporting</p>",
    status: "active",
    posted_at: null,
    first_seen_at: "2026-12-01T00:00:00.000Z",
    last_seen_at: "2026-12-01T00:00:00.000Z",
    freshness_verdict: "fresh",
    apply_method: "ats",
    recruiter_email: null,
    submitted_by_user_id: "user-1",
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
  });
  assert.equal(mappedLegacy.company, "Fortrea");

  // Extension clipper normalizes Workday legal-entity company name too
  const fakeDoc = {
    title: "Clinical Data Manager | Fortrea",
    location: {
      href: "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/CDM_R77",
    },
    querySelector: (sel: string) => {
      if (sel === '[data-automation-id="jobPostingHeader"]') {
        return { innerText: "Clinical Data Manager", textContent: "Clinical Data Manager" };
      }
      if (sel === '[data-automation-id="companyName"]') {
        return {
          innerText: "FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.",
          textContent: "FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.",
        };
      }
      if (sel === '[data-automation-id="jobPostingDescription"]') {
        return {
          innerHTML: "<ul><li><p>Own EDC edit checks.</p></li></ul>",
          innerText: "Own EDC edit checks.",
        };
      }
      return null;
    },
    querySelectorAll: () => [],
  };
  const clipped = extractJobPostingFromPage(
    fakeDoc,
    "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/CDM_R77"
  );
  assert.equal(clipped.company, "Fortrea");
});

test("Slice 2.2: resolveCompanyDomain derives domains from ATS tenant/board slugs and normalized company brand names before falling back to initials", () => {
  // Workday tenant slug -> domain
  assert.equal(
    resolveCompanyDomain(
      "FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.",
      "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/CDM_R77"
    ),
    "fortrea.com"
  );
  assert.equal(
    buildCompanyLogoUrl(
      resolveCompanyDomain(
        "FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.",
        "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/CDM_R77"
      )
    ),
    "https://www.google.com/s2/favicons?domain=fortrea.com&sz=128"
  );

  // Other ATS board slugs derive employer domain cleanly
  assert.equal(
    resolveCompanyDomain("Parafin", "https://boards.greenhouse.io/parafin/jobs/101"),
    "parafin.com"
  );
  assert.equal(
    resolveCompanyDomain("Parexel", "https://jobs.lever.co/parexel/abc-123"),
    "parexel.com"
  );
  assert.equal(
    resolveCompanyDomain("Syneos Health", "https://apply.workable.com/syneoshealth/j/123/"),
    "syneoshealth.com"
  );

  // Normalized company brand name fallback (even without corporate URL or when on an aggregator)
  assert.equal(
    resolveCompanyDomain("FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V."),
    "fortrea.com"
  );
  assert.equal(
    resolveCompanyDomain("Fortrea", "https://mx.indeed.com/viewjob?jk=12345"),
    "fortrea.com"
  );

  // Never mistake aggregator hostnames themselves for employer domains
  const fromIndeed = resolveCompanyDomain("Unknown", "https://mx.indeed.com/viewjob?jk=1");
  assert.notEqual(fromIndeed, "indeed.com");
  assert.notEqual(fromIndeed, "mx.indeed.com");
  assert.equal(fromIndeed, null);

  // Placeholder / empty company names still return null for initials fallback
  assert.equal(resolveCompanyDomain(""), null);
  assert.equal(resolveCompanyDomain("Unknown Company"), null);
  assert.equal(resolveCompanyDomain("Confidential"), null);
});

test("Slice 3: ambiguous skill catalog terms never false-match normal EN/ES prose and still match proper technical usage", () => {
  const proseFalsePositives: Array<[string, string]> = [
    ["Less", "Candidates with less than 3 years of experience may apply; we prefer less complex meetings."],
    ["SAFe", "We foster a psychologically safe environment and safe clinical operations for patients."],
    ["Excel", "You will excel in a fast-paced clinical environment and excel at stakeholder alignment."],
    ["Creo", "Creo que este puesto es ideal para alguien que busca impacto social en México."],
    ["Miro", "Miro hacia el futuro con claridad y miro oportunidades de crecimiento."],
    ["R", "Check section r of the manual and support R&D operations under code R12345."],
    ["Go", "Go above and beyond for clients as we go to market and go live across LATAM."],
    ["Lean", "Join a lean team where we lean into ambiguity and keep operations lean."],
    ["Express", "Feel free to express your ideas and express interest in cross-functional projects."],
    ["Swift", "Ensure swift resolution of customer tickets and swift action during incidents."],
    ["Spark", "We want curious leaders who spark innovation and spark meaningful conversations."],
    ["Notion", "Challenge the notion that enterprise workflows have to be slow."],
    ["Workday", "Collaborate asynchronously during a typical 8-hour workday across time zones."],
    ["Sanity", "Run a quick sanity check on weekly reports to maintain team sanity."],
    ["Sketch", "Roughly sketch out your assumptions on a whiteboard before meetings."],
    ["Lit", "Work in a bright, well-lit office and review lit review summaries."],
    ["Bun", "Bring your own lunch or grab a fresh cinnamon bun at the cafe."],
    ["Gin", "Friday socials feature non-alcoholic botanical gin cocktails and snacks."],
    ["Helm", "Step up to take the helm of our regional customer success program."],
    ["Envoy", "Act as a brand envoy representing our mission at industry events."],
    ["SOAP", "Document patient progress using clinical SOAP notes and wash hands with soap."],
    ["ARIA", "Our employee choir performed an opera aria led by Aria Gonzalez."],
  ];

  for (const [skill, prose] of proseFalsePositives) {
    assert.equal(
      hasSkillToken(prose, skill),
      false,
      `hasSkillToken must NOT match prose false positive for "${skill}" in: ${prose}`
    );
    assert.equal(
      createSkillMatcher(prose).has(skill),
      false,
      `createSkillMatcher must NOT match prose false positive for "${skill}" in: ${prose}`
    );
  }

  // Full extractJobKeywords check on combined prose JD -> NONE of the 22 false positives may leak!
  const proseJd = proseFalsePositives.map(([, text]) => text).join("\n");
  const extractedFromProse = extractJobKeywords({
    title: "Operations Coordinator",
    description: proseJd,
  });
  const extractedLower = new Set(extractedFromProse.map((k) => k.toLowerCase()));
  for (const [skill] of proseFalsePositives) {
    assert.equal(
      extractedLower.has(skill.toLowerCase()),
      false,
      `extractJobKeywords must NOT extract prose false positive "${skill}", got: [${extractedFromProse.join(", ")}]`
    );
  }

  // Genuine technical usages MUST still match across all 22 terms!
  const technicalTruePositives: Array<[string, string]> = [
    ["Less", "Style frontend apps using CSS3, Sass, SCSS, and Less preprocessors."],
    ["SAFe", "Experience coaching Agile, Scrum, and SAFe release trains."],
    ["Excel", "Proficiency in SQL, Power BI, and Microsoft Excel pivot tables."],
    ["Creo", "3D mechanical CAD modeling with SolidWorks, CATIA, and PTC Creo."],
    ["Miro", "Run UX wireframing workshops using Figma, Miro, and Jira."],
    ["R", "Statistical analysis using Python, SQL, SAS, and R."],
    ["Go", "Build high-throughput backend microservices in Go and PostgreSQL."],
    ["Lean", "Apply Lean Six Sigma and Kaizen continuous improvement in manufacturing."],
    ["Express", "Build Node.js REST APIs with TypeScript and Express."],
    ["Swift", "Develop native iOS apps with Swift, SwiftUI, and Xcode."],
    ["Spark", "Build distributed ETL pipelines using Apache Spark, PySpark, and Databricks."],
    ["Notion", "Maintain engineering documentation in Confluence, Jira, and Notion."],
    ["Workday", "Configure Workday HCM integrations, EIB loads, and ERP reporting."],
    ["Sanity", "Build headless CMS frontends using Next.js, GraphQL, and Sanity."],
    ["Sketch", "Create UI design systems and prototypes in Figma and Sketch."],
    ["Lit", "Author reusable Web Components using TypeScript, Shadow DOM, and Lit."],
    ["Bun", "Manage TypeScript monorepo tooling with Node.js, pnpm, and Bun."],
    ["Gin", "Implement Go REST API microservices with Gin and gRPC."],
    ["Helm", "Deploy Kubernetes workloads with Docker, ArgoCD, and Helm charts."],
    ["Envoy", "Operate Kubernetes service mesh routing using Istio and Envoy proxy."],
    ["SOAP", "Integrate enterprise backend APIs across REST, XML, WSDL, and SOAP."],
    ["ARIA", "Ensure WCAG 2.1 web accessibility compliance with semantic HTML and ARIA."],
  ];

  for (const [skill, techText] of technicalTruePositives) {
    assert.equal(
      hasSkillToken(techText, skill),
      true,
      `hasSkillToken MUST match genuine technical usage of "${skill}" in: ${techText}`
    );
    assert.equal(
      createSkillMatcher(techText).has(skill),
      true,
      `createSkillMatcher MUST match genuine technical usage of "${skill}" in: ${techText}`
    );
  }
});

test("Slice 4.1: keyword extraction scans all non-boilerplate sections, captures domain acronyms & lowercase multi-word skills, and lifts cap above 20 up to 40", () => {
  // 1. Specialized clinical data / biotech JD with unrecognized headings, domain acronyms, and lowercase multi-word phrases
  const clinicalJob: Partial<JobPosting> = {
    id: "job-clinical-117",
    title: "Clinical Data Manager",
    company: "Fortrea",
    location: "Mexico City, Mexico",
    descriptionHtml: `
      <h3>About Fortrea</h3>
      <p>We are a global leader fostering a safe environment with less bureaucracy so you can excel.</p>
      <h3>Clinical Data Operations</h3>
      <ul>
        <li><p>Lead end-to-end activities with experience in clinical data management, data cleaning, query resolution, and database lock across Phase II-III studies.</p></li>
        <li><p>Design and test edit checks in Medidata Rave and EDC systems following ICH-GCP and CDISC SDTM standards.</p></li>
        <li><p>Coordinate medical coding using MedDRA and WHODrug dictionaries alongside SAE reconciliation in CTMS.</p></li>
      </ul>
      <h3>Requirements</h3>
      <ul>
        <li><p>3+ years of hands-on experience with SQL, SAS, Python, EDC, eCRF design, and regulatory compliance.</p></li>
        <li><p>Strong knowledge of CDISC, SDTM, ICH-GCP, and database lock procedures.</p></li>
      </ul>
      <h3>Preferred / Nice-to-Have</h3>
      <ul>
        <li><p>Familiarity with Power BI, Snowflake, and Veeva Vault eTMF is a plus.</p></li>
      </ul>
    `,
  };

  const clinicalClassified = extractClassifiedJobKeywords(clinicalJob);
  const clinicalLower = new Set(clinicalClassified.allKeywords.map((k) => k.toLowerCase()));

  // Domain acronyms from unrecognized and standard sections captured
  for (const expectedAcronym of ["edc", "ecrf", "cdisc", "sdtm", "ich-gcp", "ctms", "meddra", "whodrug"]) {
    assert.ok(
      clinicalLower.has(expectedAcronym),
      `Expected clinical domain acronym "${expectedAcronym}" in [${clinicalClassified.allKeywords.join(", ")}]`
    );
  }

  // Lowercase multi-word skills beyond tech catalog captured
  for (const expectedPhrase of [
    "clinical data management",
    "data cleaning",
    "query resolution",
    "database lock",
    "edit checks",
    "medical coding",
  ]) {
    assert.ok(
      clinicalLower.has(expectedPhrase),
      `Expected lowercase multi-word domain skill "${expectedPhrase}" in [${clinicalClassified.allKeywords.join(", ")}]`
    );
  }

  // Prose false positives ("Less", "SAFe", "Excel") suppressed
  assert.equal(clinicalLower.has("less"), false);
  assert.equal(clinicalLower.has("safe"), false);
  assert.equal(clinicalLower.has("excel"), false);

  // Required vs Preferred classification separates Nice-to-Have terms from Required/Core
  const reqLower = new Set(clinicalClassified.requiredKeywords.map((k) => k.toLowerCase()));
  const prefLower = new Set(clinicalClassified.preferredKeywords.map((k) => k.toLowerCase()));
  assert.ok(reqLower.has("sql"));
  assert.ok(reqLower.has("edc"));
  assert.ok(reqLower.has("cdisc"));
  assert.ok(prefLower.has("power bi"));
  assert.ok(prefLower.has("snowflake"));
  assert.equal(reqLower.has("snowflake"), false);

  // 2. High-density technical JD with >25 distinct real skills lifts cap from 20 up to 40
  const largeTechJob: Partial<JobPosting> = {
    id: "job-large-stack-117",
    title: "Staff Platform & Data Engineer",
    company: "Nubank",
    descriptionHtml: `
      <h3>Requirements</h3>
      <ul>
        <li>Deep production experience with Python, TypeScript, SQL, Go, PostgreSQL, Redis, Kafka, Snowflake, BigQuery, dbt, Airflow, Apache Spark, and AWS.</li>
        <li>Strong architecture experience with Docker, Kubernetes, Terraform, Helm charts, GitHub Actions, CI/CD, Linux, Nginx, Prometheus, Grafana, and OpenTelemetry.</li>
        <li>Hands-on expertise in REST API, GraphQL, gRPC, Microservices, Event-Driven Architecture, and Data Governance.</li>
      </ul>
      <h3>Preferred Qualifications</h3>
      <ul>
        <li>Bonus experience with ClickHouse, DuckDB, Rust, Istio, ArgoCD, and Datadog.</li>
      </ul>
    `,
  };

  const largeKeywords = extractJobKeywords(largeTechJob);
  assert.ok(
    largeKeywords.length > 20 && largeKeywords.length <= 40,
    `Expected lifted keyword cap between 21 and 40 for rich JD, got ${largeKeywords.length}: [${largeKeywords.join(", ")}]`
  );
  const largeClassified = extractClassifiedJobKeywords(largeTechJob);
  const largePrefLower = new Set(largeClassified.preferredKeywords.map((k) => k.toLowerCase()));
  assert.ok(largePrefLower.has("clickhouse"));
  assert.ok(largePrefLower.has("duckdb"));
  assert.ok(largePrefLower.has("rust"));
  assert.ok(largePrefLower.has("argocd"));
});

test("Slice 4.2: evaluateUnifiedJobMatch and buildKeywordChecklist expose grouped Required/Core vs Preferred/Nice-to-Have missing keywords", () => {
  const resume: ResumeProfile = {
    id: "res-clinical-1",
    name: "Clinical Data CV",
    targetRole: "Clinical Data Manager",
    parsedSkills: ["SQL", "Python", "EDC", "Power BI"],
    content: `# Sofia Vega
## Experience
Clinical Data Specialist | BioMX (Jan 2022 - Present)
- Managed SQL, Python, EDC, and Power BI dashboards for clinical trials.
`,
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  const job: Partial<JobPosting> = {
    id: "job-grouped-117",
    title: "Senior Clinical Data Manager",
    company: "Fortrea",
    descriptionHtml: `
      <h3>Requirements</h3>
      <ul>
        <li>3+ years with SQL, Python, SAS, EDC, CDISC, and SDTM.</li>
      </ul>
      <h3>Nice to Have</h3>
      <ul>
        <li>Experience with Power BI, Snowflake, and Tableau is a plus.</li>
      </ul>
    `,
  };

  const unified = evaluateUnifiedJobMatch(resume, job);
  const checklist = buildKeywordChecklist(resume, job);

  for (const cl of [unified.checklist, checklist]) {
    assert.ok(Array.isArray(cl.requiredMissingKeywords));
    assert.ok(Array.isArray(cl.preferredMissingKeywords));
    assert.ok(Array.isArray(cl.requiredPresentKeywords));
    assert.ok(Array.isArray(cl.preferredPresentKeywords));

    const reqMissLower = new Set(cl.requiredMissingKeywords!.map((k) => k.toLowerCase()));
    const prefMissLower = new Set(cl.preferredMissingKeywords!.map((k) => k.toLowerCase()));
    const reqPresLower = new Set(cl.requiredPresentKeywords!.map((k) => k.toLowerCase()));
    const prefPresLower = new Set(cl.preferredPresentKeywords!.map((k) => k.toLowerCase()));

    assert.ok(reqPresLower.has("sql"));
    assert.ok(reqPresLower.has("python"));
    assert.ok(reqPresLower.has("edc"));
    assert.ok(prefPresLower.has("power bi"));

    assert.ok(reqMissLower.has("sas"));
    assert.ok(reqMissLower.has("cdisc"));
    assert.ok(reqMissLower.has("sdtm"));
    assert.ok(prefMissLower.has("snowflake"));
    assert.ok(prefMissLower.has("tableau"));
    assert.equal(reqMissLower.has("snowflake"), false);
    assert.equal(prefMissLower.has("sas"), false);

    // Union of required + preferred missing equals missingKeywords
    assert.equal(
      cl.requiredMissingKeywords!.length + cl.preferredMissingKeywords!.length,
      cl.missingKeywords.length
    );
  }
});

test("Slice 5: Keyword Checklist groups Required/Core vs Preferred/Nice-to-Have and supports inline + Add keyword", () => {
  // 1. Pure custom keyword helper: trims, adds, auto-ticks, deduplicates case-insensitively
  const added = addCustomKeywordToSelection({
    rawKeyword: "  Medidata   Rave  ",
    customKeywords: [],
    existingMissingKeywords: ["SAS", "CDISC", "Snowflake"],
    existingPresentKeywords: ["SQL", "Python"],
    selectedKeywords: ["SAS"],
  });
  assert.ok(added);
  assert.equal(added.keyword, "Medidata Rave");
  assert.deepEqual(added.customKeywords, ["Medidata Rave"]);
  assert.deepEqual(added.selectedKeywords, ["SAS", "Medidata Rave"]);

  // Deduplicating against an existing missing keyword ticks it without duplicating customKeywords
  const deduped = addCustomKeywordToSelection({
    rawKeyword: "cdisc",
    customKeywords: added.customKeywords,
    existingMissingKeywords: ["SAS", "CDISC", "Snowflake"],
    existingPresentKeywords: ["SQL", "Python"],
    selectedKeywords: added.selectedKeywords,
  });
  assert.ok(deduped);
  assert.equal(deduped.keyword, "CDISC");
  assert.deepEqual(deduped.customKeywords, ["Medidata Rave"]);
  assert.deepEqual(deduped.selectedKeywords, ["SAS", "Medidata Rave", "CDISC"]);

  // Blank input returns null
  assert.equal(
    addCustomKeywordToSelection({
      rawKeyword: "   ",
      customKeywords: [],
      existingMissingKeywords: ["SAS"],
      existingPresentKeywords: ["SQL"],
      selectedKeywords: [],
    }),
    null
  );

  // 2. Component SSR render seam: KeywordChecklistGroups renders Required/Core, Preferred/Nice-to-Have, and + Add keyword
  const groupsHtml = renderToStaticMarkup(
    React.createElement(KeywordChecklistGroups, {
      requiredMissingKeywords: ["SAS", "CDISC"],
      preferredMissingKeywords: ["Snowflake", "Tableau"],
      customKeywords: ["Medidata Rave"],
      selectedKeywords: ["SAS", "Medidata Rave"],
      careerMemoryCoveredSet: new Set(["cdisc"]),
      onToggleKeyword: () => {},
      onAddCustomKeyword: () => {},
    })
  );
  assert.match(groupsHtml, /Required \/ Core/);
  assert.match(groupsHtml, /Preferred \/ Nice-to-Have/);
  assert.match(groupsHtml, /\+ Add keyword/);
  assert.match(groupsHtml, /SAS/);
  assert.match(groupsHtml, /CDISC/);
  assert.match(groupsHtml, /Snowflake/);
  assert.match(groupsHtml, /Tableau/);
  assert.match(groupsHtml, /Medidata Rave/);
  assert.ok(
    groupsHtml.indexOf("Required / Core") < groupsHtml.indexOf("Preferred / Nice-to-Have"),
    "Required / Core section must appear before Preferred / Nice-to-Have"
  );

  // 3. Full TailoringSessionDrawer Step 1 SSR render seam confirms Required/Core, Preferred/Nice-to-Have, and + Add keyword
  (globalThis as Record<string, unknown>).React = React;
  const profile: CloudResumeProfile = {
    id: "res-117",
    name: "Clinical Data CV",
    targetRole: "Clinical Data Manager",
    content: "Clinical Data Manager with SQL and Python experience.",
    parsedSkills: ["SQL", "Python"],
    isActive: true,
    isMaster: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  const job: JobPosting = {
    id: "job-117-ui",
    title: "Senior Clinical Data Manager",
    company: "Fortrea",
    location: "Mexico City, Mexico",
    remote: true,
    source: "manual",
    postedAt: "2026-12-01T00:00:00.000Z",
    matchScore: 65,
    keySkillsMatched: [],
    keySkillsMissing: [],
    descriptionHtml: `
      <h3>Requirements</h3>
      <ul><li>Experience with SQL, Python, SAS, EDC, and CDISC.</li></ul>
      <h3>Preferred Qualifications</h3>
      <ul><li>Familiarity with Snowflake and Tableau is a plus.</li></ul>
    `,
    description:
      "Requirements: Experience with SQL, Python, SAS, EDC, and CDISC. Preferred Qualifications: Familiarity with Snowflake and Tableau is a plus.",
  };

  const drawerHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionDrawer, {
      isOpen: true,
      job,
      profiles: [profile],
      activeProfile: profile,
      onClose: () => {},
    })
  );
  assert.match(drawerHtml, /Required \/ Core/);
  assert.match(drawerHtml, /Preferred \/ Nice-to-Have/);
  assert.match(drawerHtml, /\+ Add keyword/);
  assert.match(drawerHtml, /CDISC/);
  assert.match(drawerHtml, /Snowflake/);
});
