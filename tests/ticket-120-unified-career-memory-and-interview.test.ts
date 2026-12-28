import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import {
  CROSS_CAREER_GROUP_LABEL,
  extractSkillsFromStoryText,
  formatVerifiedMetric,
  groupExperienceStoriesByRole,
  mapCareerMemoryRow,
  normalizeVerifiedMetrics,
  parseStoredVerifiedMetrics,
  validateCareerMemoryPayload,
  type CareerMemoryRecord,
} from "../src/lib/career-memory-types";
import {
  handleCreateCareerMemory,
  handleListCareerMemories,
  handleUpdateCareerMemory,
} from "../src/lib/career-memory-handler";
import {
  buildWebAiSingleChatPrompt,
  parseAndValidateWebAiImport,
} from "../src/lib/web-ai-prompt";
import { buildVerifiedMemoryCorpus } from "../src/lib/llm/tailoring-harness/verification";
import { CareerMemoryWorkspace } from "../src/components/memory/CareerMemoryWorkspace";
import { CareerMemoryModal } from "../src/components/memory/CareerMemoryModal";
import { CareerInterviewModal } from "../src/components/memory/CareerInterviewModal";
import type { CloudResumeProfile } from "../src/lib/types";
import type { CareerInterviewSessionRecord } from "../src/lib/career-interview-types";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

(globalThis as { React?: typeof React }).React = React;

test("Slice 1 (Domain): unified Experience Story validates Summary -> 1-line Metrics -> Extra Notes, migrates legacy 3-part metrics & reusable_answer, and auto-extracts guarded skills", () => {
  // 1. Unified Experience Story without explicit kind (defaults to experience_story), 1-line metrics, optional role/company
  const created = validateCareerMemoryPayload({
    title: "Real-Time Warehouse Pipeline Redesign",
    summary:
      "Migrated brittle batch ETL to BigQuery and dbt incremental models in Python, using less manual intervention so the team could excel at delivery.",
    metrics: [
      "Cut BigQuery monthly spend by 42%",
      "Reduced p99 reporting latency to <120ms",
    ],
    extraNotes:
      "Strong fit for Staff Analytics Engineer and FinOps-heavy platform roles.",
    skills: ["sql", "CustomInternalTool"],
  });

  assert.equal(created.kind, "experience_story");
  assert.equal(created.title, "Real-Time Warehouse Pipeline Redesign");
  assert.equal(created.linkedCompany, null);
  assert.equal(created.linkedRole, null);
  assert.equal(
    created.summary,
    "Migrated brittle batch ETL to BigQuery and dbt incremental models in Python, using less manual intervention so the team could excel at delivery."
  );
  assert.equal(created.context, created.summary);
  assert.deepEqual(created.metrics, [
    "Cut BigQuery monthly spend by 42%",
    "Reduced p99 reporting latency to <120ms",
  ]);
  assert.deepEqual(created.verifiedMetrics, created.metrics);
  assert.equal(
    created.extraNotes,
    "Strong fit for Staff Analytics Engineer and FinOps-heavy platform roles."
  );
  assert.equal(created.actionsAndDecisions, created.extraNotes);
  assert.equal(created.questionPrompt, null);
  assert.equal(created.answer, null);

  // Auto-extracted & canonicalized skills without prose false positives ("Less", "Excel")
  assert.ok(created.skills.includes("SQL"), "lowercase 'sql' should normalize to 'SQL'");
  assert.ok(created.skills.includes("CustomInternalTool"), "custom skills preserved");
  assert.ok(created.skills.includes("BigQuery"), "BigQuery auto-extracted from summary");
  assert.ok(created.skills.includes("dbt"), "dbt auto-extracted from summary");
  assert.ok(created.skills.includes("Python"), "Python auto-extracted from summary");
  assert.ok(created.skills.includes("ETL"), "ETL auto-extracted from summary");
  assert.equal(
    created.skills.some((s) => s.toLowerCase() === "less"),
    false,
    "prose 'less' must never false-match CSS Less"
  );
  assert.equal(
    created.skills.some((s) => s.toLowerCase() === "excel"),
    false,
    "prose verb 'excel at' must never false-match Microsoft Excel"
  );

  // 2. Legacy 3-part metrics normalize cleanly into readable 1-line strings without data loss
  const migratedMetrics = normalizeVerifiedMetrics([
    { value: "58%", label: "compute cost reduction", timeframe: "Q4 2025" },
    { value: "<120ms", label: "p99 scoring latency" },
    "Saved 18 hrs/week of manual reconciliation",
  ]);
  assert.deepEqual(migratedMetrics, [
    "58% compute cost reduction (Q4 2025)",
    "<120ms p99 scoring latency",
    "Saved 18 hrs/week of manual reconciliation",
  ]);

  assert.deepEqual(
    parseStoredVerifiedMetrics([
      { value: "42%", label: "warehouse spend drop", timeframe: "Q3 2025" },
      "99.9% daily pipeline SLA",
    ]),
    ["42% warehouse spend drop (Q3 2025)", "99.9% daily pipeline SLA"]
  );

  assert.equal(
    formatVerifiedMetric({ value: "3x", label: "throughput increase", timeframe: "2025" }),
    "3x throughput increase (2025)"
  );
  assert.equal(
    formatVerifiedMetric("Cut cloud spend by $120k/yr"),
    "Cut cloud spend by $120k/yr"
  );

  // 3. Legacy reusable_answer DB row maps transparently into unified Cross-Career Experience Story
  const mappedLegacy = mapCareerMemoryRow({
    id: "legacy-ra-1",
    user_id: "u-1",
    kind: "reusable_answer",
    title: null,
    linked_company: null,
    linked_role: null,
    context: null,
    actions_and_decisions: null,
    question_prompt: "What is the best system you built and why?",
    answer: "Built a Snowflake + dbt guardrail that cut monthly warehouse spend by 42%.",
    verified_metrics: [{ value: "42%", label: "spend drop", timeframe: "Q2 2025" }],
    skills: ["Snowflake", "dbt"],
    provenance: "manual",
    status: "verified",
    created_at: "2026-10-01T00:00:00.000Z",
    updated_at: "2026-10-01T00:00:00.000Z",
  });

  assert.equal(mappedLegacy.kind, "experience_story");
  assert.equal(mappedLegacy.title, "What is the best system you built and why?");
  assert.equal(
    mappedLegacy.summary,
    "Built a Snowflake + dbt guardrail that cut monthly warehouse spend by 42%."
  );
  assert.deepEqual(mappedLegacy.metrics, ["42% spend drop (Q2 2025)"]);
  assert.deepEqual(mappedLegacy.verifiedMetrics, ["42% spend drop (Q2 2025)"]);
  assert.equal(mappedLegacy.questionPrompt, null);
  assert.equal(mappedLegacy.answer, null);

  // 4. Guarded skill extraction standalone check (Spanish/English prose safety)
  const extracted = extractSkillsFromStoryText(
    "Creo que nuestro equipo logró hacer un trabajo safe y con menos esfuerzo usando PostgreSQL, Power BI y GitHub Actions."
  );
  assert.ok(extracted.includes("PostgreSQL"));
  assert.ok(extracted.includes("Power BI"));
  assert.ok(extracted.includes("GitHub Actions"));
  assert.equal(extracted.includes("Creo"), false);
  assert.equal(extracted.includes("SAFe"), false);
  assert.equal(extracted.includes("Less"), false);
});

test("Slice 1 (Domain): groupExperienceStoriesByRole groups stories by Role/Company and places blank-role stories into Cross-Career", () => {
  const mkStory = (
    id: string,
    overrides: Partial<CareerMemoryRecord>
  ): CareerMemoryRecord => ({
    id,
    kind: "experience_story",
    title: `Story ${id}`,
    linkedCompany: null,
    linkedRole: null,
    summary: `Summary ${id}`,
    metrics: [],
    extraNotes: null,
    context: `Summary ${id}`,
    actionsAndDecisions: null,
    questionPrompt: null,
    answer: null,
    verifiedMetrics: [],
    skills: [],
    provenance: "manual",
    status: "verified",
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  });

  const groups = groupExperienceStoriesByRole([
    mkStory("s-cross", { updatedAt: "2026-12-03T00:00:00.000Z" }),
    mkStory("s-kavak-1", {
      linkedRole: "Senior Analytics Engineer",
      linkedCompany: "Kavak",
      updatedAt: "2026-12-02T00:00:00.000Z",
    }),
    mkStory("s-kavak-2", {
      linkedRole: "Senior Analytics Engineer",
      linkedCompany: "Kavak",
      updatedAt: "2026-12-04T00:00:00.000Z",
    }),
    mkStory("s-clip", {
      linkedRole: "Data Analyst",
      linkedCompany: "Clip",
      updatedAt: "2026-12-01T00:00:00.000Z",
    }),
  ]);

  assert.equal(groups.length, 3);
  assert.equal(groups[0].label, "Senior Analytics Engineer — Kavak");
  assert.equal(groups[0].isCrossCareer, false);
  assert.deepEqual(
    groups[0].stories.map((s) => s.id),
    ["s-kavak-2", "s-kavak-1"]
  );
  assert.equal(groups[1].label, "Data Analyst — Clip");
  assert.equal(groups[1].isCrossCareer, false);
  assert.equal(groups[2].label, CROSS_CAREER_GROUP_LABEL);
  assert.equal(groups[2].isCrossCareer, true);
  assert.deepEqual(
    groups[2].stories.map((s) => s.id),
    ["s-cross"]
  );
});

test("Slice 2 (API): Career Memory CRUD persists unified Summary -> 1-line Metrics -> Extra Notes, auto-extracts skills, preserves explicit skill removals on PATCH, and migrates legacy 3-part DB rows cleanly", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice.unified@flowfru.mx",
    createPublicUser: true,
  });
  const supabase = store.asUser(alice.id);

  // 1. Seed a legacy 3-part metric row directly in DB (pre-Ticket #120 data)
  const legacyInsert = await supabase
    .from("career_memories")
    .insert({
      user_id: alice.id,
      kind: "experience_story",
      title: "Legacy Warehouse Migration",
      linked_company: "Kavak",
      linked_role: "Senior Data Engineer",
      context: "Legacy Postgres queries timed out daily.",
      actions_and_decisions: "Strong fit for Data Platform roles.",
      verified_metrics: [
        { value: "62%", label: "query latency reduction", timeframe: "Q2 2025" },
      ],
      skills: ["PostgreSQL"],
      provenance: "manual",
      status: "verified",
    })
    .select("*")
    .single();
  assert.equal(legacyInsert.error, null);
  const legacyId = legacyInsert.data!.id;

  // 2. Create a brand-new unified Experience Story with Summary, 1-line Metrics, Extra Notes (no kind or skills passed)
  const createRes = await handleCreateCareerMemory(
    new NextRequest("http://localhost:3000/api/career-memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Streaming Fraud Alerting",
        linkedRole: "Lead Data Engineer",
        linkedCompany: "Clip",
        summary:
          "Built Kafka and Redis real-time alerting in Python with less manual review so risk analysts could excel at investigations.",
        metrics: ["<120ms p99 scoring latency", "42% reduction in false declines"],
        extraNotes: "Great fit for Staff Data / FinTech risk engineering roles.",
      }),
    }),
    { supabase }
  );
  assert.equal(createRes.status, 201);
  const { memory: created } = await createRes.json();
  assert.equal(created.kind, "experience_story");
  assert.equal(created.summary, "Built Kafka and Redis real-time alerting in Python with less manual review so risk analysts could excel at investigations.");
  assert.deepEqual(created.metrics, [
    "<120ms p99 scoring latency",
    "42% reduction in false declines",
  ]);
  assert.equal(
    created.extraNotes,
    "Great fit for Staff Data / FinTech risk engineering roles."
  );
  assert.ok(created.skills.includes("Kafka"));
  assert.ok(created.skills.includes("Redis"));
  assert.ok(created.skills.includes("Python"));
  assert.equal(created.skills.includes("Less"), false);
  assert.equal(created.skills.includes("Excel"), false);

  // 3. List returns BOTH new unified story and migrated legacy 3-part metric story as readable 1-line strings
  const listRes = await handleListCareerMemories(
    new NextRequest("http://localhost:3000/api/career-memories"),
    { supabase }
  );
  assert.equal(listRes.status, 200);
  const { memories } = await listRes.json();
  assert.equal(memories.length, 2);
  const loadedLegacy = memories.find((m: CareerMemoryRecord) => m.id === legacyId);
  assert.ok(loadedLegacy);
  assert.deepEqual(loadedLegacy.metrics, ["62% query latency reduction (Q2 2025)"]);
  assert.deepEqual(loadedLegacy.verifiedMetrics, ["62% query latency reduction (Q2 2025)"]);

  // 4. PATCH legacy row persists migrated 1-line metrics and respects explicit skill editing
  const patchRes = await handleUpdateCareerMemory(
    new NextRequest(`http://localhost:3000/api/career-memories/${legacyId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        extraNotes: "Updated fit angle for Staff Analytics roles.",
        skills: ["PostgreSQL", "BigQuery"],
      }),
    }),
    legacyId,
    { supabase }
  );
  assert.equal(patchRes.status, 200);
  const { memory: patched } = await patchRes.json();
  assert.deepEqual(patched.metrics, ["62% query latency reduction (Q2 2025)"]);
  assert.equal(patched.extraNotes, "Updated fit angle for Staff Analytics roles.");
  assert.deepEqual(patched.skills, ["PostgreSQL", "BigQuery"]);

  // Verify DB row now stores clean 1-line string metric without data loss
  const dbRow = store.tables.career_memories.find((r) => r.id === legacyId);
  assert.deepEqual(dbRow?.verified_metrics, ["62% query latency reduction (Q2 2025)"]);

  // 5. Tailoring Harness verification corpus grounds 1-line metrics cleanly
  const corpus = buildVerifiedMemoryCorpus([created, patched]);
  assert.ok(corpus.includes("42% reduction in false declines"));
  assert.ok(corpus.includes("62% query latency reduction (Q2 2025)"));
});

test("Slice 2 (Web AI): interview Web AI prompt & importer emit and validate unified Experience Stories with 1-line metrics (no Reusable Answers)", () => {
  const built = buildWebAiSingleChatPrompt({
    mode: "interview",
    depth: "deep",
    activeResume: {
      name: "Primary Data CV",
      structuredContent: {
        contact: { fullName: "Ana", email: "ana@test.mx", phone: "", location: "CDMX" },
        summary: "Senior Data Engineer",
        skills: ["SQL", "Python"],
        experience: [
          {
            id: "exp-1",
            title: "Senior Data Engineer",
            company: "Kavak",
            location: "CDMX",
            startDate: "2023",
            endDate: "Present",
            current: true,
            bullets: ["Built BigQuery models."],
          },
        ],
        education: [],
        projects: [],
      },
    },
  });

  assert.equal(built.prompt.includes("reusable_answer"), false);
  assert.ok(built.prompt.includes('"summary"'));
  assert.ok(built.prompt.includes('"metrics"'));
  assert.ok(built.prompt.includes('"extraNotes"'));

  const imported = parseAndValidateWebAiImport(
    JSON.stringify({
      assistantReply: "Captured 1 unified Experience Story.",
      newCareerMemories: [
        {
          title: "BigQuery Incremental Rollout",
          linkedCompany: "Kavak",
          linkedRole: "Senior Data Engineer",
          summary: "Converted full-scan SQL jobs into dbt incremental models on BigQuery.",
          metrics: ["Cut BigQuery monthly spend by 42%"],
          extraNotes: "Strong proof point for FinOps and Staff Analytics interviews.",
        },
      ],
      tailoredResume: null,
    })
  );

  assert.equal(imported.newCareerMemories.length, 1);
  assert.equal(imported.newCareerMemories[0].kind, "experience_story");
  assert.deepEqual(imported.newCareerMemories[0].metrics, [
    "Cut BigQuery monthly spend by 42%",
  ]);
  assert.ok(imported.newCareerMemories[0].skills.includes("BigQuery"));
  assert.ok(imported.newCareerMemories[0].skills.includes("dbt"));
});

test("Slice 3 (UI): CareerMemoryWorkspace removes Guided Question Cards & Reusable Answers, aligns title + actions on one row, and renders Role-grouped expandable Experience Stories with visible Summary and Cross-Career group", () => {
  const stories: CareerMemoryRecord[] = [
    {
      id: "story-role-1",
      kind: "experience_story",
      title: "BigQuery Incremental Redesign",
      linkedRole: "Senior Analytics Engineer",
      linkedCompany: "Kavak",
      summary:
        "Redesigned 4TB daily credit-risk tables with dbt incremental models so weekly reporting runs reliably.",
      metrics: ["58% compute cost reduction (Q4 2025)", "Saved 14 hrs/week of manual QA"],
      extraNotes: "Strong fit angle for Staff Data Platform and FinOps roles.",
      context:
        "Redesigned 4TB daily credit-risk tables with dbt incremental models so weekly reporting runs reliably.",
      actionsAndDecisions:
        "Strong fit angle for Staff Data Platform and FinOps roles.",
      questionPrompt: null,
      answer: null,
      verifiedMetrics: [
        "58% compute cost reduction (Q4 2025)",
        "Saved 14 hrs/week of manual QA",
      ],
      skills: ["BigQuery", "dbt", "SQL"],
      provenance: "career_interview",
      status: "draft",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
    {
      id: "story-cross-1",
      kind: "experience_story",
      title: "Cross-Team Data Quality Mentorship",
      linkedRole: null,
      linkedCompany: null,
      summary:
        "Led biweekly SQL and dbt code review clinics across analytics squads.",
      metrics: ["Adopted by 18 analysts across 4 teams"],
      extraNotes: "Highlights leadership and cross-functional mentorship.",
      context:
        "Led biweekly SQL and dbt code review clinics across analytics squads.",
      actionsAndDecisions: "Highlights leadership and cross-functional mentorship.",
      questionPrompt: null,
      answer: null,
      verifiedMetrics: ["Adopted by 18 analysts across 4 teams"],
      skills: ["SQL", "dbt"],
      provenance: "manual",
      status: "verified",
      createdAt: "2026-12-02T00:00:00.000Z",
      updatedAt: "2026-12-02T00:00:00.000Z",
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(CareerMemoryWorkspace, {
      initialMemories: stories,
      roleOptions: [
        {
          role: "Senior Analytics Engineer",
          company: "Kavak",
          label: "Senior Analytics Engineer — Kavak",
        },
      ],
      defaultExpandedIds: ["story-role-1"],
    })
  );

  // 1. Guided Question Cards ($0) and Reusable Answers are completely removed
  assert.equal(html.includes("Guided Question Cards"), false);
  assert.equal(html.includes("Reusable Answer"), false);
  assert.equal(html.includes("Stories / Answers"), false);

  // 2. Title, Start Career Interview, and + Add Memory live on the same top header row
  const headerMatch = html.match(
    /<div[^>]*data-testid="career-memory-header-row"[^>]*>[\s\S]*?<\/div>\s*<p/
  );
  assert.ok(
    headerMatch,
    "Career Memory header row must wrap title and primary actions on one row"
  );
  assert.ok(headerMatch[0].includes("Career Memory"));
  assert.ok(headerMatch[0].includes("Start Career Interview"));
  assert.ok(headerMatch[0].includes("Add Memory"));

  // 3. Role-grouped expandable list including Cross-Career group
  assert.ok(html.includes("Senior Analytics Engineer — Kavak"));
  assert.ok(html.includes("Cross-Career"));

  // 4. Collapsed preview keeps Summary visible (not collapsed to 1 line) alongside metrics & skills
  assert.ok(
    html.includes(
      "Led biweekly SQL and dbt code review clinics across analytics squads."
    ),
    "Summary must remain visible even in collapsed preview"
  );
  assert.ok(html.includes("Adopted by 18 analysts across 4 teams"));
  assert.equal(
    html.includes("line-clamp-1"),
    false,
    "Summary preview must never collapse to 1 line"
  );

  // 5. Expanded story strictly partitions Summary -> Metrics -> Extra Notes / Fit Angle in order
  const expandedSlice = html.slice(html.indexOf("BigQuery Incremental Redesign"));
  const summaryPos = expandedSlice.indexOf("Summary");
  const metricsPos = expandedSlice.indexOf("Metrics");
  const notesPos = expandedSlice.indexOf("Extra Notes / Fit Angle");
  assert.ok(summaryPos >= 0 && metricsPos > summaryPos && notesPos > metricsPos,
    `Expected strict order Summary (${summaryPos}) -> Metrics (${metricsPos}) -> Extra Notes / Fit Angle (${notesPos})`
  );
  assert.ok(
    expandedSlice.includes("Strong fit angle for Staff Data Platform and FinOps roles.")
  );
});

test("Slice 3 (UI): CareerMemoryModal edits unified Experience Stories strictly in order Summary -> 1-line Metrics -> Extra Notes / Fit Angle with autocomplete skills and no 3-part split or Reusable Answer switcher", () => {
  const html = renderToStaticMarkup(
    React.createElement(CareerMemoryModal, {
      open: true,
      editingMemory: {
        id: "edit-1",
        kind: "experience_story",
        title: "Warehouse Optimization",
        linkedRole: "Senior Analytics Engineer",
        linkedCompany: "Kavak",
        summary: "Optimized BigQuery models.",
        metrics: ["42% monthly spend reduction"],
        extraNotes: "Great for Staff roles.",
        context: "Optimized BigQuery models.",
        actionsAndDecisions: "Great for Staff roles.",
        questionPrompt: null,
        answer: null,
        verifiedMetrics: ["42% monthly spend reduction"],
        skills: ["BigQuery"],
        provenance: "manual",
        status: "verified",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
      roleOptions: [
        {
          role: "Senior Analytics Engineer",
          company: "Kavak",
          label: "Senior Analytics Engineer — Kavak",
        },
      ],
      saving: false,
      error: null,
      onClose: () => {},
      onSubmit: async () => {},
    })
  );

  // No Reusable Answer kind switcher, no 3-part metric split / timeframe
  assert.equal(html.includes("Reusable Answer"), false);
  assert.equal(html.includes("Q2 2025"), false);
  assert.equal(html.includes("timeframe"), false);
  assert.equal(html.includes("Outcome label"), false);

  // Blank role option indicates Cross-Career
  assert.ok(html.includes("Cross-Career"));

  // Strict partition order: Summary -> Metrics -> Extra Notes / Fit Angle
  const summaryPos = html.indexOf("Summary");
  const metricsPos = html.indexOf("Metrics");
  const extraPos = html.indexOf("Extra Notes / Fit Angle");
  assert.ok(
    summaryPos >= 0 && metricsPos > summaryPos && extraPos > metricsPos,
    `Expected Summary (${summaryPos}) -> Metrics (${metricsPos}) -> Extra Notes / Fit Angle (${extraPos})`
  );

  // 1-line metric value rendered & autocomplete skills combobox mounted
  assert.ok(html.includes("42% monthly spend reduction"));
  assert.ok(html.includes('role="combobox"'));
  assert.ok(html.includes('data-testid="technical-skills-input"'));
});

test("Slice 4 (UI): CareerInterviewModal launcher shows strictly 3 Tailor CV controls (Base CV dropdown, Prompt Your AI + provider dropdown + inline paste-back, Connect API Key) with no Connect AI pill, no Burble badge, no scope tabs, and Burble revealed ONLY in live AI harness chat", () => {
  const profiles: CloudResumeProfile[] = [
    {
      id: "cv-1",
      name: "Senior Analytics CV",
      targetRole: "Senior Analytics Engineer",
      content: "# Ana\n- Built dbt models.",
      structuredContent: {
        contact: { fullName: "Ana", email: "ana@test.mx", phone: "", location: "CDMX" },
        summary: "Analytics Engineer",
        skills: ["SQL", "dbt"],
        experience: [],
        education: [],
        projects: [],
      },
      parsedSkills: ["SQL", "dbt"],
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      isActive: true,
      isMaster: true,
      hasUserEdits: false,
    },
    {
      id: "cv-2",
      name: "Staff Data Platform CV",
      targetRole: "Staff Data Engineer",
      content: "# Ana\n- Built Kafka pipelines.",
      structuredContent: {
        contact: { fullName: "Ana", email: "ana@test.mx", phone: "", location: "CDMX" },
        summary: "Data Platform Engineer",
        skills: ["Kafka", "Python"],
        experience: [],
        education: [],
        projects: [],
      },
      parsedSkills: ["Kafka", "Python"],
      createdAt: "2026-12-02T00:00:00.000Z",
      updatedAt: "2026-12-02T00:00:00.000Z",
      isActive: false,
      isMaster: false,
      hasUserEdits: false,
    },
  ];

  // 1. Launcher view (no active live session)
  const launcherHtml = renderToStaticMarkup(
    React.createElement(CareerInterviewModal, {
      open: true,
      onClose: () => {},
      resumeProfiles: profiles,
      activeResume: profiles[0],
      careerMemories: [],
    })
  );

  // Removed clutter
  assert.equal(launcherHtml.includes("Career Interview · Burble"), false);
  assert.equal(launcherHtml.includes("Burble"), false, "Burble must NOT appear in the launcher");
  assert.equal(launcherHtml.includes("Connect AI"), false, "Top Connect AI pill must be removed");
  assert.equal(launcherHtml.includes("Guided Question Cards"), false);
  assert.equal(launcherHtml.includes("Role from Active Resume"), false);
  assert.equal(launcherHtml.includes("New Project"), false);
  assert.equal(launcherHtml.includes("Common Application Prompt"), false);
  assert.equal(launcherHtml.includes("Use Web AI Prompt ($0)"), false);

  // Strictly the 3 Tailor CV controls:
  // (1) Base CV selector dropdown across saved Resume Profiles
  assert.ok(launcherHtml.includes("interview-base-cv"));
  assert.ok(launcherHtml.includes("Senior Analytics CV"));
  assert.ok(launcherHtml.includes("Staff Data Platform CV"));
  // (2) Prompt Your AI + provider dropdown + inline JSON paste-back
  assert.ok(launcherHtml.includes("Prompt Your AI"));
  assert.ok(launcherHtml.includes("interview-web-ai-provider"));
  assert.ok(launcherHtml.includes("Google Gemini"));
  assert.ok(launcherHtml.includes("ChatGPT"));
  assert.ok(launcherHtml.includes("Claude"));
  assert.ok(launcherHtml.includes("Paste Web AI JSON"));
  // (3) Connect API Key
  assert.ok(launcherHtml.includes("Connect API Key"));

  // 2. Live AI harness chat session -> Burble IS revealed here!
  const activeSession: CareerInterviewSessionRecord = {
    id: "sess-live-1",
    jobPostingId: null,
    targetRoleOrProject: "Senior Analytics CV",
    status: "active",
    mode: "standalone",
    currentPhase: "scope",
    sessionContext: {
      mode: "standalone",
      focusKind: "experience_story",
      baseProfileId: "cv-1",
      currentPhase: "scope",
    },
    messages: [
      {
        id: "asst-1",
        role: "assistant",
        phase: "scope",
        content: "Which project from Senior Analytics CV had the biggest impact?",
        recommendedAnswer: "Our BigQuery dbt migration cut spend by 42%.",
        options: ["BigQuery dbt migration", "Streaming fraud alerts"],
        createdAt: "2026-12-10T00:00:00.000Z",
      },
    ],
    draftMemoryIds: [],
    tokenUsage: {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      turns: 0,
    },
    createdAt: "2026-12-10T00:00:00.000Z",
    updatedAt: "2026-12-10T00:00:00.000Z",
  };

  const liveChatHtml = renderToStaticMarkup(
    React.createElement(CareerInterviewModal, {
      open: true,
      onClose: () => {},
      resumeProfiles: profiles,
      initialSession: activeSession,
      initialDraftMemories: [],
    })
  );

  assert.ok(
    liveChatHtml.includes("Burble"),
    "Burble must appear inside the live AI harness Career Interview chat"
  );
  assert.ok(liveChatHtml.includes("Career Interview · Burble"));
  assert.ok(liveChatHtml.includes("Which project from Senior Analytics CV had the biggest impact?"));
  assert.ok(liveChatHtml.includes("Draft Career Memory"));
});

test("Slice 4 (Extension): popup.js auto-uploads memory-only Career Interview JSON directly into Career Memory via IMPORT_WEB_AI_CAPTURE", () => {
  const popupSource = readFileSync(path.resolve("extension/popup.js"), "utf8");
  assert.ok(
    popupSource.includes("IMPORT_WEB_AI_CAPTURE"),
    "extension/popup.js must dispatch IMPORT_WEB_AI_CAPTURE when Web AI returns newCareerMemories without tailoredResume"
  );
  assert.ok(
    popupSource.includes("newCareerMemories"),
    "extension/popup.js must inspect extracted.parsed.newCareerMemories for Career Interview uploads"
  );
});
