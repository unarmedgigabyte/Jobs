import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

(globalThis as Record<string, unknown>).React = React;
import { NextRequest } from "next/server";
import type { CloudResumeProfile, JobPosting, ResumeProfile, StructuredResumeContent } from "../src/lib/types";
import type { LLMCompletionRequest, LLMCompletionResponse } from "../src/lib/llm/types";
import {
  buildCriticSelfRepairPrompt,
  buildGapPlanPrompt,
  buildHarnessRewritePrompt,
} from "../src/lib/llm/tailoring-harness/prompts";
import { runTailoringHarness } from "../src/lib/llm/tailoring-harness/harness";
import { handleRunTailoringHarness } from "../src/lib/llm/tailoring-harness/route-handler";
import { handleSaveByok } from "../src/lib/llm/byok-handler";
import { runTailoringHarnessClient } from "../src/lib/llm/tailoring-drawer-session";
import { generateStructuredAtsVectorPdf } from "../src/lib/pdf/vector-pdf";
import { TailoringSessionDrawer } from "../src/components/cv/TailoringSessionDrawer";
import { TailoringSessionWorkspace } from "../src/components/cv/TailoringSessionWorkspace";
import { PdfExportBar } from "../src/components/cv/PdfExportBar";
import { buildTailoringPrompt } from "../src/lib/llm/tailoring-engine";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

function makeBaseStructured(): StructuredResumeContent {
  return {
    contact: {
      fullName: "Sofía Hernández",
      email: "sofia@flowfru.mx",
      phone: "+52 55 1234 5678",
      location: "CDMX, Mexico",
      linkedin: "",
      website: "",
    },
    summary: "Senior Data Analyst with 5 years of experience in SQL and Python.",
    skills: ["SQL", "Python", "dbt", "BigQuery"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst",
        company: "Kavak",
        location: "CDMX",
        startDate: "2022-01",
        endDate: "",
        current: true,
        bullets: [
          "Built automated revenue reporting pipelines in SQL and dbt.",
          "Reduced dashboard latency across executive KPIs.",
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Applied Mathematics",
        startDate: "2015",
        endDate: "2019",
      },
    ],
    projects: [],
    certifications: [],
    languages: [],
  };
}

const SAMPLE_JOB: Partial<JobPosting> = {
  id: "job-1",
  title: "Lead Analytics Engineer",
  company: "Nubank",
  description: "Build dbt models, SQL pipelines, and Airflow orchestration.",
  requiredSkills: ["SQL", "dbt", "Airflow"],
};

test("Slice 1: prompts inject strict one-page budget when onePageTarget is true and omit it when false", () => {
  const baseStructured = makeBaseStructured();

  const rewriteOn = buildHarnessRewritePrompt({
    mode: "quick",
    baseStructured,
    job: SAMPLE_JOB,
    selectedKeywords: ["Airflow"],
    selectedSections: ["summary", "skills", "experience"],
    verifiedMemories: [],
    onePageTarget: true,
  });
  assert.match(rewriteOn, /ONE-PAGE BUDGET/i);
  assert.match(rewriteOn, /single page/i);

  const rewriteOff = buildHarnessRewritePrompt({
    mode: "quick",
    baseStructured,
    job: SAMPLE_JOB,
    selectedKeywords: ["Airflow"],
    selectedSections: ["summary", "skills", "experience"],
    verifiedMemories: [],
    onePageTarget: false,
  });
  assert.doesNotMatch(rewriteOff, /ONE-PAGE BUDGET/i);

  const gapOn = buildGapPlanPrompt({
    baseStructured,
    job: SAMPLE_JOB,
    selectedKeywords: ["Airflow"],
    selectedSections: ["summary", "skills", "experience"],
    verifiedMemories: [],
    weakBulletPaths: [],
    onePageTarget: true,
  });
  assert.match(gapOn, /ONE-PAGE BUDGET/i);

  const repairOn = buildCriticSelfRepairPrompt({
    targets: [
      {
        path: "experience[0].bullets[0]",
        originalText: "Built pipelines",
        draftText: "Responsible for building pipelines",
        problems: ["weak_opener"],
      },
    ],
    selectedKeywords: ["Airflow"],
    verifiedMemories: [],
    onePageTarget: true,
  });
  assert.match(repairOn, /one-page/i);
});

function makeBaseProfile(baseStructured: StructuredResumeContent): Pick<
  ResumeProfile,
  "id" | "name" | "targetRole" | "content" | "parsedSkills"
> {
  return {
    id: "resume-1",
    name: "Sofía Base",
    targetRole: "Senior Data Analyst",
    content: "",
    parsedSkills: baseStructured.skills,
  };
}

test("Slice 2: runTailoringHarness enforces onePageTarget budget by default and respects opt-out", async () => {
  const baseStructured = makeBaseStructured();
  baseStructured.experience[0].bullets = [
    "Built automated revenue reporting pipelines in SQL and dbt.",
    "Reduced dashboard latency across executive KPIs.",
    "Maintained data warehouse schemas for finance stakeholders.",
    "Automated weekly cohort retention exports for product teams.",
  ];

  const capturedPrompts: string[] = [];
  const resultOn = await runTailoringHarness(
    {
      mode: "quick",
      baseProfile: makeBaseProfile(baseStructured),
      baseStructured,
      job: SAMPLE_JOB,
      selectedKeywords: ["Airflow"],
      selectedSections: ["summary", "skills", "experience"],
    },
    {
      completeLlm: async (req: LLMCompletionRequest): Promise<LLMCompletionResponse> => {
        capturedPrompts.push(req.messages[0].content);
        return {
          provider: "openai",
          model: "gpt-4o-mini",
          content: JSON.stringify({
            assistantReply: "Trimmed to 2 concise bullets for 1-page fit.",
            summary: "Analytics Engineer skilled in SQL, dbt, and Airflow.",
            skills: ["SQL", "Python", "dbt", "BigQuery", "Airflow"],
            experience: [
              {
                ...baseStructured.experience[0],
                bullets: [
                  "Built automated SQL and dbt revenue pipelines with Airflow orchestration.",
                  "Reduced executive KPI dashboard latency across finance reporting.",
                ],
              },
            ],
          }),
          usage: { promptTokens: 100, completionTokens: 80, totalTokens: 180 },
        };
      },
    }
  );

  assert.match(capturedPrompts[0], /ONE-PAGE BUDGET/i);
  assert.equal(resultOn.structuredContent.experience[0].bullets.length, 2);
  assert.equal(resultOn.verification.onePageBudget?.enabled, true);
  assert.equal(resultOn.verification.onePageBudget?.withinBudget, true);

  // When LLM returns an overly long bullet under onePageTarget=true, budget flags it
  const overBudgetResult = await runTailoringHarness(
    {
      mode: "quick",
      baseProfile: makeBaseProfile(baseStructured),
      baseStructured,
      job: SAMPLE_JOB,
      selectedKeywords: ["Airflow"],
      selectedSections: ["summary", "experience"],
      onePageTarget: true,
    },
    {
      completeLlm: async (): Promise<LLMCompletionResponse> => ({
        provider: "openai",
        model: "gpt-4o-mini",
        content: JSON.stringify({
          assistantReply: "Updated.",
          summary: "Analytics Engineer skilled in SQL, dbt, and Airflow.",
          experience: [
            {
              ...baseStructured.experience[0],
              bullets: [
                "Architected end-to-end automated revenue reporting pipelines in SQL and dbt with Airflow orchestration across multiple regional finance teams, accounting systems, and executive leadership dashboards every single day.",
                "Reduced executive KPI dashboard latency across finance reporting.",
              ],
            },
          ],
        }),
      }),
    }
  );
  assert.equal(overBudgetResult.verification.onePageBudget?.enabled, true);
  assert.equal(overBudgetResult.verification.onePageBudget?.withinBudget, false);
  assert.ok(
    overBudgetResult.verification.onePageBudget?.overBudgetPaths.includes(
      "experience[0].bullets[0]"
    )
  );

  // Opt-out (onePageTarget: false) omits ONE-PAGE BUDGET and disables one-page budget gate
  const optOutPrompts: string[] = [];
  const optOutResult = await runTailoringHarness(
    {
      mode: "quick",
      baseProfile: makeBaseProfile(baseStructured),
      baseStructured,
      job: SAMPLE_JOB,
      selectedKeywords: ["Airflow"],
      selectedSections: ["summary", "experience"],
      onePageTarget: false,
    },
    {
      completeLlm: async (req): Promise<LLMCompletionResponse> => {
        optOutPrompts.push(req.messages[0].content);
        return {
          provider: "openai",
          model: "gpt-4o-mini",
          content: JSON.stringify({
            assistantReply: "Detailed multi-page rewrite.",
            summary: "Analytics Engineer skilled in SQL, dbt, and Airflow.",
            experience: [
              {
                ...baseStructured.experience[0],
                bullets: [
                  "Architected end-to-end automated revenue reporting pipelines in SQL and dbt with Airflow orchestration across multiple regional finance teams, accounting systems, and executive leadership dashboards every single day.",
                  "Reduced executive KPI dashboard latency across finance reporting.",
                ],
              },
            ],
          }),
        };
      },
    }
  );
  assert.doesNotMatch(optOutPrompts[0], /ONE-PAGE BUDGET/i);
  assert.equal(optOutResult.verification.onePageBudget?.enabled, false);
  assert.equal(optOutResult.verification.onePageBudget?.withinBudget, true);
});

test("Slice 2b: POST /api/tailoring/run defaults onePageTarget to true and respects explicit false", async () => {
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      id: "user-77",
      email: "user77@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          apiKey: "sk-test-openai-key-1234567890abcdef",
          model: "gpt-4o-mini",
        }),
      }),
      { supabase: supabase as never }
    );
    assert.equal(saveRes.status, 200);

    const baseStructured = makeBaseStructured();
    let seenPrompt = "";
    const fetchMock: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ content?: string }>;
      };
      seenPrompt = (body.messages ?? []).map((m) => m.content ?? "").join("\n");
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  assistantReply: "Done",
                  summary: "Concise summary.",
                  experience: baseStructured.experience,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 40, total_tokens: 90 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const resDefault = await handleRunTailoringHarness(
      new NextRequest("http://localhost/api/tailoring/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "quick",
          baseProfile: makeBaseProfile(baseStructured),
          baseStructured,
          job: SAMPLE_JOB,
          selectedKeywords: ["Airflow"],
          selectedSections: ["summary", "experience"],
        }),
      }),
      { supabase: supabase as never, fetchImpl: fetchMock }
    );
    assert.equal(resDefault.status, 200);
    assert.match(seenPrompt, /ONE-PAGE BUDGET/i);

    const resOptOut = await handleRunTailoringHarness(
      new NextRequest("http://localhost/api/tailoring/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "quick",
          baseProfile: makeBaseProfile(baseStructured),
          baseStructured,
          job: SAMPLE_JOB,
          selectedKeywords: ["Airflow"],
          selectedSections: ["summary", "experience"],
          onePageTarget: false,
        }),
      }),
      { supabase: supabase as never, fetchImpl: fetchMock }
    );
    assert.equal(resOptOut.status, 200);
    assert.doesNotMatch(seenPrompt, /ONE-PAGE BUDGET/i);
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 3: generateStructuredAtsVectorPdf fits 2-page structured resume onto 1 page when onePageTarget is true while preserving style DNA", () => {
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

  const styleProfile = {
    accentColor: "#0284c7",
    textColor: "#1e293b",
    mutedColor: "#64748b",
    fontFamily: "sans" as const,
    layout: "single-column" as const,
    headingStyle: "accent-bar" as const,
  };

  const defaultDoc = generateStructuredAtsVectorPdf(longResume, { styleProfile });
  assert.ok(
    defaultDoc.getNumberOfPages() >= 2,
    `Expected multi-page baseline (>=2), got ${defaultDoc.getNumberOfPages()}`
  );

  const onePageDoc = generateStructuredAtsVectorPdf(longResume, {
    styleProfile,
    onePageTarget: true,
  });
  assert.equal(onePageDoc.getNumberOfPages(), 1);

  const twoColOnePageDoc = generateStructuredAtsVectorPdf(longResume, {
    styleProfile: { ...styleProfile, layout: "two-column" },
    onePageTarget: true,
  });
  assert.equal(twoColOnePageDoc.getNumberOfPages(), 1);
});

test("Slice 4: runTailoringHarnessClient defaults onePageTarget to true while TailoringSessionDrawer keeps one-page mode silently on without a visible Make 1 Page toggle (and absent from PdfExportBar)", async () => {
  const baseStructured = makeBaseStructured();
  const sentBodies: Array<Record<string, unknown>> = [];
  const fetchMock: typeof fetch = async (_url, init) => {
    sentBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        mode: "quick",
        structuredContent: baseStructured,
        content: "",
        assistantReply: "Done",
        modifiedSections: ["summary"],
        changes: [],
        citedMemoryIds: [],
        beforeDiagnostics: {},
        afterDiagnostics: {},
        verification: {
          passed: true,
          lockedFieldViolations: [],
          bulletWarnings: [],
          removedAiPhrases: [],
        },
        usage: {},
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  await runTailoringHarnessClient(
    {
      mode: "quick",
      baseProfile: makeBaseProfile(baseStructured),
      baseStructured,
      job: SAMPLE_JOB,
      selectedKeywords: ["Airflow"],
      selectedSections: ["summary", "experience"],
    },
    fetchMock
  );
  assert.equal(sentBodies[0].onePageTarget, true);

  await runTailoringHarnessClient(
    {
      mode: "quick",
      baseProfile: makeBaseProfile(baseStructured),
      baseStructured,
      job: SAMPLE_JOB,
      selectedKeywords: ["Airflow"],
      selectedSections: ["summary", "experience"],
      onePageTarget: false,
    },
    fetchMock
  );
  assert.equal(sentBodies[1].onePageTarget, false);

  const cloudProfile: CloudResumeProfile = {
    id: "prof-1",
    name: "Sofía Base",
    targetRole: "Senior Data Analyst",
    content: "# Sofía Hernández",
    structuredContent: baseStructured,
    parsedSkills: baseStructured.skills,
    isActive: true,
    isMaster: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  const fullJob: JobPosting = {
    id: "job-1",
    title: "Lead Analytics Engineer",
    company: "Nubank",
    location: "CDMX, Mexico",
    remote: false,
    source: "company-watchlist",
    postedAt: "2026-12-01T00:00:00.000Z",
    matchScore: 70,
    keySkillsMatched: ["SQL", "dbt"],
    keySkillsMissing: ["Airflow"],
    requiredSkills: ["SQL", "dbt", "Airflow"],
    description: "Build dbt models, SQL pipelines, and Airflow orchestration.",
    url: "https://nubank.com.br/jobs/1",
    countryCode: "MX",
    workplaceType: "hybrid",
    sector: "data",
  };

  const drawerHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionDrawer, {
      isOpen: true,
      job: fullJob,
      profiles: [cloudProfile],
      activeProfile: cloudProfile,
      onClose: () => {},
    })
  );
  assert.doesNotMatch(drawerHtml, /Make 1 Page/i);

  const pdfBarHtml = renderToStaticMarkup(
    React.createElement(PdfExportBar, {
      profile: cloudProfile,
    })
  );
  assert.doesNotMatch(pdfBarHtml, /Make 1 Page/i);
});

test("Slice 4b: TailoringSessionWorkspace renders Make 1 Page ON by default and buildTailoringPrompt honors onePageTarget", () => {
  const baseStructured = makeBaseStructured();
  const cloudProfile: CloudResumeProfile = {
    id: "prof-ws-1",
    name: "Sofía Base",
    targetRole: "Senior Data Analyst",
    content: "# Sofía Hernández\n- Built SQL pipelines",
    structuredContent: baseStructured,
    parsedSkills: baseStructured.skills,
    isActive: true,
    isMaster: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  const fullJob: JobPosting = {
    id: "job-ws-1",
    title: "Lead Analytics Engineer",
    company: "Nubank",
    location: "CDMX, Mexico",
    remote: false,
    source: "company-watchlist",
    postedAt: "2026-12-01T00:00:00.000Z",
    matchScore: 70,
    keySkillsMatched: ["SQL", "dbt"],
    keySkillsMissing: ["Airflow"],
    requiredSkills: ["SQL", "dbt", "Airflow"],
    description: "Build dbt models, SQL pipelines, and Airflow orchestration.",
    url: "https://nubank.com.br/jobs/1",
    countryCode: "MX",
    workplaceType: "hybrid",
    sector: "data",
  };

  const wsHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionWorkspace, {
      job: fullJob,
      profiles: [cloudProfile],
      activeProfile: cloudProfile,
    })
  );
  assert.match(wsHtml, /Make 1 Page/);
  assert.match(wsHtml, /aria-checked="true"/);

  const onePagePrompt = buildTailoringPrompt({
    profile: cloudProfile,
    job: fullJob,
    selectedKeywords: ["Airflow"],
    onePageTarget: true,
  });
  assert.match(onePagePrompt, /ONE-PAGE BUDGET/i);

  const multiPagePrompt = buildTailoringPrompt({
    profile: cloudProfile,
    job: fullJob,
    selectedKeywords: ["Airflow"],
    onePageTarget: false,
  });
  assert.doesNotMatch(multiPagePrompt, /ONE-PAGE BUDGET/i);
});
