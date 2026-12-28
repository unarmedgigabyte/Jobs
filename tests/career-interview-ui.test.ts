import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
// @ts-expect-error @types/react-dom is not installed in devDependencies
import { createRoot } from "react-dom/client";
import { CareerInterviewModal } from "../src/components/memory/CareerInterviewModal";
import { CareerMemoryWorkspace } from "../src/components/memory/CareerMemoryWorkspace";
import { TailoringSessionDrawer } from "../src/components/cv/TailoringSessionDrawer";
import {
  BYOK_STATUS_CHANGED_EVENT,
  resetByokStatusCacheForTests,
} from "../src/lib/llm/byok-client";
import { createEmptyByokStatus } from "../src/lib/llm/types";
import type { CareerMemoryRecord } from "../src/lib/career-memory-types";
import type { CareerInterviewSessionRecord } from "../src/lib/career-interview-types";
import { readFileSync } from "node:fs";
import path from "node:path";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;

function installMinimalDom() {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;

  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;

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
      if (this.nodeType === 1) {
        this.childNodes = [];
      }
    }
    get nodeValue(): string {
      return this.textContentValue;
    }
    set nodeValue(v: string) {
      this.textContentValue = String(v ?? "");
    }

    appendChild(child: FakeNode): FakeNode {
      if (child.parentNode) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }

    insertBefore(child: FakeNode, ref: FakeNode | null): FakeNode {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) {
        child.parentNode.removeChild(child);
      }
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx === -1) {
        this.childNodes.push(child);
      } else {
        this.childNodes.splice(idx, 0, child);
      }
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
    addEventListener() {}
    removeEventListener() {}
  }

  const fakeDoc = new FakeDocument();
  const eventTarget = new EventTarget();
  const fakeWindow = {
    document: fakeDoc,
    HTMLIFrameElement: class {},
    location: { pathname: "/memory", search: "" },
    addEventListener: eventTarget.addEventListener.bind(eventTarget),
    removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
    dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
  };

  (globalThis as unknown as { document: unknown }).document = fakeDoc;
  (globalThis as unknown as { window: unknown }).window = fakeWindow;
  (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = FakeNode;

  return {
    document: fakeDoc,
    window: fakeWindow,
    restore() {
      (globalThis as unknown as { document: unknown }).document = prevDocument;
      (globalThis as unknown as { window: unknown }).window = prevWindow;
      (globalThis as unknown as { HTMLElement: unknown }).HTMLElement =
        prevHTMLElement;
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
        prevActEnv;
    },
  };
}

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

test("Slice 4: CareerInterviewModal standalone launcher renders strictly the 3 Tailor CV controls (Base CV dropdown, Prompt Your AI + provider dropdown, Connect API Key) with no scope tabs or Burble badge", () => {
  const html = renderToStaticMarkup(
    React.createElement(CareerInterviewModal, {
      open: true,
      onClose: () => {},
      activeResumeName: "Senior Data CV",
      existingSessions: [SAMPLE_SESSION],
    })
  );

  assert.ok(html.includes("interview-base-cv"));
  assert.ok(html.includes("Senior Data CV"));
  assert.ok(html.includes("Prompt Your AI"));
  assert.ok(html.includes("Connect API Key"));
  assert.equal(html.includes("Role from Active Resume"), false);
  assert.equal(html.includes("New Project"), false);
  assert.equal(html.includes("Common Application Prompt"), false);
  assert.equal(html.includes("Burble"), false);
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

test("Ticket #74: CareerInterviewModal renders stably without Maximum update depth exceeded when optional array props are omitted, gates start when AI Connection is inactive, and unlocks immediately upon connecting", async () => {
  const dom = installMinimalDom();
  const prevFetch = globalThis.fetch;
  resetByokStatusCacheForTests();

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/byok")) {
      return new Response(JSON.stringify(createEmptyByokStatus()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/career-interview/sessions")) {
      return new Response(JSON.stringify({ sessions: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  try {
    const container = dom.document.createElement("div");
    dom.document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);

    // 1. Mount from Career Memory workspace (all optional array props omitted)
    await act(async () => {
      root.render(
        React.createElement(CareerInterviewModal, {
          open: true,
          onClose: () => {},
        })
      );
    });

    const buttonsBefore = dom.document.body.querySelectorAll("button");
    const startBtnBefore = buttonsBefore.find((b) =>
      b.textContent.includes("Start Live Career Interview")
    );
    assert.equal(
      startBtnBefore,
      undefined,
      "Live Career Interview start button stays hidden when AI Connection is inactive"
    );
    assert.ok(
      buttonsBefore.some((b) => b.textContent.includes("Connect API Key")),
      "Connect API Key button must render when AI Connection is inactive"
    );

    // 2. Connect direct provider via BYOK status event -> must unlock live interview immediately without reload
    await act(async () => {
      const connected = createEmptyByokStatus();
      connected.configured = true;
      connected.activeProvider = "gemini";
      connected.activeModel = "gemini-2.5-flash";
      dom.window.dispatchEvent(
        new CustomEvent(BYOK_STATUS_CHANGED_EVENT, { detail: connected })
      );
    });

    const startBtnAfter = dom.document.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Start Live Career Interview"));
    assert.ok(startBtnAfter);
    assert.equal(
      startBtnAfter.disabled,
      false,
      "Start Live Career Interview must unlock immediately once AI Connection is active"
    );

    // 3. Mount in jobContext mode (Tailoring Session drawer entry point, optional array props omitted)
    await act(async () => {
      root.render(
        React.createElement(CareerInterviewModal, {
          open: true,
          onClose: () => {},
          jobContext: {
            jobPostingId: "job-nubank",
            jobTitle: "Staff Data Engineer",
            jobCompany: "Nubank",
          },
        })
      );
    });

    const jobStartBtn = dom.document.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Start Job-Focused Career Interview"));
    assert.ok(jobStartBtn);
    assert.equal(jobStartBtn.disabled, false);

    await act(async () => {
      root.unmount();
    });
  } finally {
    globalThis.fetch = prevFetch;
    resetByokStatusCacheForTests();
    dom.restore();
  }
});

test("Ticket #74 / #110: TailoringSessionDrawer hides Generate Resume footer when AI Connection is inactive (keeping Connect API Key) and reveals Generate Resume immediately upon connecting", async () => {
  const dom = installMinimalDom();
  const prevFetch = globalThis.fetch;
  resetByokStatusCacheForTests();

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/byok")) {
      return new Response(JSON.stringify(createEmptyByokStatus()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const sampleJob = {
    id: "job-nubank",
    title: "Staff Data Engineer",
    company: "Nubank",
    location: "Mexico City",
    country_code: "MX",
    sector: "data" as const,
    workplace_type: "hybrid" as const,
    source: "greenhouse",
    source_url: "https://boards.greenhouse.io/nubank/jobs/1",
    required_skills: ["dbt", "Spark"],
    raw_text: "Build dbt and Spark pipelines.",
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    first_seen_at: "2026-12-01T00:00:00.000Z",
    last_seen_at: "2026-12-01T00:00:00.000Z",
    is_active: true,
    is_itar_restricted: false,
    freshness_verdict: "fresh" as const,
    match_score: 72,
  };

  const sampleProfile = {
    id: "prof-1",
    user_id: "u1",
    name: "Primary Data CV",
    target_role: "Senior Data Engineer",
    content: "# Ana\n- Built ETL pipelines.",
    structured_content: {
      contact: { fullName: "Ana", email: "ana@test.dev", phone: "", location: "CDMX" },
      summary: "Data engineer",
      skills: ["SQL", "Python"],
      experience: [
        {
          id: "exp-1",
          title: "Senior Data Engineer",
          company: "Kueski",
          location: "Guadalajara",
          startDate: "2022",
          endDate: "Present",
          current: true,
          bullets: ["Built ETL pipelines."],
        },
      ],
      education: [],
      projects: [],
    },
    parsed_skills: ["SQL", "Python"],
    is_active: true,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
  };

  try {
    const container = dom.document.createElement("div");
    dom.document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(
        React.createElement(TailoringSessionDrawer, {
          isOpen: true,
          job: sampleJob as unknown as Parameters<typeof TailoringSessionDrawer>[0]["job"],
          profiles: [
            sampleProfile as unknown as Parameters<
              typeof TailoringSessionDrawer
            >[0]["profiles"][number],
          ],
          activeProfile: sampleProfile as unknown as Parameters<
            typeof TailoringSessionDrawer
          >[0]["activeProfile"],
          onClose: () => {},
        })
      );
    });

    const buttonsBefore = dom.document.body.querySelectorAll("button");
    const generateBtnBefore = buttonsBefore.find((b) =>
      b.textContent.includes("Generate Resume")
    );
    assert.equal(
      generateBtnBefore,
      undefined,
      "Generate Resume bar must stay hidden when AI Connection is inactive (Ticket #110)"
    );
    assert.ok(
      buttonsBefore.some((b) => b.textContent.includes("Connect API Key")),
      "Connect API Key button must render when AI Connection is inactive"
    );

    await act(async () => {
      const connected = createEmptyByokStatus();
      connected.configured = true;
      connected.activeProvider = "gemini";
      connected.activeModel = "gemini-2.5-flash";
      dom.window.dispatchEvent(
        new CustomEvent(BYOK_STATUS_CHANGED_EVENT, { detail: connected })
      );
    });

    const generateBtnAfter = dom.document.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Generate Resume"));
    assert.ok(generateBtnAfter);
    assert.equal(
      generateBtnAfter.disabled,
      false,
      "Generate Resume must unlock immediately once AI Connection is active"
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    globalThis.fetch = prevFetch;
    resetByokStatusCacheForTests();
    dom.restore();
  }
});

test("Ticket #90: CareerInterviewModal brands Burble, renders recommended answer + options, shows optimistic bubble + thinking icon, and streams SSE", async () => {
  const dom = installMinimalDom();
  const prevFetch = globalThis.fetch;
  resetByokStatusCacheForTests();

  const initialSession: CareerInterviewSessionRecord = {
    id: "sess-burble-1",
    jobPostingId: null,
    targetRoleOrProject: "Real-Time Fraud Alerts",
    status: "active",
    mode: "standalone",
    currentPhase: "scope",
    sessionContext: {
      mode: "standalone",
      focusKind: "experience_story",
      currentPhase: "scope",
    },
    messages: [
      {
        id: "asst-1",
        role: "assistant",
        content: "What latency SLA forced you to build Real-Time Fraud Alerts?",
        phase: "scope",
        recommendedAnswer:
          "We needed fraud alerts under 500ms p99 instead of our 15-minute batch job.",
        options: [
          "Strict <500ms p99 alerting SLA",
          "Batch warehouse cost was spiking",
          "Legacy rules missed burst attacks",
        ],
        createdAt: "2026-12-07T00:00:00.000Z",
      },
    ],
    draftMemoryIds: [],
    tokenUsage: {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      turns: 0,
    },
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
  };

  let releaseStreamChunk!: () => void;
  const streamChunkGate = new Promise<void>((resolve) => {
    releaseStreamChunk = resolve;
  });
  let releaseStreamDone!: () => void;
  const streamDoneGate = new Promise<void>((resolve) => {
    releaseStreamDone = resolve;
  });

  const encoder = new TextEncoder();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/byok")) {
      const configured = createEmptyByokStatus();
      configured.configured = true;
      configured.activeProvider = "gemini";
      configured.activeModel = "gemini-2.5-flash";
      return new Response(JSON.stringify(configured), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/turn")) {
      const updatedSession: CareerInterviewSessionRecord = {
        ...initialSession,
        currentPhase: "technical_decisions",
        messages: [
          ...initialSession.messages,
          {
            id: "usr-2",
            role: "user",
            content: "Strict <500ms p99 alerting SLA",
            phase: "scope",
            createdAt: "2026-12-07T00:01:00.000Z",
          },
          {
            id: "asst-2",
            role: "assistant",
            content: "Which streaming engine did you pick to hit <500ms?",
            phase: "technical_decisions",
            recommendedAnswer:
              "I chose Flink over Spark Streaming for sub-second stateful windowing.",
            options: [
              "Apache Flink stateful windows",
              "Kafka Streams microservice",
            ],
            createdAt: "2026-12-07T00:01:05.000Z",
          },
        ],
      };

      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(
            encoder.encode('event: status\ndata: {"stage":"thinking"}\n\n')
          );
          await streamChunkGate;
          controller.enqueue(
            encoder.encode(
              'event: token\ndata: {"text":"Which streaming engine "}\n\n'
            )
          );
          await streamDoneGate;
          controller.enqueue(
            encoder.encode(
              `event: done\ndata: ${JSON.stringify({
                session: updatedSession,
                assistantMessage: updatedSession.messages[2],
                newlyExtractedMemories: [],
                draftMemories: [],
                turnUsage: {
                  promptTokens: 50,
                  completionTokens: 20,
                  totalTokens: 70,
                  provider: "gemini",
                  model: "gemini-2.5-flash",
                },
              })}\n\n`
            )
          );
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  try {
    const container = dom.document.createElement("div");
    dom.document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(
        React.createElement(CareerInterviewModal, {
          open: true,
          onClose: () => {},
          initialSession,
          initialDraftMemories: [],
        })
      );
    });

    const initialText = dom.document.body.textContent;
    assert.match(initialText, /Burble/, "UI must brand interviewer as Burble");
    assert.match(
      initialText,
      /Recommended answer/i,
      "Must render Recommended answer card"
    );
    assert.match(
      initialText,
      /We needed fraud alerts under 500ms p99/,
      "Must render recommended answer text"
    );
    assert.match(
      initialText,
      /Strict <500ms p99 alerting SLA/,
      "Must render clickable multiple-choice options"
    );

    const optionBtn = dom.document.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Strict <500ms p99 alerting SLA"));
    assert.ok(optionBtn, "Option button should exist");

    let clickPromise!: Promise<void>;
    await act(async () => {
      const propsKey = Object.keys(optionBtn).find((k) =>
        k.startsWith("__reactProps$")
      );
      const clickHandler = propsKey
        ? (
            optionBtn as unknown as Record<
              string,
              { onClick?: () => unknown }
            >
          )[propsKey]?.onClick
        : undefined;
      assert.ok(clickHandler, "Option button must have React onClick handler");
      clickPromise = Promise.resolve(clickHandler()).then(() => undefined);
    });

    const duringThinkingText = dom.document.body.textContent;
    assert.match(
      duringThinkingText,
      /Strict <500ms p99 alerting SLA/,
      "Optimistic user message bubble must render immediately"
    );
    assert.match(
      duringThinkingText,
      /Burble is thinking/i,
      "Animated Burble thinking indicator must render before first token"
    );

    await act(async () => {
      releaseStreamChunk();
      await new Promise((r) => setTimeout(r, 20));
    });

    const duringStreamText = dom.document.body.textContent;
    assert.match(
      duringStreamText,
      /Which streaming engine/,
      "Streamed token must appear in Burble bubble"
    );

    await act(async () => {
      releaseStreamDone();
      await clickPromise;
      await new Promise((r) => setTimeout(r, 20));
    });

    const finalText = dom.document.body.textContent;
    assert.match(
      finalText,
      /Apache Flink stateful windows/,
      "Final done state must render new multiple-choice options"
    );
    assert.match(
      finalText,
      /I chose Flink over Spark Streaming/,
      "Final done state must render new recommended answer"
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    globalThis.fetch = prevFetch;
    resetByokStatusCacheForTests();
    dom.restore();
  }
});
