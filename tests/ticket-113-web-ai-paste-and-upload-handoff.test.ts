import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MockDocument, MockReactInput, el } from "./helpers/synthetic-dom";

const EXTENSION_DIR = path.join(process.cwd(), "extension");

test("Ticket #113 Slice 1: Web AI helpers resolve provider URLs, auto-paste prompts into delayed composers across Gemini/ChatGPT/Claude without ever auto-submitting, and ignore user prompt schema blocks during extraction", async () => {
  const captureMod: any = await import("../extension/lib/web-ai-capture.js");
  const {
    getWebAiProviderUrl,
    pastePromptIntoWebAiPage,
    extractWebAiOutputFromPage,
  } = captureMod;

  assert.equal(typeof getWebAiProviderUrl, "function", "web-ai-capture.js must export getWebAiProviderUrl");
  assert.equal(
    typeof pastePromptIntoWebAiPage,
    "function",
    "web-ai-capture.js must export pastePromptIntoWebAiPage"
  );

  // 1. Canonical provider URLs & spoofed host rejection
  assert.equal(getWebAiProviderUrl("gemini"), "https://gemini.google.com/app");
  assert.equal(getWebAiProviderUrl("chatgpt"), "https://chatgpt.com/");
  assert.equal(getWebAiProviderUrl("claude"), "https://claude.ai/new");
  assert.equal(
    getWebAiProviderUrl("gemini", "https://gemini.google.com/app/custom"),
    "https://gemini.google.com/app/custom"
  );
  assert.equal(
    getWebAiProviderUrl("chatgpt", "https://evil.example.com/phish"),
    "https://chatgpt.com/",
    "Spoofed provider URL must fall back to canonical provider URL"
  );

  // 2. Composer auto-paste across Gemini, ChatGPT (React textarea + ProseMirror), and Claude (with delayed SPA hydration)
  const promptText =
    'You are acting as a senior recruiter.\n\n### CLOSING STRUCTURED JSON OUTPUT\n```json\n{"assistantReply":"...","newCareerMemories":[],"tailoredResume":{"summary":"...","skills":[]}}\n```';

  const pasteFixtures: Array<{
    provider: string;
    url: string;
    mountComposer: (doc: MockDocument) => {
      composer: any;
      sendBtn: any;
      form?: any;
      readPasted: () => string;
    };
  }> = [
    {
      provider: "gemini",
      url: "https://gemini.google.com/app",
      mountComposer: (doc: MockDocument) => {
        const sendBtn = el("button", { type: "button", "aria-label": "Send message", textContent: "Send" });
        const composer = el("div", {
          contenteditable: "true",
          role: "textbox",
          "aria-label": "Enter a prompt here",
        });
        const rich = el("rich-textarea", {}, [composer]);
        doc.body.appendChild(sendBtn);
        setTimeout(() => {
          doc.body.appendChild(rich);
        }, 15);
        return {
          composer,
          sendBtn,
          readPasted: () => composer.textContent,
        };
      },
    },
    {
      provider: "chatgpt",
      url: "https://chatgpt.com/",
      mountComposer: (doc: MockDocument) => {
        const sendBtn = el("button", { type: "submit", "data-testid": "send-button", textContent: "Send" });
        const form = el("form", {}, [sendBtn]);
        const composer = new MockReactInput("textarea", {
          id: "prompt-textarea",
          placeholder: "Message ChatGPT",
        });
        doc.body.appendChild(form);
        setTimeout(() => {
          form.appendChild(composer);
        }, 15);
        return {
          composer,
          sendBtn,
          form,
          readPasted: () => composer.reactStateValue,
        };
      },
    },
    {
      provider: "claude",
      url: "https://claude.ai/new",
      mountComposer: (doc: MockDocument) => {
        const sendBtn = el("button", { type: "button", "aria-label": "Send Message", textContent: "Send" });
        const composer = el("div", {
          class: "ProseMirror",
          contenteditable: "true",
          "aria-label": "Write your prompt to Claude",
        });
        doc.body.appendChild(sendBtn);
        setTimeout(() => {
          doc.body.appendChild(composer);
        }, 15);
        return {
          composer,
          sendBtn,
          readPasted: () => composer.textContent,
        };
      },
    },
  ];

  for (const fx of pasteFixtures) {
    const doc = new MockDocument(fx.url);
    const { composer, sendBtn, form, readPasted } = fx.mountComposer(doc);

    const res = await pastePromptIntoWebAiPage(promptText, {
      docOverride: doc,
      urlOverride: fx.url,
      maxWaitMs: 300,
      pollIntervalMs: 5,
    });

    assert.equal(res.ok, true, `Auto-paste failed on ${fx.provider}: ${res.error}`);
    assert.equal(res.pasted, true);
    assert.equal(res.provider.id, fx.provider);
    assert.equal(readPasted(), promptText, `${fx.provider} composer must contain exact prompt`);
    assert.ok(
      composer.events.some((e: { type: string }) => e.type === "input"),
      `${fx.provider} must dispatch input event so SPA registers pasted text`
    );

    // Hard invariant: NEVER auto-submit or click send or press Enter
    assert.equal(sendBtn.clickCount, 0, `${fx.provider} Send button must NEVER be clicked`);
    if (form) {
      assert.equal(form.submitCount, 0, `${fx.provider} form must NEVER be submitted`);
    }
    assert.ok(
      !composer.events.some((e: { type: string; key?: string }) => e.type === "keydown" && e.key === "Enter"),
      `${fx.provider} must NEVER dispatch Enter keydown`
    );
  }

  // 3. Extraction MUST ignore the user's own pasted prompt containing the closing schema example
  //    when the assistant has NOT produced a closing JSON block yet!
  const schemaOnlyFixtures = [
    {
      provider: "gemini",
      url: "https://gemini.google.com/app/session-a",
      build: (doc: MockDocument) => {
        const userTurn = el("user-query", {}, [
          el("pre", {}, [el("code", { textContent: promptText })]),
        ]);
        const aiQuestion = el("model-response", {}, [
          el("p", { textContent: "Question 1: What measurable impact did your SQL refactor have?" }),
        ]);
        doc.body.appendChild(el("main", {}, [userTurn, aiQuestion]));
      },
    },
    {
      provider: "chatgpt",
      url: "https://chatgpt.com/c/session-b",
      build: (doc: MockDocument) => {
        const userTurn = el("div", { "data-message-author-role": "user" }, [
          el("pre", {}, [el("code", { textContent: promptText })]),
        ]);
        const aiQuestion = el("div", { "data-message-author-role": "assistant" }, [
          el("p", { textContent: "Question 1: Which team used your Power BI dashboards?" }),
        ]);
        doc.body.appendChild(el("main", {}, [userTurn, aiQuestion]));
      },
    },
    {
      provider: "claude",
      url: "https://claude.ai/chat/session-c",
      build: (doc: MockDocument) => {
        const userTurn = el("div", { "data-testid": "user-message" }, [
          el("pre", {}, [el("code", { textContent: promptText })]),
        ]);
        const aiQuestion = el("div", { "data-testid": "assistant-message" }, [
          el("p", { textContent: "Question 1: How many daily users relied on the pipeline?" }),
        ]);
        doc.body.appendChild(el("main", {}, [userTurn, aiQuestion]));
      },
    },
  ];

  for (const fx of schemaOnlyFixtures) {
    const doc = new MockDocument(fx.url);
    fx.build(doc);
    const extracted = extractWebAiOutputFromPage(doc, fx.url);
    assert.equal(
      extracted.ok,
      false,
      `${fx.provider} must NOT scrape the user's pasted prompt schema before AI responds with closing JSON`
    );
    assert.match(extracted.error, /JSON|closing|response/i);
  }

  // 4. Static safety invariants on web-ai-capture.js: zero click/submit/setInterval/MutationObserver
  const webAiCaptureJs = readFileSync(path.join(EXTENSION_DIR, "lib", "web-ai-capture.js"), "utf8");
  assert.ok(!/\.click\s*\(/.test(webAiCaptureJs), "web-ai-capture.js must NEVER call .click()");
  assert.ok(!/\.submit\s*\(/.test(webAiCaptureJs), "web-ai-capture.js must NEVER call .submit()");
  assert.ok(!/\bsetInterval\s*\(/.test(webAiCaptureJs), "web-ai-capture.js must not use setInterval");
  assert.ok(!/\bMutationObserver\b/.test(webAiCaptureJs), "web-ai-capture.js must not use MutationObserver");
});

test("Ticket #113 Slice 2: FlowFRU Prompt Your AI dispatches via connect-bridge to background controller, opens Web AI tab, pastes prompt on load without auto-submitting, and falls back cleanly when disconnected", async () => {
  const { NextRequest } = await import("next/server");
  const { launchWebAiPrompt } = await import("../src/lib/extension-connect-handoff");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );
  const { generateExtensionToken } = await import("../src/lib/extension-auth");
  const { handleGetExtensionHealth } = await import("../src/lib/extension-api-handler");
  const { createBackgroundController } = await import(
    "../extension/lib/background-controller.js"
  );
  const { saveConsentState } = await import("../extension/lib/storage.js");
  const bridgeMod: any = await import("../extension/connect-bridge.js");
  const { createConnectBridge } = bridgeMod.default ?? bridgeMod;

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "sofia.launch@flowfru.mx",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole() as any;
  const token = generateExtensionToken();
  await serviceClient.from("extension_tokens").insert({
    user_id: user.id,
    label: "Firefox Right Drawer",
    token_hash: token.hash,
    token_prefix: token.prefix,
  });

  const localData = new Map<string, unknown>();
  const sessionData = new Map<string, unknown>();
  const makeArea = (m: Map<string, unknown>, withAccess = false) => ({
    async get(keys?: string | string[] | null) {
      if (!keys) return Object.fromEntries(m.entries());
      if (typeof keys === "string") return m.has(keys) ? { [keys]: m.get(keys) } : {};
      const out: Record<string, unknown> = {};
      for (const k of keys) if (m.has(k)) out[k] = m.get(k);
      return out;
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) m.set(k, v);
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) m.delete(k);
    },
    async clear() {
      m.clear();
    },
    ...(withAccess ? { setAccessLevel: async () => {} } : {}),
  });

  const flowFruOrigin = "https://flowfru-preview.vercel.app";
  const createdTabs: Array<{ id: number; url: string; active: boolean; status: string }> = [];
  const tabDocs = new Map<
    number,
    { doc: MockDocument; composer: any; sendBtn: any; readPasted: () => string }
  >();
  let nextTabId = 200;

  function buildProviderDoc(url: string) {
    const doc = new MockDocument(url);
    if (url.includes("gemini.google.com")) {
      const composer = el("div", {
        contenteditable: "true",
        role: "textbox",
        "aria-label": "Enter a prompt here",
      });
      const sendBtn = el("button", { type: "button", "aria-label": "Send message", textContent: "Send" });
      doc.body.appendChild(el("main", {}, [el("rich-textarea", {}, [composer]), sendBtn]));
      return { doc, composer, sendBtn, readPasted: () => composer.textContent };
    }
    if (url.includes("chatgpt.com")) {
      const composer = new MockReactInput("textarea", { id: "prompt-textarea" });
      const sendBtn = el("button", { "data-testid": "send-button", textContent: "Send" });
      doc.body.appendChild(el("main", {}, [composer, sendBtn]));
      return { doc, composer, sendBtn, readPasted: () => composer.reactStateValue };
    }
    const composer = el("div", {
      class: "ProseMirror",
      contenteditable: "true",
      "aria-label": "Write your prompt to Claude",
    });
    const sendBtn = el("button", { "aria-label": "Send Message", textContent: "Send" });
    doc.body.appendChild(el("main", {}, [composer, sendBtn]));
    return { doc, composer, sendBtn, readPasted: () => composer.textContent };
  }

  let controller: any = null;
  const mockBrowserApi: any = {
    storage: {
      local: makeArea(localData, false),
      session: makeArea(sessionData, true),
    },
    tabs: {
      create: async ({ url, active = true }: { url: string; active?: boolean }) => {
        const tab = { id: nextTabId++, url, active, status: "loading" };
        createdTabs.push(tab);
        tabDocs.set(tab.id, buildProviderDoc(url));
        return { ...tab };
      },
      query: async () => [...createdTabs],
    },
    scripting: {
      executeScript: async ({
        target,
        func,
        args = [],
      }: {
        target: { tabId: number };
        func: (...fnArgs: any[]) => any;
        args?: any[];
      }) => {
        const entry = tabDocs.get(target.tabId);
        if (!entry) throw new Error("Tab not found");
        const prevDoc = (globalThis as any).document;
        (globalThis as any).document = entry.doc;
        try {
          const result = await func(...args);
          return [{ result }];
        } finally {
          if (prevDoc === undefined) {
            delete (globalThis as any).document;
          } else {
            (globalThis as any).document = prevDoc;
          }
        }
      },
    },
    runtime: {
      // Strict Firefox Promise-only runtime.sendMessage
      sendMessage: (...args: any[]) => {
        if (args.length > 1 && typeof args[1] === "function") {
          throw new TypeError("Firefox runtime.sendMessage rejects callbacks");
        }
        return controller.handleMessage(args[0], {
          url: `${flowFruOrigin}/dashboard`,
          tab: { id: 10, url: `${flowFruOrigin}/dashboard` },
        });
      },
    },
  };

  const fetchImpl = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const req = new NextRequest(url, {
      method: init?.method || "GET",
      headers: {
        ...(init?.headers as Record<string, string>),
        origin: "moz-extension://550e8400-e29b-41d4-a716-446655440000",
      },
      body: init?.body as string | undefined,
    });
    if (url.endsWith("/api/extension/health")) {
      return handleGetExtensionHealth(req, { supabase: serviceClient });
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  const prevBrowser = (globalThis as any).browser;
  (globalThis as any).browser = mockBrowserApi;

  try {
    controller = createBackgroundController({ chromeApi: mockBrowserApi, fetchImpl });

    // Create a mock FlowFRU window where connect-bridge is installed
    const winListeners = new Map<string, Array<(evt: any) => void>>();
    const fallbackOpenedUrls: string[] = [];
    const mockWin: any = {
      location: { origin: flowFruOrigin, pathname: "/dashboard", href: `${flowFruOrigin}/dashboard` },
      addEventListener(type: string, cb: (evt: any) => void) {
        const list = winListeners.get(type) ?? [];
        list.push(cb);
        winListeners.set(type, list);
      },
      removeEventListener(type: string, cb: (evt: any) => void) {
        const list = winListeners.get(type);
        if (!list) return;
        const idx = list.indexOf(cb);
        if (idx >= 0) list.splice(idx, 1);
      },
      postMessage(data: unknown, targetOrigin: string) {
        for (const cb of [...(winListeners.get("message") ?? [])]) {
          cb({ source: mockWin, origin: targetOrigin, data });
        }
      },
      dispatchEvent(evt: Event) {
        for (const cb of [...(winListeners.get(evt.type) ?? [])]) {
          cb(evt);
        }
        return true;
      },
      open(url: string) {
        fallbackOpenedUrls.push(url);
        return {};
      },
    };

    const bridge = createConnectBridge({
      win: mockWin,
      extApi: mockBrowserApi,
    });
    bridge.install();

    const clipboardWrites: string[] = [];
    const clipboard = {
      async writeText(text: string) {
        clipboardWrites.push(text);
      },
    };

    // 1. Before consent/connection -> extension does NOT ack launch -> FlowFRU falls back cleanly to new tab + inline paste box!
    const fallbackLaunch = await launchWebAiPrompt({
      targetWindow: mockWin,
      clipboard,
      providerId: "gemini",
      prompt: "Quick rewrite prompt for Kavak",
      depth: "quick",
      baseProfileId: "prof-base-1",
      job: { id: "job-1", title: "Senior Analytics Engineer", company: "Kavak" },
      timeoutMs: 80,
    });
    assert.equal(fallbackLaunch.copied, true);
    assert.equal(fallbackLaunch.handledByExtension, false);
    assert.equal(fallbackLaunch.openedFallbackTab, true);
    assert.equal(fallbackLaunch.showInlinePasteFallback, true);
    assert.equal(createdTabs.length, 0, "Disconnected extension must not open Web AI tabs");
    assert.deepEqual(fallbackOpenedUrls, ["https://gemini.google.com/app"]);

    // 2. Connect the extension (consent + token)
    await saveConsentState(mockBrowserApi, { consentAccepted: true, eeoAutofillOptIn: false });
    const connectRes = await controller.handleMessage({
      type: "CONNECT_TOKEN",
      payload: { appBaseUrl: flowFruOrigin, token: token.plaintext },
    });
    assert.equal(connectRes.ok, true);

    // 3. Connected extension launches & pastes prompt across all three providers (gemini, chatgpt, claude)
    for (const providerId of ["gemini", "chatgpt", "claude"] as const) {
      const prompt = `Senior recruiter prompt for ${providerId} — Kavak Data Platform`;
      const beforeFallbackCount = fallbackOpenedUrls.length;

      const launchRes = await launchWebAiPrompt({
        targetWindow: mockWin,
        clipboard,
        providerId,
        prompt,
        depth: "deep",
        baseProfileId: "prof-base-1",
        job: { id: `job-${providerId}`, title: "Lead Analytics Engineer", company: "Kavak" },
        timeoutMs: 250,
      });

      assert.equal(launchRes.copied, true);
      assert.equal(
        launchRes.handledByExtension,
        true,
        `Connected extension must acknowledge Prompt Your AI launch for ${providerId}`
      );
      assert.equal(launchRes.openedFallbackTab, false);
      assert.equal(launchRes.showInlinePasteFallback, false);
      assert.equal(
        fallbackOpenedUrls.length,
        beforeFallbackCount,
        `FlowFRU must not open duplicate fallback tab for ${providerId}`
      );

      // Exactly ONE tab created per launch (dual postMessage + CustomEvent must be deduplicated!)
      const createdTab: { id: number; url: string; active: boolean; status: string } | undefined =
        createdTabs[createdTabs.length - 1];
      assert.ok(createdTab, `Extension must create tab for ${providerId}`);

      // Simulate browser finishing tab load -> triggers automatic composer paste
      createdTab.status = "complete";
      const pasteOutcome: Record<string, any> = await controller.handleTabUpdated(
        createdTab.id,
        { status: "complete" },
        { ...createdTab }
      );
      assert.equal(pasteOutcome.ok, true, `Auto-paste on tab load failed for ${providerId}`);
      assert.equal(pasteOutcome.pasted, true);

      const entry: { doc: MockDocument; composer: any; sendBtn: any; readPasted: () => string } =
        tabDocs.get(createdTab.id)!;
      assert.equal(entry.readPasted(), prompt, `Exact prompt must be pasted into ${providerId}`);
      assert.equal(entry.sendBtn.clickCount, 0, `${providerId} Send button must NEVER be clicked`);

      // Session metadata preserved in RAM-only session storage; transient prompt cleared after paste
      const sessionRes: Record<string, any> = await controller.handleMessage(
        { type: "GET_WEB_AI_SESSION", payload: { tabId: createdTab.id } },
        { tab: { id: createdTab.id, url: createdTab.url } }
      );
      assert.equal(sessionRes.ok, true);
      assert.equal(sessionRes.session.provider, providerId);
      assert.equal(sessionRes.session.baseProfileId, "prof-base-1");
      assert.equal(sessionRes.session.job.company, "Kavak");
      assert.equal(sessionRes.session.job.title, "Lead Analytics Engineer");
    }

    assert.equal(createdTabs.length, 3, "Exactly 3 Web AI tabs created across 3 deduplicated launches");

    // 4. Hard privacy invariant: ZERO prompt text or session metadata ever written to chrome.storage.local
    const localDump = JSON.stringify(Object.fromEntries(localData.entries()));
    assert.ok(!localDump.includes("Senior recruiter prompt"), "Prompt text must NEVER touch storage.local");
    assert.ok(!localDump.includes("Kavak"), "Job metadata must NEVER touch storage.local");

    // 5. Spoofed non-FlowFRU origin is rejected on LAUNCH_WEB_AI_PROMPT
    const spoofedLaunch = await controller.handleMessage(
      {
        type: "LAUNCH_WEB_AI_PROMPT",
        payload: {
          requestId: "spoof-1",
          provider: "gemini",
          prompt: "Malicious prompt",
          depth: "quick",
        },
      },
      { url: "https://evil.example.com/phish" }
    );
    assert.equal(spoofedLaunch.ok, false);
    assert.equal(spoofedLaunch.handled, false);
    assert.equal(spoofedLaunch.code, "ORIGIN_MISMATCH");
  } finally {
    if (prevBrowser === undefined) {
      delete (globalThis as any).browser;
    } else {
      (globalThis as any).browser = prevBrowser;
    }
  }
});

test("Ticket #113 Slice 3: E2E Finish and upload to your profile across Gemini/ChatGPT/Claude uploads pending tailored CV with session metadata, returns 'CV info saved', and surfaces immediately in FlowFRU Yes/No detector", async () => {
  const { existsSync, mkdtempSync, rmSync } = await import("node:fs");
  const os = await import("node:os");
  const { NextRequest } = await import("next/server");
  const { launchWebAiPrompt } = await import("../src/lib/extension-connect-handoff");
  const {
    createInMemorySupabaseStore,
    seedAuthUser,
  } = await import("./helpers/in-memory-supabase");
  const { generateExtensionToken } = await import("../src/lib/extension-auth");
  const { handleGetExtensionHealth } = await import("../src/lib/extension-api-handler");
  const {
    handleAcceptPendingTailoredCv,
    handleGetPendingTailoredCv,
    handlePostExtensionPendingTailoredCv,
  } = await import("../src/lib/pending-tailored-cv-handler");
  const { createPendingTailoredCvDetector } = await import(
    "../src/lib/pending-tailored-cv-client"
  );
  const { createBackgroundController } = await import(
    "../extension/lib/background-controller.js"
  );
  const { saveConsentState } = await import("../extension/lib/storage.js");
  const { extractWebAiOutputFromPage } = await import(
    "../extension/lib/web-ai-capture.js"
  );
  const bridgeMod: any = await import("../extension/connect-bridge.js");
  const { createConnectBridge } = bridgeMod.default ?? bridgeMod;

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "mateo.e2e@flowfru.mx",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole() as any;
  const userClient = store.asUser(user.id) as any;

  const token = generateExtensionToken();
  await serviceClient.from("extension_tokens").insert({
    user_id: user.id,
    label: "Chrome Right Drawer",
    token_hash: token.hash,
    token_prefix: token.prefix,
  });

  const baseStructured = {
    contact: {
      fullName: "Mateo Silva",
      email: "mateo.e2e@flowfru.mx",
      phone: "+52 55 1111 2222",
      location: "Roma Norte, CDMX",
      linkedin: "linkedin.com/in/mateo-silva",
      website: "https://mateosilva.dev",
    },
    summary: "Analytics Engineer building SQL and dbt models.",
    skills: ["SQL", "Python", "dbt"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Analytics Engineer",
        company: "Clip",
        location: "Mexico City",
        startDate: "2022-01",
        endDate: "Present",
        current: true,
        bullets: ["Maintained weekly payment reconciliation SQL queries."],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Computer Science",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [],
    certifications: [
      {
        id: "cert-1",
        name: "SnowPro Core",
        issuer: "Snowflake",
        issueDate: "2024",
      },
    ],
    languages: [
      { language: "Spanish", general: "Native" },
      { language: "English", general: "C1" },
    ],
  };

  const baseInsert = await serviceClient
    .from("resume_profiles")
    .insert({
      user_id: user.id,
      name: "Master Analytics CV",
      target_role: "Analytics Engineer",
      content: "# Mateo Silva\nAnalytics Engineer building SQL and dbt models.",
      structured_content: baseStructured,
      parsed_skills: baseStructured.skills,
      is_active: true,
      is_master: true,
    })
    .select("*")
    .single();
  assert.equal(baseInsert.error, null);
  const baseProfileId = baseInsert.data.id as string;

  const flowFruOrigin = "https://flowfru.com";
  const extensionOrigin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
  const localData = new Map<string, unknown>();
  const sessionData = new Map<string, unknown>();
  const makeArea = (m: Map<string, unknown>, withAccess = false) => ({
    async get(keys?: string | string[] | null) {
      if (!keys) return Object.fromEntries(m.entries());
      if (typeof keys === "string") return m.has(keys) ? { [keys]: m.get(keys) } : {};
      const out: Record<string, unknown> = {};
      for (const k of keys) if (m.has(k)) out[k] = m.get(k);
      return out;
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) m.set(k, v);
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) m.delete(k);
    },
    async clear() {
      m.clear();
    },
    ...(withAccess ? { setAccessLevel: async () => {} } : {}),
  });

  const createdTabs: Array<{ id: number; url: string; active: boolean; status: string }> = [];
  const tabDocs = new Map<number, { doc: MockDocument; main: any; sendBtn: any }>();
  let nextTabId = 500;

  let controller: any = null;
  const chromeApi: any = {
    storage: {
      local: makeArea(localData, false),
      session: makeArea(sessionData, true),
    },
    tabs: {
      create: async ({ url, active = true }: { url: string; active?: boolean }) => {
        const tab = { id: nextTabId++, url, active, status: "loading" };
        createdTabs.push(tab);
        const doc = new MockDocument(url);
        const main = el("main");
        const composer = url.includes("chatgpt.com")
          ? new MockReactInput("textarea", { id: "prompt-textarea" })
          : el("div", {
              contenteditable: "true",
              role: "textbox",
              class: url.includes("claude.ai") ? "ProseMirror" : "",
            });
        const sendBtn = el("button", { type: "button", textContent: "Send" });
        main.appendChild(
          url.includes("gemini.google.com") ? el("rich-textarea", {}, [composer]) : composer
        );
        main.appendChild(sendBtn);
        doc.body.appendChild(main);
        tabDocs.set(tab.id, { doc, main, sendBtn });
        return { ...tab };
      },
      query: async () => [...createdTabs],
    },
    scripting: {
      executeScript: async ({
        target,
        func,
        args = [],
      }: {
        target: { tabId: number };
        func: (...fnArgs: any[]) => any;
        args?: any[];
      }) => {
        const entry = tabDocs.get(target.tabId);
        if (!entry) throw new Error("Missing synthetic tab doc");
        const prevDoc = (globalThis as any).document;
        (globalThis as any).document = entry.doc;
        try {
          const result = await func(...args);
          return [{ result }];
        } finally {
          if (prevDoc === undefined) {
            delete (globalThis as any).document;
          } else {
            (globalThis as any).document = prevDoc;
          }
        }
      },
    },
    runtime: {
      sendMessage: (msg: any, cb?: (res: any) => void) => {
        const p = controller.handleMessage(msg, {
          url: `${flowFruOrigin}/dashboard`,
          tab: { id: 1, url: `${flowFruOrigin}/dashboard` },
        });
        if (typeof cb === "function") {
          p.then(cb);
          return undefined;
        }
        return p;
      },
    },
  };

  const fetchImpl = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const req = new NextRequest(url, {
      method: init?.method || "GET",
      headers: {
        ...(init?.headers as Record<string, string>),
        origin: extensionOrigin,
      },
      body: init?.body as string | undefined,
    });
    if (url.endsWith("/api/extension/health")) {
      return handleGetExtensionHealth(req, { supabase: serviceClient });
    }
    if (url.endsWith("/api/extension/pending-tailored-cv")) {
      return handlePostExtensionPendingTailoredCv(req, { supabase: serviceClient });
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  controller = createBackgroundController({ chromeApi, fetchImpl });
  await saveConsentState(chromeApi, { consentAccepted: true, eeoAutofillOptIn: false });
  const connRes = await controller.handleMessage({
    type: "CONNECT_TOKEN",
    payload: { appBaseUrl: flowFruOrigin, token: token.plaintext },
  });
  assert.equal(connRes.ok, true);

  // Install connect-bridge on mock FlowFRU window
  const winListeners = new Map<string, Array<(evt: any) => void>>();
  const mockWin: any = {
    location: { origin: flowFruOrigin, pathname: "/dashboard", href: `${flowFruOrigin}/dashboard` },
    addEventListener(type: string, cb: (evt: any) => void) {
      const list = winListeners.get(type) ?? [];
      list.push(cb);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, cb: (evt: any) => void) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(cb);
      if (idx >= 0) list.splice(idx, 1);
    },
    postMessage(data: unknown, targetOrigin: string) {
      for (const cb of [...(winListeners.get("message") ?? [])]) {
        cb({ source: mockWin, origin: targetOrigin, data });
      }
    },
    dispatchEvent(evt: Event) {
      for (const cb of [...(winListeners.get(evt.type) ?? [])]) cb(evt);
      return true;
    },
  };
  createConnectBridge({ win: mockWin, extApi: chromeApi }).install();

  const providers = [
    {
      id: "gemini" as const,
      company: "Nubank",
      title: "Staff Analytics Engineer",
      appendAssistantJson: (main: any, jsonText: string) => {
        main.appendChild(
          el("model-response", {}, [
            el("pre", {}, [el("code", { textContent: `\`\`\`json\n${jsonText}\n\`\`\`` })]),
          ])
        );
      },
    },
    {
      id: "chatgpt" as const,
      company: "Kavak",
      title: "Lead Analytics Engineer",
      appendAssistantJson: (main: any, jsonText: string) => {
        main.appendChild(
          el("div", { "data-message-author-role": "assistant" }, [
            el("pre", {}, [el("code", { class: "language-json", textContent: jsonText })]),
          ])
        );
      },
    },
    {
      id: "claude" as const,
      company: "Mercado Libre",
      title: "Principal Data Engineer",
      appendAssistantJson: (main: any, jsonText: string) => {
        main.appendChild(
          el("div", { "data-testid": "assistant-message" }, [
            el("pre", {}, [el("code", { textContent: `\`\`\`json\n${jsonText}\n\`\`\`` })]),
          ])
        );
      },
    },
  ];

  let lastPendingId = "";

  for (const prov of providers) {
    const launchRes = await launchWebAiPrompt({
      targetWindow: mockWin,
      clipboard: { async writeText() {} },
      providerId: prov.id,
      prompt: `Tailor resume for ${prov.title} at ${prov.company}`,
      depth: "deep",
      baseProfileId,
      job: { title: prov.title, company: prov.company },
      timeoutMs: 250,
    });
    assert.equal(launchRes.handledByExtension, true);

    const tab = createdTabs[createdTabs.length - 1];
    tab.status = "complete";
    const pasteRes = await controller.handleTabUpdated(tab.id, { status: "complete" }, { ...tab });
    assert.equal(pasteRes.ok, true);
    assert.equal(pasteRes.pasted, true);

    const { doc, main, sendBtn } = tabDocs.get(tab.id)!;
    assert.equal(sendBtn.clickCount, 0, `${prov.id} Send button must NEVER be clicked`);

    // Before AI outputs closing JSON -> extraction fails with actionable feedback
    const preExtract = extractWebAiOutputFromPage(doc, tab.url);
    assert.equal(preExtract.ok, false);

    // AI finishes chat and outputs PII-free closing JSON block
    const closingJson = JSON.stringify({
      assistantReply: `Tailored your CV for ${prov.title} at ${prov.company}.`,
      newCareerMemories: [
        {
          kind: "experience_story",
          title: `${prov.company} Reconciliation Pipeline Optimization`,
          linkedCompany: "Clip",
          linkedRole: "Senior Analytics Engineer",
          context: "Daily settlement SQL queries lagged behind finance SLA.",
          actionsAndDecisions: "Refactored reconciliation models into incremental dbt tables.",
          verifiedMetrics: [{ value: "58%", label: "faster settlement close", timeframe: "2025" }],
          skills: ["SQL", "dbt", "Snowflake"],
        },
      ],
      tailoredResume: {
        summary: `Analytics Engineer targeting ${prov.title} at ${prov.company} with SQL, Python, and dbt.`,
        skills: ["SQL", "Python", "dbt", "Snowflake"],
        experience: [
          {
            id: "exp-1",
            title: "Senior Analytics Engineer",
            company: "Clip",
            location: "Mexico City",
            startDate: "2022-01",
            endDate: "Present",
            current: true,
            bullets: [
              "Refactored payment reconciliation SQL queries into incremental dbt models, cutting settlement close time by 58%.",
            ],
          },
        ],
        projects: [],
      },
    });

    prov.appendAssistantJson(main, closingJson);

    // Candidate clicks "Finish and upload to your profile" -> extract + UPLOAD_PENDING_TAILORED_CV
    const extracted: Record<string, any> = extractWebAiOutputFromPage(doc, tab.url);
    assert.equal(extracted.ok, true, `Extraction failed on ${prov.id}`);
    assert.equal(extracted.summary.hasTailoredResume, true);
    assert.equal(extracted.summary.memoryCount, 1);

    const uploadRes = await controller.handleMessage(
      {
        type: "UPLOAD_PENDING_TAILORED_CV",
        payload: {
          tabId: tab.id,
          rawOutput: extracted.rawJson,
          sourceProvider: prov.id,
          sourceUrl: tab.url,
        },
      },
      { tab: { id: tab.id, url: tab.url } }
    );

    assert.equal(uploadRes.ok, true, `Upload failed on ${prov.id}: ${uploadRes.error}`);
    assert.equal(uploadRes.message, "CV info saved");
    assert.equal(uploadRes.memoryCount, 1);
    assert.equal(uploadRes.pending.sourceProvider, prov.id);
    assert.equal(uploadRes.pending.baseResumeProfileId, baseProfileId);
    assert.equal(uploadRes.pending.jobTitle, prov.title);
    assert.equal(uploadRes.pending.jobCompany, prov.company);
    assert.equal(uploadRes.pending.suggestedName, `${prov.title} — ${prov.company}`);
    lastPendingId = uploadRes.pending.id;
  }

  // Hard invariant: Resume Profiles & Career Memory in DB were NOT mutated during pending uploads
  assert.equal(store.tables.resume_profiles.length, 1);
  assert.equal(store.tables.career_memories.length, 0);
  assert.equal(store.tables.pending_tailored_cvs.length, 3);

  // Hard invariant: Zero resume/memory content leaked to chrome.storage.local
  const localDump = JSON.stringify(Object.fromEntries(localData.entries()));
  assert.ok(!localDump.includes("Reconciliation Pipeline"));
  assert.ok(!localDump.includes("Mercado Libre"));

  // Returning to FlowFRU -> PendingTailoredCvDetector immediately surfaces latest pending CV for 1-click Yes/No!
  let detectedPending: any = null;
  let detectedCount = 0;
  const detector = createPendingTailoredCvDetector({
    intervalMs: 0,
    targetWindow: null,
    targetDocument: null,
    fetchLatest: async () => {
      const res = await handleGetPendingTailoredCv(
        new Request(`${flowFruOrigin}/api/pending-tailored-cv`),
        { supabase: userClient }
      );
      return (await res.json()) as any;
    },
    onPending: (pending, count) => {
      detectedPending = pending;
      detectedCount = count;
    },
  });
  detector.start();
  await new Promise((r) => setTimeout(r, 15));
  detector.stop();

  assert.ok(detectedPending, "FlowFRU detector must immediately surface uploaded pending tailored CV");
  assert.equal(detectedPending.id, lastPendingId);
  assert.equal(detectedPending.sourceProvider, "claude");
  assert.equal(detectedPending.suggestedName, "Principal Data Engineer — Mercado Libre");
  assert.equal(detectedCount, 3);

  // Clicking Yes activates it, re-attaches locked contact/education/certifications/languages, and verifies Career Memory
  const acceptRes = await handleAcceptPendingTailoredCv(
    new Request(`${flowFruOrigin}/api/pending-tailored-cv/${lastPendingId}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    lastPendingId,
    { supabase: userClient }
  );
  assert.equal(acceptRes.status, 200);
  const acceptedBody = (await acceptRes.json()) as any;
  assert.equal(acceptedBody.accepted, true);
  assert.equal(acceptedBody.savedProfile.isActive, true);
  assert.equal(acceptedBody.savedProfile.structuredContent.contact.fullName, "Mateo Silva");
  assert.equal(acceptedBody.savedProfile.structuredContent.contact.email, "mateo.e2e@flowfru.mx");
  assert.equal(acceptedBody.savedProfile.structuredContent.education[0].school, "UNAM");
  assert.equal(acceptedBody.savedMemories.length, 1);
  assert.equal(acceptedBody.savedMemories[0].status, "verified");

  // Drawer UI & build verification
  const popupHtml = readFileSync(path.join(EXTENSION_DIR, "popup.html"), "utf8");
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");

  assert.ok(popupHtml.includes('id="panel-web-ai"'));
  assert.ok(popupHtml.includes('id="btn-capture-web-ai"'));
  assert.ok(
    popupHtml.includes("Finish and upload to your profile"),
    "Drawer UI must display Finish and upload to your profile button on Web AI tabs"
  );
  assert.ok(popupJs.includes("UPLOAD_PENDING_TAILORED_CV"));
  assert.ok(popupJs.includes("CV info saved"));
  assert.ok(popupJs.includes("CAPTURE_WEB_AI"));
  const bgControllerJs = readFileSync(
    path.join(EXTENSION_DIR, "lib", "background-controller.js"),
    "utf8"
  );
  assert.ok(bgControllerJs.includes("extractWebAiOutputFromPage"));

  const { buildExtensionTargets } = await import("../scripts/build-extension");
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "flowfru-t113-build-"));
  try {
    const built = buildExtensionTargets({ sourceDir: EXTENSION_DIR, outRootDir: tempRoot });
    for (const dir of [built.chromeDir, built.firefoxDir]) {
      assert.ok(existsSync(path.join(dir, "manifest.json")));
      assert.ok(existsSync(path.join(dir, "connect-bridge.js")));
      assert.ok(existsSync(path.join(dir, "popup.html")));
      assert.ok(existsSync(path.join(dir, "popup.js")));
      assert.ok(existsSync(path.join(dir, "lib", "web-ai-capture.js")));
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("Ticket #113 Regression (Spec c.1): candidate-ticked selectedKeywords flow from launchWebAiPrompt through extension upload to pending tailored CV & Yes activation without being stripped, while unticked skills are still rejected", async () => {
  const { NextRequest } = await import("next/server");
  const { launchWebAiPrompt } = await import("../src/lib/extension-connect-handoff");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );
  const { generateExtensionToken } = await import("../src/lib/extension-auth");
  const { handleGetExtensionHealth } = await import("../src/lib/extension-api-handler");
  const {
    handleAcceptPendingTailoredCv,
    handlePostExtensionPendingTailoredCv,
  } = await import("../src/lib/pending-tailored-cv-handler");
  const { createBackgroundController } = await import(
    "../extension/lib/background-controller.js"
  );
  const { saveConsentState } = await import("../extension/lib/storage.js");
  const bridgeMod: any = await import("../extension/connect-bridge.js");
  const { createConnectBridge } = bridgeMod.default ?? bridgeMod;

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "keywords.e2e@flowfru.mx",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole() as any;
  const userClient = store.asUser(user.id) as any;

  const token = generateExtensionToken();
  await serviceClient.from("extension_tokens").insert({
    user_id: user.id,
    label: "Chrome Right Drawer",
    token_hash: token.hash,
    token_prefix: token.prefix,
  });

  const baseStructured = {
    contact: {
      fullName: "Mateo Silva",
      email: "keywords.e2e@flowfru.mx",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
    },
    summary: "Analytics Engineer building SQL and dbt data pipelines.",
    skills: ["SQL", "Python", "dbt"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Analytics Engineer",
        company: "Clip",
        location: "Mexico City",
        startDate: "2022-01",
        endDate: "Present",
        current: true,
        bullets: ["Built core financial reporting pipelines in SQL and dbt."],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Computer Science",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [],
    certifications: [],
    languages: [{ language: "Spanish", general: "Native" }],
  };

  const baseInsert = await serviceClient
    .from("resume_profiles")
    .insert({
      user_id: user.id,
      name: "Master Analytics CV",
      target_role: "Senior Analytics Engineer",
      content: "# Mateo Silva\nAnalytics Engineer",
      structured_content: baseStructured,
      parsed_skills: baseStructured.skills,
      is_active: true,
      is_master: true,
    })
    .select("*")
    .single();
  assert.equal(baseInsert.error, null);
  const baseProfileId = baseInsert.data.id as string;

  const localData = new Map<string, unknown>();
  const sessionData = new Map<string, unknown>();
  const makeArea = (m: Map<string, unknown>, withAccess = false) => ({
    async get(keys?: string | string[] | null) {
      if (!keys) return Object.fromEntries(m.entries());
      if (typeof keys === "string") return m.has(keys) ? { [keys]: m.get(keys) } : {};
      const out: Record<string, unknown> = {};
      for (const k of keys) if (m.has(k)) out[k] = m.get(k);
      return out;
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) m.set(k, v);
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) m.delete(k);
    },
    async clear() {
      m.clear();
    },
    ...(withAccess ? { setAccessLevel: async () => {} } : {}),
  });

  const flowFruOrigin = "http://localhost:3000";
  const extensionOrigin = "chrome-extension://abcdefghijklmnop";
  const createdTabs: Array<{ id: number; url: string; active: boolean; status: string }> = [];
  let nextTabId = 700;
  let controller: any = null;

  const chromeApi: any = {
    storage: {
      local: makeArea(localData, false),
      session: makeArea(sessionData, true),
    },
    tabs: {
      create: async ({ url, active = true }: { url: string; active?: boolean }) => {
        const tab = { id: nextTabId++, url, active, status: "loading" };
        createdTabs.push(tab);
        return { ...tab };
      },
      query: async () => [...createdTabs],
    },
    runtime: {
      sendMessage: (msg: any, cb?: (res: any) => void) => {
        const p = controller.handleMessage(msg, {
          url: `${flowFruOrigin}/dashboard`,
          tab: { id: 1, url: `${flowFruOrigin}/dashboard` },
        });
        if (typeof cb === "function") {
          p.then(cb);
          return undefined;
        }
        return p;
      },
    },
  };

  const fetchImpl = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const req = new NextRequest(url, {
      method: init?.method || "GET",
      headers: {
        ...(init?.headers as Record<string, string>),
        origin: extensionOrigin,
      },
      body: init?.body as string | undefined,
    });
    if (url.endsWith("/api/extension/health")) {
      return handleGetExtensionHealth(req, { supabase: serviceClient });
    }
    if (url.endsWith("/api/extension/pending-tailored-cv")) {
      return handlePostExtensionPendingTailoredCv(req, { supabase: serviceClient });
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  controller = createBackgroundController({ chromeApi, fetchImpl });
  await saveConsentState(chromeApi, { consentAccepted: true, eeoAutofillOptIn: false });
  const connRes = await controller.handleMessage({
    type: "CONNECT_TOKEN",
    payload: { appBaseUrl: flowFruOrigin, token: token.plaintext },
  });
  assert.equal(connRes.ok, true);

  const winListeners = new Map<string, Array<(evt: any) => void>>();
  const mockWin: any = {
    location: { origin: flowFruOrigin, pathname: "/dashboard", href: `${flowFruOrigin}/dashboard` },
    addEventListener(type: string, cb: (evt: any) => void) {
      const list = winListeners.get(type) ?? [];
      list.push(cb);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, cb: (evt: any) => void) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(cb);
      if (idx >= 0) list.splice(idx, 1);
    },
    postMessage(data: unknown, targetOrigin: string) {
      for (const cb of [...(winListeners.get("message") ?? [])]) {
        cb({ source: mockWin, origin: targetOrigin, data });
      }
    },
    dispatchEvent(evt: Event) {
      for (const cb of [...(winListeners.get(evt.type) ?? [])]) cb(evt);
      return true;
    },
  };
  createConnectBridge({ win: mockWin, extApi: chromeApi }).install();

  // Candidate ticked Snowflake & Airflow in Keyword Checklist (neither is on base CV)
  const launchRes = await launchWebAiPrompt({
    targetWindow: mockWin,
    clipboard: { async writeText() {} },
    providerId: "gemini",
    prompt: "Tailor resume with Snowflake and Airflow.",
    depth: "quick",
    baseProfileId,
    selectedKeywords: ["Snowflake", "Airflow"],
    job: { title: "Staff Analytics Engineer", company: "Nubank" },
    timeoutMs: 250,
  });
  assert.equal(launchRes.handledByExtension, true);

  const tab = createdTabs[0];
  assert.ok(tab);

  // Verify selectedKeywords stored ONLY in RAM session, never chrome.storage.local
  const localDump = JSON.stringify(Object.fromEntries(localData.entries()));
  assert.ok(!localDump.includes("Snowflake"), "selectedKeywords must never leak to chrome.storage.local");

  const closingJson = JSON.stringify({
    assistantReply: "Added your ticked Snowflake and Airflow skills.",
    newCareerMemories: [],
    tailoredResume: {
      summary: "Analytics Engineer building Snowflake, Airflow, SQL, and dbt data pipelines.",
      // Includes ticked Snowflake + Airflow AND one unticked hallucinated skill ("Rust")
      skills: ["Snowflake", "Airflow", "SQL", "Python", "dbt", "Rust"],
      experience: [
        {
          id: "exp-1",
          bullets: [
            "Built core financial reporting pipelines in SQL, dbt, Snowflake, and Airflow.",
          ],
        },
      ],
      projects: [],
    },
  });

  const uploadRes = await controller.handleMessage(
    {
      type: "UPLOAD_PENDING_TAILORED_CV",
      payload: {
        tabId: tab.id,
        rawOutput: closingJson,
        sourceProvider: "gemini",
        sourceUrl: tab.url,
      },
    },
    { tab: { id: tab.id, url: tab.url } }
  );

  assert.equal(uploadRes.ok, true, `Upload failed: ${uploadRes.error}`);
  const pendingSkills: string[] = uploadRes.pending.tailoredResume.skills;
  assert.ok(
    pendingSkills.includes("Snowflake"),
    `Expected ticked keyword "Snowflake" to be preserved, got: ${JSON.stringify(pendingSkills)}`
  );
  assert.ok(
    pendingSkills.includes("Airflow"),
    `Expected ticked keyword "Airflow" to be preserved, got: ${JSON.stringify(pendingSkills)}`
  );
  assert.ok(
    !pendingSkills.includes("Rust"),
    `Expected unticked hallucinated skill "Rust" to be stripped, got: ${JSON.stringify(pendingSkills)}`
  );
  assert.ok(
    uploadRes.pending.tailoredResume.experience[0].bullets[0].includes("Snowflake"),
    "Bullet using candidate-ticked keyword must not be reverted"
  );

  // Confirm Yes activation preserves ticked skills + locked biographical fields
  const acceptRes = await handleAcceptPendingTailoredCv(
    new Request(`${flowFruOrigin}/api/pending-tailored-cv/${uploadRes.pending.id}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    uploadRes.pending.id,
    { supabase: userClient }
  );
  assert.equal(acceptRes.status, 200);
  const acceptedBody = (await acceptRes.json()) as any;
  assert.ok(acceptedBody.savedProfile.structuredContent.skills.includes("Snowflake"));
  assert.ok(acceptedBody.savedProfile.structuredContent.skills.includes("Airflow"));
  assert.ok(!acceptedBody.savedProfile.structuredContent.skills.includes("Rust"));
  assert.ok(acceptedBody.savedProfile.parsedSkills.includes("Snowflake"));
  assert.equal(acceptedBody.savedProfile.structuredContent.contact.fullName, "Mateo Silva");
  assert.equal(acceptedBody.savedProfile.structuredContent.education[0].school, "UNAM");
});

test("Ticket #113 Regression (Spec c.2): MV3 slow-wake launch ACK (>250ms) and cold-wake retry succeed without duplicate fallback tabs, while absent extension still falls back cleanly", async () => {
  const handoffMod: any = await import("../src/lib/extension-connect-handoff");
  const { launchWebAiPrompt, DEFAULT_LAUNCH_ACK_TIMEOUT_MS } = handoffMod;
  const bridgeMod: any = await import("../extension/connect-bridge.js");
  const { createConnectBridge } = bridgeMod.default ?? bridgeMod;

  assert.equal(
    DEFAULT_LAUNCH_ACK_TIMEOUT_MS,
    1500,
    "DEFAULT_LAUNCH_ACK_TIMEOUT_MS must be raised to 1500ms to accommodate MV3 service worker wake + tabs.create"
  );

  const flowFruOrigin = "http://localhost:3000";

  function createMockFlowFruWindow() {
    const winListeners = new Map<string, Array<(evt: any) => void>>();
    const fallbackOpenedUrls: string[] = [];
    const mockWin: any = {
      location: { origin: flowFruOrigin, pathname: "/dashboard", href: `${flowFruOrigin}/dashboard` },
      addEventListener(type: string, cb: (evt: any) => void) {
        const list = winListeners.get(type) ?? [];
        list.push(cb);
        winListeners.set(type, list);
      },
      removeEventListener(type: string, cb: (evt: any) => void) {
        const list = winListeners.get(type);
        if (!list) return;
        const idx = list.indexOf(cb);
        if (idx >= 0) list.splice(idx, 1);
      },
      postMessage(data: unknown, targetOrigin: string) {
        for (const cb of [...(winListeners.get("message") ?? [])]) {
          cb({ source: mockWin, origin: targetOrigin, data });
        }
      },
      dispatchEvent(evt: Event) {
        for (const cb of [...(winListeners.get(evt.type) ?? [])]) cb(evt);
        return true;
      },
      open(url: string) {
        fallbackOpenedUrls.push(url);
        return {};
      },
    };
    return { mockWin, fallbackOpenedUrls };
  }

  // 1. Slow MV3 service worker wake (320ms > old 220ms timeout) succeeds with default timeout and opens ZERO fallback tabs
  {
    const { mockWin, fallbackOpenedUrls } = createMockFlowFruWindow();
    let launchCalls = 0;
    const slowExtApi = {
      runtime: {
        sendMessage: (msg: any, cb?: (res: any) => void) => {
          const respond = async () => {
            if (msg?.type === "SHOULD_AUTO_PAIR") {
              return { ok: true, shouldPair: false };
            }
            if (msg?.type === "LAUNCH_WEB_AI_PROMPT") {
              launchCalls += 1;
              await new Promise((r) => setTimeout(r, 320));
              return { ok: true, handled: true, tabId: 801, requestId: msg.payload?.requestId };
            }
            return { ok: false };
          };
          const p = respond();
          if (typeof cb === "function") {
            p.then(cb);
            return undefined;
          }
          return p;
        },
      },
    };
    createConnectBridge({ win: mockWin, extApi: slowExtApi }).install();

    const res = await launchWebAiPrompt({
      targetWindow: mockWin,
      clipboard: { async writeText() {} },
      providerId: "claude",
      prompt: "Slow MV3 wake prompt",
      depth: "quick",
    });

    assert.equal(res.handledByExtension, true, "Slow 320ms MV3 wake must still ACK cleanly");
    assert.equal(res.openedFallbackTab, false);
    assert.equal(res.showInlinePasteFallback, false);
    assert.equal(fallbackOpenedUrls.length, 0, "No duplicate fallback tab may open");
    assert.equal(launchCalls, 1, "Launch message must be sent once");
  }

  // 2. Cold MV3 service worker transient first-message disconnect retries once cleanly and succeeds
  {
    const { mockWin, fallbackOpenedUrls } = createMockFlowFruWindow();
    let attempts = 0;
    const coldWakeExtApi = {
      runtime: {
        sendMessage: (msg: any, cb?: (res: any) => void) => {
          const respond = async () => {
            if (msg?.type === "SHOULD_AUTO_PAIR") {
              return { ok: true, shouldPair: false };
            }
            if (msg?.type === "LAUNCH_WEB_AI_PROMPT") {
              attempts += 1;
              if (attempts === 1) {
                throw new Error("Could not establish connection. Receiving end does not exist.");
              }
              return { ok: true, handled: true, tabId: 802, requestId: msg.payload?.requestId };
            }
            return { ok: false };
          };
          const p = respond();
          if (typeof cb === "function") {
            p.then(cb).catch(() => cb(undefined));
            return undefined;
          }
          return p;
        },
      },
    };
    createConnectBridge({ win: mockWin, extApi: coldWakeExtApi }).install();

    const res = await launchWebAiPrompt({
      targetWindow: mockWin,
      clipboard: { async writeText() {} },
      providerId: "chatgpt",
      prompt: "Cold MV3 wake retry prompt",
      depth: "deep",
    });

    assert.equal(attempts, 2, "Bridge should retry once after transient cold-SW runtime error");
    assert.equal(res.handledByExtension, true);
    assert.equal(res.openedFallbackTab, false);
    assert.equal(fallbackOpenedUrls.length, 0);
  }

  // 3. Absent extension (no connect-bridge installed) falls back cleanly with fast ackTimeoutMs option
  {
    const { mockWin, fallbackOpenedUrls } = createMockFlowFruWindow();
    const res = await launchWebAiPrompt({
      targetWindow: mockWin,
      clipboard: { async writeText() {} },
      providerId: "gemini",
      prompt: "No extension installed prompt",
      depth: "quick",
      ackTimeoutMs: 40,
    });

    assert.equal(res.handledByExtension, false);
    assert.equal(res.openedFallbackTab, true);
    assert.equal(res.showInlinePasteFallback, true);
    assert.deepEqual(fallbackOpenedUrls, ["https://gemini.google.com/app"]);
  }
});
