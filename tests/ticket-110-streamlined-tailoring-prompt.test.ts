import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
// @ts-expect-error @types/react-dom is not installed in devDependencies
import { createRoot } from "react-dom/client";
import { NextRequest } from "next/server";
import { TailoringSessionDrawer } from "../src/components/cv/TailoringSessionDrawer";
import { resetByokStatusCacheForTests } from "../src/lib/llm/byok-client";
import { createEmptyByokStatus } from "../src/lib/llm/types";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;
import {
  buildWebAiSingleChatPrompt,
  canLaunchPromptYourAi,
  getWebAiProviderById,
  parseAndValidateWebAiImport,
  readSavedWebAiProvider,
  saveWebAiProvider,
  WEB_AI_PROVIDER_LINKS,
} from "../src/lib/web-ai-prompt";
import {
  EXTENSION_WEB_AI_LAUNCH_ACK_TYPE,
  EXTENSION_WEB_AI_LAUNCH_EVENT_NAME,
  EXTENSION_WEB_AI_LAUNCH_MESSAGE_TYPE,
  launchWebAiPrompt,
} from "../src/lib/extension-connect-handoff";
import { handleCreateResumeProfile } from "../src/lib/resume-profiles-handler";
import { handleImportWebAiOutput } from "../src/lib/web-ai-import-handler";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import type { CareerMemoryRecord } from "../src/lib/career-memory-types";
import type { JobPosting, StructuredResumeContent } from "../src/lib/types";

function makeStructuredWithPiiAndReadOnly(): StructuredResumeContent {
  return {
    contact: {
      fullName: "Sofía Hernández",
      email: "sofia.hernandez@private.mx",
      phone: "+52 55 9876 5432",
      location: "Polanco, CDMX 11560",
      linkedin: "linkedin.com/in/sofia-hernandez-private",
      website: "https://sofiahernandez.dev",
    },
    summary:
      "Data Analyst with 4 years of experience delivering SQL and Power BI reporting for fintech teams.",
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
        url: "github.com/cdmx/transit-analytics",
        bullets: ["Analyzed 2M public transit trips using Python and SQL."],
      },
    ],
    certifications: [
      {
        id: "cert-1",
        name: "dbt Analytics Engineering Certification",
        issuer: "dbt Labs",
        issueDate: "2025",
      },
    ],
    languages: [
      { language: "Spanish", general: "Native" },
      { language: "English", general: "C1" },
    ],
  };
}

function makeTargetJob(): JobPosting {
  return {
    id: "job-kavak-110",
    title: "Senior Analytics Engineer",
    company: "Kavak",
    location: "Mexico City, Mexico",
    remote: false,
    workplaceType: "hybrid",
    employmentType: "Full-time",
    countryCode: "MX",
    sector: "data",
    source: "greenhouse",
    postedAt: "2026-12-10T10:00:00.000Z",
    url: "https://boards.greenhouse.io/kavak/jobs/98765",
    matchScore: 68,
    keySkillsMatched: ["SQL", "Python", "Power BI"],
    keySkillsMissing: ["dbt", "Snowflake", "Airflow"],
    requiredSkills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Airflow"],
    description:
      "Own modular dbt transformations on Snowflake, orchestrate Airflow DAGs, and partner with finance leaders on KPI observability.",
  };
}

function makeVerifiedMemories(): CareerMemoryRecord[] {
  return [
    {
      id: "mem-1",
      kind: "experience_story",
      title: "Snowflake & dbt Incremental Warehouse Redesign",
      linkedCompany: "Konfío",
      linkedRole: "Data Analyst",
      context: "Nightly warehouse runs breached finance SLA.",
      actionsAndDecisions: "Built incremental dbt models on Snowflake with automated row-count checks.",
      questionPrompt: null,
      answer: null,
      verifiedMetrics: [{ value: "42%", label: "warehouse cost drop", timeframe: "Q3 2025" }],
      skills: ["dbt", "Snowflake", "SQL"],
      provenance: "manual",
      status: "verified",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
    {
      id: "mem-draft",
      kind: "experience_story",
      title: "UNVERIFIED DRAFT MEMORY",
      linkedCompany: "Konfío",
      linkedRole: "Data Analyst",
      context: "Unverified draft context",
      actionsAndDecisions: "Unverified actions",
      questionPrompt: null,
      answer: null,
      verifiedMetrics: [{ value: "99%", label: "fake metric" }],
      skills: ["dbt", "Snowflake", "Airflow"],
      provenance: "career_interview",
      status: "draft",
      createdAt: "2026-12-02T00:00:00.000Z",
      updatedAt: "2026-12-02T00:00:00.000Z",
    },
  ];
}

test("Ticket #110 Slice 1: Web AI prompts are neutral (zero FlowFRU/Burble), omit personal contact PII, keep education/certifications/languages read-only, and split Quick one-shot vs Deep unlimited recruiter grill", () => {
  const resume = makeStructuredWithPiiAndReadOnly();
  const job = makeTargetJob();
  const memories = makeVerifiedMemories();

  const assertNeutralAndPiiFree = (prompt: string, label: string) => {
    assert.doesNotMatch(prompt, /flowfru/i, `${label} must not mention FlowFRU`);
    assert.doesNotMatch(prompt, /burble/i, `${label} must not mention Burble`);
    assert.equal(prompt.includes("Sofía Hernández"), false, `${label} must omit fullName`);
    assert.equal(prompt.includes("sofia.hernandez@private.mx"), false, `${label} must omit email`);
    assert.equal(prompt.includes("+52 55 9876 5432"), false, `${label} must omit phone`);
    assert.equal(prompt.includes("Polanco, CDMX 11560"), false, `${label} must omit personal contact location`);
    assert.equal(prompt.includes('"contact"'), false, `${label} must omit contact JSON block`);
    assert.equal(
      prompt.includes("linkedin.com/in/sofia-hernandez-private"),
      false,
      `${label} must omit linkedin profile URL`
    );
    assert.equal(
      prompt.includes("https://sofiahernandez.dev"),
      false,
      `${label} must omit personal website URL`
    );
    // Read-only qualifications context retained and marked read-only
    assert.ok(prompt.includes("ITAM"), `${label} must include education context`);
    assert.ok(
      prompt.includes("dbt Analytics Engineering Certification"),
      `${label} must include certifications context`
    );
    assert.ok(prompt.includes("Spanish"), `${label} must include languages context`);
    assert.match(prompt, /read-only/i, `${label} must mark qualifications read-only`);
    // Neutral closing JSON section with tailoredResume + newCareerMemories
    assert.ok(prompt.includes('"tailoredResume"'), `${label} must include tailoredResume schema`);
    assert.ok(prompt.includes('"newCareerMemories"'), `${label} must include newCareerMemories schema`);
  };

  // 1. Quick Rewrite WITH verified Career Memories -> single-shot, no interview questions, includes memory card
  const quickWithMem = buildWebAiSingleChatPrompt({
    mode: "tailor",
    depth: "quick",
    activeResume: { name: "Sofía Hernández Base CV", structuredContent: resume },
    job,
    selectedKeywords: ["dbt", "Snowflake"],
    presentKeywords: ["SQL", "Python", "Power BI"],
    missingKeywords: ["dbt", "Snowflake", "Airflow"],
    careerMemories: memories,
  });
  assertNeutralAndPiiFree(quickWithMem.prompt, "Quick (with memories)");
  assert.match(
    quickWithMem.prompt,
    /single reply|one reply|single-shot|directly/i,
    "Quick Rewrite must instruct a direct single-reply rewrite"
  );
  assert.match(
    quickWithMem.prompt,
    /do not ask|without asking|no interview questions|no follow-up questions/i,
    "Quick Rewrite must explicitly forbid asking interview questions"
  );
  assert.doesNotMatch(
    quickWithMem.prompt,
    /Start now by asking ONLY Question 1/i,
    "Quick Rewrite must not ask Question 1"
  );
  assert.ok(
    quickWithMem.prompt.includes("Snowflake & dbt Incremental Warehouse Redesign"),
    "Quick Rewrite must include top-K verified memory card when present"
  );
  assert.equal(
    quickWithMem.prompt.includes("UNVERIFIED DRAFT MEMORY"),
    false,
    "Quick Rewrite must exclude draft memories"
  );

  // 2. Quick Rewrite WITHOUT verified Career Memories -> cleanly omits context-cards block
  const quickWithoutMem = buildWebAiSingleChatPrompt({
    mode: "tailor",
    depth: "quick",
    activeResume: { name: "Base CV", structuredContent: resume },
    job,
    selectedKeywords: ["dbt"],
    careerMemories: [],
  });
  assertNeutralAndPiiFree(quickWithoutMem.prompt, "Quick (no memories)");
  assert.doesNotMatch(
    quickWithoutMem.prompt,
    /NONE — No verified|VERIFIED CAREER MEMORY|CAREER MEMORY CONTEXT/i,
    "Quick Rewrite with zero verified memories must cleanly omit the context-cards block"
  );

  // 3. Deep Tailor WITH verified Career Memories -> senior recruiter grill, 1 question at a time, MC options + custom fill-in, no max cap
  const deepWithMem = buildWebAiSingleChatPrompt({
    mode: "tailor",
    depth: "deep",
    activeResume: { name: "Base CV", structuredContent: resume },
    job,
    selectedKeywords: ["dbt", "Snowflake"],
    presentKeywords: ["SQL", "Python", "Power BI"],
    missingKeywords: ["dbt", "Snowflake", "Airflow"],
    careerMemories: memories,
  });
  assertNeutralAndPiiFree(deepWithMem.prompt, "Deep (with memories)");
  assert.match(deepWithMem.prompt, /senior recruiter/i, "Deep Tailor must use senior recruiter persona");
  assert.match(
    deepWithMem.prompt,
    /one (?:focused )?question at a time/i,
    "Deep Tailor must instruct one question at a time"
  );
  assert.match(
    deepWithMem.prompt,
    /multiple[- ]choice/i,
    "Deep Tailor must instruct recommended multiple-choice answers"
  );
  assert.match(
    deepWithMem.prompt,
    /custom|own words|fill[- ]in/i,
    "Deep Tailor must include custom fill-in option"
  );
  assert.match(
    deepWithMem.prompt,
    /no (?:fixed |arbitrary )?(?:maximum|max) question|until (?:you have )?full context/i,
    "Deep Tailor must specify no fixed max question cap until full context or candidate says ready"
  );
  assert.doesNotMatch(
    deepWithMem.prompt,
    /ONLY 2 to 4/i,
    "Deep Tailor must NOT cap questions at 2 to 4"
  );
  assert.ok(deepWithMem.prompt.includes("Snowflake & dbt Incremental Warehouse Redesign"));

  // 4. Deep Tailor WITHOUT verified Career Memories -> cleanly omits context-cards block
  const deepWithoutMem = buildWebAiSingleChatPrompt({
    mode: "tailor",
    depth: "deep",
    activeResume: { name: "Base CV", structuredContent: resume },
    job,
    selectedKeywords: ["dbt"],
    careerMemories: [],
  });
  assertNeutralAndPiiFree(deepWithoutMem.prompt, "Deep (no memories)");
  assert.doesNotMatch(
    deepWithoutMem.prompt,
    /NONE — No verified|VERIFIED CAREER MEMORY|CAREER MEMORY CONTEXT/i,
    "Deep Tailor with zero verified memories must cleanly omit the context-cards block"
  );

  // 5. Interview mode is also neutral and PII-free
  const interviewPrompt = buildWebAiSingleChatPrompt({
    mode: "interview",
    depth: "deep",
    activeResume: { name: "Sofía Hernández Base CV", structuredContent: resume },
    focusTopic: "Konfío ETL pipelines",
    careerMemories: memories,
  });
  assertNeutralAndPiiFree(interviewPrompt.prompt, "Interview mode");
});

test("Ticket #110 Slice 1b: Prompt Your AI gating and Web AI provider persistence helpers", () => {
  // Unselected depth is always disabled
  assert.equal(
    canLaunchPromptYourAi({
      depth: null,
      missingKeywordsCount: 0,
      selectedKeywordsCount: 0,
      noneOfTheseApply: true,
    }),
    false
  );
  // Missing keywords exist, none selected and noneOfTheseApply unchecked -> disabled
  assert.equal(
    canLaunchPromptYourAi({
      depth: "quick",
      missingKeywordsCount: 3,
      selectedKeywordsCount: 0,
      noneOfTheseApply: false,
    }),
    false
  );
  // Depth + at least one missing keyword checked -> enabled
  assert.equal(
    canLaunchPromptYourAi({
      depth: "quick",
      missingKeywordsCount: 3,
      selectedKeywordsCount: 1,
      noneOfTheseApply: false,
    }),
    true
  );
  // Depth + "None of these apply" checked -> enabled
  assert.equal(
    canLaunchPromptYourAi({
      depth: "deep",
      missingKeywordsCount: 3,
      selectedKeywordsCount: 0,
      noneOfTheseApply: true,
    }),
    true
  );
  // Depth + zero missing keywords -> enabled
  assert.equal(
    canLaunchPromptYourAi({
      depth: "quick",
      missingKeywordsCount: 0,
      selectedKeywordsCount: 0,
      noneOfTheseApply: false,
    }),
    true
  );

  // Provider catalog & storage persistence
  assert.deepEqual(
    WEB_AI_PROVIDER_LINKS.map((p) => ({ id: p.id, name: p.name })),
    [
      { id: "gemini", name: "Google Gemini" },
      { id: "chatgpt", name: "ChatGPT" },
      { id: "claude", name: "Claude" },
    ]
  );
  assert.equal(getWebAiProviderById("claude").name, "Claude");

  const memStore = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => memStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memStore.set(k, v);
    },
  };
  assert.equal(readSavedWebAiProvider(fakeStorage), "gemini");
  saveWebAiProvider(fakeStorage, "claude");
  assert.equal(readSavedWebAiProvider(fakeStorage), "claude");
  memStore.set("flowfru_web_ai_provider", "invalid-provider");
  assert.equal(readSavedWebAiProvider(fakeStorage), "gemini");
});

test("Ticket #110 Slice 2: Importing PII-free Web AI JSON re-attaches locked contact, education, certifications, and languages locally with zero spurious violations", async () => {
  const baseStructured = makeStructuredWithPiiAndReadOnly();
  const job = makeTargetJob();

  // Case A: Web AI omits contact, education, certifications, languages completely
  const piiFreeReply = `Here is your tailored CV:

\`\`\`json
{
  "assistantReply": "Tailored summary, skills, and Konfío bullet for Kavak.",
  "newCareerMemories": [
    {
      "kind": "experience_story",
      "title": "Konfío dbt Reconciliation Pipeline",
      "linkedCompany": "Konfío",
      "linkedRole": "Data Analyst",
      "context": "Payment reconciliation jobs missed morning SLA.",
      "actionsAndDecisions": "Rebuilt transformations in dbt on Snowflake with automated tests.",
      "verifiedMetrics": [{ "value": "38%", "label": "faster reconciliation" }],
      "skills": ["dbt", "Snowflake", "SQL"]
    }
  ],
  "tailoredResume": {
    "contact": {},
    "summary": "Analytics Engineer with 4 years building SQL, Python, dbt, and Snowflake models for fintech teams.",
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
          "Built weekly credit risk dashboards in SQL and Power BI for leadership.",
          "Rebuilt Python payment batch reconciliation into dbt and Snowflake models, achieving 38% faster reconciliation."
        ]
      }
    ],
    "projects": [
      {
        "id": "proj-1",
        "name": "CDMX Transit Analytics",
        "bullets": [
          "Analyzed 2M public transit trips using Python and SQL to uncover peak-hour bottlenecks."
        ]
      }
    ]
  }
}
\`\`\``;

  const parsed = parseAndValidateWebAiImport(piiFreeReply, {
    baseStructured,
    selectedKeywords: ["dbt", "Snowflake"],
    job,
    onePageTarget: true,
  });

  assert.equal(
    parsed.lockedFieldViolations.length,
    0,
    `Empty/omitted contact in PII-free Web AI reply must not produce spurious lockedFieldViolations: ${parsed.lockedFieldViolations.join(", ")}`
  );
  assert.ok(parsed.tailoredResume);
  assert.deepEqual(parsed.tailoredResume.contact, baseStructured.contact);
  assert.deepEqual(parsed.tailoredResume.education, baseStructured.education);
  assert.deepEqual(parsed.tailoredResume.certifications, baseStructured.certifications);
  assert.deepEqual(parsed.tailoredResume.languages, baseStructured.languages);
  assert.ok(parsed.tailoredMarkdown?.includes("Sofía Hernández"));
  assert.ok(parsed.tailoredMarkdown?.includes("ITAM"));
  assert.ok(parsed.tailoredMarkdown?.includes("dbt Analytics Engineering Certification"));
  assert.ok(parsed.tailoredMarkdown?.includes("Spanish"));

  // Case B: Full HTTP handler via POST /api/web-ai/import resolving baseProfileId from DB
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "sofia.reattach@flowfru.mx",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);

  const seedRes = await handleCreateResumeProfile(
    new NextRequest("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Base Analyst CV",
        targetRole: "Data Analyst",
        structuredContent: baseStructured,
        isActive: true,
      }),
    }),
    { supabase }
  );
  assert.equal(seedRes.status, 201);
  const seeded = await seedRes.json();

  const importRes = await handleImportWebAiOutput(
    new NextRequest("http://localhost:3000/api/web-ai/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rawOutput: piiFreeReply,
        baseProfileId: seeded.profile.id,
        selectedKeywords: ["dbt", "Snowflake"],
        job,
        onePageTarget: true,
        saveMemories: true,
        memoryStatus: "verified",
        applyResume: {
          mode: "create",
          name: "Senior Analytics Engineer — Kavak",
          targetRole: job.title,
          setActive: true,
          syncToProfile: true,
        },
      }),
    }),
    { supabase }
  );
  assert.equal(importRes.status, 201);
  const imported = await importRes.json();
  assert.equal(imported.lockedFieldViolations.length, 0);
  assert.equal(imported.savedMemories.length, 1);
  assert.equal(imported.savedMemories[0].status, "verified");
  assert.deepEqual(imported.savedProfile.structuredContent.contact, baseStructured.contact);
  assert.deepEqual(imported.savedProfile.structuredContent.education, baseStructured.education);
  assert.deepEqual(
    imported.savedProfile.structuredContent.certifications,
    baseStructured.certifications
  );
  assert.deepEqual(imported.savedProfile.structuredContent.languages, baseStructured.languages);
  assert.equal(imported.activeProfileId, imported.savedProfile.id);
});

test("Ticket #110 Slice 3: launchWebAiPrompt copies prompt, dispatches same-origin extension launch hook, and falls back to new tab + inline paste box when extension does not respond", async () => {
  const createMockWindow = (simulateExtensionAck: boolean) => {
    const messageListeners = new Set<(event: { origin: string; data: unknown }) => void>();
    const postedMessages: Array<{ message: unknown; targetOrigin: string }> = [];
    const dispatchedEvents: Event[] = [];
    const openedTabs: Array<{ url: string; target?: string; features?: string }> = [];

    const win = {
      location: { origin: "https://flowfru.com" },
      addEventListener(type: string, listener: (event: { origin: string; data: unknown }) => void) {
        if (type === "message") messageListeners.add(listener);
      },
      removeEventListener(type: string, listener: (event: { origin: string; data: unknown }) => void) {
        if (type === "message") messageListeners.delete(listener);
      },
      postMessage(message: unknown, targetOrigin: string) {
        postedMessages.push({ message, targetOrigin });
        if (simulateExtensionAck && message && typeof message === "object") {
          const rec = message as Record<string, unknown>;
          if (rec.type === EXTENSION_WEB_AI_LAUNCH_MESSAGE_TYPE) {
            queueMicrotask(() => {
              for (const fn of messageListeners) {
                fn({
                  origin: "https://flowfru.com",
                  data: {
                    type: EXTENSION_WEB_AI_LAUNCH_ACK_TYPE,
                    version: 1,
                    requestId: rec.requestId,
                    handled: true,
                  },
                });
              }
            });
          }
        }
      },
      dispatchEvent(event: Event) {
        dispatchedEvents.push(event);
        return true;
      },
      open(url: string, target?: string, features?: string) {
        openedTabs.push({ url, target, features });
        return null;
      },
    };
    return { win, postedMessages, dispatchedEvents, openedTabs };
  };

  // 1. Extension connected & acks -> copies prompt, dispatches same-origin hook, does NOT open duplicate fallback tab
  const copiedTexts: string[] = [];
  const extHarness = createMockWindow(true);
  const extResult = await launchWebAiPrompt({
    targetWindow: extHarness.win,
    clipboard: {
      writeText: async (text) => {
        copiedTexts.push(text);
      },
    },
    providerId: "claude",
    prompt: "Neutral senior recruiter prompt",
    depth: "deep",
    baseProfileId: "prof-1",
    job: { id: "job-1", title: "Senior Analytics Engineer", company: "Kavak" },
    timeoutMs: 50,
  });

  assert.equal(extResult.copied, true);
  assert.equal(extResult.handledByExtension, true);
  assert.equal(extResult.openedFallbackTab, false);
  assert.equal(extResult.showInlinePasteFallback, false);
  assert.equal(copiedTexts[0], "Neutral senior recruiter prompt");
  assert.equal(extHarness.postedMessages.length, 1);
  assert.equal(extHarness.postedMessages[0].targetOrigin, "https://flowfru.com");
  assert.equal(
    (extHarness.postedMessages[0].message as Record<string, unknown>).type,
    EXTENSION_WEB_AI_LAUNCH_MESSAGE_TYPE
  );
  assert.equal(extHarness.dispatchedEvents[0]?.type, EXTENSION_WEB_AI_LAUNCH_EVENT_NAME);
  assert.equal(extHarness.openedTabs.length, 0);

  // 2. No extension responds -> copies prompt, opens chosen Web AI provider tab, reveals inline paste fallback
  const fallbackHarness = createMockWindow(false);
  const fallbackResult = await launchWebAiPrompt({
    targetWindow: fallbackHarness.win,
    clipboard: {
      writeText: async (text) => {
        copiedTexts.push(text);
      },
    },
    providerId: "chatgpt",
    prompt: "Quick rewrite prompt",
    depth: "quick",
    baseProfileId: "prof-1",
    job: { id: "job-1", title: "Senior Analytics Engineer", company: "Kavak" },
    timeoutMs: 25,
  });

  assert.equal(fallbackResult.copied, true);
  assert.equal(fallbackResult.handledByExtension, false);
  assert.equal(fallbackResult.openedFallbackTab, true);
  assert.equal(fallbackResult.showInlinePasteFallback, true);
  assert.equal(fallbackHarness.openedTabs.length, 1);
  assert.equal(fallbackHarness.openedTabs[0].url, "https://chatgpt.com/");
  assert.equal(fallbackHarness.openedTabs[0].target, "_blank");
});

test("Ticket #110 Slice 4: TailoringSessionDrawer SSR enforces streamlined header, Stage 1 ordering, unselected depth, Prompt Your AI gating + provider dropdown, and removed clutter", () => {
  const baseStructured = makeStructuredWithPiiAndReadOnly();
  const job = makeTargetJob();
  const memories = makeVerifiedMemories();
  const cloudProfile = {
    id: "prof-110",
    name: "Base Analyst CV",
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

  const html = renderToStaticMarkup(
    React.createElement(TailoringSessionDrawer, {
      isOpen: true,
      job,
      profiles: [cloudProfile],
      activeProfile: cloudProfile,
      careerMemories: memories,
      onClose: () => {},
    })
  );

  // 1. Header keeps role title + company, removes Deepen with Career Interview (#122), Connect LLM, and X close button
  assert.ok(html.includes("Senior Analytics Engineer"), "Header must display job title");
  assert.ok(html.includes("Kavak"), "Header must display company");
  assert.equal(
    html.includes("Deepen with Career Interview"),
    false,
    "Header must remove Deepen with Career Interview button (#122)"
  );
  assert.equal(
    html.includes("Connect LLM"),
    false,
    "Header must remove Connect LLM button"
  );
  assert.equal(
    html.includes("Close Tailoring Session drawer"),
    false,
    "Header must remove X close button"
  );
  assert.equal(html.includes("✕"), false, "Header must remove X icon button");

  // 2. Stage 1 retains Base Resume Profile, Match Score, 3 diagnostic tiles, Keyword Checklist, depth selector, and 2 buttons
  assert.ok(html.includes("Base Resume Profile"));
  assert.ok(html.includes("JD Keyword Coverage"));
  assert.ok(html.includes("Writing &amp; Impact Quality"));
  assert.ok(html.includes("Verified Career Memory"));
  assert.ok(html.includes("Keyword Checklist"));
  assert.ok(html.includes("None of these apply"));
  assert.ok(html.includes("Quick Rewrite"));
  assert.ok(html.includes("Deep Tailor"));
  assert.ok(html.includes("Prompt Your AI"));
  assert.ok(html.includes("Connect API Key"));

  // Ordering: Keyword Checklist precedes Quick Rewrite / Deep Tailor
  assert.ok(
    html.indexOf("Keyword Checklist") < html.indexOf("Quick Rewrite"),
    "Keyword Checklist must appear before Quick Rewrite / Deep Tailor depth selector"
  );

  // Neither Quick Rewrite nor Deep Tailor pre-selected on open
  assert.match(
    html,
    /aria-pressed="false"[^>]*>[\s\S]*?Quick Rewrite/,
    "Quick Rewrite must start unselected"
  );
  assert.match(
    html,
    /aria-pressed="false"[^>]*>[\s\S]*?Deep Tailor/,
    "Deep Tailor must start unselected"
  );

  // Prompt Your AI button starts disabled and has NO $0 label
  assert.equal(html.includes("$0"), false, "Drawer must remove $0 pricing badges");
  assert.match(
    html,
    /<button[^>]*disabled=""[^>]*>[\s\S]*?Prompt Your AI/,
    "Prompt Your AI must be disabled on initial open"
  );

  // Provider dropdown directly below Prompt Your AI with Google Gemini, ChatGPT, Claude
  assert.ok(html.includes("Google Gemini"));
  assert.ok(html.includes("ChatGPT"));
  assert.ok(html.includes("Claude"));
  assert.ok(
    html.indexOf("Prompt Your AI") < html.indexOf("Google Gemini"),
    "Provider dropdown must appear directly below Prompt Your AI"
  );

  // 3. Removed controls: Optional Focus Note, Sections AI May Rewrite, Make 1 Page toggle, bottom Connect AI card, Generate Resume (when unconfigured)
  assert.equal(html.includes("Optional Focus Note"), false, "Optional Focus Note must be removed");
  assert.equal(
    html.includes("Sections AI May Rewrite"),
    false,
    "Sections AI May Rewrite must be removed"
  );
  assert.equal(html.includes("Make 1 Page"), false, "Visible Make 1 Page toggle must be removed");
  assert.equal(
    html.includes("Connect AI to start in-app AI tailoring"),
    false,
    "Bottom Connect AI card must be removed"
  );
  assert.equal(
    html.includes("Generate Resume"),
    false,
    "Generate Resume footer must be hidden when no AI Connection API key is configured"
  );

  // 4. Zero missing keywords: "None of these apply" omitted, Prompt Your AI still disabled until depth selected
  const zeroMissingJob: JobPosting = {
    ...job,
    id: "job-zero-missing",
    requiredSkills: ["SQL", "Python", "Power BI"],
    keySkillsMatched: ["SQL", "Python", "Power BI"],
    keySkillsMissing: [],
    description: "Build SQL, Python, and Power BI dashboards.",
  };
  const zeroMissingHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionDrawer, {
      isOpen: true,
      job: zeroMissingJob,
      profiles: [cloudProfile],
      activeProfile: cloudProfile,
      careerMemories: memories,
      onClose: () => {},
    })
  );
  assert.equal(zeroMissingHtml.includes("None of these apply"), false);
  assert.match(
    zeroMissingHtml,
    /<button[^>]*disabled=""[^>]*>[\s\S]*?Prompt Your AI/,
    "Prompt Your AI must remain disabled when depth is unselected even with zero missing keywords"
  );
});

test("Ticket #110 Slice 5: TailoringSessionDrawer interactive flow gates Prompt Your AI, closes on Escape/backdrop, copies PII-free prompt, launches fallback tab, and saves inline JSON paste directly into FlowFRU", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevNavigator = globalThis.navigator;
  const prevFetch = globalThis.fetch;
  const prevActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;

  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetByokStatusCacheForTests();

  class FakeNode {
    nodeType: number;
    nodeName: string;
    tagName: string;
    namespaceURI = "http://www.w3.org/1999/xhtml";
    childNodes: FakeNode[] = [];
    parentNode: FakeNode | null = null;
    ownerDocument: FakeDocument | null = null;
    textContentValue = "";
    style: Record<string, string> = {};
    attributes = new Map<string, string>();
    disabled = false;
    value = "";
    checked = false;
    type = "";
    htmlFor = "";
    className = "";
    id = "";

    constructor(nodeType: number, nodeName: string) {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      this.tagName = nodeName;
    }
    get textContent(): string {
      if (this.nodeType === 3) return this.textContentValue;
      if (this.childNodes.length === 0) return this.textContentValue;
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(v: string) {
      this.textContentValue = String(v ?? "");
      if (this.nodeType === 1) this.childNodes = [];
    }
    get nodeValue(): string {
      return this.textContentValue;
    }
    set nodeValue(v: string) {
      this.textContentValue = String(v ?? "");
    }
    appendChild(child: FakeNode): FakeNode {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child: FakeNode, ref: FakeNode | null): FakeNode {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child: FakeNode): FakeNode {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    setAttribute(name: string, val: string) {
      this.attributes.set(name, String(val));
      if (name === "disabled") this.disabled = true;
      if (name === "id") this.id = String(val);
    }
    removeAttribute(name: string) {
      this.attributes.delete(name);
      if (name === "disabled") this.disabled = false;
    }
    getAttribute(name: string): string | null {
      return this.attributes.get(name) ?? null;
    }
    hasAttribute(name: string): boolean {
      return this.attributes.has(name);
    }
    addEventListener() {}
    removeEventListener() {}
    focus() {}
    scrollIntoView() {}
    get options(): FakeNode[] {
      return this.querySelectorAll("option");
    }
    querySelectorAll(tag: string): FakeNode[] {
      const target = tag.toUpperCase();
      const out: FakeNode[] = [];
      const walk = (n: FakeNode) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1 && c.nodeName === target) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }

  class FakeDocument extends FakeNode {
    body: FakeNode;
    activeElement: FakeNode | null = null;
    constructor() {
      super(9, "#document");
      this.body = new FakeNode(1, "BODY");
      this.body.ownerDocument = this;
      this.appendChild(this.body);
    }
    createElement(tag: string): FakeNode {
      const el = new FakeNode(1, tag.toUpperCase());
      el.ownerDocument = this;
      return el;
    }
    createElementNS(_ns: string, tag: string): FakeNode {
      return this.createElement(tag);
    }
    createTextNode(text: string): FakeNode {
      const t = new FakeNode(3, "#text");
      t.ownerDocument = this;
      t.textContentValue = text;
      return t;
    }
    createComment(): FakeNode {
      const c = new FakeNode(8, "#comment");
      c.ownerDocument = this;
      return c;
    }
  }

  const fakeDoc = new FakeDocument();
  const eventTarget = new EventTarget();
  const storageMap = new Map<string, string>();
  const openedTabs: string[] = [];
  const copiedPrompts: string[] = [];

  const fakeWindow = {
    document: fakeDoc,
    HTMLIFrameElement: class {},
    location: { origin: "https://flowfru.com", pathname: "/dashboard", search: "" },
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
    },
    addEventListener: eventTarget.addEventListener.bind(eventTarget),
    removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
    dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
    postMessage: () => {},
    open: (url: string) => {
      openedTabs.push(url);
      return null;
    },
  };

  (globalThis as unknown as { document: unknown }).document = fakeDoc;
  (globalThis as unknown as { window: unknown }).window = fakeWindow;
  (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = FakeNode;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (text: string) => {
          copiedPrompts.push(text);
        },
      },
    },
  });

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "drawer.e2e@flowfru.mx",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);
  const baseStructured = makeStructuredWithPiiAndReadOnly();
  const job = makeTargetJob();

  const seedRes = await handleCreateResumeProfile(
    new NextRequest("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Base Analyst CV",
        targetRole: "Data Analyst",
        structuredContent: baseStructured,
        isActive: true,
      }),
    }),
    { supabase }
  );
  const seeded = await seedRes.json();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/byok")) {
      return new Response(JSON.stringify(createEmptyByokStatus()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/web-ai/import")) {
      return handleImportWebAiOutput(
        new NextRequest("http://localhost:3000/api/web-ai/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: String(init?.body ?? "{}"),
        }),
        { supabase }
      );
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const getReactProps = (node: FakeNode): Record<string, unknown> => {
    const key = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
    return key ? ((node as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
  };

  let closeCount = 0;
  let updatedProfilesCount = 0;
  let updatedMemoriesCount = 0;

  try {
    const container = fakeDoc.createElement("div");
    fakeDoc.body.appendChild(container);
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(
        React.createElement(TailoringSessionDrawer, {
          isOpen: true,
          job,
          profiles: [seeded.profile],
          activeProfile: seeded.profile,
          careerMemories: makeVerifiedMemories(),
          onClose: () => {
            closeCount += 1;
          },
          onProfilesUpdated: (payload) => {
            updatedProfilesCount = payload.profiles.length;
          },
          onCareerMemoriesUpdated: (mems) => {
            updatedMemoriesCount = mems.length;
          },
        })
      );
    });

    // 1. Escape key closes drawer cleanly
    await act(async () => {
      const escEvent = new Event("keydown") as Event & { key?: string };
      escEvent.key = "Escape";
      fakeWindow.dispatchEvent(escEvent);
    });
    assert.equal(closeCount, 1, "Pressing Escape must close the drawer");

    // 2. Backdrop click closes drawer cleanly
    const backdrop = fakeDoc.body
      .querySelectorAll("div")
      .find((d) => d.getAttribute("aria-hidden") === "true" && typeof getReactProps(d).onClick === "function");
    assert.ok(backdrop, "Dimmed backdrop scrim must exist");
    await act(async () => {
      (getReactProps(backdrop).onClick as () => void)();
    });
    assert.equal(closeCount, 2, "Clicking dimmed backdrop must close the drawer");

    // 3. Prompt Your AI starts disabled; selecting Quick Rewrite alone keeps it disabled (missing keywords exist)
    const findPromptBtn = () =>
      fakeDoc.body
        .querySelectorAll("button")
        .find((b) => b.textContent.trim() === "Prompt Your AI");
    assert.equal(findPromptBtn()?.disabled, true);

    const quickBtn = fakeDoc.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Quick Rewrite"));
    assert.ok(quickBtn);
    await act(async () => {
      (getReactProps(quickBtn).onClick as () => void)();
    });
    assert.equal(
      findPromptBtn()?.disabled,
      true,
      "Prompt Your AI must remain disabled until missing keyword or 'None of these apply' is ticked"
    );

    // 4. Ticking "None of these apply" enables Prompt Your AI
    const noneCheckbox = fakeDoc.body
      .querySelectorAll("input")
      .find((inp) => inp.parentNode?.textContent.includes("None of these apply"));
    assert.ok(noneCheckbox, "'None of these apply' checkbox must exist");
    await act(async () => {
      (getReactProps(noneCheckbox).onChange as (e: { target: { checked: boolean } }) => void)({
        target: { checked: true },
      });
    });
    assert.equal(
      findPromptBtn()?.disabled,
      false,
      "Prompt Your AI must enable once depth + 'None of these apply' are selected"
    );

    // 5. Switch provider dropdown to Claude and verify persistence
    const providerSelect = fakeDoc.body
      .querySelectorAll("select")
      .find((s) => s.id === "tailoring-web-ai-provider");
    assert.ok(providerSelect, "Web AI provider dropdown must exist");
    await act(async () => {
      (getReactProps(providerSelect).onChange as (e: { target: { value: string } }) => void)({
        target: { value: "claude" },
      });
    });
    assert.equal(storageMap.get("flowfru_web_ai_provider"), "claude");

    // 6. Click Prompt Your AI -> copies neutral PII-free prompt, shows confirmation, opens Claude, reveals inline paste box
    const promptBtnReady = findPromptBtn();
    assert.ok(promptBtnReady);
    await act(async () => {
      (getReactProps(promptBtnReady).onClick as () => void)();
      await new Promise((r) => setTimeout(r, 1580));
    });

    assert.equal(copiedPrompts.length, 1);
    assert.doesNotMatch(copiedPrompts[0], /flowfru|burble/i);
    assert.equal(copiedPrompts[0].includes("Sofía Hernández"), false);
    assert.ok(
      fakeDoc.body.textContent.includes("Prompt copied to clipboard"),
      "Must display 'Prompt copied to clipboard' confirmation"
    );
    assert.equal(openedTabs[0], "https://claude.ai/new");

    const pasteTextarea = fakeDoc.body
      .querySelectorAll("textarea")
      .find((t) => t.id === "tailoring-inline-paste-json");
    assert.ok(
      pasteTextarea,
      "Inline JSON paste box must appear in drawer when Browser Extension does not respond"
    );

    // 7. Paste PII-free JSON & save directly into FlowFRU
    const samplePiiFreeJson = JSON.stringify({
      assistantReply: "Tailored summary and skills for Kavak.",
      newCareerMemories: [
        {
          kind: "experience_story",
          title: "Konfío Warehouse SLA Upgrade",
          linkedCompany: "Konfío",
          linkedRole: "Data Analyst",
          context: "Nightly pipelines missed SLA.",
          actionsAndDecisions: "Automated Python ETL checks.",
          verifiedMetrics: [{ value: "30%", label: "faster batch runs" }],
          skills: ["SQL", "Python"],
        },
      ],
      tailoredResume: {
        summary: "Analytics Engineer delivering SQL and Python data pipelines for fintech teams.",
        skills: ["SQL", "Python", "Power BI", "Excel"],
      },
    });

    await act(async () => {
      (getReactProps(pasteTextarea).onChange as (e: { target: { value: string } }) => void)({
        target: { value: samplePiiFreeJson },
      });
    });

    const savePasteBtn = fakeDoc.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Save Tailored CV & Memories"));
    assert.ok(savePasteBtn);
    await act(async () => {
      (getReactProps(savePasteBtn).onClick as () => void)();
      await new Promise((r) => setTimeout(r, 50));
    });

    assert.equal(updatedProfilesCount, 2, "Inline paste import must create and save the tailored Resume Profile");
    assert.ok(updatedMemoriesCount >= 3, "Inline paste import must persist verified Career Memory cards");
    // Verify saved resume in Supabase re-attached locked PII contact & read-only qualifications verbatim
    const savedRow = store.tables.resume_profiles.find((r) => r.id !== seeded.profile.id);
    assert.ok(savedRow);
    const savedStructured = savedRow.structured_content as unknown as StructuredResumeContent;
    assert.deepEqual(savedStructured.contact, baseStructured.contact);
    assert.deepEqual(savedStructured.education, baseStructured.education);
    assert.deepEqual(savedStructured.certifications, baseStructured.certifications);
    assert.deepEqual(savedStructured.languages, baseStructured.languages);

    await act(async () => {
      root.unmount();
    });
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as unknown as { document: unknown }).document = prevDocument;
    (globalThis as unknown as { window: unknown }).window = prevWindow;
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = prevHTMLElement;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: prevNavigator,
    });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    resetByokStatusCacheForTests();
  }
});
