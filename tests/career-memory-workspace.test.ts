import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import { handleMiddleware } from "../src/lib/middleware-handler";
import { NAV_ITEMS } from "../src/components/layout/SideRail";
import MemoryLoading from "../src/app/(dashboard)/memory/loading";
import {
  extractRoleOptionsFromResume,
  type CareerMemoryRecord,
} from "../src/lib/career-memory-types";
import { CareerMemoryWorkspace } from "../src/components/memory/CareerMemoryWorkspace";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;

test("Slice 5: middleware protects /memory and /memory/* routes for unauthenticated visitors and allows signed-in users", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, { email: "alice@flowfru.test", createPublicUser: true });

  const anonRes = await handleMiddleware(
    new NextRequest("http://localhost:3000/memory?status=draft"),
    store.asAnon()
  );
  assert.equal(anonRes.status, 307);
  const location = anonRes.headers.get("location") ?? "";
  assert.match(location, /\/login\?next=%2Fmemory%3Fstatus%3Ddraft/);

  const authRes = await handleMiddleware(
    new NextRequest("http://localhost:3000/memory"),
    store.asUser(alice.id)
  );
  assert.equal(authRes.status, 200);
});

test("Slice 5: SideRail includes Career Memory (/memory) in primary dashboard navigation", () => {
  const memoryItem = NAV_ITEMS.find((item) => item.href === "/memory");
  assert.ok(memoryItem, "SideRail NAV_ITEMS must include /memory");
  assert.equal(memoryItem.label, "Career Memory");
  assert.equal(memoryItem.requiresAuth, true);
});

test("Slice 5: /memory route loading skeleton renders accessible pulse shimmer layout", () => {
  const html = renderToStaticMarkup(React.createElement(MemoryLoading));
  assert.ok(html.includes('role="status"'));
  assert.ok(html.includes('aria-busy="true"'));
  assert.ok(html.includes("animate-pulse"));
});

test("Slice 5: extractRoleOptionsFromResume extracts unique company/role options from Active Resume", () => {
  const options = extractRoleOptionsFromResume({
    content: "",
    structuredContent: {
      contact: { fullName: "Ana", email: "ana@example.com", phone: "", location: "CDMX" },
      summary: "Analytics leader",
      skills: ["SQL", "dbt"],
      experience: [
        {
          id: "exp-1",
          title: "Senior Analytics Engineer",
          company: "Kavak",
          location: "CDMX",
          startDate: "Jan 2023",
          endDate: "Present",
          current: true,
          bullets: ["Built dbt warehouse"],
        },
        {
          id: "exp-2",
          title: "Data Analyst",
          company: "Clip",
          location: "CDMX",
          startDate: "Mar 2020",
          endDate: "Dec 2022",
          current: false,
          bullets: ["Built dashboards"],
        },
        {
          id: "exp-3",
          title: "Senior Analytics Engineer",
          company: "Kavak",
          location: "CDMX",
          startDate: "Jan 2023",
          endDate: "Present",
          current: true,
          bullets: [],
        },
      ],
      education: [],
      projects: [],
    },
  });

  assert.equal(options.length, 2);
  assert.deepEqual(options[0], {
    company: "Kavak",
    role: "Senior Analytics Engineer",
    label: "Senior Analytics Engineer — Kavak",
  });
  assert.deepEqual(options[1], {
    company: "Clip",
    role: "Data Analyst",
    label: "Data Analyst — Clip",
  });
});

test("Slice 5: CareerMemoryWorkspace renders Role-grouped expandable Experience Stories, Cross-Career group, 1-line metrics, and batch verification CTA without Reusable Answers or Guided Question Cards", () => {
  const memories: CareerMemoryRecord[] = [
    {
      id: "m-1",
      kind: "experience_story",
      title: "BigQuery cost optimization",
      linkedCompany: "Kavak",
      linkedRole: "Senior Analytics Engineer",
      summary: "Monthly analytics spend grew 3x.",
      metrics: ["58% compute cost reduction (Q4 2025)"],
      extraNotes: "Introduced partitioned incremental dbt models.",
      context: "Monthly analytics spend grew 3x.",
      actionsAndDecisions: "Introduced partitioned incremental dbt models.",
      questionPrompt: null,
      answer: null,
      verifiedMetrics: ["58% compute cost reduction (Q4 2025)"],
      skills: ["BigQuery", "dbt"],
      provenance: "career_interview",
      status: "draft",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    },
    {
      id: "m-2",
      kind: "experience_story",
      title: "Automated dbt cost guardrail",
      linkedCompany: null,
      linkedRole: null,
      summary: "An automated dbt cost guardrail that saved 58% on warehouse spend.",
      metrics: [],
      extraNotes: null,
      context: "An automated dbt cost guardrail that saved 58% on warehouse spend.",
      actionsAndDecisions: null,
      questionPrompt: null,
      answer: null,
      verifiedMetrics: [],
      skills: ["dbt", "SQL"],
      provenance: "manual",
      status: "verified",
      createdAt: "2026-11-02T00:00:00.000Z",
      updatedAt: "2026-11-02T00:00:00.000Z",
    },
  ];

  const html = renderToStaticMarkup(
    React.createElement(CareerMemoryWorkspace, {
      initialMemories: memories,
      activeResumeName: "Senior Analytics CV",
      roleOptions: [
        {
          company: "Kavak",
          role: "Senior Analytics Engineer",
          label: "Senior Analytics Engineer — Kavak",
        },
      ],
    })
  );

  assert.ok(html.includes("Career Memory"));
  assert.ok(html.includes("Experience Stories"));
  assert.equal(html.includes("Reusable Answers"), false);
  assert.equal(html.includes("Guided Question Cards"), false);
  assert.ok(html.includes("Senior Analytics Engineer — Kavak"));
  assert.ok(html.includes("Cross-Career"));
  assert.ok(html.includes("Drafts Needing Review"));
  assert.ok(html.includes("Verified"));
  assert.ok(html.includes("BigQuery cost optimization"));
  assert.ok(html.includes("58% compute cost reduction (Q4 2025)"));
  assert.ok(html.includes("Automated dbt cost guardrail"));
  assert.ok(html.includes("Verify All Drafts"));
  assert.ok(html.includes("Add Memory"));
});
