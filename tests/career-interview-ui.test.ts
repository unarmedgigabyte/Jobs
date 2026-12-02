import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CareerInterviewModal } from "../src/components/memory/CareerInterviewModal";
import { CareerMemoryWorkspace } from "../src/components/memory/CareerMemoryWorkspace";
import type { CareerMemoryRecord } from "../src/lib/career-memory-types";
import type { CareerInterviewSessionRecord } from "../src/lib/career-interview-types";
import { readFileSync } from "node:fs";
import path from "node:path";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;

const SAMPLE_SESSION: CareerInterviewSessionRecord = {
  id: "sess-1",
  jobPostingId: "job-nubank",
  targetRoleOrProject: "Staff Data Engineer — Nubank",
  status: "paused",
  mode: "job_contextual",
  currentPhase: "technical_decisions",
  sessionContext: {
    mode: "job_contextual",
    focusKind: "experience_story",
    linkedCompany: "Kueski",
    linkedRole: "Senior Data Engineer",
    jobTitle: "Staff Data Engineer",
    jobCompany: "Nubank",
    missingKeywords: ["dbt", "Spark"],
    unquantifiedBullets: ["Owned ETL pipelines for risk reporting"],
    currentPhase: "technical_decisions",
  },
  messages: [
    {
      id: "asst_1",
      role: "assistant",
      phase: "scope",
      content:
        "Let's uncover concrete evidence for Staff Data Engineer at Nubank around dbt, Spark. Which project best shows your ownership of dbt?",
      createdAt: "2026-12-01T10:00:00.000Z",
    },
    {
      id: "usr_1",
      role: "user",
      phase: "scope",
      content: "I rebuilt our 4TB credit-risk BigQuery models in dbt.",
      createdAt: "2026-12-01T10:01:00.000Z",
    },
    {
      id: "asst_2",
      role: "assistant",
      phase: "technical_decisions",
      content:
        "What key architectural trade-off did you evaluate before choosing dbt incremental partitioning?",
      emittedMemoryIds: ["mem-draft-1"],
      createdAt: "2026-12-01T10:01:15.000Z",
    },
  ],
  draftMemoryIds: ["mem-draft-1", "mem-draft-2"],
  tokenUsage: {
    promptTokens: 520,
    completionTokens: 160,
    totalTokens: 680,
    turns: 1,
    lastProvider: "anthropic",
    lastModel: "claude-sonnet-4-5-20250929",
  },
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:01:15.000Z",
};

const SAMPLE_DRAFTS: CareerMemoryRecord[] = [
  {
    id: "mem-draft-1",
    kind: "experience_story",
    title: "Credit Risk BigQuery dbt Redesign",
    linkedCompany: "Kueski",
    linkedRole: "Senior Data Engineer",
    context: "Rebuilt 4TB daily credit-risk tables.",
    actionsAndDecisions: "Chose incremental date partitioning over full refresh.",
    questionPrompt: null,
    answer: null,
    verifiedMetrics: [
      { value: "42%", label: "BigQuery cost reduction", timeframe: "Q3 2025" },
    ],
    skills: ["dbt", "BigQuery", "SQL"],
    provenance: "career_interview",
    status: "draft",
    createdAt: "2026-12-01T10:01:15.000Z",
    updatedAt: "2026-12-01T10:01:15.000Z",
  },
  {
    id: "mem-draft-2",
    kind: "reusable_answer",
    title: null,
    linkedCompany: null,
    linkedRole: null,
    context: null,
    actionsAndDecisions: null,
    questionPrompt: "What is the best thing you built and why?",
    answer: "Our automated dbt partitioning guardrail cut analytics spend by 42%.",
    verifiedMetrics: [],
    skills: ["dbt"],
    provenance: "career_interview",
    status: "draft",
    createdAt: "2026-12-01T10:01:15.000Z",
    updatedAt: "2026-12-01T10:01:15.000Z",
  },
];

test("Slice 4: CareerInterviewModal split-layout renders phase stepper, chat transcript, Live Draft Review panel, per-card Verify, and Verify All", () => {
  const html = renderToStaticMarkup(
    React.createElement(CareerInterviewModal, {
      open: true,
      onClose: () => {},
      initialSession: SAMPLE_SESSION,
      initialDraftMemories: SAMPLE_DRAFTS,
    })
  );

  // Split layout header + phases
  assert.ok(html.includes("Career Interview"));
  assert.ok(html.includes("Scope"));
  assert.ok(html.includes("Technical Decisions"));
  assert.ok(html.includes("Measurable Outcomes"));
  assert.ok(html.includes("Pause"));

  // Transcript content
  assert.ok(html.includes("What key architectural trade-off did you evaluate"));
  assert.ok(html.includes("680 tokens"));

  // Live Draft Career Memory side panel
  assert.ok(html.includes("Draft Career Memory"));
  assert.ok(html.includes("Credit Risk BigQuery dbt Redesign"));
  assert.ok(html.includes("42%"));
  assert.ok(html.includes("BigQuery cost reduction"));
  assert.ok(html.includes("What is the best thing you built and why?"));
  assert.ok(html.includes("Verify All"));
  assert.ok(html.includes(">Verify<"));
  assert.ok(html.includes(">Edit<"));
});

test("Slice 4: CareerInterviewModal standalone launcher renders Active Resume roles, New Project, and Common Application Prompt scopes", () => {
  const html = renderToStaticMarkup(
    React.createElement(CareerInterviewModal, {
      open: true,
      onClose: () => {},
      roleOptions: [
        {
          company: "Kueski",
          role: "Senior Data Engineer",
          label: "Senior Data Engineer — Kueski",
        },
      ],
      existingSessions: [SAMPLE_SESSION],
    })
  );

  assert.ok(html.includes("Role from Active Resume"));
  assert.ok(html.includes("Senior Data Engineer — Kueski"));
  assert.ok(html.includes("New Project"));
  assert.ok(html.includes("Common Application Prompt"));
  assert.ok(html.includes("Resume Interview"));
});

test("Slice 4: CareerMemoryWorkspace renders Start Career Interview CTA and Resume Interview list for paused sessions", () => {
  const html = renderToStaticMarkup(
    React.createElement(CareerMemoryWorkspace, {
      initialMemories: SAMPLE_DRAFTS,
      initialInterviewSessions: [SAMPLE_SESSION],
      roleOptions: [
        {
          company: "Kueski",
          role: "Senior Data Engineer",
          label: "Senior Data Engineer — Kueski",
        },
      ],
    })
  );

  assert.ok(html.includes("Start Career Interview"));
  assert.ok(html.includes("Resume Interview"));
  assert.ok(html.includes("Staff Data Engineer — Nubank"));
  assert.ok(html.includes("Paused"));
});

test("Slice 4: TailoringSessionDrawer exposes the Deepen with Career Interview entry point wired to CareerInterviewModal with live onMemoriesChanged refresh and no unused onLaunchCareerInterview prop", async () => {
  const drawerSource = readFileSync(
    path.resolve("src/components/cv/TailoringSessionDrawer.tsx"),
    "utf8"
  );
  assert.ok(
    drawerSource.includes("Deepen with Career Interview"),
    "TailoringSessionDrawer must expose Deepen with Career Interview button"
  );
  assert.ok(
    drawerSource.includes("CareerInterviewModal"),
    "TailoringSessionDrawer must mount CareerInterviewModal"
  );
  assert.match(
    drawerSource,
    /<CareerInterviewModal[\s\S]*?onMemoriesChanged=\{/,
    "TailoringSessionDrawer must wire onMemoriesChanged on CareerInterviewModal for live Career Memory refresh"
  );
  assert.equal(
    drawerSource.includes("onLaunchCareerInterview"),
    false,
    "TailoringSessionDrawer must not retain unused onLaunchCareerInterview prop"
  );

  // Verify live Career Memory merge updates verified count and Keyword Checklist Memory coverage immediately
  const memoryTypes = await import("../src/lib/career-memory-types");
  const { findCareerMemoryCoveredKeywords } = await import(
    "../src/lib/tailoring-potential"
  );
  assert.equal(typeof memoryTypes.mergeCareerMemories, "function");

  const beforeCovered = findCareerMemoryCoveredKeywords(
    ["dbt", "Spark"],
    SAMPLE_DRAFTS // draft-only memories must NOT count yet
  );
  assert.deepEqual(beforeCovered.coveredSkills, []);

  const verifiedFromInterview: CareerMemoryRecord = {
    ...SAMPLE_DRAFTS[0],
    status: "verified",
    updatedAt: "2026-12-01T10:05:00.000Z",
  };
  const refreshed = memoryTypes.mergeCareerMemories(SAMPLE_DRAFTS, [
    verifiedFromInterview,
  ]);
  assert.equal(
    refreshed.filter((m) => m.status === "verified").length,
    1,
    "Verified Career Memory count must update immediately after Career Interview verification"
  );
  const afterCovered = findCareerMemoryCoveredKeywords(["dbt", "Spark"], refreshed);
  assert.deepEqual(afterCovered.coveredSkills, ["dbt"]);
});
