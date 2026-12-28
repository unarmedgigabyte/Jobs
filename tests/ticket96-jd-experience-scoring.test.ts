import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import {
  extractStructuredJobSections,
  parseJobDescriptionBlocks,
} from "../src/lib/job-description";
import { extractYearsOfExperience } from "../src/lib/sectors";
import {
  DOMAIN_STANDARDS,
  TECHNICAL_SKILLS_CATALOG,
  computeMultidimensionalMatchScore,
  evaluateUnifiedJobMatch,
  extractRequiredYearsFromJob,
} from "../src/lib/scoring";
import {
  buildKeywordChecklist,
  extractKeywordsFromJob,
} from "../src/lib/llm/tailoring-engine";
import {
  computeAtsDiagnostics,
  computeHarnessDiagnosticsSnapshot,
} from "../src/lib/llm/tailoring-harness/ats-diagnostics";
import { evaluateTailoredResumeScore } from "../src/lib/llm/tailoring-drawer-session";
import { handleSaveByok } from "../src/lib/llm/byok-handler";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import type {
  JobPosting,
  ResumeProfile,
  StructuredResumeContent,
} from "../src/lib/types";

test("Slice 1.1: JD sectioning unwraps nested inline HTML headings and classifies expanded unanchored EN/ES headings", () => {
  const nestedEnHtml = `
    <p><span style="color:#111"><strong>About Kavak</strong></span></p>
    <p>Kavak is transforming the used car market across Latin America. We build innovative financing tools and design seamless buyer journeys.</p>
    <div><span class="h"><span class="inner"><strong>What You Will Do in This Role:</strong></span></span></div>
    <ul>
      <li>Design and build real-time credit risk pipelines in Python and Kafka.</li>
      <li>Partner with analytics leaders to ship executive KPIs.</li>
    </ul>
    <p><strong><span>What We're Looking For</span></strong></p>
    <ul>
      <li>4+ years working with Python, SQL, and Snowflake.</li>
      <li>Strong experience with Airflow and Terraform.</li>
    </ul>
    <p><em><b>Nice-to-Haves (Bonus Skills)</b></em></p>
    <ul>
      <li>Hands-on Kubernetes and ClickHouse experience.</li>
    </ul>
    <p><u><strong>Perks &amp; Benefits</strong></u></p>
    <ul>
      <li>Major medical insurance, equity options, and hybrid schedule.</li>
    </ul>
    <p><span><strong>Equal Employment Opportunity Statement</strong></span></p>
    <p>We are an equal opportunity employer. All qualified applicants will receive consideration for employment without regard to race, color, religion, sex, or disability status. We also build inclusive engineering teams.</p>
  `;

  const blocks = parseJobDescriptionBlocks(nestedEnHtml);
  const headingTexts = blocks
    .filter((b) => b.type === "heading")
    .map((b) => b.text);
  assert.ok(headingTexts.includes("About Kavak"));
  assert.ok(headingTexts.includes("What You Will Do in This Role"));
  assert.ok(headingTexts.includes("What We're Looking For"));
  assert.ok(headingTexts.includes("Nice-to-Haves (Bonus Skills)"));
  assert.ok(headingTexts.includes("Perks & Benefits"));
  assert.ok(headingTexts.includes("Equal Employment Opportunity Statement"));

  const summary = extractStructuredJobSections(nestedEnHtml);
  assert.equal(summary.hasStructuredBullets, true);
  assert.deepEqual(
    summary.sections.map((s) => s.key),
    ["responsibilities", "requirements", "niceToHave", "compensation"]
  );

  const respBullets = summary.sections.find((s) => s.key === "responsibilities")!.bullets;
  const reqBullets = summary.sections.find((s) => s.key === "requirements")!.bullets;
  const niceBullets = summary.sections.find((s) => s.key === "niceToHave")!.bullets;
  const compBullets = summary.sections.find((s) => s.key === "compensation")!.bullets;

  assert.equal(respBullets.length, 2);
  assert.ok(respBullets[0].includes("real-time credit risk pipelines"));
  assert.equal(reqBullets.length, 2);
  assert.ok(reqBullets[0].includes("4+ years working with Python"));
  assert.equal(niceBullets.length, 1);
  assert.ok(niceBullets[0].includes("ClickHouse"));
  assert.equal(compBullets.length, 1);
  assert.ok(compBullets[0].includes("Major medical insurance"));

  // Strict boilerplate isolation: NEVER leak "About Kavak" or EEO text (even with "build"/"design")
  const allRenderedBullets = summary.sections.flatMap((s) => s.bullets).join("\n");
  assert.equal(allRenderedBullets.includes("used car market"), false);
  assert.equal(allRenderedBullets.includes("buyer journeys"), false);
  assert.equal(allRenderedBullets.includes("equal opportunity employer"), false);
  assert.equal(allRenderedBullets.includes("inclusive engineering teams"), false);
  assert.ok(summary.boilerplateCount >= 4);
});

test("Slice 1.2: JD sectioning classifies Spanish headings with question marks, company About sections, and isolates boilerplate", () => {
  const esHtml = `
    <p><span><strong>¿Quiénes somos?</strong></span></p>
    <p>En Konfío construimos y diseñamos productos financieros para PyMEs en México con más de 10 años de experiencia en el mercado.</p>
    <p><span><strong>¿Qué harás en tu día a día?</strong></span></p>
    <ul>
      <li>Desarrollar microservicios en TypeScript y Node.js con PostgreSQL.</li>
      <li>Optimizar consultas críticas y pipelines de datos en AWS.</li>
    </ul>
    <p><span><strong>¿Qué buscamos? (Requisitos del puesto)</strong></span></p>
    <ul>
      <li>3+ años trabajando con TypeScript, React y PostgreSQL.</li>
      <li>Experiencia comprobable con Docker y CI/CD.</li>
    </ul>
    <p><span><strong>Requisitos deseables / Plus</strong></span></p>
    <ul>
      <li>Conocimiento de GraphQL y Kubernetes.</li>
    </ul>
    <p><span><strong>¿Qué ofrecemos? Beneficios y prestaciones</strong></span></p>
    <ul>
      <li>Seguro de gastos médicos mayores, aguinaldo superior y vales de despensa.</li>
    </ul>
    <h3>Diversidad e Inclusión</h3>
    <p>En nuestra empresa valoramos la diversidad y garantizamos igualdad de oportunidades sin discriminación.</p>
  `;

  const summary = extractStructuredJobSections(esHtml);
  assert.equal(summary.hasStructuredBullets, true);
  assert.deepEqual(
    summary.sections.map((s) => s.key),
    ["responsibilities", "requirements", "niceToHave", "compensation"]
  );

  const allText = summary.sections.flatMap((s) => s.bullets).join("\n");
  // Boilerplate from "¿Quiénes somos?" (even though it has "construimos", "diseñamos", "años de experiencia")
  // and "Diversidad e Inclusión" must NEVER fall through into Responsibilities or Requirements
  assert.equal(allText.includes("productos financieros para PyMEs"), false);
  assert.equal(allText.includes("igualdad de oportunidades"), false);
  assert.ok(
    summary.sections
      .find((s) => s.key === "responsibilities")!
      .bullets.some((b) => b.includes("microservicios en TypeScript"))
  );
  assert.ok(
    summary.sections
      .find((s) => s.key === "requirements")!
      .bullets.some((b) => b.includes("3+ años trabajando con TypeScript"))
  );
  assert.ok(
    summary.sections
      .find((s) => s.key === "niceToHave")!
      .bullets.some((b) => b.includes("GraphQL"))
  );
  assert.ok(
    summary.sections
      .find((s) => s.key === "compensation")!
      .bullets.some((b) => b.includes("vales de despensa"))
  );
});

test("Slice 2.1: extractYearsOfExperience handles prepositional phrasings, comma-separated clauses, and spelled-out EN/ES numbers", () => {
  // Multi-word prepositional / gerund phrasings without literal "experience"
  assert.equal(
    extractYearsOfExperience("We are seeking a Backend Engineer with 3+ years working with Python and PostgreSQL."),
    3
  );
  assert.equal(
    extractYearsOfExperience("4+ years building distributed systems and REST APIs in production."),
    4
  );
  assert.equal(
    extractYearsOfExperience("Requisitos: 5+ años trabajando con Python, Spark y AWS."),
    5
  );
  assert.equal(
    extractYearsOfExperience("Buscamos perfil con 2+ años desarrollando microservicios en Node.js."),
    2
  );

  // Comma-separated clauses & longer modifier chains before "experience"
  assert.equal(
    extractYearsOfExperience("Must bring 5+ years of relevant, hands-on experience in data engineering."),
    5
  );
  assert.equal(
    extractYearsOfExperience("Requires 3+ years of strong, production full-stack software engineering experience."),
    3
  );
  assert.equal(
    extractYearsOfExperience("Minimum 4+ years, hands-on experience designing cloud pipelines."),
    4
  );

  // Spelled-out English and Spanish numbers
  assert.equal(
    extractYearsOfExperience("Candidates should have three years of experience with SQL and Tableau."),
    3
  );
  assert.equal(
    extractYearsOfExperience("At least five to seven years working with Python and Kubernetes."),
    5
  );
  assert.equal(
    extractYearsOfExperience("Se requieren tres años de experiencia en ciencia de datos."),
    3
  );
  assert.equal(
    extractYearsOfExperience("Mínimo dos años trabajando con Power BI y SQL."),
    2
  );

  // Still rejects spelled-out false positives (degree, contract, vesting, company age)
  assert.equal(
    extractYearsOfExperience("Requires a four-year degree in Computer Science and a four-year vesting schedule."),
    null
  );
  assert.equal(
    extractYearsOfExperience("Founded ten years ago, we offer a two-year rotational fellowship."),
    null
  );
});

test("Slice 2.2: extractYearsOfExperience prioritizes requirement & experience-anchored clauses over zero-experience triggers and ignores internship mentions in company boilerplate", () => {
  // Unheaded JD with experience-anchored clause AND boilerplate internship mention -> must NOT return 0!
  const unheadedWithBoilerplateIntern = `
    Senior Data Engineer
    You will own Snowflake pipelines and bring 4+ years working with Python and dbt.
    Our company celebrates engineering mentorship and runs a summer internship program for local universities.
  `;
  assert.equal(extractYearsOfExperience(unheadedWithBoilerplateIntern), 4);

  // About Us mentions internship program, rest of JD has no years -> must return null (not 0)
  const aboutUsInternshipOnly = `
    <h3>About Acme</h3>
    <p>Acme has hosted an annual internship program since 2018 and partners with universities.</p>
    <h3>Responsibilities</h3>
    <ul>
      <li>Build backend APIs in TypeScript and PostgreSQL.</li>
    </ul>
  `;
  assert.equal(extractYearsOfExperience(aboutUsInternshipOnly), null);

  // Genuine internship / 0-year roles still return 0
  assert.equal(
    extractYearsOfExperience("Data Science Intern — Summer Internship\nJoin our analytics team to learn SQL and Python."),
    0
  );
  assert.equal(
    extractYearsOfExperience("Requisitos: Sin experiencia previa. Recién egresado de Ingeniería en Sistemas."),
    0
  );

  // extractRequiredYearsFromJob respects HTML description lines & extracts 3+ years working with Python
  assert.equal(
    extractRequiredYearsFromJob({
      title: "Data Engineer",
      descriptionHtml:
        "<h3>About Kavak</h3><p>We host a great internship program.</p><h3>What We're Looking For</h3><ul><li>3+ years working with Python and SQL.</li></ul>",
      description: "About Kavak We host a great internship program. What We're Looking For 3+ years working with Python and SQL.",
    }),
    3
  );
});

test("Slice 3.1: shared bilingual skill taxonomy exposes 500+ canonical skills with zero duplicates", () => {
  const combined = [...TECHNICAL_SKILLS_CATALOG, ...DOMAIN_STANDARDS];
  const uniqueLower = new Set(combined.map((s) => s.trim().toLowerCase()));

  assert.ok(
    uniqueLower.size >= 500,
    `Expected at least 500 unique canonical skills in taxonomy, got ${uniqueLower.size}`
  );
  assert.equal(
    uniqueLower.size,
    combined.length,
    "Canonical skill taxonomy must not contain case-insensitive duplicates"
  );
});

test("Slice 3.2: full-JD taxonomy + noun-phrase extraction surfaces 10-20 grounded keywords and avoids artificial 3-keyword 33% drops", () => {
  const typicalTechJob: Partial<JobPosting> = {
    id: "job-realistic-96",
    title: "Senior Full-Stack & Data Platform Engineer",
    company: "Nubank",
    location: "Mexico City, Mexico",
    descriptionHtml: `
      <h3>About Nubank</h3>
      <p>Nubank is fighting complexity across Latin America with modern banking services.</p>
      <h3>What You'll Do</h3>
      <ul>
        <li>Build backend microservices with TypeScript, Node.js, and FastAPI backed by PostgreSQL and Redis.</li>
        <li>Design real-time pipelines using Kafka and ClickHouse on Amazon S3.</li>
        <li>Instrument production services with OpenTelemetry and Grafana dashboards.</li>
        <li>Automate deployments through GitHub Actions, Terraform, Docker, and Kubernetes.</li>
      </ul>
      <h3>What We're Looking For</h3>
      <ul>
        <li>4+ years working with TypeScript, Python, SQL, and REST API design.</li>
        <li>Experience with Playwright testing and DuckDB analytics.</li>
      </ul>
      <h3>Benefits</h3>
      <ul>
        <li>Equity, remote stipend, and major medical insurance.</li>
      </ul>
    `,
    description:
      "About Nubank Nubank is fighting complexity across Latin America. What You'll Do: Build backend microservices with TypeScript, Node.js, and FastAPI backed by PostgreSQL and Redis. Design real-time pipelines using Kafka and ClickHouse on Amazon S3. Instrument production services with OpenTelemetry and Grafana dashboards. Automate deployments through GitHub Actions, Terraform, Docker, and Kubernetes. What We're Looking For: 4+ years working with TypeScript, Python, SQL, and REST API design. Experience with Playwright automated testing and DuckDB analytics.",
  };

  const keywords = extractKeywordsFromJob(typicalTechJob);
  assert.ok(
    keywords.length >= 10 && keywords.length <= 20,
    `Expected 10-20 grounded keywords for a typical technical JD, got ${keywords.length}: ${keywords.join(", ")}`
  );

  // Spot-check keywords from both Responsibilities (not only Requirements!) and Requirements
  const lowerSet = new Set(keywords.map((k) => k.toLowerCase()));
  for (const expected of [
    "typescript",
    "python",
    "sql",
    "rest api",
    "playwright",
    "duckdb",
    "node.js",
    "fastapi",
    "postgresql",
    "redis",
    "kafka",
    "clickhouse",
    "opentelemetry",
    "grafana",
    "terraform",
    "kubernetes",
  ]) {
    assert.ok(lowerSet.has(expected), `Expected grounded keyword "${expected}" in [${keywords.join(", ")}]`);
  }

  // Redundant sub-phrase "GitHub" must be pruned when only "GitHub Actions" appeared
  assert.equal(lowerSet.has("github"), false, "Sub-phrase 'GitHub' should not duplicate 'GitHub Actions'");

  // Realistic candidate missing only 2 keywords (ClickHouse, DuckDB) should NOT suffer a 33% drop!
  const strongCandidate: ResumeProfile = {
    id: "res-strong-96",
    name: "Full-Stack Platform Engineer",
    targetRole: "Senior Full-Stack Engineer",
    parsedSkills: [
      "TypeScript",
      "Node.js",
      "FastAPI",
      "Python",
      "SQL",
      "PostgreSQL",
      "Redis",
      "Kafka",
      "Docker",
      "Kubernetes",
      "Terraform",
      "GitHub Actions",
      "REST API",
      "OpenTelemetry",
      "Grafana",
      "Playwright",
      "Automated Testing",
      "Microservices",
      "Amazon S3",
    ],
    content: `# Mateo Rivera
## Experience
### Senior Software Engineer — FinTech MX (Jan 2021 - Present)
- Built TypeScript, Node.js, and FastAPI microservices using PostgreSQL, Redis, Kafka, Docker, Kubernetes, Terraform, and GitHub Actions.
- Instrumented services with OpenTelemetry, Grafana, and Playwright automated testing on Amazon S3.
## Education
B.S. Computer Science, UNAM (2015 - 2019)
`,
    updatedAt: "2026-12-01T00:00:00Z",
  };

  const checklist = buildKeywordChecklist(strongCandidate, typicalTechJob);
  const score = computeMultidimensionalMatchScore(strongCandidate, typicalTechJob);

  assert.ok(
    checklist.allKeywords.length >= 10 && checklist.allKeywords.length <= 20,
    `Expected 10-20 keywords in Keyword Checklist denominator, got ${checklist.allKeywords.length}`
  );
  assert.ok(
    checklist.coverageScore >= 80,
    `Strong candidate missing only 2 tools should have >= 80% keyword coverage (not 33%), got ${checklist.coverageScore}%`
  );
  assert.ok(
    score.technicalSkills.score >= 80,
    `Strong candidate technicalSkills score should be >= 80, got ${score.technicalSkills.score}`
  );
});

test("Slice 4: ATS diagnostics, dashboard detail view, and Tailoring Sessions always include all parsedSkills and produce identical Match Scores and Keyword Checklists", () => {
  const structured: StructuredResumeContent = {
    contact: {
      fullName: "Elena Morales",
      email: "elena@flowfru.mx",
      phone: "+52 55 9876 5432",
      location: "Mexico City, Mexico",
    },
    summary: "Senior Data Engineer building reliable SQL and Python pipelines.",
    skills: ["SQL", "Python"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Engineer",
        company: "Clip",
        location: "Mexico City, Mexico",
        startDate: "Jan 2021",
        endDate: "Present",
        current: true,
        bullets: [
          "Built SQL and Python pipelines for payment reconciliation across 10M transactions.",
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Computer Science",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [],
  };

  // Profile has additional parsedSkills extracted from the uploaded CV that are NOT in structured.skills or markdown!
  const profile: ResumeProfile = {
    id: "res-parity-96",
    name: "Elena Master CV",
    targetRole: "Senior Data Engineer",
    content: `# Elena Morales
Senior Data Engineer — Mexico City, Mexico
## Summary
Senior Data Engineer building reliable SQL and Python pipelines.
## Experience
### Senior Data Engineer — Clip (Jan 2021 - Present)
- Built SQL and Python pipelines for payment reconciliation across 10M transactions.
## Education
B.S. Computer Science, UNAM (2016 - 2020)
`,
    structuredContent: structured,
    parsedSkills: ["SQL", "Python", "Snowflake", "Kafka", "Terraform", "Docker"],
    updatedAt: "2026-12-01T00:00:00Z",
  };

  const job: Partial<JobPosting> = {
    id: "job-parity-96",
    title: "Senior Data Engineer",
    company: "Kavak",
    location: "Mexico City, Mexico",
    requiredSkills: ["SQL", "Python", "Snowflake", "Kafka", "Terraform", "Airflow"],
    descriptionHtml: `
      <h3>What You'll Do</h3>
      <ul>
        <li>Build streaming ETL pipelines with Python, SQL, Kafka, and Snowflake.</li>
        <li>Automate cloud infrastructure with Terraform, Docker, and Airflow on AWS.</li>
      </ul>
      <h3>Requirements</h3>
      <ul>
        <li>4+ years working with Python, SQL, Snowflake, and Kafka.</li>
        <li>Experience with dbt, Kubernetes, and Data Governance.</li>
      </ul>
    `,
    description:
      "Build streaming ETL pipelines with Python, SQL, Kafka, and Snowflake. Automate cloud infrastructure with Terraform, Docker, and Airflow on AWS. 4+ years working with Python, SQL, Snowflake, and Kafka. Experience with dbt, Kubernetes, and Data Governance.",
  };

  const scoringOptions = {
    candidateCitizenship: "MX",
    referenceDate: new Date("2026-12-01T00:00:00Z"),
  };

  // 1. Dashboard detail view unified match path
  const dashboardUnified = evaluateUnifiedJobMatch(profile, job, scoringOptions);

  // 2. Tailoring Session / Tailoring Harness diagnostics snapshot
  const harnessSnapshot = computeHarnessDiagnosticsSnapshot({
    structured,
    markdown: profile.content,
    profileMeta: profile,
    job,
    scoringOptions,
  });

  // 3. Tailoring drawer score evaluator
  const drawerEval = evaluateTailoredResumeScore(
    structured,
    profile.content,
    profile,
    job,
    scoringOptions
  );

  // Exact Match Score parity across Dashboard Detail, Tailoring Harness, and Tailoring Drawer
  assert.equal(harnessSnapshot.matchScore, dashboardUnified.matchScore);
  assert.equal(drawerEval.score, dashboardUnified.matchScore);
  assert.deepEqual(harnessSnapshot.breakdown, dashboardUnified.breakdown);

  // Exact Keyword Checklist parity across all three paths
  assert.deepEqual(
    harnessSnapshot.checklist.allKeywords,
    dashboardUnified.checklist.allKeywords
  );
  assert.deepEqual(
    harnessSnapshot.checklist.presentKeywords,
    dashboardUnified.checklist.presentKeywords
  );
  assert.deepEqual(
    harnessSnapshot.checklist.missingKeywords,
    dashboardUnified.checklist.missingKeywords
  );
  assert.deepEqual(drawerEval.checklist, dashboardUnified.checklist);

  // All parsedSkills from ResumeProfile (Snowflake, Kafka, Terraform, Docker) MUST be recognized as present!
  for (const parsedSkill of ["Snowflake", "Kafka", "Terraform", "Docker"]) {
    assert.ok(
      harnessSnapshot.checklist.presentKeywords.includes(parsedSkill),
      `Expected parsedSkill "${parsedSkill}" in harness presentKeywords`
    );
    assert.equal(
      harnessSnapshot.checklist.missingKeywords.includes(parsedSkill),
      false,
      `parsedSkill "${parsedSkill}" must NOT appear in missingKeywords`
    );
  }

  // ATS diagnostics skillsCoverage must ALSO credit parsedSkills (5 of 6 requiredSkills = 83%, NOT 2 of 6 = 33%!)
  const ats = computeAtsDiagnostics(
    structured,
    job,
    harnessSnapshot.checklist,
    profile.targetRole,
    profile.parsedSkills
  );
  assert.equal(
    ats.subScores.skillsCoverage,
    83,
    `Expected ATS skillsCoverage to credit parsedSkills (5/6 = 83%), got ${ats.subScores.skillsCoverage}%`
  );
  assert.equal(harnessSnapshot.ats.subScores.skillsCoverage, 83);
});

function withMasterKey<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = key;
  return fn().finally(() => {
    if (prev === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prev;
  });
}

test("Slice 5: optional LLM keyword enrichment grounds results strictly in JD, falls back cleanly to $0 baseline when unconfigured, and never leaks API keys", async () => {
  const {
    buildKeywordEnrichmentPrompt,
    parseGroundedEnrichedKeywords,
  } = await import("../src/lib/llm/keyword-enrichment");
  const { handleEnrichKeywords } = await import(
    "../src/lib/llm/keyword-enrichment-handler"
  );

  const job: Partial<JobPosting> = {
    id: "job-enrich-96",
    title: "Staff Data Platform Engineer",
    company: "Mercado Libre",
    descriptionHtml: `
      <h3>Responsibilities</h3>
      <ul>
        <li>Operate real-time streaming ingestion with Snowpipe, Apache Kafka, and Python.</li>
        <li>Manage schema evolution with Protobuf contracts and Iceberg tables.</li>
      </ul>
      <h3>Requirements</h3>
      <ul>
        <li>5+ years working with SQL, Python, and distributed data warehousing.</li>
        <li>Hands-on experience with cost attribution, query federation, and Lake Formation.</li>
      </ul>
    `,
    description:
      "Operate real-time streaming ingestion with Snowpipe, Apache Kafka, and Python. Manage schema evolution with Protobuf contracts and Iceberg tables. 5+ years working with SQL, Python, and distributed data warehousing. Hands-on experience with cost attribution, query federation, and Lake Formation.",
  };

  const baseline = extractKeywordsFromJob(job);
  assert.ok(baseline.includes("Lake Formation"), "Deterministic cue extraction should already find Lake Formation");
  assert.ok(
    baseline.some((k) => k.toLowerCase() === "query federation"),
    "Deterministic lowercase multi-word extraction should already capture query federation"
  );
  const prompt = buildKeywordEnrichmentPrompt(job, baseline);
  assert.ok(prompt.includes("Snowpipe"));
  assert.ok(prompt.includes("schema evolution"));

  // Pure parser must keep ONLY JD-grounded phrases not already in baseline and drop hallucinated skills
  const grounded = parseGroundedEnrichedKeywords(
    '```json\n{"keywords": ["Snowpipe", "schema evolution", "query federation", "Lake Formation", "Python", "RustHallucination"]}\n```',
    job,
    baseline
  );
  assert.deepEqual(grounded, ["Snowpipe", "schema evolution"]);

  // HTTP handler seam: 401 anon -> 200 deterministic fallback without AI Connection -> 200 LLM-enriched with AI Connection
  const masterKey = randomBytes(32).toString("base64");
  const secretKey = "sk-ant-api03-enrich-test-secret-9696";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "enrich96@flowfru.mx",
      createPublicUser: true,
    });

    // 1. Unauthenticated -> 401
    const anonRes = await handleEnrichKeywords(
      new NextRequest("http://localhost:3000/api/tailoring/enrich-keywords", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job }),
      }),
      { supabase: store.asAnon() }
    );
    assert.equal(anonRes.status, 401);

    // 2. Authenticated WITHOUT AI Connection -> graceful $0 deterministic fallback (never calls upstream)
    const userSupabase = store.asUser(user.id);
    let upstreamCalled = false;
    const noKeyRes = await handleEnrichKeywords(
      new NextRequest("http://localhost:3000/api/tailoring/enrich-keywords", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job }),
      }),
      {
        supabase: userSupabase,
        fetchImpl: async () => {
          upstreamCalled = true;
          return new Response("{}");
        },
      }
    );
    assert.equal(noKeyRes.status, 200);
    assert.equal(upstreamCalled, false);
    const noKeyBody = (await noKeyRes.json()) as {
      usedLlm: boolean;
      enrichedKeywords: string[];
      baselineKeywords: string[];
    };
    assert.equal(noKeyBody.usedLlm, false);
    assert.deepEqual(noKeyBody.enrichedKeywords, []);
    assert.ok(noKeyBody.baselineKeywords.length > 0);

    // 3. Configure encrypted AI Connection -> enriches with grounded JD terms and never leaks plaintext key
    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-5-20250929",
          apiKey: secretKey,
        }),
      }),
      { supabase: userSupabase }
    );
    assert.equal(saveRes.status, 200);

    const enrichedRes = await handleEnrichKeywords(
      new NextRequest("http://localhost:3000/api/tailoring/enrich-keywords", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job }),
      }),
      {
        supabase: userSupabase,
        fetchImpl: async (_url, init) => {
          assert.equal(new Headers(init?.headers).get("x-api-key"), secretKey);
          return new Response(
            JSON.stringify({
              content: [
                {
                  text: '{"keywords": ["Snowpipe", "schema evolution", "InventedSkillNotInJd"]}',
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );

    assert.equal(enrichedRes.status, 200);
    const rawJson = await enrichedRes.text();
    assert.equal(rawJson.includes(secretKey), false, "Response must never leak plaintext API key");
    const enrichedBody = JSON.parse(rawJson) as {
      usedLlm: boolean;
      enrichedKeywords: string[];
      baselineKeywords: string[];
    };
    assert.equal(enrichedBody.usedLlm, true);
    assert.deepEqual(enrichedBody.enrichedKeywords, ["Snowpipe", "schema evolution"]);

    // Verify enriched keywords layer cleanly onto Tailoring Harness snapshot
    const baseStructured: StructuredResumeContent = {
      contact: { fullName: "Ana", email: "ana@flowfru.mx", phone: "", location: "CDMX" },
      summary: "Data Engineer skilled in Python, SQL, and Snowpipe.",
      skills: ["Python", "SQL", "Snowpipe"],
      experience: [],
      education: [],
      projects: [],
    };
    const enrichedSnapshot = computeHarnessDiagnosticsSnapshot({
      structured: baseStructured,
      profileMeta: {
        id: "r-enrich",
        name: "Base",
        targetRole: "Data Platform Engineer",
        parsedSkills: ["Python", "SQL", "Snowpipe"],
      },
      job,
      extraKeywords: enrichedBody.enrichedKeywords,
    });
    assert.ok(enrichedSnapshot.checklist.presentKeywords.includes("Snowpipe"));
    assert.ok(enrichedSnapshot.checklist.missingKeywords.includes("schema evolution"));
  });
});
