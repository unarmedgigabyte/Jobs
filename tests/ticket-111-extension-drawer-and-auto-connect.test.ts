import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { MockDocument } from "./helpers/synthetic-dom";

const EXTENSION_DIR = path.join(process.cwd(), "extension");

test("Ticket #111 Slice 1: Chrome and Firefox MV3 manifests synchronize metadata, permissions, all-route FlowFRU bridge, Web AI hosts, web_accessible_resources, and cross-browser build outputs", async () => {
  const chromeManifest = JSON.parse(
    readFileSync(path.join(EXTENSION_DIR, "manifest.json"), "utf8")
  ) as Record<string, any>;
  const firefoxManifest = JSON.parse(
    readFileSync(path.join(EXTENSION_DIR, "manifest.firefox.json"), "utf8")
  ) as Record<string, any>;

  // Synchronized metadata across Chrome and Firefox
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(firefoxManifest.manifest_version, 3);
  assert.equal(chromeManifest.name, firefoxManifest.name);
  assert.equal(chromeManifest.version, firefoxManifest.version);
  assert.equal(chromeManifest.description, firefoxManifest.description);

  // Native side_panel / sidebar_action removed in favor of right-docked Shadow DOM drawer (ADR-0009)
  assert.equal(chromeManifest.side_panel, undefined);
  assert.equal(firefoxManifest.sidebar_action, undefined);
  assert.equal(chromeManifest.action?.default_popup, undefined);
  assert.equal(firefoxManifest.action?.default_popup, undefined);

  // Background contract
  assert.equal(chromeManifest.background?.service_worker, "background.js");
  assert.equal(chromeManifest.background?.type, "module");
  assert.deepEqual(firefoxManifest.background?.scripts, ["background.js"]);
  assert.equal(firefoxManifest.background?.type, "module");
  assert.equal(firefoxManifest.background?.service_worker, undefined);

  // Required minimal permissions including "tabs" (no sidePanel)
  const expectedPermissions = ["activeTab", "scripting", "storage", "tabs"];
  assert.deepEqual([...(chromeManifest.permissions ?? [])].sort(), expectedPermissions);
  assert.deepEqual([...(firefoxManifest.permissions ?? [])].sort(), expectedPermissions);

  const expectedFlowFruOrigins = [
    "http://localhost/*",
    "http://127.0.0.1/*",
    "https://flowfru.com/*",
    "https://*.flowfru.com/*",
    "https://*.vercel.app/*",
  ];
  const expectedWebAiHosts = [
    "https://gemini.google.com/*",
    "https://chatgpt.com/*",
    "https://claude.ai/*",
  ];

  for (const [label, manifest] of [
    ["chrome", chromeManifest],
    ["firefox", firefoxManifest],
  ] as const) {
    const hostPerms: string[] = manifest.host_permissions ?? [];
    for (const required of ["http://*/*", "https://*/*", ...expectedFlowFruOrigins, ...expectedWebAiHosts]) {
      assert.ok(
        hostPerms.includes(required),
        `${label} host_permissions must include ${required}`
      );
    }
    for (const perm of hostPerms) {
      assert.ok(!perm.includes("<all_urls>"), `${label} must use explicit http/https instead of <all_urls>`);
    }

    // All-route FlowFRU connect bridge (not limited to /profile or /settings)
    const contentScripts: Array<{ matches: string[]; js: string[] }> =
      manifest.content_scripts ?? [];
    assert.equal(contentScripts.length, 1);
    assert.deepEqual(contentScripts[0].js, ["connect-bridge.js"]);
    assert.deepEqual([...contentScripts[0].matches].sort(), [...expectedFlowFruOrigins].sort());

    // web_accessible_resources exposes popup.html for the cross-origin extension iframe
    const war: Array<{ resources: string[]; matches: string[] }> =
      manifest.web_accessible_resources ?? [];
    assert.ok(
      war.some(
        (entry) =>
          entry.resources?.includes("popup.html") &&
          entry.matches?.includes("http://*/*") &&
          entry.matches?.includes("https://*/*")
      ),
      `${label} web_accessible_resources must expose popup.html to http/https pages`
    );
  }

  // Build outputs include drawer-host.js and synchronized manifests
  const { buildExtensionTargets } = await import("../scripts/build-extension");
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "flowfru-t111-build-"));
  try {
    const built = buildExtensionTargets({
      sourceDir: EXTENSION_DIR,
      outRootDir: tempRoot,
    });
    for (const targetDir of [built.chromeDir, built.firefoxDir]) {
      assert.ok(existsSync(path.join(targetDir, "manifest.json")));
      assert.ok(existsSync(path.join(targetDir, "drawer-host.js")));
      assert.ok(existsSync(path.join(targetDir, "connect-bridge.js")));
      assert.ok(existsSync(path.join(targetDir, "background.js")));
      assert.ok(existsSync(path.join(targetDir, "popup.html")));
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("Ticket #111 Slice 2: right-docked Shadow DOM drawer hosts an isolated cross-origin extension iframe and falls back cleanly to toolbar popup on restricted pages", async () => {
  const drawerMod: any = await import("../extension/drawer-host.js");
  const { createDrawerHost } = drawerMod.default ?? drawerMod;
  assert.equal(typeof createDrawerHost, "function", "drawer-host.js must export createDrawerHost");

  const doc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/42");
  const winListeners = new Map<string, Array<(evt: any) => void>>();
  const mockWin = {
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
    dispatchEvent(evt: any) {
      for (const cb of [...(winListeners.get(evt.type) ?? [])]) cb(evt);
    },
  };

  const mozPanelUrl = "moz-extension://550e8400-e29b-41d4-a716-446655440000/popup.html";
  const drawer = createDrawerHost({
    doc,
    win: mockWin,
    extApi: {
      runtime: {
        getURL: (rel: string) =>
          `moz-extension://550e8400-e29b-41d4-a716-446655440000/${rel}`,
      },
    },
  });

  // 1. Open mounts a right-docked Shadow DOM host with cross-origin extension iframe
  const openRes = drawer.handleMessage({ type: "FLOWFRU_DRAWER_OPEN" });
  assert.equal(openRes.ok, true);
  assert.equal(openRes.open, true);
  assert.equal(openRes.dockSide, "right");
  assert.equal(openRes.iframeSrc, mozPanelUrl);

  const hosts = doc.querySelectorAll('[data-flowfru-drawer-host="true"]');
  assert.equal(hosts.length, 1);
  const host = hosts[0];
  assert.equal(host.style.position, "fixed");
  assert.equal(host.style.right, "0px");
  assert.equal(host.style.left, "auto");
  assert.ok(host.shadowRoot, "Drawer host must isolate UI inside a ShadowRoot");

  const styleEl = host.shadowRoot.querySelector("style");
  assert.ok(styleEl, "Drawer ShadowRoot must include scoped stylesheet");
  assert.match(styleEl.textContent, /right:\s*0/);

  const iframe = host.shadowRoot.querySelector('[data-flowfru-drawer-iframe="true"]');
  assert.ok(iframe, "Drawer ShadowRoot must mount an extension iframe");
  assert.equal(iframe.tagName, "IFRAME");
  assert.equal(iframe.getAttribute("src"), mozPanelUrl);

  // Zero bearer tokens or PII ever placed on the host page or shadow DOM
  const hostDump = JSON.stringify({
    attrs: Object.fromEntries(host.attributes.entries()),
    text: host.fullText,
    shadowText: host.shadowRoot.children.map((c: any) => c.fullText).join(" "),
  });
  assert.ok(!hostDump.includes("ffru_ext_"));

  // 2. Escape key closes drawer cleanly
  mockWin.dispatchEvent({ type: "keydown", key: "Escape" });
  assert.equal(drawer.isOpen(), false);
  assert.equal(doc.querySelectorAll('[data-flowfru-drawer-host="true"]').length, 0);

  // 3. Toggle opens, renders NO duplicate overlapping host close button over iframe #btn-close-drawer,
  //    and closes cleanly via FLOWFRU_DRAWER_CLOSE (dispatched by #btn-close-drawer in popup.js)
  const toggledOpen = drawer.handleMessage({ type: "FLOWFRU_DRAWER_TOGGLE" });
  assert.equal(toggledOpen.open, true);
  const hostShadow = doc
    .querySelector('[data-flowfru-drawer-host="true"]')
    ?.shadowRoot;
  assert.equal(
    hostShadow?.querySelector('[data-flowfru-drawer-close="true"]'),
    null,
    "Drawer host must not render a duplicate floating close button overlapping iframe #btn-close-drawer"
  );
  assert.equal(
    hostShadow?.querySelector("button"),
    null,
    "Drawer host shell must not inject duplicate overlay buttons over the extension header"
  );
  const popupHtml = readFileSync(path.join(EXTENSION_DIR, "popup.html"), "utf8");
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");
  assert.ok(popupHtml.includes('id="btn-close-drawer"'), "Extension header must expose #btn-close-drawer");
  assert.ok(popupJs.includes('sendBackgroundMessage("CLOSE_DRAWER")'), "#btn-close-drawer must dispatch CLOSE_DRAWER");

  const closedByMsg = drawer.handleMessage({ type: "FLOWFRU_DRAWER_CLOSE" });
  assert.equal(closedByMsg.ok, true);
  assert.equal(closedByMsg.open, false);
  assert.equal(drawer.isOpen(), false);

  // 4. Background controller routes standard tabs to right-drawer and restricted tabs to toolbar popup fallback
  const { createBackgroundController } = await import("../extension/lib/background-controller.js");

  const injectedFiles: Array<{ tabId: number; files: string[] }> = [];
  const tabMessages: Array<{ tabId: number; message: any }> = [];
  const popupSettings: Array<{ tabId?: number; popup: string }> = [];
  let openPopupCalls = 0;
  let injectedTabIds = new Set<number>();
  let blockInjectionForTab = -1;

  const mockExtApi = {
    storage: {
      local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      session: {
        get: async () => ({}),
        set: async () => {},
        remove: async () => {},
        clear: async () => {},
        setAccessLevel: async () => {},
      },
    },
    action: {
      setPopup: async (details: { tabId?: number; popup: string }) => {
        popupSettings.push(details);
      },
      openPopup: async () => {
        openPopupCalls += 1;
      },
    },
    scripting: {
      executeScript: async ({ target, files }: { target: { tabId: number }; files: string[] }) => {
        if (target.tabId === blockInjectionForTab) {
          throw new Error("Cannot access contents of url");
        }
        injectedFiles.push({ tabId: target.tabId, files });
        injectedTabIds.add(target.tabId);
        return [{ result: true }];
      },
    },
    tabs: {
      sendMessage: async (tabId: number, message: any) => {
        tabMessages.push({ tabId, message });
        if (!injectedTabIds.has(tabId)) {
          throw new Error("Receiving end does not exist.");
        }
        return { ok: true, open: message.type !== "FLOWFRU_DRAWER_CLOSE", dockSide: "right" };
      },
      query: async () => [
        { id: 10, url: "https://boards.greenhouse.io/nubank/jobs/42", active: true },
      ],
    },
  };

  const controller = createBackgroundController({ chromeApi: mockExtApi });

  // Standard web page -> injects drawer-host.js and opens right-docked drawer
  const stdRes: Record<string, any> = await controller.toggleDrawerForTab({
    id: 10,
    url: "https://boards.greenhouse.io/nubank/jobs/42",
  });
  assert.equal(stdRes.ok, true);
  assert.equal(stdRes.mode, "right-drawer");
  assert.equal(stdRes.dockSide, "right");
  assert.deepEqual(injectedFiles, [{ tabId: 10, files: ["drawer-host.js"] }]);

  // Second click on same tab -> toggles directly without re-injecting
  const toggleRes: Record<string, any> = await controller.toggleDrawerForTab({
    id: 10,
    url: "https://boards.greenhouse.io/nubank/jobs/42",
  });
  assert.equal(toggleRes.ok, true);
  assert.equal(toggleRes.mode, "right-drawer");
  assert.equal(injectedFiles.length, 1);

  // CLOSE_DRAWER message from embedded iframe closes its host tab drawer
  const closeMsgRes: Record<string, any> = await controller.handleMessage(
    { type: "CLOSE_DRAWER" },
    { tab: { id: 10, url: "https://boards.greenhouse.io/nubank/jobs/42" } }
  );
  assert.equal(closeMsgRes.ok, true);
  assert.ok(
    tabMessages.some((m) => m.tabId === 10 && m.message?.type === "FLOWFRU_DRAWER_CLOSE")
  );

  // Restricted browser pages -> syncActionPopupForTab & toggleDrawerForTab fall back to popup.html
  for (const restrictedUrl of [
    "chrome://extensions",
    "about:newtab",
    "https://chromewebstore.google.com/detail/test",
    "https://addons.mozilla.org/en-US/firefox/",
  ]) {
    const restrictedRes: Record<string, any> = await controller.toggleDrawerForTab({
      id: 99,
      url: restrictedUrl,
    });
    assert.equal(restrictedRes.ok, true);
    assert.equal(restrictedRes.mode, "popup-fallback");
    assert.equal(restrictedRes.reason, "restricted-url");
  }
  assert.ok(popupSettings.some((p) => p.tabId === 99 && p.popup === "popup.html"));
  assert.ok(openPopupCalls >= 4);

  // Blocked injection on an otherwise http/https page -> graceful popup fallback
  blockInjectionForTab = 77;
  const blockedRes: Record<string, any> = await controller.toggleDrawerForTab({
    id: 77,
    url: "https://restricted-host.example/pdf",
  });
  assert.equal(blockedRes.ok, true);
  assert.equal(blockedRes.mode, "popup-fallback");
  assert.equal(blockedRes.reason, "injection-blocked");
  assert.ok(popupSettings.some((p) => p.tabId === 77 && p.popup === "popup.html"));
});

test("Ticket #111 Slice 3: all-route connect bridge fixes Firefox Promise messaging, auto-connects immediately after consent across Vercel/localhost/flowfru origins, defaults to https://flowfru.com, and preserves active-tab resolution", async () => {
  const { NextRequest } = await import("next/server");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );
  const { handlePostExtensionAutoConnect } = await import(
    "@/lib/extension-tokens-handler"
  );
  const { handleGetExtensionHealth } = await import("@/lib/extension-api-handler");
  const { createBackgroundController } = await import(
    "../extension/lib/background-controller.js"
  );
  const { DEFAULT_APP_BASE_URL } = await import("../extension/lib/storage.js");
  const bridgeMod: any = await import("../extension/connect-bridge.js");
  const { createConnectBridge } = bridgeMod.default ?? bridgeMod;

  assert.equal(DEFAULT_APP_BASE_URL, "https://flowfru.com");
  assert.equal(typeof createConnectBridge, "function", "connect-bridge.js must export createConnectBridge");

  // 1. In-memory Supabase user signed in on a Vercel preview FlowFRU deployment
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "mateo.silva@flowfru.mx",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole() as any;
  const userClient = store.asUser(user.id) as any;
  await serviceClient.from("resume_profiles").insert({
    user_id: user.id,
    name: "Staff Data Platform CV",
    target_role: "Staff Data Engineer",
    content: "# Mateo Silva",
    is_active: true,
  });

  const firefoxOrigin = "moz-extension://550e8400-e29b-41d4-a716-446655440000";
  const vercelOrigin = "https://flowfru-preview.vercel.app";

  // Helper to build in-memory extension storage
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

  // Simulate cross-origin cookie block on background fetch (POST /auto-connect returns 401 from background)
  // while same-origin tab fetch includes SameSite=Lax cookies and succeeds!
  const bgFetchImpl = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const req = new NextRequest(url, {
      method: init?.method || "GET",
      headers: {
        ...(init?.headers as Record<string, string>),
        origin: firefoxOrigin,
      },
      body: init?.body as string | undefined,
    });
    if (url.endsWith("/api/extension/auto-connect")) {
      // Cross-origin cookie blocked -> 401 from background service worker
      return handlePostExtensionAutoConnect(req, { supabase: store.asAnon() as never });
    }
    if (url.endsWith("/api/extension/health")) {
      return handleGetExtensionHealth(req, { supabase: serviceClient });
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  let signedInTab = true;
  const tabFetchCalls: Array<{ url: string; credentials?: string }> = [];
  const sameOriginTabFetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    tabFetchCalls.push({ url, credentials: init?.credentials });
    const req = new NextRequest(url, {
      method: init?.method || "GET",
      headers: init?.headers as Record<string, string>,
    });
    if (url.endsWith("/api/extension/auto-connect")) {
      return handlePostExtensionAutoConnect(req, {
        supabase: (signedInTab ? userClient : store.asAnon()) as never,
      });
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  // Simulated open tabs (can be switched dynamically)
  let openTabs: Array<{ id: number; url: string; active: boolean; windowId: number }> = [];
  let bridgeInstance: any = null;

  const mockBrowserApi: any = {
    storage: {
      local: makeArea(localData, false),
      session: makeArea(sessionData, true),
    },
    tabs: {
      query: async (q: { active?: boolean; currentWindow?: boolean } = {}) => {
        if (q.active) return openTabs.filter((t) => t.active);
        return [...openTabs];
      },
      sendMessage: async (tabId: number, msg: any) => {
        if (tabId === 42 && bridgeInstance) {
          return bridgeInstance.handleRuntimeMessage(msg);
        }
        throw new Error("No bridge in tab");
      },
    },
    runtime: {
      // Strict Firefox Promise-only runtime.sendMessage: throws if a callback function is passed!
      sendMessage: (...args: any[]) => {
        if (args.length > 1 && typeof args[1] === "function") {
          throw new TypeError("Incorrect argument types for runtime.sendMessage");
        }
        return controller.handleMessage(args[0], {
          url: `${vercelOrigin}/dashboard`,
          tab: { id: 42, url: `${vercelOrigin}/dashboard` },
        });
      },
    },
  };

  // Expose strict Firefox globalThis.browser during bridge execution
  const prevBrowser = (globalThis as any).browser;
  (globalThis as any).browser = mockBrowserApi;

  const controller = createBackgroundController({
    chromeApi: mockBrowserApi,
    fetchImpl: bgFetchImpl,
  });

  try {
    // 2. When NO FlowFRU tab is open, resolvedAppBaseUrl defaults to https://flowfru.com (not localhost:3000)
    const initialNoTabs: Record<string, any> = await controller.handleMessage({
      type: "GET_STATUS",
    });
    assert.equal(initialNoTabs.ok, true);
    assert.equal(initialNoTabs.resolvedAppBaseUrl, "https://flowfru.com");

    // 3. Open a signed-in FlowFRU tab on /dashboard (Vercel preview origin) and mount connect-bridge
    openTabs = [
      { id: 42, url: `${vercelOrigin}/dashboard`, active: true, windowId: 1 },
    ];
    const postedAcks: Array<{ message: any; origin: string }> = [];
    const winListeners = new Map<string, Array<(evt: any) => void>>();
    const mockBridgeWin = {
      location: {
        origin: vercelOrigin,
        pathname: "/dashboard",
        href: `${vercelOrigin}/dashboard`,
      },
      postMessage(message: any, targetOrigin: string) {
        postedAcks.push({ message, origin: targetOrigin });
      },
      addEventListener(type: string, cb: (evt: any) => void) {
        const list = winListeners.get(type) ?? [];
        list.push(cb);
        winListeners.set(type, list);
      },
      removeEventListener() {},
    };
    bridgeInstance = createConnectBridge({
      win: mockBridgeWin,
      extApi: mockBrowserApi,
      fetchImpl: sameOriginTabFetch,
    });

    // Accepting consent immediately triggers same-origin auto-connect via tab bridge (bypassing cross-origin cookie block!)
    const consentRes: Record<string, any> = await controller.handleMessage({
      type: "SAVE_CONSENT",
      payload: { consentAccepted: true, eeoAutofillOptIn: false },
    });
    assert.equal(consentRes.ok, true);
    assert.equal(consentRes.connected, true);
    assert.equal(consentRes.appBaseUrl, vercelOrigin);
    assert.equal(consentRes.maskedEmail, "m***a@flowfru.mx");
    assert.equal(consentRes.activeResumeTitle, "Staff Data Platform CV");
    assert.ok(
      tabFetchCalls.some(
        (c) =>
          c.url === `${vercelOrigin}/api/extension/auto-connect` &&
          c.credentials === "same-origin"
      ),
      "Tab bridge must mint token via same-origin fetch with credentials: same-origin"
    );

    // 4. Disconnect & wipe suppresses auto-connect; clicking Sign in (PREPARE_AUTH_HANDOFF) clears suppression
    // and completing sign-in on /dashboard triggers automatic all-route bridge pairing under strict Firefox messaging!
    const disconnectRes: Record<string, any> = await controller.handleMessage({
      type: "DISCONNECT_AND_WIPE",
    });
    assert.equal(disconnectRes.connected, false);

    const beforePrep: Record<string, any> = await controller.handleMessage(
      { type: "SHOULD_AUTO_PAIR" },
      { url: `${vercelOrigin}/dashboard` }
    );
    assert.equal(beforePrep.shouldPair, false);

    const prepRes: Record<string, any> = await controller.handleMessage({
      type: "PREPARE_AUTH_HANDOFF",
    });
    assert.equal(prepRes.ok, true);
    assert.equal(prepRes.appBaseUrl, vercelOrigin);

    const autoPairRes = await bridgeInstance.tryAutoPairOnLoad();
    assert.equal(autoPairRes.ok, true);
    assert.equal(autoPairRes.connected, true);

    const statusAfterAutoPair: Record<string, any> = await controller.handleMessage({
      type: "GET_STATUS",
    });
    assert.equal(statusAfterAutoPair.connected, true);
    assert.equal(statusAfterAutoPair.appBaseUrl, vercelOrigin);

    // 5. Manual 1-click handoff works from /settings under strict Firefox Promise-only runtime.sendMessage
    const manualToken = localData.get("extensionToken") as string;
    const ackCountBefore = postedAcks.length;
    await bridgeInstance.forwardHandoff({
      token: manualToken,
      appBaseUrl: vercelOrigin,
      tokenPrefix: manualToken.slice(0, 17),
      label: "Settings Reconnect",
    });
    assert.equal(postedAcks.length, ackCountBefore + 1);
    assert.equal(postedAcks[postedAcks.length - 1].origin, vercelOrigin);
    assert.equal(
      postedAcks[postedAcks.length - 1].message.type,
      "FLOWFRU_EXTENSION_CONNECT_ACK"
    );

    // 6. Spoofed non-FlowFRU origin is still strictly rejected on CONNECT_HANDOFF
    const spoofed: Record<string, any> = await controller.handleMessage(
      {
        type: "CONNECT_HANDOFF",
        payload: { token: manualToken, appBaseUrl: "https://evil.example.com" },
      },
      { url: "https://evil.example.com/dashboard" }
    );
    assert.equal(spoofed.ok, false);
    assert.equal(spoofed.code, "ORIGIN_MISMATCH");

    // 7. Origin detection supports arbitrary localhost/127.0.0.1 ports and flowfru subdomains
    openTabs = [
      { id: 50, url: "https://evil-flowfru.com/dashboard", active: false, windowId: 1 },
      { id: 51, url: "http://127.0.0.1:4123/jobs", active: true, windowId: 1 },
    ];
    const prepLocal: Record<string, any> = await controller.handleMessage({
      type: "PREPARE_AUTH_HANDOFF",
    });
    assert.equal(prepLocal.appBaseUrl, "http://127.0.0.1:4123");

    // 8. Active-tab resolution tracks tab switches cleanly for ATS, External Job, and Web AI tabs
    openTabs = [
      { id: 60, url: "https://boards.greenhouse.io/nubank/jobs/42", active: true, windowId: 1 },
      { id: 61, url: "https://gemini.google.com/app/chat-1", active: false, windowId: 1 },
    ];
    const tab1: Record<string, any> = await controller.handleMessage({ type: "GET_ACTIVE_TAB" });
    assert.equal(tab1.ok, true);
    assert.equal(tab1.tab.id, 60);
    assert.equal(tab1.tab.url, "https://boards.greenhouse.io/nubank/jobs/42");
    assert.equal(tab1.isDrawerEmbedded, false);

    // Switch active tab to Gemini
    openTabs[0].active = false;
    openTabs[1].active = true;
    const tab2: Record<string, any> = await controller.handleMessage({ type: "GET_ACTIVE_TAB" });
    assert.equal(tab2.ok, true);
    assert.equal(tab2.tab.id, 61);
    assert.equal(tab2.tab.url, "https://gemini.google.com/app/chat-1");

    // Embedded drawer iframe resolves its own sender tab reliably
    const embeddedTab: Record<string, any> = await controller.handleMessage(
      { type: "GET_ACTIVE_TAB" },
      { tab: { id: 60, url: "https://boards.greenhouse.io/nubank/jobs/42", windowId: 1 } }
    );
    assert.equal(embeddedTab.ok, true);
    assert.equal(embeddedTab.tab.id, 60);
    assert.equal(embeddedTab.isDrawerEmbedded, true);
  } finally {
    if (prevBrowser === undefined) {
      delete (globalThis as any).browser;
    } else {
      (globalThis as any).browser = prevBrowser;
    }
  }
});

test("Ticket #111 Slice 4: extension UI removes manual URL input in favor of URL-free Sign in / Sign up handoff, and FlowFRU Settings mounts the backup Browser Extension card", async () => {
  const React = (await import("react")).default;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { SettingsWorkspace } = await import(
    "../src/components/settings/SettingsWorkspace"
  );

  (globalThis as { React?: typeof React }).React = React;

  const popupHtml = readFileSync(path.join(EXTENSION_DIR, "popup.html"), "utf8");
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");

  // Manual URL input and hardcoded localhost:3000 override removed from extension UI
  assert.ok(!popupHtml.includes('id="input-app-base-url"'));
  assert.ok(!popupHtml.includes('type="url"'));
  assert.ok(!popupHtml.includes("http://localhost:3000"));
  assert.ok(!popupJs.includes("http://localhost:3000"));
  assert.ok(!popupJs.includes("inputAppBaseUrl"));

  // Clean URL-free signed-out screen with Sign in to FlowFRU + Sign up
  assert.ok(popupHtml.includes('id="btn-sign-in-flowfru"'));
  assert.ok(popupHtml.includes("Sign in to FlowFRU"));
  assert.ok(popupHtml.includes('id="btn-sign-up-flowfru"'));
  assert.ok(popupHtml.includes("Sign up"));
  assert.ok(popupHtml.includes('id="btn-close-drawer"'));

  // popup.js wires auth handoff, background-proxied tab/scripting/autofill, live auto-connect completion, and drawer close
  assert.ok(popupJs.includes("PREPARE_AUTH_HANDOFF"));
  assert.ok(popupJs.includes("/login"));
  assert.ok(popupJs.includes("/signup"));
  assert.ok(popupJs.includes("FLOWFRU_EXTENSION_CONNECTED"));
  assert.ok(popupJs.includes("CLOSE_DRAWER"));
  assert.ok(popupJs.includes("sendRuntimeMessageSafe"));
  assert.ok(popupJs.includes('sendBackgroundMessage("OPEN_TAB"'));
  assert.ok(popupJs.includes('sendBackgroundMessage("SCAN_JOB_POSTING"'));
  assert.ok(popupJs.includes('sendBackgroundMessage("INJECT_AUTOFILL_RUNTIME"'));
  assert.ok(popupJs.includes('sendBackgroundMessage("SEND_TAB_MESSAGE"'));

  // FlowFRU Settings mounts the backup Browser Extension connection status, reconnect, and revoke card
  const settingsConnectedHtml = renderToStaticMarkup(
    React.createElement(SettingsWorkspace, {
      account: {
        email: "mateo@flowfru.mx",
        provider: "google",
        providerLabel: "Google",
        hasPasswordAuth: false,
      },
      initialExtensionTokens: [
        {
          id: "tok-111-1",
          label: "Firefox Right Drawer",
          tokenPrefix: "ffru_ext_11223344",
          lastUsedAt: "2026-12-16T12:00:00.000Z",
          revokedAt: null,
          createdAt: "2026-12-16T10:00:00.000Z",
        },
      ],
    })
  );

  assert.ok(settingsConnectedHtml.includes('id="extension-connection"'));
  assert.match(settingsConnectedHtml, /Browser Extension/);
  assert.match(settingsConnectedHtml, /Connect Extension/);
  assert.match(settingsConnectedHtml, /Firefox Right Drawer/);
  assert.match(settingsConnectedHtml, /Revoke/);
  assert.match(settingsConnectedHtml, /Chrome and Firefox/i);

  const settingsEmptyHtml = renderToStaticMarkup(
    React.createElement(SettingsWorkspace, {
      account: {
        email: "mateo@flowfru.mx",
        provider: "email",
        providerLabel: "Email & Password",
        hasPasswordAuth: true,
      },
      initialExtensionTokens: [],
    })
  );
  assert.ok(settingsEmptyHtml.includes('id="extension-connection"'));
  assert.match(settingsEmptyHtml, /Not connected/i);
  assert.match(settingsEmptyHtml, /Connect Extension/);
});

test("Ticket #111 Slice 5: background worker proxies OPEN_TAB, SCAN_JOB_POSTING, INJECT_AUTOFILL_RUNTIME, SEND_TAB_MESSAGE, and CAPTURE_WEB_AI for unprivileged drawer iframes", async () => {
  const { createBackgroundController } = await import("../extension/lib/background-controller.js");

  const createdTabs: Array<{ url: string; active?: boolean }> = [];
  const executedScripts: Array<{ target: any; files?: string[]; func?: unknown; world?: string }> = [];
  const forwardedTabMessages: Array<{ tabId: number; message: any; options?: any }> = [];

  const mockChromeApi = {
    storage: {
      local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      session: {
        get: async () => ({}),
        set: async () => {},
        remove: async () => {},
        clear: async () => {},
        setAccessLevel: async () => {},
      },
    },
    tabs: {
      create: async (opts: { url: string; active?: boolean }) => {
        createdTabs.push(opts);
        return { id: 88, url: opts.url };
      },
      sendMessage: async (tabId: number, message: any, options?: any) => {
        forwardedTabMessages.push({ tabId, message, options });
        return { ok: true, standardFieldCount: 3, adapterName: "Greenhouse" };
      },
    },
    scripting: {
      executeScript: async (details: any) => {
        executedScripts.push(details);
        if (details.func) {
          return [
            {
              frameId: 0,
              result: {
                title: "Senior Analytics Engineer",
                company: "Nubank",
                location: "Mexico City",
                description: "Build dbt and Snowflake models for credit risk.",
                url: "https://boards.greenhouse.io/nubank/jobs/42",
                source: "greenhouse",
                method: "site-dom",
              },
            },
          ];
        }
        return [
          { frameId: 0, result: true },
          { frameId: 7, result: true },
        ];
      },
    },
  };

  const controller = createBackgroundController({ chromeApi: mockChromeApi });
  const drawerSender = {
    tab: { id: 42, url: "https://boards.greenhouse.io/nubank/jobs/42", windowId: 1 },
  };

  // 1. OPEN_TAB opens Sign in / Sign up / Settings from embedded drawer iframe
  const openRes: Record<string, any> = await controller.handleMessage(
    { type: "OPEN_TAB", payload: { url: "https://flowfru.com/settings" } },
    drawerSender
  );
  assert.equal(openRes.ok, true);
  assert.equal(createdTabs[0].url, "https://flowfru.com/settings");

  // 2. SCAN_JOB_POSTING executes across all frames in background and returns merged job
  const scanRes: Record<string, any> = await controller.handleMessage(
    { type: "SCAN_JOB_POSTING", payload: {} },
    drawerSender
  );
  assert.equal(scanRes.ok, true);
  assert.equal(scanRes.extracted.title, "Senior Analytics Engineer");
  assert.equal(scanRes.extracted.company, "Nubank");
  assert.ok(executedScripts.some((s) => s.target.tabId === 42 && s.target.allFrames === true));

  // 3. INJECT_AUTOFILL_RUNTIME injects MAIN-world bridge + isolated runtime and returns frameIds (incl. ATS iframe)
  const injectRes: Record<string, any> = await controller.handleMessage(
    { type: "INJECT_AUTOFILL_RUNTIME", payload: {} },
    drawerSender
  );
  assert.equal(injectRes.ok, true);
  assert.deepEqual(injectRes.frameIds, [0, 7]);
  assert.ok(executedScripts.some((s) => s.world === "MAIN" && s.files?.includes("lib/main-world-bridge.js")));

  // 4. SEND_TAB_MESSAGE forwards FLOWFRU_AUTOFILL_* to targeted ATS frameId and rejects non-autofill types
  const tabMsgRes: Record<string, any> = await controller.handleMessage(
    {
      type: "SEND_TAB_MESSAGE",
      payload: { tabId: 42, frameId: 7, messageType: "FLOWFRU_AUTOFILL_SCAN", messagePayload: {} },
    },
    drawerSender
  );
  assert.equal(tabMsgRes.ok, true);
  assert.equal(tabMsgRes.standardFieldCount, 3);
  assert.equal(forwardedTabMessages[0].options?.frameId, 7);

  const blockedMsgRes: Record<string, any> = await controller.handleMessage(
    {
      type: "SEND_TAB_MESSAGE",
      payload: { tabId: 42, messageType: "ARBITRARY_MSG", messagePayload: {} },
    },
    drawerSender
  );
  assert.equal(blockedMsgRes.ok, false);
  assert.equal(blockedMsgRes.code, "FORBIDDEN_TAB_MESSAGE");
});
