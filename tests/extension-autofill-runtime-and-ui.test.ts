import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createAutofillRuntime } from "../extension/autofill-runtime.js";
import {
  MockDocument,
  createMockDataTransferCtor,
  createMockFileCtor,
  el,
} from "./helpers/synthetic-dom";

const EXTENSION_DIR = path.join(process.cwd(), "extension");

function listJsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listJsFiles(full));
    else if (full.endsWith(".js")) out.push(full);
  }
  return out;
}

test("Slice 7: on-demand autofill runtime handles scan, fill standard, CV already-uploaded check + replace, EEO opt-in gate, explicit open-ended insert, Undo, and never clicks Submit", async () => {
  const doc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/42");
  const firstName = el("input", { id: "first_name", name: "first_name", type: "text" });
  const email = el("input", { id: "email", name: "email", type: "email" });
  const gender = el("select", { id: "gender", "aria-label": "Gender" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "female", textContent: "Female" }),
  ]);
  const resumeInput = el("input", {
    id: "resume",
    name: "resume",
    type: "file",
    files: [{ name: "Old_CV.pdf", type: "application/pdf", size: 1024 }],
  });
  const essay = el("textarea", {
    id: "why_nubank",
    "aria-label": "Why do you want to work at Nubank?",
  });
  const submitBtn = el("button", { type: "submit", textContent: "Submit Application" });
  const form = el("form", { id: "application_form" }, [
    firstName,
    email,
    gender,
    resumeInput,
    essay,
    submitBtn,
  ]);
  doc.body.appendChild(form);

  const notifications: unknown[] = [];
  const runtime = createAutofillRuntime({
    doc,
    win: { addEventListener() {}, removeEventListener() {} },
    chromeApi: {
      runtime: {
        sendMessage(msg: unknown) {
          notifications.push(msg);
          return Promise.resolve();
        },
      },
    },
    DataTransferCtor: createMockDataTransferCtor(),
    FileCtor: createMockFileCtor(),
    debounceMs: 0,
  });

  // 1. Scan current step
  const scanRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_SCAN",
  });
  assert.equal(scanRes.ok, true);
  assert.equal(scanRes.adapterName, "Greenhouse");
  assert.equal(scanRes.standardFieldCount, 2);
  assert.equal(scanRes.eeoFieldCount, 1);
  assert.equal(scanRes.resumeStatus.alreadyUploaded, true);
  assert.equal(scanRes.resumeStatus.existingFilename, "Old_CV.pdf");
  assert.equal(scanRes.openEndedQuestions.length, 1);

  // 2. Fill standard fields (leaves EEO & open-ended untouched)
  const fillRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: {
      profileData: {
        profile: {
          fullName: "Sofia Garza",
          email: "sofia@flowfru.mx",
        },
      },
    },
  });
  assert.equal(fillRes.ok, true);
  assert.equal(fillRes.filledCount, 2);
  assert.equal(firstName.value, "Sofia");
  assert.equal(email.value, "sofia@flowfru.mx");
  assert.equal(gender.value, "");
  assert.equal(essay.value, "");

  // 3. Resume attach skips existing CV unless forceReplace is true
  const pdfBase64 = Buffer.from("%PDF-1.4\nhello").toString("base64");
  const skippedCv: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_ATTACH_RESUME",
    payload: {
      base64Bytes: pdfBase64,
      filename: "Sofia Garza - Nubank.pdf",
      forceReplace: false,
    },
  });
  assert.equal(skippedCv.status, "skipped_already_uploaded");
  assert.equal(resumeInput.files[0].name, "Old_CV.pdf");

  const replacedCv: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_ATTACH_RESUME",
    payload: {
      base64Bytes: pdfBase64,
      filename: "Sofia Garza - Nubank.pdf",
      forceReplace: true,
    },
  });
  assert.equal(replacedCv.ok, true);
  assert.equal(replacedCv.status, "replaced");
  assert.equal(resumeInput.files[0].name, "Sofia Garza - Nubank.pdf");

  // 4. EEO fill enforces opt-in
  const eeoDenied: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_EEO",
    payload: { eeoOptIn: false, eeo: { gender: "Female" } },
  });
  assert.equal(eeoDenied.ok, false);
  assert.equal(gender.value, "");

  const eeoOk: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_EEO",
    payload: { eeoOptIn: true, eeo: { gender: "Female" } },
  });
  assert.equal(eeoOk.ok, true);
  assert.equal(gender.value, "female");

  // 5. Open-ended explicit insert
  const insertRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_INSERT_ANSWER",
    payload: {
      fieldId: scanRes.openEndedQuestions[0].fieldId,
      answer: "I love building reliable analytics platforms.",
    },
  });
  assert.equal(insertRes.ok, true);
  assert.equal(essay.value, "I love building reliable analytics platforms.");

  // 6. Undo restores last fill
  const undoRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_UNDO",
  });
  assert.equal(undoRes.ok, true);
  assert.equal(essay.value, "");

  // 7. Submit button & form NEVER triggered
  assert.equal(submitBtn.clickCount, 0);
  assert.equal(form.submitCount, 0);

  runtime.destroy();
});

test("Slice 7: Side Panel UI exposes stripped-down Application Autofill controls (AutoFill, Undo, conditional Open-Ended Questions + Start Burble Interview CTA, External Job Scanner, Settings + Disconnect) and obeys static never-submit & zero-leak invariants", () => {
  const popupHtml = readFileSync(path.join(EXTENSION_DIR, "popup.html"), "utf8");
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");

  // Required Ticket #85 stripped-down Side Panel UI controls
  assert.ok(popupHtml.includes("Application Autofill"));
  assert.ok(popupHtml.includes("External Job Scanner"));
  assert.ok(!popupHtml.includes("Clip Job Posting"));
  assert.ok(popupHtml.includes('id="btn-fill-step"'));
  assert.ok(popupHtml.includes("AutoFill"));
  assert.ok(!popupHtml.includes("Scan &amp; Fill This Step"));
  assert.ok(!popupHtml.includes("Scan & Fill This Step"));
  assert.ok(popupHtml.includes('id="btn-undo-autofill"'));
  assert.ok(popupHtml.includes('id="af-open-ended-card"'));
  assert.ok(popupHtml.includes('id="btn-start-burble"'));
  assert.ok(popupHtml.includes("Start Burble Interview"));
  assert.ok(popupHtml.includes('id="open-ended-list"'));
  assert.ok(popupHtml.includes('id="btn-open-settings"'));
  assert.ok(popupHtml.includes('id="btn-disconnect-wipe"'));

  // Removed legacy clutter
  assert.ok(!popupHtml.includes('id="status-eeo-badge"'));
  assert.ok(!popupHtml.includes('id="af-adapter-badge"'));
  assert.ok(!popupHtml.includes('id="af-step-summary"'));
  assert.ok(!popupHtml.includes('id="af-resume-card"'));
  assert.ok(!popupHtml.includes('id="af-eeo-card"'));
  assert.ok(!popupHtml.includes('id="settings-panel"'));

  // Side Panel wires interactive prompt box, explicit Insert Answer, Save to Career Memory, unified PDF/EEO fill, tab refresh listeners, and on-demand script injection
  assert.ok(popupJs.includes("DRAFT_OPEN_ENDED_ANSWER"));
  assert.ok(popupJs.includes("LEARN_OPEN_ENDED_ANSWER"));
  assert.ok(popupJs.includes("FETCH_ACTIVE_RESUME_PDF"));
  assert.ok(popupJs.includes("FETCH_EEO_IN_FLIGHT"));
  assert.ok(popupJs.includes("FLOWFRU_AUTOFILL_INSERT_ANSWER"));
  assert.ok(popupJs.includes("Save to Career Memory"));
  assert.ok(popupJs.includes("Insert Answer"));
  const bgControllerJs = readFileSync(
    path.join(EXTENSION_DIR, "lib", "background-controller.js"),
    "utf8"
  );
  assert.ok(popupJs.includes("INJECT_AUTOFILL_RUNTIME"));
  assert.ok(bgControllerJs.includes("autofill-runtime.js"));
  assert.ok(popupJs.includes("chrome.tabs.onActivated"));
  assert.ok(popupJs.includes("chrome.tabs.onUpdated"));
  assert.ok(popupJs.includes("FLOWFRU_ACTIVE_TAB_UPDATED"));

  // Ticket #78 + #85: multi-frame injection (allFrames: true) in background & AutoFill stays clickable even when standardFieldCount === 0
  assert.ok(bgControllerJs.includes("allFrames: true"));
  assert.ok(
    !/btnFillStep\.disabled\s*=\s*scan\.standardFieldCount\s*===\s*0/.test(popupJs),
    "AutoFill must remain clickable even when initial scan finds 0 standard fields"
  );

  // Ticket #91: AutoFill runs with onlyEmpty: false to override garbled ATS-parsed text while preserving user edits
  assert.ok(
    /onlyEmpty:\s*false/.test(popupJs) && !/onlyEmpty:\s*true/.test(popupJs),
    "AutoFill in popup.js must pass onlyEmpty: false"
  );

  // Static audit across ALL extension JS files:
  // Zero .submit() invocations anywhere in extension/
  const jsFiles = listJsFiles(EXTENSION_DIR);
  assert.ok(jsFiles.length >= 9, "Expected autofill modules in extension/");
  for (const file of jsFiles) {
    const src = readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1");
    const rel = path.relative(process.cwd(), file);
    assert.ok(
      !/\.submit\s*\(\s*\)/.test(src),
      `Forbidden .submit() call found in ${rel} (ADR-0007 never-auto-submit invariant)`
    );
  }
});

test("Ticket #91 Slice 2: overrides garbled ATS text while preserving manual edits, and drives async button[aria-haspopup='listbox'] & searchable pickers", async () => {
  const doc = new MockDocument("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Data-Engineer/apply");
  const firstName = el("input", {
    "data-automation-id": "legalNameSection_firstName",
    type: "text",
    value: "Garbled CV Parse",
  });
  const lastName = el("input", {
    "data-automation-id": "legalNameSection_lastName",
    type: "text",
    value: "",
  });

  // Workday button[aria-haspopup="listbox"] that renders its portal asynchronously on click
  const stateBtn = el("button", {
    type: "button",
    "data-automation-id": "addressSection_countryRegion",
    "aria-haspopup": "listbox",
    "aria-label": "State",
    textContent: "Select One",
  });
  let portalEl: ReturnType<typeof el> | null = null;
  stateBtn.addEventListener("click", () => {
    if (portalEl) return;
    setTimeout(() => {
      portalEl = el("div", { role: "listbox" });
      const optJal = el("div", { role: "option", textContent: "Jalisco" });
      const optCdmx = el("div", { role: "option", textContent: "Ciudad de México" });
      optJal.addEventListener("click", () => {
        stateBtn.textContent = "Jalisco";
        stateBtn.innerText = "Jalisco";
        if (portalEl) portalEl.hidden = true;
      });
      optCdmx.addEventListener("click", () => {
        stateBtn.textContent = "Ciudad de México";
        stateBtn.innerText = "Ciudad de México";
        if (portalEl) portalEl.hidden = true;
      });
      portalEl.appendChild(optJal);
      portalEl.appendChild(optCdmx);
      doc.body.appendChild(portalEl);
    }, 20);
  });

  // Searchable/typeahead combobox input
  const countryCombo = el("input", {
    type: "text",
    role: "combobox",
    "aria-haspopup": "listbox",
    "data-automation-id": "addressSection_country",
    "aria-label": "Country",
    value: "Garbled Country",
  });
  let countryPortal: ReturnType<typeof el> | null = null;
  countryCombo.addEventListener("input", () => {
    if (countryPortal) return;
    setTimeout(() => {
      countryPortal = el("div", { role: "listbox" });
      const optMx = el("div", { role: "option", textContent: "Mexico" });
      const optUs = el("div", { role: "option", textContent: "United States" });
      optMx.addEventListener("click", () => {
        countryCombo.value = "Mexico";
      });
      countryPortal.appendChild(optUs);
      countryPortal.appendChild(optMx);
      doc.body.appendChild(countryPortal);
    }, 20);
  });

  const form = el("form", { "data-automation-id": "applyFlowPage" }, [
    firstName,
    lastName,
    stateBtn,
    countryCombo,
  ]);
  doc.body.appendChild(form);

  const runtime = createAutofillRuntime({ doc, debounceMs: 0 });
  const initialScan: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_SCAN",
  });
  assert.equal(initialScan.standardFieldCount, 4);
  // "Select One" on button[aria-haspopup="listbox"] must be treated as unfilled
  assert.equal(initialScan.unfilledStandardFieldCount, 2);

  // Candidate manually edits lastName
  lastName.value = "Manual-User-Edit";
  lastName.dispatchEvent({ type: "input", bubbles: true, cancelable: true });

  const fillRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: {
      onlyEmpty: false,
      profileData: {
        profile: {
          fullName: "Sofia Garza",
          region: "CDMX",
          country: "Mexico",
        },
      },
    },
  });
  assert.equal(fillRes.ok, true);
  assert.equal(fillRes.skippedUserEditedCount, 1);
  assert.equal(firstName.value, "Sofia");
  assert.equal(lastName.value, "Manual-User-Edit");
  assert.equal(stateBtn.textContent, "Ciudad de México");
  assert.equal(countryCombo.value, "Mexico");

  // Undo restores garbled pre-fill values without touching manual edit
  const undoRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_UNDO",
  });
  assert.equal(undoRes.ok, true);
  assert.equal(firstName.value, "Garbled CV Parse");
  assert.equal(lastName.value, "Manual-User-Edit");
  assert.equal(stateBtn.textContent, "Select One");
  assert.equal(countryCombo.value, "Garbled Country");

  runtime.destroy();
});

test("Ticket #92 Slice 1: fillOpenEndedAnswers fills empty open-ended fields with review highlight, respects user edits, and combines Undo with standard fields", async () => {
  const engineMod: any = await import("../extension/lib/autofill-engine.js");
  const createAutofillSession =
    engineMod.createAutofillSession || engineMod.default?.createAutofillSession;
  const doc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/99");
  const firstName = el("input", { id: "first_name", name: "first_name", type: "text" });
  const essayEmpty = el("textarea", {
    id: "why_nubank",
    "aria-label": "Why do you want to work at Nubank?",
  });
  const essayUserEdited = el("textarea", {
    id: "project_impact",
    "aria-label": "Describe a high-impact data project",
  });
  const form = el("form", { id: "application_form" }, [firstName, essayEmpty, essayUserEdited]);
  doc.body.appendChild(form);

  const session = createAutofillSession({ doc, url: doc.location.href });
  const scan = session.scanStep();
  assert.equal(scan.openEndedQuestions.length, 2);

  // Simulate candidate typing manually into second textarea
  essayUserEdited.value = "My own handwritten project story";
  session.markUserEdited(essayUserEdited);

  // Fill standard fields first
  const stdRes = session.fillStandardFields({ profile: { fullName: "Ana Torres" } }, { onlyEmpty: false });
  assert.equal(stdRes.ok, true);
  assert.equal(firstName.value, "Ana");

  // Batch fill open-ended answers with appendToUndoBatch: true
  const oeRes = session.fillOpenEndedAnswers(
    [
      { fieldId: scan.openEndedQuestions[0].fieldId, answer: "I led Snowflake migrations at 40% lower cost." },
      { fieldId: scan.openEndedQuestions[1].fieldId, answer: "Should not overwrite user edit." },
    ],
    { appendToUndoBatch: true, onlyEmpty: true }
  );
  assert.equal(oeRes.ok, true);
  assert.equal(oeRes.filledCount, 1);
  assert.equal(oeRes.skippedUserEditedCount, 1);
  assert.equal(oeRes.canUndo, true);
  assert.equal(essayEmpty.value, "I led Snowflake migrations at 40% lower cost.");
  assert.equal(essayEmpty.getAttribute("data-flowfru-filled"), "true");
  assert.equal(essayEmpty.getAttribute("data-flowfru-review"), "true");
  assert.equal(essayUserEdited.value, "My own handwritten project story");

  // Single Undo restores BOTH standard and open-ended fields and clears review highlight
  const undoRes = session.undoLastFill();
  assert.equal(undoRes.ok, true);
  assert.equal(undoRes.restoredCount, 2);
  assert.equal(firstName.value, "");
  assert.equal(essayEmpty.value, "");
  assert.equal(essayEmpty.getAttribute("data-flowfru-filled"), null);
  assert.equal(essayEmpty.getAttribute("data-flowfru-review"), null);
  assert.equal(essayUserEdited.value, "My own handwritten project story");
});

test("Ticket #92 Slice 2: mounts style-isolated Shadow-DOM Draft/Refine/Insert controls on demand next to open-ended ATS fields", async () => {
  const doc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/101");
  const essay = el("textarea", {
    id: "why_nubank",
    "aria-label": "Why do you want to work at Nubank?",
  });
  const submitBtn = el("button", { type: "submit", textContent: "Submit Application" });
  const form = el("form", { id: "application_form" }, [essay, submitBtn]);
  doc.body.appendChild(form);

  const sentMessages: Array<{ type: string; payload: Record<string, any> }> = [];
  const runtime = createAutofillRuntime({
    doc,
    chromeApi: {
      runtime: {
        async sendMessage(msg: { type: string; payload: Record<string, any> }) {
          sentMessages.push(msg);
          if (msg.type === "DRAFT_OPEN_ENDED_ANSWER") {
            if (msg.payload?.refinementInstruction) {
              return { ok: true, draft: "Shortened: I scaled Snowflake pipelines by 40%." };
            }
            return { ok: true, draft: "I scaled Snowflake pipelines by 40% at Acme Corp." };
          }
          return { ok: true };
        },
      },
    },
  });

  const scanRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_SCAN",
  });
  assert.equal(scanRes.ok, true);
  assert.equal(scanRes.openEndedQuestions.length, 1);

  const hosts = doc.querySelectorAll('[data-flowfru-open-ended-host="true"]');
  assert.equal(hosts.length, 1);
  const shadow = hosts[0].shadowRoot;
  assert.ok(shadow, "Shadow root must be attached for style isolation");
  assert.ok(shadow.querySelector("style"), "Shadow root must include scoped <style>");

  const draftBtn = shadow.querySelector('[data-flowfru-action="draft"]');
  const refineInput = shadow.querySelector('[data-flowfru-role="refine-input"]');
  const refineBtn = shadow.querySelector('[data-flowfru-action="refine"]');
  const insertBtn = shadow.querySelector('[data-flowfru-action="insert"]');
  const previewArea = shadow.querySelector('[data-flowfru-role="draft-preview"]');
  assert.ok(draftBtn && refineInput && refineBtn && insertBtn && previewArea);

  // 1. Click "Draft with Career Memory"
  draftBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sentMessages[0].type, "DRAFT_OPEN_ENDED_ANSWER");
  assert.equal(previewArea.value, "I scaled Snowflake pipelines by 40% at Acme Corp.");

  // 2. Enter refinement prompt and click "Refine"
  refineInput.value = "shorten to 1 sentence";
  refineBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sentMessages[1].type, "DRAFT_OPEN_ENDED_ANSWER");
  assert.equal(sentMessages[1].payload.refinementInstruction, "shorten to 1 sentence");
  assert.equal(sentMessages[1].payload.previousDraft, "I scaled Snowflake pipelines by 40% at Acme Corp.");
  assert.equal(previewArea.value, "Shortened: I scaled Snowflake pipelines by 40%.");

  // 3. Click "Insert Answer" -> writes to ATS textarea + highlights for review
  insertBtn.click();
  assert.equal(essay.value, "Shortened: I scaled Snowflake pipelines by 40%.");
  assert.equal(essay.getAttribute("data-flowfru-review"), "true");

  // 4. Undo restores ATS textarea
  const undoRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_UNDO",
  });
  assert.equal(undoRes.ok, true);
  assert.equal(essay.value, "");
  assert.equal(essay.getAttribute("data-flowfru-review"), null);

  // 5. FLOWFRU_AUTOFILL_FILL_OPEN_ENDED works via runtime message
  const batchRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_OPEN_ENDED",
    payload: {
      answers: [
        {
          fieldId: scanRes.openEndedQuestions[0].fieldId,
          answer: "Auto-drafted answer for review.",
        },
      ],
      appendToUndoBatch: true,
    },
  });
  assert.equal(batchRes.ok, true);
  assert.equal(batchRes.filledCount, 1);
  assert.equal(essay.value, "Auto-drafted answer for review.");
  assert.equal(essay.getAttribute("data-flowfru-review"), "true");

  // 6. destroy() removes all Shadow-DOM hosts
  runtime.destroy();
  assert.equal(doc.querySelectorAll('[data-flowfru-open-ended-host="true"]').length, 0);
});

test("Ticket #92 Slice 3: captures substantive user-written open-ended ATS answers on blur into autofill_learned Career Memory without duplicates", async () => {
  const doc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/102");
  const essay = el("textarea", {
    id: "why_nubank",
    "aria-label": "Why do you want to work at Nubank?",
  });
  const form = el("form", { id: "application_form" }, [essay]);
  doc.body.appendChild(form);

  const learnedMessages: Array<{ type: string; payload: Record<string, any> }> = [];
  const runtime = createAutofillRuntime({
    doc,
    chromeApi: {
      runtime: {
        async sendMessage(msg: { type: string; payload: Record<string, any> }) {
          if (msg.type === "LEARN_OPEN_ENDED_ANSWER") {
            learnedMessages.push(msg);
          }
          return { ok: true };
        },
      },
    },
  });

  await runtime.handleMessage({ type: "FLOWFRU_AUTOFILL_SCAN" });

  // Trivial short answer -> ignored
  essay.value = "Yes";
  essay.dispatchEvent({ type: "blur", bubbles: false, cancelable: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(learnedMessages.length, 0);

  // Substantive user-written answer -> captured via LEARN_OPEN_ENDED_ANSWER
  essay.value = "I built real-time fraud pipelines in Python and Kafka processing 5M events/day.";
  essay.dispatchEvent({ type: "blur", bubbles: false, cancelable: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(learnedMessages.length, 1);
  assert.equal(learnedMessages[0].payload.questionPrompt, "Why do you want to work at Nubank?");
  assert.equal(
    learnedMessages[0].payload.answer,
    "I built real-time fraud pipelines in Python and Kafka processing 5M events/day."
  );

  // Second blur with unchanged answer -> deduplicated
  essay.dispatchEvent({ type: "blur", bubbles: false, cancelable: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(learnedMessages.length, 1);

  runtime.destroy();
});

test("Ticket #92 Slice 4: Side Panel AutoFill auto-drafts open-ended answers when verified Career Memory and AI Connection exist, and shows Start Burble Interview CTA when absent", () => {
  const popupHtml = readFileSync(path.join(EXTENSION_DIR, "popup.html"), "utf8");
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");

  assert.ok(popupHtml.includes('id="af-burble-cta"'));
  assert.ok(popupHtml.includes('id="btn-start-burble"'));
  assert.ok(popupHtml.includes("Start Burble Interview"));

  assert.ok(
    /hasVerifiedCareerMemory\s*===\s*true\s*&&\s*currentStatus\??\.hasByokKey\s*===\s*true/.test(
      popupJs
    ),
    "AutoFill must gate open-ended auto-drafting on verified Career Memory + AI Connection (hasByokKey)"
  );
  assert.ok(
    popupJs.includes("FLOWFRU_AUTOFILL_FILL_OPEN_ENDED"),
    "AutoFill must dispatch FLOWFRU_AUTOFILL_FILL_OPEN_ENDED to the active ATS tab"
  );
  assert.ok(
    /auto-drafted/i.test(popupJs),
    "AutoFill summary must surface auto-drafted open-ended answers for human review"
  );
});

test("Ticket #91 / Wave 4 Review: unified AutoFill Undo reverts standard + EEO + open-ended fields together", async () => {
  const doc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/999");
  const firstName = el("input", { id: "first_name", name: "first_name" });
  const email = el("input", { id: "email", name: "email" });
  const gender = el("select", { id: "gender", "aria-label": "Gender" }, [
    el("option", { value: "", textContent: "Select" }),
    el("option", { value: "female", textContent: "Female" }),
  ]);
  const essay = el("textarea", {
    id: "why_nubank",
    "aria-label": "Why do you want to work here?",
  });
  const form = el("form", { id: "application_form" }, [firstName, email, gender, essay]);
  doc.body.appendChild(form);

  const runtime = createAutofillRuntime({ doc, debounceMs: 0 });
  const scanRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_SCAN",
  });
  assert.equal(scanRes.standardFieldCount, 2);
  assert.equal(scanRes.eeoFieldCount, 1);
  assert.equal(scanRes.openEndedQuestions.length, 1);

  // 1. Standard fill
  const stdRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: {
      profileData: {
        profile: { fullName: "Sofia Garza", email: "sofia@flowfru.mx" },
      },
      onlyEmpty: false,
    },
  });
  assert.equal(stdRes.ok, true);
  assert.equal(firstName.value, "Sofia");
  assert.equal(email.value, "sofia@flowfru.mx");

  // 2. EEO fill with appendToUndoBatch: true (unified AutoFill)
  const eeoRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_EEO",
    payload: {
      eeoOptIn: true,
      eeo: { gender: "Female" },
      appendToUndoBatch: true,
    },
  });
  assert.equal(eeoRes.ok, true);
  assert.equal(gender.value, "female");

  // 3. Open-ended auto-draft fill with appendToUndoBatch: true
  const oeRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_OPEN_ENDED",
    payload: {
      answers: [
        {
          fieldId: scanRes.openEndedQuestions[0].fieldId,
          answer: "I love building reliable analytics platforms.",
        },
      ],
      appendToUndoBatch: true,
    },
  });
  assert.equal(oeRes.ok, true);
  assert.equal(essay.value, "I love building reliable analytics platforms.");

  // 4. Single Undo must revert ALL three categories: standard + EEO + open-ended
  const undoRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_UNDO",
  });
  assert.equal(undoRes.ok, true);
  assert.equal(firstName.value, "");
  assert.equal(email.value, "");
  assert.equal(gender.value, "");
  assert.equal(essay.value, "");

  // 5. popup.js must pass appendToUndoBatch: true on FLOWFRU_AUTOFILL_FILL_EEO
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");
  assert.match(
    popupJs,
    /FLOWFRU_AUTOFILL_FILL_EEO[\s\S]*?appendToUndoBatch:\s*true/,
    "popup.js must pass appendToUndoBatch: true when sending FLOWFRU_AUTOFILL_FILL_EEO"
  );

  runtime.destroy();
});
