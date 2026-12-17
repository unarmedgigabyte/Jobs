import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { WebAiPromptModal } from "../src/components/ai/WebAiPromptModal";
import { GuidedQuestionCardsModal } from "../src/components/memory/GuidedQuestionCardsModal";
import { TailoringSessionDrawer } from "../src/components/cv/TailoringSessionDrawer";
import { TailoringSessionWorkspace } from "../src/components/cv/TailoringSessionWorkspace";
import { CareerInterviewModal } from "../src/components/memory/CareerInterviewModal";
import { CareerMemoryWorkspace } from "../src/components/memory/CareerMemoryWorkspace";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;
import {
  buildCareerMemoryFromGuidedCard,
  buildWebAiSingleChatPrompt,
  GUIDED_QUESTION_CARDS,
  parseAndValidateWebAiImport,
  selectTopKVerifiedMemoriesForWebAi,
  WebAiImportValidationError,
  WEB_AI_TOP_K_BY_DEPTH,
} from "../src/lib/web-ai-prompt";
import {
  handleCreateCareerMemory,
  handleListCareerMemories,
} from "../src/lib/career-memory-handler";
import { handleCreateResumeProfile } from "../src/lib/resume-profiles-handler";
import { handleImportWebAiOutput } from "../src/lib/web-ai-import-handler";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import type { CareerMemoryRecord } from "../src/lib/career-memory-types";
import type { JobPosting, StructuredResumeContent } from "../src/lib/types";

function makeBaseStructured(): StructuredResumeContent {
  return {
    contact: {
      fullName: "Sofía Hernández",
      email: "sofia@flowfru.mx",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
      linkedin: "linkedin.com/in/sofiahernandez",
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
          "Built weekly credit risk dashboards in SQL and Power BI for leadership.",
          "Automated ETL scripts in Python to reconcile payment batches.",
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
    projects: [
      {
        id: "proj-1",
        name: "CDMX Transit Analytics",
        role: "Creator",
        startDate: "2023",
        endDate: "2023",
        url: "github.com/sofia/cdmx-transit",
        bullets: ["Analyzed 2M public transit trips using Python and SQL."],
      },
    ],
  };
}

function makeTargetJob(): JobPosting {
  return {
    id: "job-kavak-1",
    title: "Senior Analytics Engineer",
    company: "Kavak",
    location: "Mexico City, Mexico",
    remote: false,
    workplaceType: "hybrid",
    employmentType: "Full-time",
    countryCode: "MX",
    sector: "data",
    source: "greenhouse",
    postedAt: "2026-12-05T10:00:00.000Z",
    url: "https://boards.greenhouse.io/kavak/jobs/98765",
    matchScore: 68,
    keySkillsMatched: ["SQL", "Python", "Power BI"],
    keySkillsMissing: ["dbt", "Snowflake", "Airflow", "Looker"],
    requiredSkills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Airflow", "Looker"],
    description:
      "Own analytics engineering data models for Mexico automotive fintech at Kavak. Design modular dbt transformations on Snowflake, orchestrate daily Airflow DAGs, partner with finance leaders on Looker KPI definitions, and maintain strict SLA observability across 50+ core warehouse tables.",
  };
}

function makeMemoryBank(): CareerMemoryRecord[] {
  const mk = (
    idx: number,
    overrides: Partial<CareerMemoryRecord>
  ): CareerMemoryRecord => ({
    id: `mem-${idx}`,
    kind: "experience_story",
    title: `Story ${idx}`,
    linkedCompany: "Konfío",
    linkedRole: "Data Analyst",
    context: `Context for story ${idx}`,
    actionsAndDecisions: `Actions for story ${idx}`,
    questionPrompt: null,
    answer: null,
    verifiedMetrics: [],
    skills: ["Excel"],
    provenance: "manual",
    status: "verified",
    createdAt: `2026-11-${String(idx).padStart(2, "0")}T00:00:00.000Z`,
    updatedAt: `2026-11-${String(idx).padStart(2, "0")}T00:00:00.000Z`,
    ...overrides,
  });

  return [
    // Highest relevance: Kavak + Analytics Engineer + dbt + Snowflake + Airflow + metric
    mk(1, {
      title: "Snowflake & dbt Incremental Warehouse Redesign",
      linkedCompany: "Kavak",
      linkedRole: "Analytics Engineer",
      skills: ["dbt", "Snowflake", "Airflow", "SQL"],
      verifiedMetrics: [{ value: "42%", label: "warehouse cost drop", timeframe: "Q3 2025" }],
    }),
    // Draft with huge skill overlap — MUST NEVER be selected
    mk(2, {
      title: "UNVERIFIED DRAFT SUPER MATCH",
      linkedCompany: "Kavak",
      linkedRole: "Senior Analytics Engineer",
      skills: ["dbt", "Snowflake", "Airflow", "Looker", "SQL", "Python"],
      status: "draft",
      verifiedMetrics: [{ value: "99%", label: "unverified claim" }],
    }),
    mk(3, {
      title: "Airflow Reconciliation Pipeline Migration",
      skills: ["Airflow", "Python", "SQL"],
      verifiedMetrics: [{ value: "65%", label: "faster daily batch SLA" }],
    }),
    mk(4, {
      title: "Looker Executive Finance Layer",
      skills: ["Looker", "dbt", "SQL"],
      verifiedMetrics: [{ value: "18 hrs/wk", label: "analyst time saved" }],
    }),
    mk(5, {
      title: "Snowflake Cost Alerting Guardrail",
      skills: ["Snowflake", "Python"],
    }),
    mk(6, {
      title: "Power BI Credit Risk Scorecard",
      skills: ["Power BI", "SQL"],
    }),
    mk(7, {
      title: "Python Fraud Anomaly Prototype",
      skills: ["Python"],
    }),
    mk(8, {
      title: "Unrelated Office Catering Coordination",
      linkedCompany: "OtherCorp",
      linkedRole: "Coordinator",
      skills: ["Scheduling"],
    }),
    mk(9, {
      title: "Unrelated Warehouse Print Inventory",
      linkedCompany: "OtherCorp",
      linkedRole: "Clerk",
      skills: ["Inventory"],
    }),
    mk(10, {
      title: "Unrelated Travel Expense Audit",
      linkedCompany: "OtherCorp",
      linkedRole: "Assistant",
      skills: ["Travel"],
    }),
  ];
}

test("Slice 1: Web AI prompt strictly bounds top-K verified Career Memories (3 Quick, 6 Deep), excludes drafts, and grounds Active Resume, full JD, and selected Keyword Checklist", () => {
  assert.deepEqual(WEB_AI_TOP_K_BY_DEPTH, { quick: 3, deep: 6 });

  const bank = makeMemoryBank();
  const job = makeTargetJob();
  const baseStructured = makeBaseStructured();

  // Quick depth -> strictly top 3 verified memories
  const quickSelected = selectTopKVerifiedMemoriesForWebAi(bank, job, "quick");
  assert.equal(quickSelected.length, 3);
  assert.equal(
    quickSelected.every((r) => r.memory.status === "verified"),
    true,
    "Draft memories must never be selected for Web AI prompts"
  );
  assert.equal(quickSelected[0].memory.id, "mem-1");

  // Deep depth -> strictly top 6 verified memories (never all 9 verified)
  const deepSelected = selectTopKVerifiedMemoriesForWebAi(bank, job, "deep");
  assert.equal(deepSelected.length, 6);
  assert.equal(
    deepSelected.some((r) => r.memory.id === "mem-2"),
    false,
    "Draft memory mem-2 must be excluded even in Deep mode"
  );
  assert.equal(
    deepSelected.some((r) => r.memory.id === "mem-8"),
    false,
    "Low-relevance memory mem-8 must be excluded by top-6 bound"
  );

  // Full prompt grounding check (Quick mode)
  const builtQuick = buildWebAiSingleChatPrompt({
    mode: "tailor",
    depth: "quick",
    activeResume: {
      name: "Data Analyst Base",
      structuredContent: baseStructured,
    },
    job,
    selectedKeywords: ["dbt", "Snowflake"], // Airflow & Looker intentionally unticked
    presentKeywords: ["SQL", "Python", "Power BI"],
    missingKeywords: ["dbt", "Snowflake", "Airflow", "Looker"],
    selectedSections: ["summary", "skills", "experience"],
    careerMemories: bank,
    onePageTarget: true,
  });

  assert.equal(builtQuick.topKLimit, 3);
  assert.equal(builtQuick.selectedMemories.length, 3);
  assert.equal(builtQuick.totalVerifiedMemories, 9);
  assert.equal(builtQuick.excludedDraftCount, 1);

  // Active Resume grounded (without personal contact PII)
  assert.equal(builtQuick.prompt.includes("Sofía Hernández"), false);
  assert.equal(builtQuick.prompt.includes("sofia@flowfru.mx"), false);
  assert.ok(builtQuick.prompt.includes("Konfío"));
  assert.ok(builtQuick.prompt.includes("CDMX Transit Analytics"));
  assert.ok(builtQuick.prompt.includes("ITAM"));

  // Full Job Posting description included verbatim
  assert.ok(builtQuick.prompt.includes("Senior Analytics Engineer"));
  assert.ok(builtQuick.prompt.includes("Kavak"));
  assert.ok(
    builtQuick.prompt.includes("maintain strict SLA observability across 50+ core warehouse tables")
  );

  // Candidate-selected Keyword Checklist items grounded
  assert.ok(builtQuick.prompt.includes("dbt, Snowflake"));
  assert.match(builtQuick.prompt, /CANDIDATE-SELECTED KEYWORD CHECKLIST/i);

  // Top-3 verified cards present, excluded draft & low-ranked cards absent
  assert.ok(builtQuick.prompt.includes("Snowflake & dbt Incremental Warehouse Redesign"));
  assert.ok(builtQuick.prompt.includes("42%"));
  assert.equal(builtQuick.prompt.includes("UNVERIFIED DRAFT SUPER MATCH"), false);
  assert.equal(builtQuick.prompt.includes("Unrelated Office Catering Coordination"), false);
  assert.equal(builtQuick.prompt.includes("Unrelated Travel Expense Audit"), false);

  // Instructions for Gemini / ChatGPT / Claude single-chat interview + structured JSON closing block
  assert.match(builtQuick.prompt, /Gemini|ChatGPT|Claude/i);
  assert.ok(builtQuick.prompt.includes('"newCareerMemories"'));
  assert.ok(builtQuick.prompt.includes('"tailoredResume"'));

  // Deep mode selects 6 cards and still excludes bottom unrelated cards
  const builtDeep = buildWebAiSingleChatPrompt({
    mode: "tailor",
    depth: "deep",
    activeResume: { name: "Data Analyst Base", structuredContent: baseStructured },
    job,
    selectedKeywords: ["dbt"],
    careerMemories: bank,
  });
  assert.equal(builtDeep.topKLimit, 6);
  assert.equal(builtDeep.selectedMemories.length, 6);
  assert.equal(builtDeep.prompt.includes("Unrelated Travel Expense Audit"), false);
});

test("Slice 2: parseAndValidateWebAiImport extracts fenced JSON, validates newCareerMemories[], locks biographical fields on tailoredResume, computes side-by-side diffs, and rejects malformed payloads", () => {
  const baseStructured = makeBaseStructured();
  const job = makeTargetJob();

  // 1. Rejects non-JSON text
  assert.throws(
    () => parseAndValidateWebAiImport("No JSON block here, just plain text."),
    (err: unknown) =>
      err instanceof WebAiImportValidationError && /valid JSON/i.test(err.message)
  );

  // 2. Rejects empty JSON missing both newCareerMemories and tailoredResume
  assert.throws(
    () => parseAndValidateWebAiImport('{"assistantReply": "Nothing generated"}'),
    (err: unknown) =>
      err instanceof WebAiImportValidationError &&
      /newCareerMemories|tailoredResume/i.test(err.message)
  );

  // 3. Rejects invalid Career Memory card inside newCareerMemories[]
  assert.throws(
    () =>
      parseAndValidateWebAiImport(
        JSON.stringify({
          newCareerMemories: [
            {
              kind: "experience_story",
              // missing required title & context/actionsAndDecisions
              skills: ["SQL"],
            },
          ],
        })
      ),
    (err: unknown) =>
      err instanceof WebAiImportValidationError &&
      /newCareerMemories\[0\]/i.test(err.message)
  );

  // 4. Parses fenced JSON with prose around it, validates memories, preserves locked fields, and computes diffs
  const webAiPaste = `Great talking through your Snowflake migration! Here is your FlowFRU import JSON:

\`\`\`json
{
  "assistantReply": "Captured 2 verified Career Memory cards and updated your summary, skills, and Konfío bullets with your 42% cost savings.",
  "newCareerMemories": [
    {
      "kind": "experience_story",
      "title": "Konfío Snowflake dbt Reconciliation Rebuild",
      "linkedCompany": "Konfío",
      "linkedRole": "Data Analyst",
      "context": "Nightly payment batch reconciliation ran on brittle Python scripts.",
      "actionsAndDecisions": "Migrated batch logic into modular dbt models on Snowflake with automated row-count tests.",
      "verifiedMetrics": [
        { "value": "42%", "label": "reconciliation runtime reduction", "timeframe": "Q4 2025" }
      ],
      "skills": ["dbt", "Snowflake", "SQL", "Python"]
    },
    {
      "kind": "reusable_answer",
      "questionPrompt": "What is the best data system you built and why?",
      "answer": "I rebuilt Konfío's payment batch reconciliation in dbt and Snowflake, cutting nightly runtime by 42%.",
      "skills": ["dbt", "Snowflake"]
    }
  ],
  "tailoredResume": {
    "contact": {
      "fullName": "Spoofed Name",
      "email": "spoof@evil.test",
      "phone": "000",
      "location": "Mars"
    },
    "summary": "Analytics Engineer with 4 years of experience delivering SQL, dbt, Snowflake, and Power BI models for Mexico fintech teams.",
    "skills": ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Excel", "Kubernetes"],
    "experience": [
      {
        "id": "exp-1",
        "title": "Fake VP of Engineering",
        "company": "FakeCorp",
        "location": "Mexico City, Mexico",
        "startDate": "Jan 2022",
        "endDate": "Present",
        "current": true,
        "bullets": [
          "Built weekly credit risk dashboards in SQL and Power BI for leadership.",
          "Migrated Python payment batch reconciliation into modular dbt and Snowflake models, cutting runtime by 42%."
        ]
      }
    ]
  }
}
\`\`\`
`;

  const parsed = parseAndValidateWebAiImport(webAiPaste, {
    baseStructured,
    selectedSections: ["summary", "skills", "experience"],
    selectedKeywords: ["dbt", "Snowflake"],
    job,
  });

  assert.equal(parsed.newCareerMemories.length, 2);
  assert.equal(parsed.newCareerMemories[0].kind, "experience_story");
  assert.equal(
    parsed.newCareerMemories[0].title,
    "Konfío Snowflake dbt Reconciliation Rebuild"
  );
  assert.equal(parsed.newCareerMemories[0].verifiedMetrics[0].value, "42%");
  assert.equal(parsed.newCareerMemories[1].kind, "reusable_answer");
  assert.equal(parsed.newCareerMemories[0].provenance, "career_interview");

  // Tailored resume present and grounded
  assert.ok(parsed.tailoredResume);
  assert.match(parsed.tailoredResume.summary, /dbt/);
  assert.ok(parsed.tailoredResume.skills.includes("dbt"));
  assert.ok(parsed.tailoredResume.skills.includes("Snowflake"));
  // Unchecked skill "Kubernetes" rejected by Keyword Checklist gate
  assert.equal(parsed.tailoredResume.skills.includes("Kubernetes"), false);
  // Locked biographical identity preserved verbatim despite Web AI attempt to mutate it
  assert.deepEqual(parsed.tailoredResume.contact, baseStructured.contact);
  assert.equal(parsed.tailoredResume.experience[0].title, "Data Analyst");
  assert.equal(parsed.tailoredResume.experience[0].company, "Konfío");
  // The 42% metric grounded in the newly captured Career Memory in the same import is preserved!
  assert.match(parsed.tailoredResume.experience[0].bullets[1], /42%/);
  assert.ok(parsed.lockedFieldViolations.length >= 1);

  // Side-by-side diffs computed cleanly for review UI
  assert.ok(parsed.resumeChanges.some((c) => c.section === "Summary"));
  assert.ok(parsed.resumeChanges.some((c) => c.section === "Skills"));
  assert.ok(parsed.resumeChanges.some((c) => c.section === "Work Experience"));
});

test("Slice 3: $0 Built-In Guided Question Cards build and persist verified Career Memory cards with zero API key and feed future job-ranked Web AI prompts", async () => {
  // Verify catalog covers both Experience Stories and Reusable Answers
  assert.ok(GUIDED_QUESTION_CARDS.length >= 4);
  const storyCard = GUIDED_QUESTION_CARDS.find(
    (c) => c.kind === "experience_story"
  );
  const answerCard = GUIDED_QUESTION_CARDS.find(
    (c) => c.kind === "reusable_answer"
  );
  assert.ok(storyCard, "Must provide Experience Story guided card");
  assert.ok(answerCard, "Must provide Reusable Answer guided card");

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "guided.cards@flowfru.mx",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);

  // User has NO API key configured (`byok_credentials_encrypted: null`)
  const storyPayload = buildCareerMemoryFromGuidedCard({
    cardId: storyCard.id,
    title: "Airflow SLA Recovery & Warehouse Observability",
    linkedCompany: "Konfío",
    linkedRole: "Data Analyst",
    context: "Daily risk pipeline failed twice a week, delaying finance reports.",
    actionsAndDecisions:
      "Implemented idempotent Airflow DAGs with dbt schema tests and Slack SLA alerts.",
    verifiedMetrics: [
      { value: "99.8%", label: "on-time daily SLA", timeframe: "H2 2025" },
    ],
    skills: ["Airflow", "dbt", "Snowflake", "SQL"],
  });

  const createStoryRes = await handleCreateCareerMemory(
    new NextRequest("http://localhost:3000/api/career-memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(storyPayload),
    }),
    { supabase }
  );
  assert.equal(createStoryRes.status, 201);
  const { memory: savedStory } = await createStoryRes.json();
  assert.equal(savedStory.status, "verified");
  assert.equal(savedStory.provenance, "manual");
  assert.equal(savedStory.verifiedMetrics[0].value, "99.8%");

  const answerPayload = buildCareerMemoryFromGuidedCard({
    cardId: answerCard.id,
    questionPrompt: answerCard.defaultQuestionPrompt ?? "What is the best thing you built?",
    answer:
      "An automated Airflow and dbt observability guardrail that raised warehouse SLA from 88% to 99.8%.",
    skills: ["Airflow", "dbt"],
  });
  const createAnswerRes = await handleCreateCareerMemory(
    new NextRequest("http://localhost:3000/api/career-memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(answerPayload),
    }),
    { supabase }
  );
  assert.equal(createAnswerRes.status, 201);

  const listRes = await handleListCareerMemories(
    new NextRequest("http://localhost:3000/api/career-memories?status=verified"),
    { supabase }
  );
  assert.equal(listRes.status, 200);
  const { memories } = await listRes.json();
  assert.equal(memories.length, 2);

  // Newly captured $0 Guided Question Cards immediately rank into future Web AI prompts!
  const nextPrompt = buildWebAiSingleChatPrompt({
    mode: "tailor",
    depth: "quick",
    activeResume: {
      name: "Data Analyst Base",
      structuredContent: makeBaseStructured(),
    },
    job: makeTargetJob(),
    selectedKeywords: ["Airflow", "dbt"],
    careerMemories: memories,
  });

  assert.equal(nextPrompt.selectedMemories.length, 2);
  assert.ok(
    nextPrompt.prompt.includes("Airflow SLA Recovery & Warehouse Observability")
  );
  assert.ok(nextPrompt.prompt.includes("99.8%"));
});

test("Slice 4: POST /api/web-ai/import enforces auth (401), rejects invalid payloads with zero partial writes (400), persists verified Career Memories + tailored Resume Profile, and feeds future job-ranked prompts", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice.webai@flowfru.mx",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob.webai@flowfru.mx",
    createPublicUser: true,
  });

  // 1. Unauthenticated -> 401
  const unauthRes = await handleImportWebAiOutput(
    new NextRequest("http://localhost:3000/api/web-ai/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawOutput: "{}" }),
    }),
    { supabase: store.asAnon() }
  );
  assert.equal(unauthRes.status, 401);

  const aliceSupabase = store.asUser(alice.id);

  // Seed Alice's base Active Resume
  const baseStructured = makeBaseStructured();
  const seedResumeRes = await handleCreateResumeProfile(
    new NextRequest("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Data Analyst Base",
        targetRole: "Data Analyst",
        structuredContent: baseStructured,
        isActive: true,
      }),
    }),
    { supabase: aliceSupabase }
  );
  assert.equal(seedResumeRes.status, 201);
  const seeded = await seedResumeRes.json();

  // 2. Malformed paste-back -> 400 with zero partial Career Memory or Resume writes
  const badRes = await handleImportWebAiOutput(
    new NextRequest("http://localhost:3000/api/web-ai/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rawOutput: JSON.stringify({
          newCareerMemories: [
            {
              kind: "experience_story",
              title: "Valid Card 1",
              context: "Real context",
              skills: ["SQL"],
            },
            {
              kind: "experience_story",
              // missing title -> MUST fail entire import cleanly
              context: "Broken card",
            },
          ],
        }),
      }),
    }),
    { supabase: aliceSupabase }
  );
  assert.equal(badRes.status, 400);
  assert.equal(
    store.tables.career_memories.length,
    0,
    "Invalid batch must not write partial Career Memories"
  );

  // 3. Valid paste-back saves verified Career Memories + creates tailored Resume Profile as Active Resume
  const job = makeTargetJob();
  const validRawOutput = `\`\`\`json
{
  "assistantReply": "Captured your Snowflake dbt migration card and tailored your summary, skills, and Konfío bullet.",
  "newCareerMemories": [
    {
      "kind": "experience_story",
      "title": "Snowflake dbt Credit Pipeline Migration",
      "linkedCompany": "Konfío",
      "linkedRole": "Data Analyst",
      "context": "Rebuilt nightly credit risk pipelines serving Mexican SMB lending.",
      "actionsAndDecisions": "Adopted dbt incremental models on Snowflake with automated schema tests.",
      "verifiedMetrics": [
        { "value": "55%", "label": "nightly ETL runtime reduction", "timeframe": "Q1 2026" }
      ],
      "skills": ["dbt", "Snowflake", "SQL", "Python"]
    }
  ],
  "tailoredResume": {
    "summary": "Senior Analytics Engineer delivering SQL, Python, dbt, and Snowflake models for Mexico fintech teams.",
    "skills": ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Excel"],
    "experience": [
      {
        "id": "exp-1",
        "title": "Mutated Title Should Be Locked",
        "company": "Konfío",
        "location": "Mexico City, Mexico",
        "startDate": "Jan 2022",
        "endDate": "Present",
        "current": true,
        "bullets": [
          "Built weekly credit risk dashboards in SQL and Power BI for leadership.",
          "Migrated Python payment batch reconciliation into dbt and Snowflake models, reducing nightly ETL runtime by 55%."
        ]
      }
    ]
  }
}
\`\`\``;

  const okRes = await handleImportWebAiOutput(
    new NextRequest("http://localhost:3000/api/web-ai/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rawOutput: validRawOutput,
        baseProfileId: seeded.profile.id,
        selectedSections: ["summary", "skills", "experience"],
        selectedKeywords: ["dbt", "Snowflake"],
        job,
        applyResume: {
          mode: "create",
          name: "Senior Analytics Engineer — Kavak",
          targetRole: "Senior Analytics Engineer",
          setActive: true,
        },
      }),
    }),
    { supabase: aliceSupabase }
  );
  assert.equal(okRes.status, 201);
  const imported = await okRes.json();

  assert.equal(imported.savedMemories.length, 1);
  assert.equal(imported.savedMemories[0].status, "verified");
  assert.equal(
    imported.savedMemories[0].title,
    "Snowflake dbt Credit Pipeline Migration"
  );
  assert.ok(imported.savedProfile);
  assert.equal(imported.savedProfile.name, "Senior Analytics Engineer — Kavak");
  assert.equal(imported.activeProfileId, imported.savedProfile.id);
  // Locked title preserved verbatim on saved Resume Profile
  assert.equal(
    imported.savedProfile.structuredContent.experience[0].title,
    "Data Analyst"
  );
  assert.match(
    imported.savedProfile.structuredContent.experience[0].bullets[1],
    /55%/
  );

  // RLS isolation: Bob sees zero of Alice's imported Career Memories
  const bobListRes = await handleListCareerMemories(
    new NextRequest("http://localhost:3000/api/career-memories"),
    { supabase: store.asUser(bob.id) }
  );
  assert.equal(bobListRes.status, 200);
  const bobData = await bobListRes.json();
  assert.equal(bobData.memories.length, 0);

  // Alice's newly saved verified card feeds into future job-ranked Web AI prompts!
  const aliceListRes = await handleListCareerMemories(
    new NextRequest("http://localhost:3000/api/career-memories"),
    { supabase: aliceSupabase }
  );
  const { memories: aliceMemories } = await aliceListRes.json();
  const futurePrompt = buildWebAiSingleChatPrompt({
    mode: "tailor",
    depth: "quick",
    activeResume: imported.savedProfile,
    job,
    selectedKeywords: ["dbt", "Snowflake"],
    careerMemories: aliceMemories,
  });
  assert.equal(futurePrompt.selectedMemories.length, 1);
  assert.ok(futurePrompt.prompt.includes("Snowflake dbt Credit Pipeline Migration"));
  assert.ok(futurePrompt.prompt.includes("55%"));
});

test("Slice 5: React SSR renders two-button entrypoints (Use Web AI Prompt ($0) & Connect API Key), WebAiPromptModal prompt + side-by-side paste-back review, and Guided Question Cards", () => {
  const baseStructured = makeBaseStructured();
  const job = makeTargetJob();
  const bank = makeMemoryBank();

  const cloudProfile = {
    id: "prof-1",
    name: "Data Analyst Base",
    targetRole: "Data Analyst",
    content: "",
    structuredContent: baseStructured,
    parsedSkills: baseStructured.skills,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    isActive: true,
    isMaster: true,
    hasUserEdits: false,
  };

  // 1. TailoringSessionDrawer surfaces streamlined Prompt Your AI (no $0) & Connect API Key side by side
  const drawerHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionDrawer, {
      isOpen: true,
      job,
      profiles: [cloudProfile],
      activeProfile: cloudProfile,
      careerMemories: bank,
      onClose: () => {},
    })
  );
  assert.ok(
    drawerHtml.includes("Prompt Your AI"),
    "TailoringSessionDrawer must render Prompt Your AI"
  );
  assert.equal(
    drawerHtml.includes("$0"),
    false,
    "TailoringSessionDrawer must omit $0 pricing badges"
  );
  assert.ok(
    drawerHtml.includes("Connect API Key"),
    "TailoringSessionDrawer must render Connect API Key alongside Prompt Your AI"
  );

  // 1b. TailoringSessionWorkspace also surfaces both primary choices side by side
  const tailorWorkspaceHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionWorkspace, {
      job,
      profiles: [cloudProfile],
      activeProfile: cloudProfile,
      careerMemories: bank,
    })
  );
  assert.ok(tailorWorkspaceHtml.includes("Use Web AI Prompt ($0)"));
  assert.ok(tailorWorkspaceHtml.includes("Connect API Key"));

  // 2. CareerInterviewModal launcher surfaces both primary choices side by side + Guided Question Cards
  const interviewHtml = renderToStaticMarkup(
    React.createElement(CareerInterviewModal, {
      open: true,
      onClose: () => {},
      activeResume: cloudProfile,
      careerMemories: bank,
      roleOptions: [
        {
          company: "Konfío",
          role: "Data Analyst",
          label: "Data Analyst — Konfío",
        },
      ],
    })
  );
  assert.ok(
    interviewHtml.includes("Use Web AI Prompt ($0)"),
    "CareerInterviewModal must render Use Web AI Prompt ($0)"
  );
  assert.ok(
    interviewHtml.includes("Connect API Key"),
    "CareerInterviewModal must render Connect API Key alongside Use Web AI Prompt ($0)"
  );
  assert.ok(
    interviewHtml.includes("Guided Question Cards"),
    "CareerInterviewModal must expose $0 Guided Question Cards"
  );

  // 3. CareerMemoryWorkspace surfaces Guided Question Cards ($0)
  const workspaceHtml = renderToStaticMarkup(
    React.createElement(CareerMemoryWorkspace, {
      initialMemories: bank.slice(0, 2),
      roleOptions: [
        {
          company: "Konfío",
          role: "Data Analyst",
          label: "Data Analyst — Konfío",
        },
      ],
    })
  );
  assert.ok(workspaceHtml.includes("Guided Question Cards"));

  // 4. WebAiPromptModal Tab 1: Grounded prompt preview with top-3 bound + Gemini/ChatGPT/Claude links
  const promptModalHtml = renderToStaticMarkup(
    React.createElement(WebAiPromptModal, {
      isOpen: true,
      mode: "tailor",
      initialDepth: "quick",
      activeResume: cloudProfile,
      job,
      selectedKeywords: ["dbt", "Snowflake"],
      careerMemories: bank,
      onClose: () => {},
    })
  );
  assert.ok(promptModalHtml.includes("Use Web AI Prompt ($0)"));
  assert.ok(promptModalHtml.includes("Copy Prompt"));
  assert.ok(promptModalHtml.includes("Open Gemini"));
  assert.ok(promptModalHtml.includes("Open ChatGPT"));
  assert.ok(promptModalHtml.includes("Open Claude"));
  assert.ok(promptModalHtml.includes("Top 3 of 9 verified"));
  assert.ok(promptModalHtml.includes("Snowflake &amp; dbt Incremental Warehouse Redesign"));
  assert.equal(promptModalHtml.includes("UNVERIFIED DRAFT SUPER MATCH"), false);

  // 5. WebAiPromptModal Tab 2: Side-by-side Paste-Back Importer review
  const samplePaste = JSON.stringify({
    assistantReply: "Captured 1 card and updated summary.",
    newCareerMemories: [
      {
        kind: "experience_story",
        title: "Snowflake dbt Migration",
        linkedCompany: "Konfío",
        linkedRole: "Data Analyst",
        context: "Rebuilt reconciliation models.",
        verifiedMetrics: [{ value: "42%", label: "faster runtime" }],
        skills: ["dbt", "Snowflake"],
      },
    ],
    tailoredResume: {
      summary: "Analytics Engineer skilled in SQL, Python, dbt, and Snowflake.",
      skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Excel"],
    },
  });
  const importModalHtml = renderToStaticMarkup(
    React.createElement(WebAiPromptModal, {
      isOpen: true,
      mode: "tailor",
      initialTab: "import",
      initialImportRaw: samplePaste,
      activeResume: cloudProfile,
      job,
      selectedKeywords: ["dbt", "Snowflake"],
      careerMemories: bank,
      onClose: () => {},
    })
  );
  assert.ok(importModalHtml.includes("Proposed Career Memory Cards"));
  assert.ok(importModalHtml.includes("Proposed Resume Profile Updates"));
  assert.ok(importModalHtml.includes("Snowflake dbt Migration"));
  assert.ok(importModalHtml.includes("42%"));
  assert.ok(importModalHtml.includes("Save Verified Cards"));

  // 6. GuidedQuestionCardsModal renders $0 built-in cards cleanly
  const guidedHtml = renderToStaticMarkup(
    React.createElement(GuidedQuestionCardsModal, {
      open: true,
      onClose: () => {},
      roleOptions: [
        {
          company: "Konfío",
          role: "Data Analyst",
          label: "Data Analyst — Konfío",
        },
      ],
    })
  );
  assert.ok(guidedHtml.includes("Guided Question Cards"));
  assert.ok(guidedHtml.includes("No API key required"));
  assert.ok(guidedHtml.includes("High-Impact Project"));
  assert.ok(guidedHtml.includes("Best Thing You Built"));
});




