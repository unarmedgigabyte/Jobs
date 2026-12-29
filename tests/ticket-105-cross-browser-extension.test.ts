import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import {
  handleExtensionOptions,
  isAllowedExtensionOrigin,
  withExtensionCors,
  generateExtensionToken,
} from "@/lib/extension-auth";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

import {
  MockDocument,
  MockReactInput,
  createMockDataTransferCtor,
  createMockFileCtor,
  el,
} from "./helpers/synthetic-dom";

const EXTENSION_DIR = path.join(process.cwd(), "extension");

function makeOptionsRequest(url: string, origin: string): NextRequest {
  return new NextRequest(url, {
    method: "OPTIONS",
    headers: { origin },
  });
}

test("Ticket #105 Slice 1: CORS allowlist accepts both chrome-extension:// and moz-extension:// origins and rejects invalid origins", () => {
  const chromeOrigin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
  const firefoxOrigin = "moz-extension://550e8400-e29b-41d4-a716-446655440000";

  assert.equal(isAllowedExtensionOrigin(chromeOrigin), true);
  assert.equal(isAllowedExtensionOrigin(firefoxOrigin), true);

  // Reject web origins, malformed paths, query strings, short hosts, and other schemes
  assert.equal(isAllowedExtensionOrigin("https://evil.example.com"), false);
  assert.equal(isAllowedExtensionOrigin("moz-extension://550e8400-e29b-41d4-a716-446655440000/popup.html"), false);
  assert.equal(isAllowedExtensionOrigin("moz-extension://ab"), false);
  assert.equal(isAllowedExtensionOrigin("safari-web-extension://12345678"), false);

  const ffPreflight = handleExtensionOptions(
    makeOptionsRequest("http://localhost:3000/api/extension/health", firefoxOrigin)
  );
  assert.equal(ffPreflight.status, 204);
  assert.equal(ffPreflight.headers.get("access-control-allow-origin"), firefoxOrigin);
  assert.match(ffPreflight.headers.get("vary") ?? "", /Origin/i);

  const ffResponse = withExtensionCors(
    new NextRequest("http://localhost:3000/api/extension/profile", {
      headers: { origin: firefoxOrigin },
    }),
    new Response(JSON.stringify({ ok: true }), { status: 200 })
  );
  assert.equal(ffResponse.headers.get("access-control-allow-origin"), firefoxOrigin);
  assert.equal(ffResponse.headers.get("access-control-allow-credentials"), "true");
});

test("Ticket #105 Slice 1: Chrome and Firefox MV3 manifests and cross-browser package builder output valid minimal-permission builds", async () => {
  const chromeManifestPath = path.join(EXTENSION_DIR, "manifest.json");
  const firefoxManifestPath = path.join(EXTENSION_DIR, "manifest.firefox.json");
  assert.ok(existsSync(chromeManifestPath), "extension/manifest.json must exist");
  assert.ok(existsSync(firefoxManifestPath), "extension/manifest.firefox.json must exist");

  const chromeManifest = JSON.parse(readFileSync(chromeManifestPath, "utf8")) as Record<string, any>;
  const firefoxManifest = JSON.parse(readFileSync(firefoxManifestPath, "utf8")) as Record<string, any>;

  // Chrome MV3 contract (ADR-0009 right-docked Shadow DOM drawer)
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(chromeManifest.side_panel, undefined);
  assert.equal(chromeManifest.background?.service_worker, "background.js");
  assert.equal(chromeManifest.background?.type, "module");

  // Firefox MV3 contract (ADR-0009 right-docked Shadow DOM drawer)
  assert.equal(firefoxManifest.manifest_version, 3);
  assert.equal(firefoxManifest.sidebar_action, undefined);
  assert.deepEqual(firefoxManifest.background?.scripts, ["background.js"]);
  assert.equal(firefoxManifest.background?.type, "module");
  assert.equal(firefoxManifest.background?.service_worker, undefined);
  assert.equal(firefoxManifest.side_panel, undefined);
  assert.ok(
    typeof firefoxManifest.browser_specific_settings?.gecko?.id === "string" &&
      firefoxManifest.browser_specific_settings.gecko.id.includes("@"),
    "Firefox manifest must define browser_specific_settings.gecko.id"
  );
  assert.ok(
    typeof firefoxManifest.browser_specific_settings?.gecko?.strict_min_version === "string",
    "Firefox manifest must define gecko strict_min_version"
  );
  assert.deepEqual(
    [...(firefoxManifest.permissions ?? [])].sort(),
    ["activeTab", "scripting", "storage", "tabs"]
  );
  assert.deepEqual(
    [...(chromeManifest.permissions ?? [])].sort(),
    ["activeTab", "scripting", "storage", "tabs"]
  );

  // Both manifests include http/https host_permissions for on-demand cross-origin ATS iframe injection, while keeping content_scripts strictly scoped to FlowFRU origins
  for (const [label, manifest] of [
    ["chrome", chromeManifest],
    ["firefox", firefoxManifest],
  ] as const) {
    const perms: string[] = manifest.host_permissions ?? [];
    assert.ok(perms.includes("http://*/*"), `${label} must include http://*/* host_permission`);
    assert.ok(perms.includes("https://*/*"), `${label} must include https://*/* host_permission`);
    for (const perm of perms) {
      assert.ok(!perm.includes("<all_urls>"), `${label} must prefer explicit http/https over <all_urls>`);
    }
    for (const cs of manifest.content_scripts ?? []) {
      for (const match of cs.matches ?? []) {
        assert.ok(
          /localhost|127\.0\.0\.1|flowfru\.com|vercel\.app/i.test(match),
          `${label} content_scripts must stay scoped to FlowFRU origins, found: ${match}`
        );
      }
    }
  }

  // Cross-browser builder outputs both dist targets cleanly
  const { buildExtensionTargets } = await import("../scripts/build-extension");
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "flowfru-ext-build-"));
  try {
    const built = buildExtensionTargets({
      sourceDir: EXTENSION_DIR,
      outRootDir: tempRoot,
    });
    assert.ok(existsSync(path.join(built.chromeDir, "manifest.json")));
    assert.ok(existsSync(path.join(built.firefoxDir, "manifest.json")));
    assert.ok(!existsSync(path.join(built.chromeDir, "manifest.firefox.json")));
    assert.ok(!existsSync(path.join(built.firefoxDir, "manifest.firefox.json")));
    assert.ok(existsSync(path.join(built.firefoxDir, "background.js")));
    assert.ok(existsSync(path.join(built.firefoxDir, "drawer-host.js")));
    assert.ok(existsSync(path.join(built.firefoxDir, "popup.html")));

    const builtChrome = JSON.parse(
      readFileSync(path.join(built.chromeDir, "manifest.json"), "utf8")
    ) as Record<string, any>;
    const builtFirefox = JSON.parse(
      readFileSync(path.join(built.firefoxDir, "manifest.json"), "utf8")
    ) as Record<string, any>;
    assert.equal(builtChrome.side_panel, undefined);
    assert.equal(builtFirefox.sidebar_action, undefined);
    assert.deepEqual(builtFirefox.background?.scripts, ["background.js"]);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }

  // Background script toggles right-docked Shadow DOM drawer with restricted-page fallback
  const bgSrc = readFileSync(path.join(EXTENSION_DIR, "background.js"), "utf8");
  assert.ok(bgSrc.includes("toggleDrawerForTab"));
  assert.ok(bgSrc.includes("syncActionPopupForTab"));
});

test("Ticket #105 Slice 2: clean-room MAIN-world bridge drives React/Vue controlled inputs, Workday/Ashby/Oracle/SuccessFactors dropdowns, and page-world File attachment without clicking Submit", async () => {
  const bridgeMod: any = await import("../extension/lib/main-world-bridge.js");
  const bridgeApi = bridgeMod.default ?? bridgeMod;
  const {
    installMainWorldBridge,
    setFrameworkControlledValue,
    selectCustomDropdownOption,
    attachResumeFileInMainWorld,
  } = bridgeApi;
  const adaptersMod: any = await import("../extension/lib/ats-adapters.js");
  const { detectAtsAdapter } = adaptersMod.default ?? adaptersMod;
  const runtimeMod: any = await import("../extension/autofill-runtime.js");
  const { createAutofillRuntime } = runtimeMod.default ?? runtimeMod;

  // 1. Oracle Cloud HCM & SAP SuccessFactors adapter detection
  const oracleDoc = new MockDocument(
    "https://fa-acme.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/job/100/apply"
  );
  const oracleSelect = el("button", {
    type: "button",
    id: "oj-select-country",
    class: "oj-select-single",
    "aria-haspopup": "listbox",
    "aria-label": "Country",
    textContent: "Select One",
  });
  const oracleListbox = el("div", { class: "oj-listbox-drop", hidden: true }, [
    el("div", { class: "oj-listbox-result", role: "option", textContent: "United States" }),
    el("div", { class: "oj-listbox-result", role: "option", textContent: "Mexico" }),
  ]);
  oracleSelect.addEventListener("click", () => {
    oracleListbox.hidden = false;
    oracleListbox.removeAttribute("hidden");
  });
  for (const opt of oracleListbox.children) {
    opt.addEventListener("click", () => {
      oracleSelect.textContent = opt.textContent;
      oracleSelect.innerText = opt.textContent;
      oracleListbox.hidden = true;
    });
  }
  oracleDoc.body.appendChild(el("form", {}, [oracleSelect, oracleListbox]));
  assert.equal(detectAtsAdapter(oracleDoc.location.href, oracleDoc).name, "Oracle Cloud HCM");

  const oraclePicked = selectCustomDropdownOption(oracleSelect, "Mexico", { doc: oracleDoc });
  assert.equal(oraclePicked.ok, true);
  assert.equal(oracleSelect.textContent, "Mexico");

  // 2. SAP SuccessFactors adapter detection & .sapMSelect custom dropdown
  const sfDoc = new MockDocument("https://career4.successfactors.com/career?company=acmemx");
  const sfSelect = el("button", {
    type: "button",
    class: "sapMSelect",
    "aria-haspopup": "listbox",
    "aria-label": "State",
    textContent: "Select",
  });
  const sfList = el("ul", { class: "sapMSelectList", hidden: true }, [
    el("li", { class: "sapMSelectListItem", role: "option", textContent: "Jalisco" }),
    el("li", { class: "sapMSelectListItem", role: "option", textContent: "Ciudad de México" }),
  ]);
  sfSelect.addEventListener("click", () => {
    sfList.hidden = false;
    sfList.removeAttribute("hidden");
  });
  for (const opt of sfList.children) {
    opt.addEventListener("click", () => {
      sfSelect.textContent = opt.textContent;
      sfSelect.innerText = opt.textContent;
      sfList.hidden = true;
    });
  }
  sfDoc.body.appendChild(el("form", {}, [sfSelect, sfList]));
  assert.equal(detectAtsAdapter(sfDoc.location.href, sfDoc).name, "SAP SuccessFactors");

  const sfPicked = selectCustomDropdownOption(sfSelect, "Ciudad de México", { doc: sfDoc });
  assert.equal(sfPicked.ok, true);
  assert.equal(sfSelect.textContent, "Ciudad de México");

  // 2b. React-Select Fiber direct setValue (Ashby / Greenhouse React custom dropdowns)
  const rsInput = el("input", { role: "combobox", "aria-label": "Country" });
  let fiberSelectedOption: any = null;
  (rsInput as any).__reactFiber$test = {
    stateNode: {
      props: {
        options: [
          { label: "Canada", value: "CA" },
          { label: "Mexico", value: "MX" },
        ],
      },
      setValue(opt: any, action: string) {
        if (action === "select-option") fiberSelectedOption = opt;
      },
    },
    return: null,
  };
  const rsPicked = selectCustomDropdownOption(rsInput, "Mexico", { doc: sfDoc });
  assert.equal(rsPicked.ok, true);
  assert.equal(rsPicked.via, "react-select-fiber");
  assert.deepEqual(fiberSelectedOption, { label: "Mexico", value: "MX" });

  // 3. React controlled input (_valueTracker reset + prototype setter) & Vue controlled input
  const reactInput = new MockReactInput("input", {
    type: "text",
    name: "first_name",
    value: "Old",
  });
  const trackerValues: string[] = [];
  (reactInput as any)._valueTracker = {
    getValue: () => "Old",
    setValue: (v: string) => trackerValues.push(v),
  };
  const reactRes = setFrameworkControlledValue(reactInput, "Sofia");
  assert.equal(reactRes.ok, true);
  assert.equal(reactInput.nativeSetterUsed, true);
  assert.equal(reactInput.reactStateValue, "Sofia");
  assert.deepEqual(trackerValues, ["Old"]);
  assert.ok(reactInput.events.some((e) => e.type === "input"));
  assert.ok(reactInput.events.some((e) => e.type === "change"));
  assert.ok(reactInput.events.some((e) => e.type === "blur"));

  const vueInput = el("input", { type: "email", name: "email" });
  (vueInput as any).__vueParentComponent = { uid: 7 };
  const vueRes = setFrameworkControlledValue(vueInput, "sofia@flowfru.mx");
  assert.equal(vueRes.ok, true);
  assert.equal(vueInput.value, "sofia@flowfru.mx");
  assert.ok(vueInput.events.some((e) => e.type === "input"));
  assert.ok(vueInput.events.some((e) => e.type === "change"));

  // 4. Page-world File attachment via MAIN-world bridge (instanceof PageFile)
  const PageFileCtor = createMockFileCtor();
  const PageDataTransferCtor = createMockDataTransferCtor();
  const resumeInput = el("input", { name: "_systemfield_resume", type: "file" });
  const pdfBase64 = Buffer.from("%PDF-1.4\nmain-world").toString("base64");
  const attachRes = attachResumeFileInMainWorld(
    resumeInput,
    pdfBase64,
    "Sofia Garza - Resume.pdf",
    { FileCtor: PageFileCtor, DataTransferCtor: PageDataTransferCtor }
  );
  assert.equal(attachRes.ok, true);
  assert.equal(resumeInput.files.length, 1);
  assert.ok(resumeInput.files[0] instanceof PageFileCtor);
  assert.equal(resumeInput.files[0].name, "Sofia Garza - Resume.pdf");
  assert.ok(resumeInput.events.some((e) => e.type === "change"));

  // 5. End-to-end Isolated <-> MAIN-world bridge + SPA history.pushState step-change re-scan
  const spaDoc = new MockDocument("https://jobs.ashbyhq.com/linear/role-1/application");
  const step1First = new MockReactInput("input", {
    name: "_systemfield_name",
    type: "text",
  });
  const submitBtn = el("button", { type: "submit", textContent: "Submit Application" });
  const form = el("form", { class: "ashby-application-form" }, [step1First, submitBtn]);
  spaDoc.body.appendChild(form);

  const winListeners = new Map<string, Array<(evt: any) => void>>();
  const fakeWin: any = {
    history: {
      pushState(_state: unknown, _title: string, nextUrl?: string) {
        if (nextUrl) spaDoc.setUrl(new URL(nextUrl, spaDoc.location.href).href);
      },
      replaceState(_state: unknown, _title: string, nextUrl?: string) {
        if (nextUrl) spaDoc.setUrl(new URL(nextUrl, spaDoc.location.href).href);
      },
    },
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
      return true;
    },
  };

  const bridge = installMainWorldBridge({
    doc: spaDoc,
    win: fakeWin,
    FileCtor: PageFileCtor,
    DataTransferCtor: PageDataTransferCtor,
  });

  const stepEvents: any[] = [];
  const runtime = createAutofillRuntime({
    doc: spaDoc,
    win: fakeWin,
    chromeApi: {
      runtime: {
        sendMessage(msg: any) {
          if (msg?.type === "FLOWFRU_STEP_CHANGED") stepEvents.push(msg.payload);
          return Promise.resolve();
        },
      },
    },
    debounceMs: 0,
  });

  // Fill via isolated runtime -> routes through MAIN-world bridge
  const fillRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: {
      onlyEmpty: false,
      profileData: { profile: { fullName: "Sofia Garza" } },
    },
  });
  assert.equal(fillRes.ok, true);
  assert.equal(step1First.nativeSetterUsed, true);
  assert.equal(step1First.reactStateValue, "Sofia Garza");
  assert.equal(submitBtn.clickCount, 0);

  // SPA pushState reveals Step 2 input -> triggers FLOWFRU_STEP_CHANGED without touching user edits
  step1First.value = "Sofia Garza (Edited)";
  step1First.dispatchEvent({ type: "input", bubbles: true, cancelable: true });

  const step2Email = el("input", { name: "_systemfield_email", type: "email" });
  form.appendChild(step2Email);
  fakeWin.history.pushState({}, "", "/linear/role-1/application/step-2");

  assert.equal(stepEvents.length, 1);
  assert.equal(stepEvents[0].unfilledStandardFieldCount, 1);
  assert.equal(submitBtn.clickCount, 0);

  runtime.destroy();
  bridge.destroy();
});

test("Ticket #105 Slice 3: Application Autofill evaluates company-scoped Screening Defaults exception lists per employer with Privacy Notice consent ON by default", async () => {
  const engineMod: any = await import("../extension/lib/autofill-engine.js");
  const { createAutofillSession } = engineMod.default ?? engineMod;

  function buildScreeningDoc(url: string, headingText: string) {
    const doc = new MockDocument(url);
    doc.title = headingText;
    const workedBefore = el("select", {
      id: "worked_before",
      "aria-label": "Have you worked here before or been previously employed by this company?",
    }, [
      el("option", { value: "", textContent: "Select..." }),
      el("option", { value: "yes", textContent: "Yes" }),
      el("option", { value: "no", textContent: "No" }),
    ]);
    const relatives = el("select", {
      id: "relatives_at_co",
      "aria-label": "Do you have any relatives or family members currently employed at this company?",
    }, [
      el("option", { value: "", textContent: "Select..." }),
      el("option", { value: "yes", textContent: "Yes" }),
      el("option", { value: "no", textContent: "No" }),
    ]);
    const privacyConsent = el("input", {
      id: "privacy_notice",
      type: "checkbox",
      "aria-label": "I accept the applicant Privacy Notice and data processing policy",
    });
    const submitBtn = el("button", { type: "submit", textContent: "Submit Application" });
    doc.body.appendChild(
      el("form", {}, [
        el("h1", { textContent: headingText }),
        workedBefore,
        relatives,
        privacyConsent,
        submitBtn,
      ])
    );
    return { doc, workedBefore, relatives, privacyConsent, submitBtn };
  }

  // Note: acceptPrivacyNotice intentionally omitted to verify default = true
  const profileWithExceptions = {
    profile: {
      fullName: "Sofia Garza",
      screeningDefaults: {
        workedHereBefore: false,
        relativesAtCompany: false,
        workedAtCompanies: ["Konfío", "Kavak"],
        relativesAtCompanies: ["Mercado Libre"],
      },
    },
  };

  // 1. Kavak (on workedAtCompanies list; matches even with legal suffix / Lever slug)
  const kavak = buildScreeningDoc(
    "https://jobs.lever.co/kavak/data-eng-1/apply",
    "Senior Data Engineer - Kavak S.A.P.I. de C.V."
  );
  const kavakSession = createAutofillSession({ doc: kavak.doc, url: kavak.doc.location.href });
  const kavakScan = kavakSession.scanStep();
  assert.match(kavakScan.jobContext.company, /kavak/i);
  kavakSession.fillStandardFields(profileWithExceptions);
  assert.equal(kavak.workedBefore.value, "yes");
  assert.equal(kavak.relatives.value, "no");
  assert.equal(kavak.privacyConsent.checked, true);
  assert.equal(kavak.submitBtn.clickCount, 0);

  // 2. Mercado Libre (on relativesAtCompanies list; NOT on workedAtCompanies)
  const meli = buildScreeningDoc(
    "https://mercadolibre.wd5.myworkdayjobs.com/en-US/careers/job/Analytics-Engineer/apply",
    "Analytics Engineer - Mercado Libre S.A. de C.V."
  );
  const meliSession = createAutofillSession({ doc: meli.doc, url: meli.doc.location.href });
  meliSession.fillStandardFields(profileWithExceptions);
  assert.equal(meli.workedBefore.value, "no");
  assert.equal(meli.relatives.value, "yes");
  assert.equal(meli.privacyConsent.checked, true);
  assert.equal(meli.submitBtn.clickCount, 0);

  // 3. Nubank (not in either exception list -> both No, Privacy Notice still Yes)
  const nubank = buildScreeningDoc(
    "https://boards.greenhouse.io/nubank/jobs/42",
    "Staff Data Engineer at Nubank"
  );
  const nubankSession = createAutofillSession({ doc: nubank.doc, url: nubank.doc.location.href });
  nubankSession.fillStandardFields(profileWithExceptions);
  assert.equal(nubank.workedBefore.value, "no");
  assert.equal(nubank.relatives.value, "no");
  assert.equal(nubank.privacyConsent.checked, true);
  assert.equal(nubank.submitBtn.clickCount, 0);

  // 4. Konfío diacritic folding match (Konfio vs Konfío) + explicit company option
  const konfio = buildScreeningDoc(
    "https://careers.konfio.mx/apply/analytics",
    "Data Analyst"
  );
  const konfioSession = createAutofillSession({ doc: konfio.doc, url: konfio.doc.location.href });
  konfioSession.fillStandardFields(profileWithExceptions, { company: "Konfio S.A.P.I. de C.V." });
  assert.equal(konfio.workedBefore.value, "yes");
  assert.equal(konfio.relatives.value, "no");
  assert.equal(konfio.privacyConsent.checked, true);
});

test("Ticket #105 Slice 4: explicit-click-only Web AI capture extracts newCareerMemories[] & tailoredResume from Gemini, ChatGPT & Claude without auto-sending, and imports via authenticated endpoint for review", async () => {
  const captureMod: any = await import("../extension/lib/web-ai-capture.js");
  const {
    detectWebAiProvider,
    extractWebAiOutputFromDocument,
  } = captureMod;
  const { handlePostExtensionWebAiImport } = await import("@/lib/extension-api-handler");
  const { createBackgroundController } = await import("../extension/lib/background-controller.js");
  const { saveConsentState } = await import("../extension/lib/storage.js");

  // 1. Strict Web AI provider allowlist
  assert.equal(detectWebAiProvider("https://gemini.google.com/app/123")?.id, "gemini");
  assert.equal(detectWebAiProvider("https://chatgpt.com/c/abc-123")?.id, "chatgpt");
  assert.equal(detectWebAiProvider("https://claude.ai/chat/xyz")?.id, "claude");
  assert.equal(detectWebAiProvider("https://boards.greenhouse.io/nubank/jobs/1"), null);
  assert.equal(detectWebAiProvider("https://evil-chatgpt.com/c/1"), null);

  const sampleWebAiJson = JSON.stringify(
    {
      assistantReply: "Captured 1 verified project story and tailored summary for Nubank.",
      newCareerMemories: [
        {
          kind: "experience_story",
          title: "Real-Time Fraud Feature Store",
          linkedCompany: "Kavak",
          linkedRole: "Senior Analytics Engineer",
          context: "Fraud review latency blocked instant vehicle financing approvals.",
          actionsAndDecisions: "Designed incremental dbt + BigQuery streaming feature tables.",
          verifiedMetrics: [
            { value: "42%", label: "pipeline cost reduction", timeframe: "Q3 2025" },
          ],
          skills: ["SQL", "dbt", "BigQuery"],
        },
      ],
      tailoredResume: {
        summary: "Lead Analytics Engineer with proven dbt and BigQuery cost optimization (42% savings).",
        skills: ["SQL", "Python", "dbt", "BigQuery"],
        experience: [
          {
            id: "exp-1",
            title: "Senior Analytics Engineer",
            company: "Kavak",
            location: "Mexico City",
            startDate: "2022-01",
            endDate: "Present",
            current: true,
            bullets: [
              "Designed incremental dbt and BigQuery streaming feature tables, cutting pipeline cost by 42%.",
            ],
          },
        ],
      },
    },
    null,
    2
  );

  // 2. Synthetic Gemini, ChatGPT, and Claude DOMs — verify read-only extraction (never clicks Send or touches composer)
  const fixtures = [
    {
      url: "https://gemini.google.com/app/session-1",
      provider: "gemini",
      buildDoc: (doc: MockDocument) => {
        const composer = el("textarea", { "aria-label": "Enter a prompt here", value: "" });
        const sendBtn = el("button", { type: "button", "aria-label": "Send message", textContent: "Send" });
        const resp = el("div", { class: "response-content" }, [
          el("pre", {}, [el("code", { textContent: sampleWebAiJson })]),
        ]);
        doc.body.appendChild(el("main", {}, [resp, composer, sendBtn]));
        return { composer, sendBtn };
      },
    },
    {
      url: "https://chatgpt.com/c/session-2",
      provider: "chatgpt",
      buildDoc: (doc: MockDocument) => {
        const composer = el("textarea", { id: "prompt-textarea", value: "" });
        const sendBtn = el("button", { "data-testid": "send-button", textContent: "Send" });
        const oldTurn = el("div", { "data-message-author-role": "assistant" }, [
          el("p", { textContent: "Question 1: What was your main metric?" }),
        ]);
        const finalTurn = el("div", { "data-message-author-role": "assistant" }, [
          el("pre", {}, [el("code", { class: "language-json", textContent: sampleWebAiJson })]),
        ]);
        doc.body.appendChild(el("main", {}, [oldTurn, finalTurn, composer, sendBtn]));
        return { composer, sendBtn };
      },
    },
    {
      url: "https://claude.ai/chat/session-3",
      provider: "claude",
      buildDoc: (doc: MockDocument) => {
        const composer = el("div", { contenteditable: "true", "aria-label": "Write your prompt to Claude" });
        const sendBtn = el("button", { "aria-label": "Send Message", textContent: "Send" });
        const msg = el("div", { class: "font-claude-message" }, [
          el("pre", {}, [el("code", { textContent: `\`\`\`json\n${sampleWebAiJson}\n\`\`\`` })]),
        ]);
        doc.body.appendChild(el("main", {}, [msg, composer, sendBtn]));
        return { composer, sendBtn };
      },
    },
  ];

  for (const fx of fixtures) {
    const doc = new MockDocument(fx.url);
    const { composer, sendBtn } = fx.buildDoc(doc);
    const extracted = extractWebAiOutputFromDocument(doc, fx.url);
    assert.equal(extracted.ok, true, `Failed to extract from ${fx.provider}`);
    assert.equal(extracted.provider.id, fx.provider);
    assert.equal(extracted.summary.memoryCount, 1);
    assert.equal(extracted.summary.hasTailoredResume, true);
    assert.equal(sendBtn.clickCount, 0, `${fx.provider} Send button must NEVER be clicked`);
    assert.equal(composer.value || composer.textContent, "", `${fx.provider} composer must NEVER be mutated`);
  }

  // 3. End-to-end authenticated import via Firefox moz-extension:// origin -> saves draft Career Memory for review without modifying Resume Profiles
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "sofia@flowfru.mx",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole() as any;
  const generated = generateExtensionToken();
  await serviceClient.from("extension_tokens").insert({
    user_id: user.id,
    label: "Firefox Sidebar",
    token_hash: generated.hash,
    token_prefix: generated.prefix,
  });
  const baseResumeStructured = {
    contact: {
      fullName: "Sofia Garza",
      email: "sofia@flowfru.mx",
      phone: "+52 55 1234 5678",
      location: "Mexico City",
      linkedin: "",
      website: "",
    },
    summary: "Analytics Engineer.",
    skills: ["SQL", "Python"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Analytics Engineer",
        company: "Kavak",
        location: "Mexico City",
        startDate: "2022-01",
        endDate: "Present",
        current: true,
        bullets: ["Built dbt pipelines."],
      },
    ],
    education: [],
    projects: [],
    certifications: [],
    languages: [],
  };
  await serviceClient.from("resume_profiles").insert({
    user_id: user.id,
    name: "Master Analytics CV",
    target_role: "Lead Analytics Engineer",
    content: "# Sofia Garza\nAnalytics Engineer.",
    structured_content: baseResumeStructured,
    parsed_skills: ["SQL", "Python"],
    is_active: true,
  });

  const firefoxOrigin = "moz-extension://550e8400-e29b-41d4-a716-446655440000";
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
  const chromeApi = {
    storage: {
      local: makeArea(localData, false),
      session: makeArea(sessionData, true),
    },
  };

  const fetchImpl = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const req = new NextRequest(url, {
      method: init?.method || "GET",
      headers: {
        ...(init?.headers as Record<string, string>),
        origin: firefoxOrigin,
      },
      body: init?.body as string | undefined,
    });
    if (url.endsWith("/api/extension/health")) {
      const { handleGetExtensionHealth } = await import("@/lib/extension-api-handler");
      return handleGetExtensionHealth(req, { supabase: serviceClient });
    }
    if (url.endsWith("/api/extension/web-ai-import")) {
      return handlePostExtensionWebAiImport(req, { supabase: serviceClient });
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  await saveConsentState(chromeApi, { consentAccepted: true, eeoAutofillOptIn: false });
  const controller = createBackgroundController({ chromeApi, fetchImpl });

  const connectRes: Record<string, any> = await controller.handleMessage({
    type: "CONNECT_TOKEN",
    payload: { appBaseUrl: "http://localhost:3000", token: generated.plaintext },
  });
  assert.equal(connectRes.ok, true);

  const importRes: Record<string, any> = await controller.handleMessage({
    type: "IMPORT_WEB_AI_CAPTURE",
    payload: {
      rawOutput: sampleWebAiJson,
      sourceProvider: "claude",
      sourceUrl: "https://claude.ai/chat/session-3",
    },
  });
  assert.equal(importRes.ok, true);
  assert.equal(importRes.memoryCount, 1);
  assert.equal(importRes.savedMemories.length, 1);
  assert.equal(importRes.savedMemories[0].status, "draft", "Captured memories must land as draft for user review");
  assert.ok(importRes.tailoredResume, "Validated tailoredResume must be returned for review");
  assert.ok(importRes.reviewUrl.includes("/memory"));

  // Hard invariant: Resume Profile in DB must NOT be mutated by extension capture
  assert.equal(store.tables.resume_profiles.length, 1);
  assert.equal(store.tables.resume_profiles[0].content, "# Sofia Garza\nAnalytics Engineer.");

  // Hard invariant: Captured resume/memories must NEVER be written to storage.local
  const localDump = JSON.stringify(Object.fromEntries(localData.entries()));
  assert.ok(!localDump.includes("Real-Time Fraud Feature Store"));
  assert.ok(!localDump.includes("Lead Analytics Engineer with proven dbt"));

  // 4. Static drawer UI & explicit-click-only privacy checks (updated for ADR-0009 pending CV handoff)
  const popupHtml = readFileSync(path.join(EXTENSION_DIR, "popup.html"), "utf8");
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");
  const webAiCaptureJs = readFileSync(path.join(EXTENSION_DIR, "lib", "web-ai-capture.js"), "utf8");

  assert.ok(popupHtml.includes('id="panel-web-ai"'));
  assert.ok(popupHtml.includes('id="btn-capture-web-ai"'));
  assert.ok(popupHtml.includes("Finish and upload to your profile"));
  assert.ok(popupJs.includes("UPLOAD_PENDING_TAILORED_CV"));
  assert.ok(popupJs.includes("CAPTURE_WEB_AI"));

  // Zero automated Send loops or background scraping timers on Web AI tabs
  assert.ok(!/\bsetInterval\s*\(/.test(webAiCaptureJs));
  assert.ok(!/\bMutationObserver\b/.test(webAiCaptureJs));
  assert.ok(!/\.click\s*\(/.test(webAiCaptureJs));
  assert.ok(!/\.submit\s*\(/.test(webAiCaptureJs));
  assert.ok(!/ExtensionCode/i.test(webAiCaptureJs));
  assert.ok(!/ExtensionCode/i.test(readFileSync(path.join(EXTENSION_DIR, "lib", "main-world-bridge.js"), "utf8")));
});
