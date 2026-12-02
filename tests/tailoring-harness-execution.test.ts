import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import type { CareerMemoryRecord } from "../src/lib/career-memory-types";
import type { JobPosting, ResumeProfile, StructuredResumeContent } from "../src/lib/types";
import type { LLMCompletionRequest, LLMCompletionResponse } from "../src/lib/llm/types";
import { handleSaveByok } from "../src/lib/llm/byok-handler";
import {
  DEEP_TAILOR_MAX_TURNS,
  MAX_SELF_REPAIR_TURNS,
  QUICK_REWRITE_MAX_TURNS,
  runTailoringHarness,
} from "../src/lib/llm/tailoring-harness/harness";
import { handleRunTailoringHarness } from "../src/lib/llm/tailoring-harness/route-handler";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

function withMasterKey<T>(
  key: string | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const previous = process.env.ENCRYPTION_MASTER_KEY;
  if (key === undefined) {
    delete process.env.ENCRYPTION_MASTER_KEY;
  } else {
    process.env.ENCRYPTION_MASTER_KEY = key;
  }
  return fn().finally(() => {
    if (previous === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = previous;
    }
  });
}

function makeBaseStructured(): StructuredResumeContent {
  return {
    contact: {
      fullName: "Sofía Hernández",
      email: "sofia@flowfru.mx",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
    },
    summary:
      "Data Analyst with 4 years of experience delivering SQL and Power BI reporting for Mexico fintech teams.",
    skills: ["SQL", "Python", "Power BI", "Excel"],
    experience: [
      {
        id: "exp-1",
        title: "Data Analyst",
        company: "Konfío",
        location: "Mexico City, Mexico",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: [
          "Responsible for building weekly credit risk dashboards in SQL and Power BI — used by leadership.",
          "Helped with ETL scripts in Python to reconcile payment batches.",
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "ITAM",
        degree: "B.S.",
        field: "Applied Mathematics",
        startDate: "Aug 2016",
        endDate: "May 2020",
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "CDMX Transit Analytics",
        role: "Creator",
        startDate: "Jan 2023",
        endDate: "Jun 2023",
        bullets: ["Analyzed 2M public transit trips using Python and SQL."],
      },
    ],
  };
}

function makeBaseProfile(structured: StructuredResumeContent): ResumeProfile {
  return {
    id: "res-1",
    name: "Data Analyst CV",
    targetRole: "Data Analyst",
    content: "",
    structuredContent: structured,
    parsedSkills: structured.skills,
    updatedAt: "2026-11-28T00:00:00.000Z",
    isActive: true,
  };
}

function makeJob(): JobPosting {
  return {
    id: "job-kavak-62",
    title: "Senior Analytics Engineer",
    company: "Kavak",
    location: "Mexico City, Mexico",
    remote: false,
    workplaceType: "hybrid",
    employmentType: "Full-time",
    countryCode: "MX",
    sector: "data",
    source: "greenhouse",
    postedAt: "2026-11-28T00:00:00.000Z",
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: [],
    requiredSkills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Airflow"],
    description:
      "Own analytics engineering data models with SQL, Python, dbt, Snowflake, and Airflow.",
  };
}

function makeVerifiedMemory(): CareerMemoryRecord {
  return {
    id: "mem-ver-1",
    kind: "experience_story",
    title: "Konfío Credit Risk dbt Migration",
    linkedCompany: "Konfío",
    linkedRole: "Data Analyst",
    context: "Weekly credit risk reporting relied on slow manual SQL queries.",
    actionsAndDecisions:
      "Rebuilt credit risk pipelines using modular dbt models on Snowflake powering Power BI.",
    questionPrompt: null,
    answer: null,
    verifiedMetrics: [{ value: "42%", label: "faster weekly credit reporting" }],
    skills: ["dbt", "Snowflake", "SQL", "Power BI"],
    provenance: "career_interview",
    status: "verified",
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
  };
}

function makeDraftMemory(): CareerMemoryRecord {
  return {
    id: "mem-draft-99",
    kind: "experience_story",
    title: "Unverified Draft Airflow Note",
    linkedCompany: "Konfío",
    linkedRole: "Data Analyst",
    context: "Draft unapproved note.",
    actionsAndDecisions: "Experimented with Airflow.",
    questionPrompt: null,
    answer: null,
    verifiedMetrics: [{ value: "95%", label: "unverified uptime" }],
    skills: ["Airflow"],
    provenance: "career_interview",
    status: "draft",
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
  };
}

test("Slice 3.1: Quick Rewrite enforces maxTurns = 1, prompt caching, verified-only Career Memory, locked fields, and deterministic verification", async () => {
  assert.equal(QUICK_REWRITE_MAX_TURNS, 1);
  const baseStructured = makeBaseStructured();
  const baseProfile = makeBaseProfile(baseStructured);
  const job = makeJob();

  const capturedRequests: LLMCompletionRequest[] = [];
  const completeLlm = async (
    req: LLMCompletionRequest
  ): Promise<LLMCompletionResponse> => {
    capturedRequests.push(req);
    return {
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      usage: {
        promptTokens: 500,
        completionTokens: 250,
        totalTokens: 750,
        cacheReadTokens: 200,
      },
      content: `\`\`\`json
{
  "assistantReply": "Quickly sharpened summary, skills, and Konfío bullets using verified Career Memory.",
  "citedMemoryIds": ["mem-ver-1"],
  "summary": "Spearheaded SQL, Python, dbt, and Power BI analytics models for Mexico fintech teams.",
  "skills": ["SQL", "Python", "Power BI", "dbt", "Excel"],
  "experience": [
    {
      "id": "exp-1",
      "title": "VP of Analytics",
      "company": "Konfío",
      "location": "Mexico City, Mexico",
      "startDate": "Jan 2022",
      "endDate": "Present",
      "current": true,
      "bullets": [
        "Built modular dbt models in SQL and Power BI, accelerating weekly credit risk reporting by 42%.",
        "Automated Python ETL scripts cutting errors by 88%."
      ]
    }
  ]
}
\`\`\``,
    };
  };

  const result = await runTailoringHarness(
    {
      mode: "quick",
      baseProfile,
      baseStructured,
      job,
      selectedKeywords: ["dbt"],
      selectedSections: ["summary", "skills", "experience"],
      careerMemories: [makeVerifiedMemory(), makeDraftMemory()],
    },
    { completeLlm }
  );

  // Strictly 1 turn in Quick Rewrite — NEVER triggers repair turn
  assert.equal(capturedRequests.length, 1);
  assert.equal(capturedRequests[0].cacheSystemPrompt, true);
  assert.equal(result.usage.turnsUsed, 1);
  assert.equal(result.usage.maxTurns, 1);
  assert.equal(result.usage.repairTurnsUsed, 0);
  assert.equal(result.usage.totalTokens, 750);
  assert.equal(result.usage.cacheReadTokens, 200);

  // Prompt contains verified memory ONLY, never draft memory
  const sentPrompt = capturedRequests[0].messages.map((m) => m.content).join("\n");
  assert.match(sentPrompt, /mem-ver-1/);
  assert.equal(sentPrompt.includes("mem-draft-99"), false);
  assert.equal(sentPrompt.includes("95%"), false);

  // Locked title drift ("VP of Analytics") was blocked and restored to "Data Analyst"
  assert.equal(result.structuredContent.experience[0].title, "Data Analyst");
  assert.ok(
    result.verification.lockedFieldViolations.some((v) =>
      v.includes("experience[0].title")
    )
  );

  // AI cliché "Spearheaded" was scrubbed deterministically to "Led"
  assert.match(result.structuredContent.summary, /\bLed\b/);
  assert.ok(result.verification.removedAiPhrases.includes("spearheaded"));

  // Bullet 0 grounded in verified memory (42% + dbt) is accepted; Bullet 1 (ungrounded 88%) is reverted & badged
  assert.match(result.structuredContent.experience[0].bullets[0], /42%/);
  assert.equal(
    result.structuredContent.experience[0].bullets[1],
    baseStructured.experience[0].bullets[1]
  );
  assert.ok(
    result.verification.bulletWarnings.some(
      (w) => w.path === "experience[0].bullets[1]" && w.reverted === true
    )
  );

  // Before/After diagnostics computed deterministically
  assert.ok(
    result.afterDiagnostics.keywordCoveragePct >
      result.beforeDiagnostics.keywordCoveragePct
  );
  assert.ok(
    (result.afterDiagnostics.writingReport.score ?? 0) >
      (result.beforeDiagnostics.writingReport.score ?? 0)
  );
});

test("Slice 3.2: Deep Tailor performs gap-planning + XYZ/CAR rewrite + at most 1 automatic critic self-repair turn on violation", async () => {
  assert.equal(DEEP_TAILOR_MAX_TURNS, 4);
  assert.equal(MAX_SELF_REPAIR_TURNS, 1);

  const baseStructured = makeBaseStructured();
  const baseProfile = makeBaseProfile(baseStructured);
  const job = makeJob();

  let callIndex = 0;
  const completeLlm = async (
    req: LLMCompletionRequest
  ): Promise<LLMCompletionResponse> => {
    callIndex += 1;
    assert.equal(req.cacheSystemPrompt, true);

    // Turn 1: Gap plan
    if (callIndex === 1) {
      return {
        provider: "openai",
        model: "gpt-6.2-sol",
        usage: { promptTokens: 300, completionTokens: 120, totalTokens: 420 },
        content: `\`\`\`json
{
  "targetMemoryIds": ["mem-ver-1"],
  "targetSkills": ["dbt", "Snowflake"],
  "bulletPlan": [
    {"path": "experience[0].bullets[0]", "goal": "Rewrite with XYZ using mem-ver-1 42% metric and dbt/Snowflake"},
    {"path": "experience[0].bullets[1]", "goal": "Remove weak opener without inventing numbers"}
  ]
}
\`\`\``,
      };
    }

    // Turn 2: Initial XYZ/CAR draft — intentionally violates verification (ungrounded 77% in bullet 1)
    if (callIndex === 2) {
      return {
        provider: "openai",
        model: "gpt-6.2-sol",
        usage: { promptTokens: 600, completionTokens: 300, totalTokens: 900 },
        content: `\`\`\`json
{
  "assistantReply": "Deep-tailored summary, skills, and Konfío bullets with dbt and Snowflake.",
  "citedMemoryIds": ["mem-ver-1"],
  "summary": "Analytics Engineer with 4 years building SQL, Python, dbt, Snowflake, and Power BI models for Mexico fintech teams.",
  "skills": ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Excel"],
  "experience": [
    {
      "id": "exp-1",
      "title": "Data Analyst",
      "company": "Konfío",
      "location": "Mexico City, Mexico",
      "startDate": "Jan 2022",
      "endDate": "Present",
      "current": true,
      "bullets": [
        "Accelerated weekly credit risk reporting by 42% by migrating manual SQL queries into modular dbt models on Snowflake and Power BI.",
        "Automated Python ETL reconciliation scripts, cutting payment batch errors by 77%."
      ]
    }
  ]
}
\`\`\``,
      };
    }

    // Turn 3: Automatic critic self-repair turn (ONLY flagged bullet 1)
    const promptText = req.messages.map((m) => m.content).join("\n");
    assert.match(promptText, /experience\[0\]\.bullets\[1\]/);
    assert.match(promptText, /added_number/i);
    return {
      provider: "openai",
      model: "gpt-6.2-sol",
      usage: { promptTokens: 400, completionTokens: 150, totalTokens: 550 },
      content: `\`\`\`json
{
  "changes": [
    {
      "path": "experience[0].bullets[1]",
      "original": "Helped with ETL scripts in Python to reconcile payment batches.",
      "value": "Automated Python ETL scripts to streamline payment batch reconciliation across fintech operations.",
      "reason": "Removed unverified 77% claim and replaced weak opener with active verb."
    }
  ]
}
\`\`\``,
    };
  };

  const result = await runTailoringHarness(
    {
      mode: "deep",
      baseProfile,
      baseStructured,
      job,
      selectedKeywords: ["dbt", "Snowflake"],
      selectedSections: ["summary", "skills", "experience"],
      careerMemories: [makeVerifiedMemory()],
    },
    { completeLlm }
  );

  // Plan + Draft + 1 Self-Repair = 3 turns (<= 4) with exactly 1 repair turn
  assert.equal(callIndex, 3);
  assert.equal(result.usage.turnsUsed, 3);
  assert.equal(result.usage.maxTurns, 4);
  assert.equal(result.usage.repairTurnsUsed, 1);
  assert.equal(result.usage.totalTokens, 420 + 900 + 550);
  assert.deepEqual(result.citedMemoryIds, ["mem-ver-1"]);

  // After self-repair, verification passes with ZERO hard errors!
  assert.equal(result.verification.passed, true);
  assert.match(
    result.structuredContent.experience[0].bullets[0],
    /42%/
  );
  assert.match(
    result.structuredContent.experience[0].bullets[1],
    /^Automated Python ETL scripts/
  );
  assert.equal(
    result.structuredContent.experience[0].bullets[1].includes("77%"),
    false
  );
  assert.ok(
    result.afterDiagnostics.matchScore > result.beforeDiagnostics.matchScore
  );
  assert.ok(
    (result.afterDiagnostics.writingReport.score ?? 0) >
      (result.beforeDiagnostics.writingReport.score ?? 0)
  );
});

test("Slice 3.3: Deep Tailor caps automatic self-repair strictly at 1 turn even when repair output still fails verification, surfacing inline warning badges", async () => {
  const baseStructured = makeBaseStructured();
  const baseProfile = makeBaseProfile(baseStructured);
  const job = makeJob();

  let callCount = 0;
  const stubbornLlm = async (): Promise<LLMCompletionResponse> => {
    callCount += 1;
    if (callCount === 1) {
      return {
        provider: "gemini",
        model: "gemini-4-hydrogen",
        usage: { promptTokens: 200, completionTokens: 80, totalTokens: 280 },
        content: `{"targetMemoryIds": [], "targetSkills": ["dbt"], "bulletPlan": []}`,
      };
    }
    if (callCount === 2) {
      return {
        provider: "gemini",
        model: "gemini-4-hydrogen",
        usage: { promptTokens: 400, completionTokens: 200, totalTokens: 600 },
        content: JSON.stringify({
          assistantReply: "Draft with hallucinated metric.",
          experience: [
            {
              ...baseStructured.experience[0],
              bullets: [
                "Built SQL dashboards cutting costs by 99%.",
                baseStructured.experience[0].bullets[1],
              ],
            },
          ],
        }),
      };
    }
    // Repair turn STILL hallucinates 85%
    return {
      provider: "gemini",
      model: "gemini-4-hydrogen",
      usage: { promptTokens: 300, completionTokens: 120, totalTokens: 420 },
      content: JSON.stringify({
        changes: [
          {
            path: "experience[0].bullets[0]",
            original: baseStructured.experience[0].bullets[0],
            value: "Built SQL dashboards cutting costs by 85%.",
            reason: "Still hallucinated",
          },
        ],
      }),
    };
  };

  const result = await runTailoringHarness(
    {
      mode: "deep",
      baseProfile,
      baseStructured,
      job,
      selectedKeywords: ["dbt"],
      selectedSections: ["experience"],
      careerMemories: [],
    },
    { completeLlm: stubbornLlm }
  );

  // Must NEVER exceed 1 repair turn or 4 total turns
  assert.equal(callCount, 3);
  assert.equal(result.usage.repairTurnsUsed, 1);
  assert.ok(result.usage.turnsUsed <= 4);
  assert.equal(result.verification.passed, false);
  // Offending bullet reverted cleanly + warning badge surfaced
  assert.equal(
    result.structuredContent.experience[0].bullets[0],
    baseStructured.experience[0].bullets[0]
  );
  assert.ok(
    result.verification.bulletWarnings.some(
      (w) => w.path === "experience[0].bullets[0]" && w.severity === "error"
    )
  );
});

test("Slice 3.4: POST /api/tailoring/run enforces auth, loads verified Career Memories server-side, decrypts BYOK key, and runs unified harness", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const secretKey = "sk-ant-harness-route-9999";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "harness@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);
    const baseStructured = makeBaseStructured();
    const baseProfile = makeBaseProfile(baseStructured);
    const job = makeJob();

    // 1. Unauthenticated -> 401
    const anonRes = await handleRunTailoringHarness(
      new NextRequest("http://localhost:3000/api/tailoring/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "quick",
          baseProfile,
          baseStructured,
          job,
          selectedKeywords: ["dbt"],
          selectedSections: ["summary", "skills", "experience"],
        }),
      }),
      { supabase: store.asAnon() }
    );
    assert.equal(anonRes.status, 401);

    // 2. Authenticated without BYOK -> 422
    const noByokRes = await handleRunTailoringHarness(
      new NextRequest("http://localhost:3000/api/tailoring/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "quick",
          baseProfile,
          baseStructured,
          job,
          selectedKeywords: ["dbt"],
          selectedSections: ["summary", "skills", "experience"],
        }),
      }),
      { supabase }
    );
    assert.equal(noByokRes.status, 422);

    // 3. Configure encrypted BYOK key + seed 1 verified and 1 draft Career Memory in DB
    await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          apiKey: secretKey,
        }),
      }),
      { supabase }
    );

    await supabase.from("career_memories").insert([
      {
        user_id: user.id,
        kind: "experience_story",
        title: "Konfío dbt Migration",
        linked_company: "Konfío",
        linked_role: "Data Analyst",
        context: "Manual SQL reports were slow.",
        actions_and_decisions: "Migrated SQL to dbt models on Snowflake.",
        verified_metrics: [{ value: "42%", label: "faster credit reporting" }],
        skills: ["dbt", "Snowflake"],
        provenance: "career_interview",
        status: "verified",
      },
      {
        user_id: user.id,
        kind: "experience_story",
        title: "Draft Unapproved Airflow Story",
        linked_company: "Konfío",
        linked_role: "Data Analyst",
        context: "Draft only.",
        actions_and_decisions: "Tried Airflow.",
        verified_metrics: [{ value: "99%", label: "unverified" }],
        skills: ["Airflow"],
        provenance: "career_interview",
        status: "draft",
      },
    ]);

    let capturedUpstreamBody = "";
    const okRes = await handleRunTailoringHarness(
      new NextRequest("http://localhost:3000/api/tailoring/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "quick",
          baseProfile,
          baseStructured,
          job,
          selectedKeywords: ["dbt"],
          selectedSections: ["summary", "skills", "experience"],
        }),
      }),
      {
        supabase,
        fetchImpl: async (url, init) => {
          assert.equal(String(url), "https://api.anthropic.com/v1/messages");
          assert.equal(new Headers(init?.headers).get("x-api-key"), secretKey);
          capturedUpstreamBody = String(init?.body ?? "");
          return new Response(
            JSON.stringify({
              content: [
                {
                  text: JSON.stringify({
                    assistantReply: "Tailored resume grounded in verified Career Memory.",
                    summary:
                      "Data Analyst with 4 years delivering SQL, Python, dbt, and Power BI reporting for Mexico fintech teams.",
                    skills: ["SQL", "Python", "Power BI", "dbt", "Excel"],
                    experience: [
                      {
                        ...baseStructured.experience[0],
                        bullets: [
                          "Accelerated weekly credit risk dashboards by 42% using SQL, dbt, and Power BI for leadership.",
                          "Automated ETL scripts in Python to reconcile payment batches.",
                        ],
                      },
                    ],
                  }),
                },
              ],
              usage: { input_tokens: 450, output_tokens: 180 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );

    assert.equal(okRes.status, 200);
    const resText = await okRes.text();
    assert.equal(resText.includes(secretKey), false, "Must never leak BYOK key");
    // Draft memory was NEVER sent to upstream LLM
    assert.equal(capturedUpstreamBody.includes("Draft Unapproved Airflow Story"), false);
    assert.match(capturedUpstreamBody, /Konfío dbt Migration/);

    const payload = JSON.parse(resText);
    assert.equal(payload.mode, "quick");
    assert.equal(payload.usage.turnsUsed, 1);
    assert.equal(payload.verification.passed, true);
    assert.match(payload.structuredContent.experience[0].bullets[0], /42%/);
  });
});
