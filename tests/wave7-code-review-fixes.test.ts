import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import { generateExtensionToken } from "../src/lib/extension-auth";
import {
  handleAcceptPendingTailoredCv,
  handlePostExtensionPendingTailoredCv,
} from "../src/lib/pending-tailored-cv-handler";
import type {
  CloudResumeProfile,
  JobPosting,
  StructuredResumeContent,
} from "../src/lib/types";

(globalThis as { React?: typeof React }).React = React;

function makeBaseStructured(): StructuredResumeContent {
  return {
    contact: {
      fullName: "Sofía Hernández",
      email: "sofia@flowfru.mx",
      phone: "+52 55 1234 5678",
      location: "CDMX, Mexico",
      linkedin: "linkedin.com/in/sofia",
      website: "",
    },
    summary: "Data Analyst delivering SQL and Power BI analytics.",
    skills: ["SQL", "Python", "Power BI"],
    experience: [
      {
        id: "exp-1",
        title: "Data Analyst",
        company: "Konfío",
        location: "CDMX",
        startDate: "2022-01",
        endDate: "",
        current: true,
        bullets: [
          "Built weekly revenue dashboards in SQL and Power BI.",
          "Automated finance cohort reports in Python.",
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "ITAM",
        degree: "B.S.",
        field: "Applied Mathematics",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [],
    certifications: [],
    languages: [{ language: "Spanish", general: "Native" }],
  };
}

function wrapWithStrictJobPostingsColumns<T extends object>(client: T): T {
  const realColumns = new Set([
    "id",
    "source_url",
    "title",
    "company",
    "location",
    "description",
    "status",
  ]);
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "from") {
        return (table: string) => {
          const builder = (target as { from: (t: string) => any }).from(table);
          if (table !== "job_postings") return builder;
          return new Proxy(builder, {
            get(bTarget, bProp, bReceiver) {
              if (bProp === "select") {
                return (columns?: string, ...rest: unknown[]) => {
                  if (columns && columns !== "*") {
                    const cols = columns
                      .split(",")
                      .map((c) => c.trim())
                      .filter(Boolean);
                    for (const col of cols) {
                      if (!realColumns.has(col)) {
                        const err = {
                          message: `column job_postings.${col} does not exist`,
                        };
                        const failingBuilder: Record<string, any> = {
                          eq: () => failingBuilder,
                          maybeSingle: async () => ({ data: null, error: err }),
                          single: async () => ({ data: null, error: err }),
                          then: (resolve: (v: unknown) => void) =>
                            resolve({ data: null, error: err }),
                        };
                        return failingBuilder;
                      }
                    }
                  }
                  return bTarget.select(columns, ...rest);
                };
              }
              return Reflect.get(bTarget, bProp, bReceiver);
            },
          });
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

test("Slice 1 (Spec c.1): pending-tailored-cv selects job_postings.source_url (not non-existent url) so verifiedJobPostingId and Apply jobUrl flow through both direct upload and 5/5 slot acceptance", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-source-url@flowfru.test",
    createPublicUser: true,
  });
  const serviceClient = wrapWithStrictJobPostingsColumns(store.asServiceRole());
  const userClient = wrapWithStrictJobPostingsColumns(store.asUser(alice.id));

  const token = generateExtensionToken();
  await serviceClient.from("extension_tokens").insert({
    user_id: alice.id,
    label: "Chrome",
    token_hash: token.hash,
    token_prefix: token.prefix,
  });

  const jobUrl = "https://boards.greenhouse.io/fortrea/jobs/424242";
  const jobInsert = await serviceClient
    .from("job_postings")
    .insert({
      title: "Senior Analytics Engineer",
      company: "Fortrea",
      location: "Mexico City",
      source_url: jobUrl,
      source: "greenhouse",
      country_code: "MX",
      workplace_type: "hybrid",
      status: "active",
    } as never)
    .select("*")
    .single();
  assert.equal(jobInsert.error, null);
  const jobId = jobInsert.data!.id;

  const baseStructured = makeBaseStructured();
  const baseRes = await serviceClient
    .from("resume_profiles")
    .insert({
      user_id: alice.id,
      name: "Master CV",
      target_role: "Data Analyst",
      content: "# Sofía Hernández\nData Analyst",
      structured_content: baseStructured as never,
      parsed_skills: baseStructured.skills,
      is_active: true,
      is_master: true,
    })
    .select("*")
    .single();
  assert.equal(baseRes.error, null);
  const baseProfileId = baseRes.data!.id;

  await serviceClient.from("profiles").insert({
    user_id: alice.id,
    full_name: "Sofía Hernández",
    primary_citizenship: "MX",
  });

  const rawOutput = JSON.stringify({
    assistantReply: "Tailored for Fortrea.",
    newCareerMemories: [],
    tailoredResume: {
      summary: "Analytics Engineer building dbt and SQL models for Fortrea.",
      skills: ["SQL", "Python", "Power BI", "dbt"],
      experience: [
        {
          id: "exp-1",
          bullets: [
            "Built automated dbt and SQL revenue dashboards for executive teams.",
            "Automated finance cohort reports in Python.",
          ],
        },
      ],
    },
  });

  // 1. Direct upload (< 5 slots) with job.id ONLY (no job.url passed) -> must resolve source_url from DB
  const directRes = await handlePostExtensionPendingTailoredCv(
    new NextRequest("http://localhost:3000/api/extension/pending-tailored-cv", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token.plaintext}`,
        Origin: "chrome-extension://abcdefghijklmnop",
      },
      body: JSON.stringify({
        rawOutput,
        sourceProvider: "gemini",
        baseProfileId,
        selectedKeywords: ["dbt"],
        job: {
          id: jobId,
          title: "Senior Analytics Engineer",
          company: "Fortrea",
        },
      }),
    }),
    { supabase: serviceClient as never }
  );

  assert.equal(directRes.status, 201);
  const directBody = (await directRes.json()) as {
    reviewUrl: string;
    savedProfile: CloudResumeProfile;
  };
  const directReviewParams = new URL(directBody.reviewUrl).searchParams;
  assert.equal(directReviewParams.get("jobId"), jobId);
  assert.equal(directReviewParams.get("jobUrl"), jobUrl);
  assert.equal(directReviewParams.get("baseProfileId"), baseProfileId);

  // 2. Fill remaining 3 slots to reach 5/5 -> pending upload + accept must also resolve source_url from DB
  for (let i = 3; i <= 5; i += 1) {
    await serviceClient.from("resume_profiles").insert({
      user_id: alice.id,
      name: `Slot ${i}`,
      target_role: `Role ${i}`,
      content: `# Slot ${i}`,
      structured_content: baseStructured as never,
      parsed_skills: baseStructured.skills,
      is_active: false,
    });
  }

  const slotRes = await handlePostExtensionPendingTailoredCv(
    new NextRequest("http://localhost:3000/api/extension/pending-tailored-cv", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token.plaintext}`,
        Origin: "chrome-extension://abcdefghijklmnop",
      },
      body: JSON.stringify({
        rawOutput,
        sourceProvider: "claude",
        baseProfileId,
        selectedKeywords: ["dbt"],
        job: {
          id: jobId,
          title: "Senior Analytics Engineer",
          company: "Fortrea",
        },
      }),
    }),
    { supabase: serviceClient as never }
  );

  assert.equal(slotRes.status, 409);
  const slotBody = (await slotRes.json()) as {
    pending: { id: string; jobPostingId: string | null };
    profiles: CloudResumeProfile[];
  };
  assert.equal(
    slotBody.pending.jobPostingId,
    jobId,
    "verifiedJobPostingId must be persisted when selecting job_postings.source_url"
  );

  const overrideTarget = slotBody.profiles.find((p) => p.id !== baseProfileId)!;
  const acceptRes = await handleAcceptPendingTailoredCv(
    new NextRequest(
      `http://localhost:3000/api/pending-tailored-cv/${slotBody.pending.id}/accept`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrideProfileId: overrideTarget.id }),
      }
    ),
    slotBody.pending.id,
    { supabase: userClient as never }
  );
  assert.equal(acceptRes.status, 200);
  const acceptBody = (await acceptRes.json()) as { reviewUrl: string };
  const acceptParams = new URL(acceptBody.reviewUrl, "http://localhost:3000")
    .searchParams;
  assert.equal(acceptParams.get("jobId"), jobId);
  assert.equal(acceptParams.get("jobUrl"), jobUrl);
  assert.equal(acceptParams.get("baseProfileId"), baseProfileId);
});

test("Slice 2 (Spec a.2 & Smell 4): pure tailored-cv-diff computes diffEntries for ?review=tailored extension uploads so What Changed panel and highlight toggle render", async () => {
  const diffMod = await import("../src/lib/tailored-cv-diff");
  assert.equal(typeof diffMod.computeTailoredDiffEntries, "function");
  assert.equal(typeof diffMod.resolveTailoredReviewDiffEntries, "function");

  const baseStructured = makeBaseStructured();
  const tailoredStructured: StructuredResumeContent = {
    ...baseStructured,
    summary:
      "Senior Analytics Engineer specializing in SQL, Python, dbt, and Snowflake.",
    skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake"],
    experience: [
      {
        ...baseStructured.experience[0],
        bullets: [
          "Architected incremental dbt models powering executive revenue dashboards.",
          "Automated finance cohort reports in Python.",
        ],
      },
    ],
  };

  const baseProfile: CloudResumeProfile = {
    id: "prof-base-1",
    name: "Master CV",
    targetRole: "Data Analyst",
    content: "# Sofía Hernández\nData Analyst",
    structuredContent: baseStructured,
    parsedSkills: baseStructured.skills,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    isActive: false,
    isMaster: true,
    hasUserEdits: false,
  };

  const tailoredProfile: CloudResumeProfile = {
    id: "prof-tailored-2",
    name: "Senior Analytics Engineer — Fortrea",
    targetRole: "Senior Analytics Engineer",
    content: "# Sofía Hernández\nSenior Analytics Engineer",
    structuredContent: tailoredStructured,
    parsedSkills: tailoredStructured.skills,
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T00:00:00.000Z",
    isActive: true,
    isMaster: false,
    hasUserEdits: true,
  };

  const resolvedWithBaseId = diffMod.resolveTailoredReviewDiffEntries({
    profiles: [baseProfile, tailoredProfile],
    selectedProfileId: tailoredProfile.id,
    baseProfileId: baseProfile.id,
  });
  assert.ok(resolvedWithBaseId.length >= 3, "Must diff summary, skills, and rewritten bullet");
  assert.ok(resolvedWithBaseId.some((d: { section: string }) => d.section === "Summary"));
  assert.ok(resolvedWithBaseId.some((d: { section: string }) => d.section === "Skills"));

  // Fallback when baseProfileId is omitted (e.g. legacy URL) still resolves against master/other profile
  const resolvedFallback = diffMod.resolveTailoredReviewDiffEntries({
    profiles: [baseProfile, tailoredProfile],
    selectedProfileId: tailoredProfile.id,
  });
  assert.equal(resolvedFallback.length, resolvedWithBaseId.length);

  // ResumeProfileManager in review mode renders What Changed panel and highlight toggle
  const { ResumeProfileManager } = await import(
    "../src/components/cv/ResumeProfileManager"
  );
  const html = renderToStaticMarkup(
    React.createElement(ResumeProfileManager, {
      initialProfiles: [baseProfile, tailoredProfile],
      initialActiveProfileId: tailoredProfile.id,
      initialSelectedProfileId: tailoredProfile.id,
      initialBaseProfileId: baseProfile.id,
      initialReviewMode: true,
      targetJob: {
        id: "job-1",
        title: "Senior Analytics Engineer",
        company: "Fortrea",
        location: "CDMX",
        remote: false,
        countryCode: "MX",
        sector: "data",
        source: "greenhouse",
        postedAt: "2026-12-28T00:00:00.000Z",
        url: "https://boards.greenhouse.io/fortrea/jobs/424242",
        matchScore: 80,
        keySkillsMatched: ["SQL", "dbt"],
        keySkillsMissing: [],
        requiredSkills: ["SQL", "dbt"],
        description: "dbt + SQL",
      },
    })
  );

  assert.match(html, /What Changed/i, "Extension review mode must render What Changed panel");
  assert.match(
    html,
    /Highlight(ing|s| changes)?/i,
    "Extension review mode must render the changes highlight toggle"
  );

  // cv-customizer page.tsx must pass diffEntries computed via resolveTailoredReviewDiffEntries
  const pageSrc = readFileSync(
    path.join(process.cwd(), "src", "app", "(dashboard)", "cv-customizer", "page.tsx"),
    "utf8"
  );
  assert.match(pageSrc, /resolveTailoredReviewDiffEntries/);
  assert.match(pageSrc, /diffEntries=\{/);
});

test("Slice 3 (Standards a.1 / ADR-0010): generateStructuredAtsVectorPdf enforces >= 32pt comfortable margin floor even under onePageTarget=true and low style.marginPt while still fitting 1 page", async () => {
  const { generateStructuredAtsVectorPdf } = await import(
    "../src/lib/pdf/vector-pdf"
  );
  const { MIN_COMFORTABLE_MARGIN_PT } = await import(
    "../src/lib/pdf/style-profile"
  );

  const longResume: StructuredResumeContent = {
    ...makeBaseStructured(),
    summary:
      "Senior Data & Analytics Engineer with 6+ years building dbt models, Snowflake warehouses, and Airflow pipelines for fintech teams in Mexico.",
    skills: [
      "SQL",
      "Python",
      "dbt",
      "Airflow",
      "Snowflake",
      "BigQuery",
      "Looker",
      "Power BI",
      "Terraform",
      "Docker",
    ],
    experience: [
      {
        id: "exp-1",
        title: "Senior Analytics Engineer",
        company: "Kavak",
        location: "CDMX",
        startDate: "2022-01",
        endDate: "",
        current: true,
        bullets: [
          "Architected modular dbt Core transformations on Snowflake powering executive revenue reporting across 4 regions.",
          "Automated Airflow DAG orchestration reducing daily pipeline failures and manual backfills across finance.",
          "Partnered with Risk and Credit teams to standardize metric definitions in Looker semantic layers.",
          "Mentored 3 junior analysts on SQL query optimization, testing, and CI/CD best practices.",
        ],
      },
      {
        id: "exp-2",
        title: "Data Analyst",
        company: "Konfío",
        location: "CDMX",
        startDate: "2019-06",
        endDate: "2021-12",
        current: false,
        bullets: [
          "Built automated credit underwriting dashboards in Power BI and SQL for commercial lending operations.",
          "Migrated legacy reporting scripts into version-controlled Python and SQL workflows.",
          "Reduced weekly reconciliation time by standardizing transaction data models.",
          "Partnered with finance leadership to forecast cohort default curves across SMB portfolios.",
          "Created automated Slack anomaly alerts for daily loan origination pipelines.",
        ],
      },
      {
        id: "exp-3",
        title: "Data Engineer",
        company: "Bitso",
        location: "CDMX",
        startDate: "2018-06",
        endDate: "2019-05",
        current: false,
        bullets: [
          "Designed incremental ETL ingestion pipelines for real-time trading volume analytics.",
          "Implemented data quality assertions and automated Slack alerting for warehouse freshness.",
          "Partnered with compliance teams to audit transaction lineage and historical snapshots.",
        ],
      },
      {
        id: "exp-4",
        title: "Business Intelligence Intern",
        company: "Clip",
        location: "CDMX",
        startDate: "2017-06",
        endDate: "2018-05",
        current: false,
        bullets: [
          "Created merchant churn tracking reports in SQL and Excel for regional account managers.",
          "Documented warehouse table lineage and core KPI definitions for onboarding analysts.",
          "Automated daily payment gateway reconciliation scripts in Python across 12 acquirers.",
          "Partnered with operations leads to build real-time SLA breach alerts in Looker.",
        ],
      },
      {
        id: "exp-5",
        title: "Junior Data Analyst",
        company: "Rappi",
        location: "CDMX",
        startDate: "2016-06",
        endDate: "2017-05",
        current: false,
        bullets: [
          "Built courier dispatch heatmaps and delivery ETA dashboards in SQL and Tableau.",
          "Standardized restaurant onboarding funnels across 6 Mexican metro regions.",
          "Reduced weekly reporting lag by migrating manual spreadsheets to automated SQL views.",
        ],
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "OpenTelemetry dbt Profiler",
        role: "Maintainer",
        startDate: "2023",
        endDate: "2024",
        url: "https://github.com/sofia/dbt-profiler",
        bullets: [
          "Built a lightweight Python CLI to inspect dbt model execution times and warehouse credit usage.",
          "Published documentation and sample CI workflows adopted by analytics engineering teams.",
        ],
      },
      {
        id: "proj-2",
        name: "Mexico Fintech Salary Benchmark",
        role: "Creator",
        startDate: "2022",
        endDate: "2023",
        url: "https://github.com/sofia/mx-salary",
        bullets: [
          "Aggregated anonymized compensation survey data using Python and DuckDB.",
          "Published quarterly interactive cohort breakdowns across CDMX, Monterrey, and Guadalajara data engineering roles.",
          "Automated reproducible ETL builds and CSV exports via GitHub Actions for community contributors.",
        ],
      },
    ],
  };

  const onePageDoc = generateStructuredAtsVectorPdf(longResume, {
    styleProfile: {
      accentColor: "#0284c7",
      textColor: "#1e293b",
      mutedColor: "#64748b",
      fontFamily: "sans",
      layout: "single-column",
      headingStyle: "uppercase-rule",
      marginPt: 18,
    },
    onePageTarget: true,
  });

  assert.equal(
    onePageDoc.getNumberOfPages(),
    1,
    "Long tailored resume must still fit onto 1 page when onePageTarget=true"
  );

  // Inspect actual PDF text draw coordinates emitted by jsPDF on page 1
  const pageStream = (
    onePageDoc.internal.pages as unknown as Array<string[] | undefined>
  )[1]?.join("\n") ?? "";
  const tdCoords: number[] = [];
  for (const match of pageStream.matchAll(/(\d+(?:\.\d*)?)\s+\d+(?:\.\d*)?\s+Td/g)) {
    const x = Number(match[1]);
    if (Number.isFinite(x) && x > 0) {
      tdCoords.push(x);
    }
  }
  assert.ok(tdCoords.length > 0, "Expected PDF text coordinates in page stream");
  const minLeftX = Math.min(...tdCoords);
  assert.ok(
    minLeftX >= MIN_COMFORTABLE_MARGIN_PT,
    `Expected all PDF text x-coordinates >= ${MIN_COMFORTABLE_MARGIN_PT}pt (ADR-0010), got ${minLeftX}pt`
  );
});

test("Slice 4 (Spec a.4 & c.2): extension removes unused open-ended drafting handlers and sets 'Open Career Memory →' CTA label on Career Memory-only uploads", async () => {
  const apiClientMod = (await import(
    "../extension/lib/api-client.js"
  )) as Record<string, unknown>;
  assert.equal(
    apiClientMod.draftOpenEndedAnswer,
    undefined,
    "extension/lib/api-client.js must not export draftOpenEndedAnswer"
  );
  assert.equal(
    apiClientMod.learnOpenEndedAnswer,
    undefined,
    "extension/lib/api-client.js must not export learnOpenEndedAnswer"
  );

  const { createBackgroundController } = await import(
    "../extension/lib/background-controller.js"
  );
  const noopStorageArea = {
    get: async () => ({}),
    set: async () => {},
    remove: async () => {},
    clear: async () => {},
    setAccessLevel: async () => {},
  };
  const controller = createBackgroundController({
    chromeApi: {
      storage: { local: noopStorageArea, session: noopStorageArea },
    } as never,
    fetchImpl: (async () => new Response("{}", { status: 404 })) as never,
  });

  const draftRes = (await controller.handleMessage({
    type: "DRAFT_OPEN_ENDED_ANSWER",
    payload: { question: "Why us?" },
  })) as { ok: boolean; code?: string };
  assert.equal(draftRes.ok, false);
  assert.equal(draftRes.code, "UNKNOWN_MESSAGE");

  const learnRes = (await controller.handleMessage({
    type: "LEARN_OPEN_ENDED_ANSWER",
    payload: { questionPrompt: "Why us?", answer: "Great fit." },
  })) as { ok: boolean; code?: string };
  assert.equal(learnRes.ok, false);
  assert.equal(learnRes.code, "UNKNOWN_MESSAGE");

  // Spec (c)(2): popup.js must set Career Memory CTA label on Career Memory-only uploads
  // and PDF Review & Apply CTA label on tailored CV uploads
  const popupJs = readFileSync(
    path.join(process.cwd(), "extension", "popup.js"),
    "utf8"
  );
  const careerMemoryBranchMatch = popupJs.match(
    /if\s*\(\s*!hasTailoredResume\s*&&\s*hasNewMemories\s*\)\s*\{[\s\S]*?show\(webAiResult\);\s*return;\s*\}/
  );
  assert.ok(
    careerMemoryBranchMatch,
    "Expected Career Memory-only upload branch in extension/popup.js"
  );
  assert.match(
    careerMemoryBranchMatch[0],
    /btnReviewWebAi\.textContent\s*=\s*["']Open Career Memory →["']/,
    "Career Memory-only upload branch must update btnReviewWebAi.textContent to 'Open Career Memory →'"
  );
  assert.match(
    popupJs,
    /btnReviewWebAi\.textContent\s*=\s*["']Open PDF Review & Apply →["']/,
    "Tailored CV upload branch must set btnReviewWebAi.textContent to 'Open PDF Review & Apply →'"
  );
});

test("Slice 5 (Standards a.2, Minor Drift, Smells b.2-b.3): canonical Active Resume copy, AI Connection comments, experience_story learn-answer input, and shared pruneSubsumedSkills", async () => {
  // 1. TailoringSessionDrawer canonical copy & deduplicated commit-guard
  const drawerSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "TailoringSessionDrawer.tsx"),
    "utf8"
  );
  assert.doesNotMatch(
    drawerSrc,
    /Primary Resume Profile|Primary \(Active Resume\)/,
    "TailoringSessionDrawer must use canonical 'Active Resume' in user-facing copy"
  );
  assert.match(
    drawerSrc,
    /is now your Active Resume\./,
    "TailoringSessionDrawer success message must say 'is now your Active Resume.'"
  );
  assert.match(
    drawerSrc,
    /Failed to set Active Resume\./,
    "TailoringSessionDrawer error message must say 'Failed to set Active Resume.'"
  );

  // 2. PdfReviewAndApplyView comments use AI Connection (not BYOK)
  const reviewSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "PdfReviewAndApplyView.tsx"),
    "utf8"
  );
  assert.doesNotMatch(
    reviewSrc,
    /\bBYOK\b/,
    "PdfReviewAndApplyView comments must use canonical AI Connection terminology"
  );

  // 3. extension-api-handler.ts passes kind: "experience_story" (not "reusable_answer")
  const extHandlerSrc = readFileSync(
    path.join(process.cwd(), "src", "lib", "extension-api-handler.ts"),
    "utf8"
  );
  assert.doesNotMatch(
    extHandlerSrc,
    /kind:\s*["']reusable_answer["']/,
    "extension-api-handler must pass kind: 'experience_story' per ADR-0006"
  );

  // 4. Shared pruneSubsumedSkills helper in src/lib/skill-match.ts used by career-memory-types & scoring
  const skillMatchMod = await import("../src/lib/skill-match");
  assert.equal(typeof skillMatchMod.pruneSubsumedSkills, "function");

  const prunedBasic = skillMatchMod.pruneSubsumedSkills(
    ["GitHub", "GitHub Actions", "SQL"],
    "Automated CI/CD with GitHub Actions and SQL."
  );
  assert.deepEqual(prunedBasic, ["GitHub Actions", "SQL"]);

  const prunedKeptWhenStandalone = skillMatchMod.pruneSubsumedSkills(
    ["GitHub", "GitHub Actions"],
    "Hosted repos on GitHub and automated builds with GitHub Actions."
  );
  assert.deepEqual(prunedKeptWhenStandalone, ["GitHub", "GitHub Actions"]);

  const prunedProtected = skillMatchMod.pruneSubsumedSkills(
    ["GitHub", "GitHub Actions"],
    "Automated CI/CD with GitHub Actions.",
    { multiWordContainersOnly: true, protectedLower: new Set(["github"]) }
  );
  assert.deepEqual(prunedProtected, ["GitHub", "GitHub Actions"]);
});

test("Slice 6 (Spec a.3): standalone TailoringSessionWorkspace aligns with #122 — clean Step 1 (no writing card, Deepen button, or WebAiPromptModal) and Stage 2 PdfReviewAndApplyView with PdfExportBar, Make Primary, Update to Profile, Apply link, and hidden AI Tweak Chat when disconnected", async () => {
  const { TailoringSessionWorkspace } = await import(
    "../src/components/cv/TailoringSessionWorkspace"
  );

  const baseStructured = makeBaseStructured();
  const profile: CloudResumeProfile = {
    id: "prof-ws-122",
    name: "Master Data CV",
    targetRole: "Data Analyst",
    content: "# Sofía Hernández\nData Analyst",
    structuredContent: baseStructured,
    parsedSkills: baseStructured.skills,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    isActive: true,
    isMaster: true,
    hasUserEdits: false,
  };

  const job: JobPosting = {
    id: "job-ws-122",
    title: "Senior Analytics Engineer",
    company: "Fortrea",
    location: "Mexico City, Mexico",
    remote: false,
    countryCode: "MX",
    sector: "data",
    source: "greenhouse",
    postedAt: "2026-12-28T00:00:00.000Z",
    url: "https://boards.greenhouse.io/fortrea/jobs/99999",
    matchScore: 72,
    keySkillsMatched: ["SQL", "Python"],
    keySkillsMissing: ["dbt", "Snowflake"],
    requiredSkills: ["SQL", "Python", "dbt", "Snowflake"],
    description: "Build dbt models on Snowflake and partner with finance teams.",
  };

  // 1. Step 1 (setup)
  const setupHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionWorkspace, {
      job,
      profiles: [profile],
      activeProfile: profile,
    })
  );
  assert.doesNotMatch(setupHtml, /bullets? lacks? concrete metrics or strong verbs/i);
  assert.doesNotMatch(setupHtml, /Deepen with Career Interview/i);
  assert.ok(setupHtml.includes("Prompt Your AI"));
  assert.ok(setupHtml.includes("Connect API Key"));
  assert.ok(setupHtml.includes("Keyword Checklist"));

  // 2. Stage 2 (PDF Review & Apply when review/diffs are present)
  const reviewHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionWorkspace, {
      job,
      profiles: [profile],
      activeProfile: profile,
      initialDiffEntries: [
        {
          id: "diff-summary",
          section: "Summary",
          original: baseStructured.summary,
          rewritten:
            "Senior Analytics Engineer delivering dbt and Snowflake pipelines.",
          reason: "Tailored professional summary",
        },
      ],
    })
  );

  // Must render PdfReviewAndApplyView with consolidated PdfExportBar, Make Primary, Update to Profile, Apply link
  assert.ok(
    reviewHtml.includes('data-testid="pdf-filename-input"'),
    "Standalone TailoringSessionWorkspace Stage 2 must embed consolidated PdfExportBar"
  );
  assert.ok(reviewHtml.includes('data-testid="pdf-review-make-primary"'));
  assert.ok(reviewHtml.includes('data-testid="pdf-review-update-profile"'));
  assert.ok(reviewHtml.includes('data-testid="pdf-review-apply"'));
  assert.ok(reviewHtml.includes(`href="${job.url}"`));
  assert.match(reviewHtml, /What Changed/i);
  assert.ok(
    reviewHtml.includes('contenteditable="true"') ||
      reviewHtml.includes('contentEditable="true"'),
    "Standalone TailoringSessionWorkspace Stage 2 must render editable US Letter PDF"
  );

  // Must hide AI Tweak Chat when disconnected and remove legacy diff cards / WebAiPromptModal
  assert.doesNotMatch(reviewHtml, /AI Tweak Chat/i);
  assert.doesNotMatch(reviewHtml, /Suggested Bullet Diffs/i);
  assert.doesNotMatch(reviewHtml, /Accept All/i);

  const wsSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "TailoringSessionWorkspace.tsx"),
    "utf8"
  );
  assert.doesNotMatch(
    wsSrc,
    /WebAiPromptModal/,
    "TailoringSessionWorkspace must replace WebAiPromptModal with direct save + PdfReviewAndApplyView"
  );
  assert.match(wsSrc, /<PdfReviewAndApplyView/);
});





