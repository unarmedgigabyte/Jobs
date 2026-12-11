import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import {
  parseJobDescriptionBlocks,
  repairMojibake,
  sanitizeJobDescription,
} from "../src/lib/job-description";
import { formatJobPostedDate } from "../src/lib/job-feed-format";
import { loadDashboardData } from "../src/lib/dashboard-loader";
import {
  PUBLIC_JOBS_CACHE_TAG,
  queryPublicJobs,
} from "../src/lib/public-jobs";
import { handlePostJobSync } from "../src/lib/jobs-sync-handler";
import { classifyJobSector, extractYearsOfExperience } from "../src/lib/sectors";
import { computeMultidimensionalMatchScore, extractSeniorityLevel } from "../src/lib/scoring";
import { filterAndScoreDashboardJobs } from "../src/lib/dashboard-jobs";
import { buildAtsBrowserSearchLinks } from "../src/lib/ats-browser-links";
import type { JobPosting, ResumeProfile } from "../src/lib/types";
import { createInMemorySupabaseStore } from "./helpers/in-memory-supabase";
import type { TableInsert } from "../src/lib/db-types";

test("Slice 2: sanitizeJobDescription decodes HTML entities before sanitization and repairs encoding mojibake", () => {
  // Greenhouse-style entity-encoded HTML + double-encoded XSS + Spanish named entities
  const encodedHtml =
    "&lt;script&gt;alert('xss')&lt;/script&gt;&lt;h2&gt;Acerca del rol en M&eacute;xico&lt;/h2&gt;" +
    "&lt;p&gt;Buscamos Analista con &lt; 3 a&ntilde;os en &lt;strong&gt;SQL &amp; Python&lt;/strong&gt;.&lt;/p&gt;" +
    "&lt;ul&gt;&lt;li&gt;Dominio de Power BI&lt;/li&gt;&lt;li&gt;Comunicaci&oacute;n efectiva&lt;/li&gt;&lt;/ul&gt;";

  const cleaned = sanitizeJobDescription(encodedHtml);
  assert.ok(!/<\/?[a-z][^>]*>/i.test(cleaned), `expected no literal HTML tags, got: ${cleaned}`);
  assert.ok(!cleaned.includes("alert("), "entity-encoded script tags must be stripped");
  assert.ok(cleaned.includes("Acerca del rol en México"));
  assert.ok(cleaned.includes("< 3 años"));
  assert.ok(cleaned.includes("SQL & Python"));
  assert.ok(cleaned.includes("• Dominio de Power BI"));
  assert.ok(cleaned.includes("• Comunicación efectiva"));

  // UTF-8 decoded as Latin-1 / Windows-1252 mojibake repair
  const mojibake =
    "PosiciÃ³n en Ciudad de MÃ©xico â€” 2 aÃ±os de anÃ¡lisis de datos. Â¿Tienes experiencia en SQLâ€™s window functions? Â Extra space.";
  const repaired = repairMojibake(mojibake);
  assert.equal(
    repaired,
    "Posición en Ciudad de México — 2 años de análisis de datos. ¿Tienes experiencia en SQL’s window functions?  Extra space."
  );
  assert.equal(
    sanitizeJobDescription(mojibake),
    "Posición en Ciudad de México — 2 años de análisis de datos. ¿Tienes experiencia en SQL’s window functions? Extra space."
  );

  // Valid UTF-8 Spanish text must remain untouched
  const validSpanish = "Posición en Querétaro, México — 3 años de experiencia en análisis y estadística.";
  assert.equal(repairMojibake(validSpanish), validSpanish);
});

test("Slice 2: parseJobDescriptionBlocks preserves semantic headings, paragraphs, and bullet lists from HTML and plain text", () => {
  const htmlInput = `
    &lt;h2&gt;About the Role&lt;/h2&gt;
    &lt;p&gt;Join our Mexico City analytics team.&lt;/p&gt;
    &lt;p&gt;&lt;strong&gt;Requirements&lt;/strong&gt;&lt;/p&gt;
    &lt;ul&gt;
      &lt;li&gt;SQL and dbt&lt;/li&gt;
      &lt;li&gt;Python &amp; Power BI&lt;/li&gt;
    &lt;/ul&gt;
  `;

  const htmlBlocks = parseJobDescriptionBlocks(htmlInput);
  assert.deepEqual(htmlBlocks, [
    { type: "heading", text: "About the Role" },
    { type: "paragraph", text: "Join our Mexico City analytics team." },
    { type: "heading", text: "Requirements" },
    { type: "list", items: ["SQL and dbt", "Python & Power BI"] },
  ]);

  // Already-sanitized plain text (e.g. stored in job_postings.raw_text by Ingest Pipeline)
  const plainInput = [
    "Responsabilidades:",
    "• Diseñar tableros en Power BI",
    "• Construir modelos en dbt y SQL",
    "",
    "Acerca del equipo",
    "Trabajamos en modalidad híbrida en Ciudad de México con equipos de producto.",
  ].join("\n");

  const plainBlocks = parseJobDescriptionBlocks(plainInput);
  assert.deepEqual(plainBlocks, [
    { type: "heading", text: "Responsabilidades" },
    {
      type: "list",
      items: ["Diseñar tableros en Power BI", "Construir modelos en dbt y SQL"],
    },
    { type: "heading", text: "Acerca del equipo" },
    {
      type: "paragraph",
      text: "Trabajamos en modalidad híbrida en Ciudad de México con equipos de producto.",
    },
  ]);
});

test("Slice 3: formatJobPostedDate renders honest employer Posted date or First seen (employer date unlisted)", () => {
  const ref = new Date("2026-11-30T12:00:00Z");

  // Explicit employer posted date
  const listed = formatJobPostedDate(
    {
      postedAt: "2026-11-24T12:00:00Z",
      firstSeenAt: "2026-11-29T12:00:00Z",
    },
    ref
  );
  assert.equal(listed.isEmployerDateListed, true);
  assert.equal(listed.calendarDate, "Nov 24, 2026");
  assert.equal(listed.relativeAge, "6d ago");
  assert.equal(listed.detailLabel, "Posted Nov 24, 2026 · 6d ago");
  assert.equal(listed.compactLabel, "6d ago");

  // Null postedAt -> honest First seen label using firstSeenAt
  const unlisted = formatJobPostedDate(
    {
      postedAt: null,
      firstSeenAt: "2026-11-28T15:00:00Z",
    },
    ref
  );
  assert.equal(unlisted.isEmployerDateListed, false);
  assert.equal(unlisted.calendarDate, "Nov 28, 2026");
  assert.equal(
    unlisted.detailLabel,
    "First seen Nov 28, 2026 (employer date unlisted)"
  );
  assert.equal(unlisted.compactLabel, "First seen Nov 28");

  // Both missing -> honest fallback
  const missing = formatJobPostedDate({ postedAt: null, firstSeenAt: undefined }, ref);
  assert.equal(missing.isEmployerDateListed, false);
  assert.equal(missing.calendarDate, null);
  assert.equal(missing.detailLabel, "Employer date unlisted");
  assert.equal(missing.compactLabel, "Date unlisted");
});

test("Slice 4: loadDashboardData and queryPublicJobs filter out global middleman remote boards in Supabase before applying page limits", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  const rows: TableInsert<"job_postings">[] = [];

  // Seed 220 newer global middleman remote postings (exceeds MAX_PUBLIC_JOBS_LIMIT = 200)
  for (let i = 0; i < 220; i++) {
    const source =
      i % 3 === 0
        ? "global-remote:himalayas"
        : i % 3 === 1
          ? "global-remote:remoteok"
          : "remotive";
    rows.push({
      id: `global-${i}`,
      source,
      source_url: `https://himalayas.app/jobs/global-${i}`,
      title: `Global Remote Engineer ${i}`,
      company: "US Remote Co",
      location: "Remote - Worldwide",
      country_code: "US",
      sector: "tech",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      raw_text: "<p>Global remote role</p>",
      status: "active",
      posted_at: `2026-11-30T${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00.000Z`,
      first_seen_at: "2026-11-30T10:00:00.000Z",
    });
  }

  // Seed 14 older dated Mexico postings + 1 Mexico posting with null posted_at
  for (let i = 0; i < 14; i++) {
    rows.push({
      id: `mx-${i}`,
      source: i % 2 === 0 ? "greenhouse:kavak" : "freehire:mx",
      source_url: `https://boards.greenhouse.io/kavak/jobs/mx-${i}`,
      title: `Analista de Datos ${i}`,
      company: "Kavak",
      location: "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      raw_text: "<p>SQL y Power BI en CDMX</p>",
      status: "active",
      posted_at: `2026-11-${String(10 + i).padStart(2, "0")}T12:00:00.000Z`,
      first_seen_at: `2026-11-${String(10 + i).padStart(2, "0")}T12:00:00.000Z`,
    });
  }
  rows.push({
    id: "mx-unlisted-date",
    source: "workday:bbva",
    source_url: "https://bbva.wd3.myworkdayjobs.com/BBVA/job/CDMX/unlisted-1",
    title: "Data Engineer",
    company: "BBVA",
    location: "Ciudad de México, Mexico",
    country_code: "MX",
    sector: "data",
    hub: "cdmx",
    workplace_type: "hybrid",
    raw_text: "<p>Build data pipelines in Mexico City</p>",
    status: "active",
    posted_at: null,
    first_seen_at: "2026-11-29T12:00:00.000Z",
  });

  await service.from("job_postings").insert(rows);

  // Default Mexico / CDMX dashboard load must exclude all 220 global middleman rows at DB level
  const defaultDash = await loadDashboardData(store.asAnon() as never);
  assert.equal(defaultDash.jobs.length, 15);
  assert.ok(
    defaultDash.jobs.every((j) => j.id.startsWith("mx-")),
    "Default dashboard feed must return all 15 Mexico roles without global remote crowd-out"
  );
  // Dated postings must sort ahead of posted_at=null postings (nullsFirst: false)
  assert.equal(defaultDash.jobs[0].id, "mx-13");
  assert.equal(defaultDash.jobs[defaultDash.jobs.length - 1].id, "mx-unlisted-date");
  assert.equal(defaultDash.jobs[defaultDash.jobs.length - 1].postedAt, null);
  assert.equal(
    defaultDash.jobs[defaultDash.jobs.length - 1].firstSeenAt,
    "2026-11-29T12:00:00.000Z"
  );

  // Explicit Worldwide dashboard load unlocks global remote postings (default page 1, pageSize 25)
  const worldwideDash = await loadDashboardData(store.asAnon() as never, {
    location: "Worldwide",
  });
  assert.equal(worldwideDash.jobs.length, 25);
  assert.equal(worldwideDash.totalCount, 235);
  assert.equal(worldwideDash.totalPages, 10);
  assert.ok(worldwideDash.jobs.some((j) => j.id.startsWith("global-")));

  // Public jobs API query for Mexico City also excludes global boards before paging
  const publicMx = await queryPublicJobs({ location: "Mexico City", limit: 20 }, store.asAnon());
  assert.equal(publicMx.jobs.length, 14);
  assert.ok(publicMx.jobs.every((j) => j.id.startsWith("mx-")));
});

test("Slice 4: POST /api/jobs/sync invalidates public job feed cache tag only after successful persisted sync", async () => {
  const store = createInMemorySupabaseStore();
  let invalidatedTags: string[] = [];

  const successRunSync = async () => ({
    success: true,
    total: 5,
    sector: null,
    location: null,
    syncedAt: "2026-11-30T12:00:00.000Z",
    adaptersRun: ["greenhouse:kavak"],
    jobs: [],
    coverage: { covered: 1, total: 1 },
    errors: [],
  });

  // 1. Successful persisted sync -> invalidates PUBLIC_JOBS_CACHE_TAG
  const res1 = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", {
      method: "POST",
      headers: { Authorization: "Bearer secret-cron", "Content-Type": "application/json" },
      body: JSON.stringify({ persist: true }),
    }),
    {
      supabase: store.asAnon(),
      cronSecret: "secret-cron",
      runSync: successRunSync,
      onInvalidateFeedCache: (tag) => invalidatedTags.push(tag),
    }
  );
  assert.equal(res1.status, 200);
  assert.deepEqual(invalidatedTags, [PUBLIC_JOBS_CACHE_TAG]);

  // 2. Dry-run (persist: false) -> does NOT invalidate cache
  const dryRunTags: string[] = [];
  const res2 = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", {
      method: "POST",
      headers: { Authorization: "Bearer secret-cron", "Content-Type": "application/json" },
      body: JSON.stringify({ persist: false }),
    }),
    {
      supabase: store.asAnon(),
      cronSecret: "secret-cron",
      runSync: successRunSync,
      onInvalidateFeedCache: (tag) => dryRunTags.push(tag),
    }
  );
  assert.equal(res2.status, 200);
  assert.deepEqual(dryRunTags, []);

  // 3. Failed sync -> does NOT invalidate cache
  const failedTags: string[] = [];
  const res3 = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", {
      method: "POST",
      headers: { Authorization: "Bearer secret-cron", "Content-Type": "application/json" },
      body: JSON.stringify({ persist: true }),
    }),
    {
      supabase: store.asAnon(),
      cronSecret: "secret-cron",
      runSync: async () => ({
        ...(await successRunSync()),
        success: false,
      }),
      onInvalidateFeedCache: (tag) => failedTags.push(tag),
    }
  );
  assert.equal(res3.status, 500);
  assert.deepEqual(failedTags, []);
});

test("Slice 5: extractYearsOfExperience parses Spanish and English experience phrases while ignoring company age", () => {
  // Spanish zero-experience & entry phrases
  assert.equal(extractYearsOfExperience("Buscamos recién egresado sin experiencia previa"), 0);
  assert.equal(extractYearsOfExperience("Becario de Analítica de Datos — CDMX"), 0);
  assert.equal(extractYearsOfExperience("Practicante de Ingeniería de Software"), 0);
  assert.equal(extractYearsOfExperience("No prior experience required, new grad welcome"), 0);

  // Spanish numeric ranges and phrasing
  assert.equal(extractYearsOfExperience("Requisitos: 1-2 años de experiencia en SQL"), 1);
  assert.equal(extractYearsOfExperience("De 2 a 4 años de experiencia comprobable"), 2);
  assert.equal(extractYearsOfExperience("Mínimo 3 años de experiencia en Python y AWS"), 3);
  assert.equal(extractYearsOfExperience("Experiencia mínima de 5 años liderando equipos"), 5);

  // Company age & candidate age must NEVER be extracted as required years of experience
  assert.equal(
    extractYearsOfExperience(
      "Empresa mexicana con más de 25 años en el mercado busca Analista de Datos con 1-2 años de experiencia en SQL."
    ),
    1
  );
  assert.equal(
    extractYearsOfExperience(
      "Founded 15 years ago, we build cloud tools for Latin America. Looking for a Data Analyst."
    ),
    null
  );
  assert.equal(
    extractYearsOfExperience(
      "Con más de 18 años de trayectoria en Latinoamérica. Buscamos desarrollador backend."
    ),
    null
  );
  assert.equal(
    extractYearsOfExperience(
      "Requisitos: mayor de 18 años, disponibilidad inmediata, sin experiencia previa."
    ),
    0
  );
});

test("Slice 5: Spanish Sector classification and bilingual EN/ES Match Score align titles, skills, seniority, and degrees", () => {
  assert.equal(
    classifyJobSector({
      title: "Analista de Inteligencia de Negocios",
      description: "Construcción de tableros, modelado de datos y estadística con SQL.",
    }),
    "data"
  );
  assert.equal(
    classifyJobSector({
      title: "Becario de Ciencia de Datos",
      description: "Apoyo en analítica de datos y visualización de datos.",
    }),
    "data"
  );
  assert.equal(
    classifyJobSector({
      title: "Ingeniero de Nube y Microservicios",
      description: "Desarrollo de software en la nube con pruebas automatizadas.",
    }),
    "tech"
  );

  assert.equal(extractSeniorityLevel("Recién egresado Analista de Datos").level, 1);
  assert.equal(extractSeniorityLevel("Líder Técnico Backend").level, 5);
  assert.equal(extractSeniorityLevel("Gerente de Ingeniería de Datos").level, 6);

  // English resume scored against Spanish Job Posting
  const enResume: ResumeProfile = {
    id: "res-en",
    name: "Data Analyst EN",
    targetRole: "Data Analyst",
    parsedSkills: ["SQL", "Python", "Power BI", "Data Modeling", "Statistics"],
    content: `# Sofia Lopez
Data Analyst
## Experience
Data Analyst | FintechMX | Jan 2023 - Present
- Built SQL, Python, Power BI, Data Modeling, and Statistics dashboards.
## Education
B.S. in Data Science (2018 - 2022)`,
    updatedAt: "2026-11-01T00:00:00Z",
  };

  const esJob: Partial<JobPosting> = {
    id: "job-es-1",
    title: "Analista de Datos",
    company: "Kavak",
    location: "Ciudad de México, México",
    description:
      "Buscamos Analista de Datos con 2 a 3 años de experiencia en SQL, Python, Power BI, Modelado de datos y Estadística. Licenciatura en Ciencia de Datos.",
    sector: "data",
  };

  const score = computeMultidimensionalMatchScore(enResume, esJob, {
    candidateCitizenship: "MX",
    referenceDate: new Date("2026-11-30T00:00:00Z"),
  });

  assert.ok(
    score.titleSeniority.score >= 80,
    `Expected strong EN/ES title alignment >= 80, got ${score.titleSeniority.score} (${score.titleSeniority.details})`
  );
  const matchedLower = score.technicalSkills.matched.map((s) => s.toLowerCase());
  assert.ok(matchedLower.includes("sql"));
  assert.ok(matchedLower.includes("data modeling"));
  assert.ok(matchedLower.includes("statistics"));
  assert.equal(score.experienceTimeline.requiredYears, 2);
  assert.ok(
    score.educationCertifications.score >= 80,
    `Expected aligned EN/ES degree score >= 80, got ${score.educationCertifications.score}`
  );
  assert.ok(score.overall >= 80, `Expected high bilingual overall score >= 80, got ${score.overall}`);
});

test("Slice 5: Experience filter strictly hides mismatched tiers, ranks explicit matches first, and places unlisted below when toggle is ON", () => {
  const makeJob = (overrides: Partial<JobPosting>): JobPosting => ({
    id: overrides.id ?? "j1",
    title: overrides.title ?? "Data Analyst",
    company: overrides.company ?? "Kavak",
    location: overrides.location ?? "Mexico City, CDMX, Mexico",
    countryCode: "MX",
    remote: false,
    workplaceType: "hybrid",
    source: "greenhouse:kavak",
    postedAt: overrides.postedAt ?? "2026-11-28T12:00:00Z",
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: [],
    description: overrides.description ?? "",
    sector: overrides.sector ?? "data",
    hub: "cdmx",
    status: "active",
    experienceYears: overrides.experienceYears,
  });

  const jobs: JobPosting[] = [
    // Unlisted role placed FIRST in raw input to prove explicit matches are ranked above it
    makeJob({
      id: "unlisted_role",
      title: "Analista de Datos",
      description: "Empresa mexicana con 20 años en el mercado. SQL y Power BI.",
      experienceYears: undefined,
    }),
    makeJob({
      id: "senior_role",
      title: "Senior Data Engineer",
      experienceYears: 6,
    }),
    makeJob({
      id: "junior_es",
      title: "Analista de Negocios",
      description: "Requisitos: 1-2 años de experiencia en SQL y Python.",
      experienceYears: undefined,
    }),
    makeJob({
      id: "es_entry_becario",
      title: "Becario de Ciencia de Datos",
      description: "Recién egresado, sin experiencia previa.",
      experienceYears: undefined,
    }),
    makeJob({
      id: "en_entry_explicit",
      title: "Data Analyst Intern",
      experienceYears: 0,
    }),
  ];

  // 1. Default includeUnlistedExperience (ON): explicit entry matches FIRST, unlisted BELOW, mismatched HIDDEN
  const entryDefault = filterAndScoreDashboardJobs(jobs, {
    experienceLevel: "entry",
  });
  assert.deepEqual(
    entryDefault.map((j) => j.id),
    ["es_entry_becario", "en_entry_explicit", "unlisted_role"]
  );
  assert.equal(entryDefault[0].experienceUnlisted, false);
  assert.equal(entryDefault[1].experienceUnlisted, false);
  assert.equal(entryDefault[2].experienceUnlisted, true);

  // 2. includeUnlistedExperience = false: ONLY explicit entry matches
  const entryStrict = filterAndScoreDashboardJobs(jobs, {
    experienceLevel: "entry",
    includeUnlistedExperience: false,
  });
  assert.deepEqual(
    entryStrict.map((j) => j.id),
    ["es_entry_becario", "en_entry_explicit"]
  );

  // 3. Junior tier: junior_es ranked FIRST (extracted "1-2 años"), unlisted BELOW, entry & senior HIDDEN
  const juniorDefault = filterAndScoreDashboardJobs(jobs, {
    experienceLevel: "junior",
  });
  assert.deepEqual(
    juniorDefault.map((j) => j.id),
    ["junior_es", "unlisted_role"]
  );
  assert.equal(juniorDefault[0].experienceUnlisted, false);
  assert.equal(juniorDefault[1].experienceUnlisted, true);
});

test("Slice 6: buildAtsBrowserSearchLinks produces 5 pure browser Google site: ATS launch links with zero scraping", () => {
  const links = buildAtsBrowserSearchLinks({
    role: "Data Analyst",
    location: "Mexico City, CDMX, Mexico",
    sector: "data",
  });

  assert.deepEqual(
    links.map((l) => l.id),
    ["greenhouse", "lever", "ashby", "workable", "yc"]
  );
  assert.deepEqual(
    links.map((l) => l.siteDomain),
    [
      "boards.greenhouse.io",
      "jobs.lever.co",
      "jobs.ashbyhq.com",
      "apply.workable.com",
      "ycombinator.com/jobs",
    ]
  );

  for (const link of links) {
    assert.ok(link.href.startsWith("https://www.google.com/search?q="));
    const parsed = new URL(link.href);
    const q = parsed.searchParams.get("q") ?? "";
    assert.ok(q.includes(`site:${link.siteDomain}`), `Expected site operator in ${q}`);
    assert.ok(q.includes('"Data Analyst"'), `Expected quoted role in ${q}`);
    assert.ok(/Mexico City|CDMX/i.test(q), `Expected Mexico City / CDMX location in ${q}`);
  }

  // Worldwide query omits location clause and falls back to sector keywords when role is empty
  const worldwideLinks = buildAtsBrowserSearchLinks({
    role: "",
    location: "Worldwide",
    sector: "tech",
  });
  const ghQuery = new URL(worldwideLinks[0].href).searchParams.get("q") ?? "";
  assert.ok(ghQuery.includes("site:boards.greenhouse.io"));
  assert.ok(ghQuery.includes("Software Engineer"));
  assert.ok(!/Mexico City|Worldwide/i.test(ghQuery));
});

test("Slice 6: Dashboard UI contracts enforce Google Favicons, semantic descriptions, honest posted dates, unlisted toggle, and browser ATS links", () => {
  const root = process.cwd();
  const badgeSrc = readFileSync(
    join(root, "src", "components", "dashboard", "CompanyBadge.tsx"),
    "utf8"
  );
  const detailSrc = readFileSync(
    join(root, "src", "components", "dashboard", "JobBoardDetail.tsx"),
    "utf8"
  );
  const cardSrc = readFileSync(
    join(root, "src", "components", "dashboard", "JobBoardCard.tsx"),
    "utf8"
  );
  const boardSrc = readFileSync(
    join(root, "src", "components", "dashboard", "JobBoard.tsx"),
    "utf8"
  );

  assert.ok(!/logo\.clearbit\.com/i.test(badgeSrc), "CompanyBadge must remove dead Clearbit URL");
  assert.ok(/buildCompanyLogoUrl/.test(badgeSrc), "CompanyBadge must use Google Favicons builder");

  assert.ok(
    !/buildDescriptionSnippet\([^)]*680/.test(detailSrc),
    "JobBoardDetail must eliminate the 680-char newline-flattening block"
  );
  assert.ok(
    /parseJobDescriptionBlocks/.test(detailSrc),
    "JobBoardDetail must render structured semantic description blocks"
  );
  assert.ok(
    /formatJobPostedDate/.test(detailSrc),
    "JobBoardDetail must format honest Posted vs First seen dates"
  );
  assert.ok(
    /sourceUrl=/.test(detailSrc) && /sourceUrl=/.test(cardSrc),
    "JobBoardDetail and JobBoardCard must pass sourceUrl to CompanyBadge"
  );

  assert.ok(
    /formatJobPostedDate/.test(cardSrc),
    "JobBoardCard must use honest posted/first-seen date formatting"
  );
  assert.ok(
    /Experience unlisted/.test(cardSrc),
    "JobBoardCard must badge Experience unlisted roles"
  );

  assert.ok(
    !/Include unlisted experience/i.test(boardSrc),
    "JobBoard must not render the removed Include unlisted experience checkbox"
  );
  assert.ok(
    !/buildAtsBrowserSearchLinks|Search ATS in Google/i.test(boardSrc),
    "JobBoard must not render manual Google ATS search links"
  );
});

test("Slice 7: loadDashboardData excludes foreign domestic ATS roles (US/GB/DE/IN) at DB level before 200-row slice so MX/LATAM/GLOBAL/null roles are never crowded out", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  const rows: TableInsert<"job_postings">[] = [];
  const foreignCountries = ["US", "GB", "DE", "IN"] as const;

  // Seed 220 newer non-middleman ATS postings in foreign domestic markets (US/GB/DE/IN)
  for (let i = 0; i < 220; i++) {
    const country = foreignCountries[i % foreignCountries.length];
    rows.push({
      id: `foreign-ats-${i}`,
      source: i % 2 === 0 ? "greenhouse:stripe" : "lever:netflix",
      source_url: `https://boards.greenhouse.io/stripe/jobs/foreign-${i}`,
      title: `Data Engineer ${i}`,
      company: "Global ATS Corp",
      location: country === "US" ? "San Francisco, CA, US" : `Hub, ${country}`,
      country_code: country,
      sector: "data",
      hub: "other_mx",
      workplace_type: "onsite",
      raw_text: "<p>Domestic foreign ATS role</p>",
      status: "active",
      posted_at: `2026-11-30T${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00.000Z`,
      first_seen_at: "2026-11-30T10:00:00.000Z",
    });
  }

  // Seed 10 older Mexico ATS postings
  for (let i = 0; i < 10; i++) {
    rows.push({
      id: `mx-ats-${i}`,
      source: "greenhouse:kavak",
      source_url: `https://boards.greenhouse.io/kavak/jobs/mx-ats-${i}`,
      title: `Senior Data Analyst ${i}`,
      company: "Kavak",
      location: "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      raw_text: "<p>SQL y Python en Ciudad de México</p>",
      status: "active",
      posted_at: `2026-11-${String(10 + i).padStart(2, "0")}T12:00:00.000Z`,
      first_seen_at: `2026-11-${String(10 + i).padStart(2, "0")}T12:00:00.000Z`,
    });
  }

  await service.from("job_postings").insert(rows);

  // Also simulate regional/global/untagged country_code rows directly in table store
  store.tables.job_postings.push(
    {
      ...store.tables.job_postings[store.tables.job_postings.length - 1],
      id: "latam-ats-1",
      source_url: "https://jobs.lever.co/bitso/latam-1",
      title: "Analytics Engineer LATAM",
      country_code: "LATAM",
    },
    {
      ...store.tables.job_postings[store.tables.job_postings.length - 1],
      id: "global-ats-1",
      source_url: "https://jobs.lever.co/bitso/global-1",
      title: "Analytics Engineer Global",
      country_code: "GLOBAL",
    },
    {
      ...store.tables.job_postings[store.tables.job_postings.length - 1],
      id: "null-country-ats-1",
      source_url: "https://jobs.lever.co/bitso/null-1",
      title: "Analytics Engineer Untagged",
      country_code: null as unknown as string,
    }
  );

  // Default Mexico/regional dashboard load must NOT be crowded out by 220 newer US/GB/DE/IN ATS rows
  const defaultDash = await loadDashboardData(store.asAnon() as never);
  assert.equal(defaultDash.jobs.length, 13);
  assert.ok(
    !defaultDash.jobs.some((j) => j.id.startsWith("foreign-ats-")),
    "Foreign domestic US/GB/DE/IN ATS postings must be excluded at DB level before slicing"
  );
  assert.ok(defaultDash.jobs.some((j) => j.id === "mx-ats-0"));
  assert.ok(defaultDash.jobs.some((j) => j.id === "latam-ats-1"));
  assert.ok(defaultDash.jobs.some((j) => j.id === "global-ats-1"));
  assert.ok(defaultDash.jobs.some((j) => j.id === "null-country-ats-1"));

  // Worldwide load still includes foreign domestic ATS postings (default page 1, pageSize 25)
  const worldwideDash = await loadDashboardData(store.asAnon() as never, {
    location: "Worldwide",
  });
  assert.equal(worldwideDash.jobs.length, 25);
  assert.equal(worldwideDash.totalCount, 233);
  assert.equal(worldwideDash.totalPages, 10);
  assert.ok(worldwideDash.jobs.some((j) => j.id.startsWith("foreign-ats-")));
});

test("Slice 8: /api/jobs matchesExperienceLevel and queryPublicJobs have bilingual EN/ES and unlisted-experience parity with /dashboard", async () => {
  const { matchesExperienceLevel } = await import("../src/lib/public-jobs");
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  await service.from("job_postings").insert([
    {
      id: "api-unlisted",
      source: "greenhouse:kavak",
      source_url: "https://boards.greenhouse.io/kavak/jobs/api-unlisted",
      title: "Analista de Datos",
      company: "Kavak",
      location: "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      experience_years: null,
      raw_text: "<p>Empresa con 20 años en México. SQL y Power BI.</p>",
      status: "active",
      posted_at: "2026-11-30T12:00:00.000Z",
    },
    {
      id: "api-es-entry-sin-exp",
      source: "greenhouse:clip",
      source_url: "https://boards.greenhouse.io/clip/jobs/api-es-entry",
      title: "Analista de Datos",
      company: "Clip",
      location: "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      experience_years: null,
      raw_text: "<p>Vacante para recién egresado, sin experiencia previa.</p>",
      status: "active",
      posted_at: "2026-11-29T12:00:00.000Z",
    },
    {
      id: "api-es-junior-1-2",
      source: "lever:bitso",
      source_url: "https://jobs.lever.co/bitso/api-es-junior",
      title: "Analista de Negocios",
      company: "Bitso",
      location: "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "remote",
      experience_years: null,
      raw_text: "<p>Requisitos: 1-2 años de experiencia en SQL y Python.</p>",
      status: "active",
      posted_at: "2026-11-28T12:00:00.000Z",
    },
    {
      id: "api-es-gerente",
      source: "ashby:nu",
      source_url: "https://jobs.ashbyhq.com/nu/api-es-gerente",
      title: "Gerente de Analítica de Datos",
      company: "Nu Mexico",
      location: "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      experience_years: null,
      raw_text: "<p>Liderar equipo de ciencia de datos en CDMX.</p>",
      status: "active",
      posted_at: "2026-11-27T12:00:00.000Z",
    },
  ]);

  // Direct helper parity checks for Spanish phrases & unlisted semantics
  assert.equal(
    matchesExperienceLevel(
      {
        title: "Analista de Datos",
        experience_years: null,
        raw_text: "Recién egresado, sin experiencia previa.",
      },
      "entry",
      { includeUnlistedExperience: false }
    ),
    true
  );
  assert.equal(
    matchesExperienceLevel(
      {
        title: "Gerente de Analítica",
        experience_years: null,
        raw_text: "Dirigir equipo de BI.",
      },
      "lead",
      { includeUnlistedExperience: false }
    ),
    true
  );
  assert.equal(
    matchesExperienceLevel(
      {
        title: "Gerente de Analítica",
        experience_years: null,
        raw_text: "Dirigir equipo de BI.",
      },
      "entry"
    ),
    false
  );

  const anon = store.asAnon();

  // Entry: explicit Spanish "sin experiencia" / "recién egresado" ranked FIRST, unlisted BELOW, junior/gerente HIDDEN
  const entryRes = await queryPublicJobs({ level: "entry" }, anon);
  assert.deepEqual(
    entryRes.jobs.map((j) => j.id),
    ["api-es-entry-sin-exp", "api-unlisted"]
  );

  // Strict entry (includeUnlistedExperience: false): ONLY explicit entry match
  const entryStrict = await queryPublicJobs(
    { level: "entry", includeUnlistedExperience: false },
    anon
  );
  assert.deepEqual(
    entryStrict.jobs.map((j) => j.id),
    ["api-es-entry-sin-exp"]
  );

  // Junior: Spanish "1-2 años" ranked FIRST, unlisted BELOW
  const juniorRes = await queryPublicJobs({ level: "junior" }, anon);
  assert.deepEqual(
    juniorRes.jobs.map((j) => j.id),
    ["api-es-junior-1-2", "api-unlisted"]
  );

  // Lead: Spanish "Gerente" ranked FIRST, unlisted BELOW
  const leadRes = await queryPublicJobs({ level: "lead" }, anon);
  assert.deepEqual(
    leadRes.jobs.map((j) => j.id),
    ["api-es-gerente", "api-unlisted"]
  );
});
