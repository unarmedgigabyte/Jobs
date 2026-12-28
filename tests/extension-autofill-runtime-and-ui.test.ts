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

test("Slice 7: on-demand autofill runtime handles scan, fill standard, CV already-uploaded check + replace, EEO opt-in gate, Undo, leaves open-ended textareas untouched, and never clicks Submit", async () => {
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

  // 1. Scan current step (zero injected overlays on textareas)
  const scanRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_SCAN",
  });
  assert.equal(scanRes.ok, true);
  assert.equal(scanRes.adapterName, "Greenhouse");
  assert.equal(scanRes.standardFieldCount, 2);
  assert.equal(scanRes.eeoFieldCount, 1);
  assert.equal(scanRes.resumeStatus.alreadyUploaded, true);
  assert.equal(scanRes.resumeStatus.existingFilename, "Old_CV.pdf");
  assert.equal(doc.querySelectorAll('[data-flowfru-open-ended-host="true"]').length, 0);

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
    payload: { eeoOptIn: true, eeo: { gender: "Female" }, appendToUndoBatch: true },
  });
  assert.equal(eeoOk.ok, true);
  assert.equal(gender.value, "female");

  // 5. Undo restores standard + EEO together
  const undoRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_UNDO",
  });
  assert.equal(undoRes.ok, true);
  assert.equal(firstName.value, "");
  assert.equal(email.value, "");
  assert.equal(gender.value, "");
  assert.equal(essay.value, "");

  // 6. Submit button & form NEVER triggered
  assert.equal(submitBtn.clickCount, 0);
  assert.equal(form.submitCount, 0);

  runtime.destroy();
});

test("Slice 7: Side Panel UI exposes streamlined Application Autofill controls (AutoFill, Undo, Overwrite existing toggle, External Job Scanner, Settings + Disconnect), removes open-ended drafting, and obeys static never-submit & zero-leak invariants", () => {
  const popupHtml = readFileSync(path.join(EXTENSION_DIR, "popup.html"), "utf8");
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");

  // Required Side Panel UI controls (Ticket #85 + Ticket #118)
  assert.ok(popupHtml.includes("Application Autofill"));
  assert.ok(popupHtml.includes("External Job Scanner"));
  assert.ok(!popupHtml.includes("Clip Job Posting"));
  assert.ok(popupHtml.includes('id="btn-fill-step"'));
  assert.ok(popupHtml.includes("AutoFill"));
  assert.ok(!popupHtml.includes("Scan &amp; Fill This Step"));
  assert.ok(!popupHtml.includes("Scan & Fill This Step"));
  assert.ok(popupHtml.includes('id="btn-undo-autofill"'));
  assert.ok(popupHtml.includes('id="af-overwrite-existing"'));
  assert.ok(popupHtml.includes("Overwrite existing"));
  assert.ok(popupHtml.includes('id="btn-open-settings"'));
  assert.ok(popupHtml.includes('id="btn-disconnect-wipe"'));

  // Removed legacy clutter & open-ended drafting UI (Ticket #118)
  assert.ok(!popupHtml.includes('id="status-eeo-badge"'));
  assert.ok(!popupHtml.includes('id="af-adapter-badge"'));
  assert.ok(!popupHtml.includes('id="af-step-summary"'));
  assert.ok(!popupHtml.includes('id="af-resume-card"'));
  assert.ok(!popupHtml.includes('id="af-eeo-card"'));
  assert.ok(!popupHtml.includes('id="settings-panel"'));
  assert.ok(!popupHtml.includes('id="af-open-ended-card"'));
  assert.ok(!popupHtml.includes('id="open-ended-list"'));
  assert.ok(!popupHtml.includes('id="btn-start-burble"'));
  assert.ok(!popupJs.includes("Draft with Career Memory"));
  assert.ok(!popupJs.includes("Insert Answer"));
  assert.ok(!popupJs.includes("DRAFT_OPEN_ENDED_ANSWER"));
  assert.ok(!popupJs.includes("LEARN_OPEN_ENDED_ANSWER"));

  // Side Panel wires unified PDF/EEO fill, tab refresh listeners, and on-demand script injection
  assert.ok(popupJs.includes("FETCH_ACTIVE_RESUME_PDF"));
  assert.ok(popupJs.includes("FETCH_EEO_IN_FLIGHT"));
  const bgControllerJs = readFileSync(
    path.join(EXTENSION_DIR, "lib", "background-controller.js"),
    "utf8"
  );
  assert.ok(popupJs.includes("INJECT_AUTOFILL_RUNTIME"));
  assert.ok(bgControllerJs.includes("autofill-runtime.js"));
  assert.ok(!bgControllerJs.includes("open-ended-overlay.js"));
  assert.ok(popupJs.includes("chrome.tabs.onActivated"));
  assert.ok(popupJs.includes("chrome.tabs.onUpdated"));
  assert.ok(popupJs.includes("FLOWFRU_ACTIVE_TAB_UPDATED"));

  // Multi-frame injection (allFrames: true) in background & AutoFill stays clickable even when standardFieldCount === 0
  assert.ok(bgControllerJs.includes("allFrames: true"));
  assert.ok(
    !/btnFillStep\.disabled\s*=\s*scan\.standardFieldCount\s*===\s*0/.test(popupJs),
    "AutoFill must remain clickable even when initial scan finds 0 standard fields"
  );

  // Ticket #118: AutoFill defaults to onlyEmpty: true unless Overwrite existing is toggled on
  assert.ok(
    popupJs.includes("afOverwriteExisting") && !/onlyEmpty:\s*false/.test(popupJs),
    "AutoFill in popup.js must default to onlyEmpty: true and respect #af-overwrite-existing"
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

test("Ticket #91 Slice 2: overrides garbled ATS text when Overwrite existing (onlyEmpty: false) is enabled while preserving manual edits, and drives async button[aria-haspopup='listbox'] & searchable pickers", async () => {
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

test("Ticket #91 / Wave 4 Review: unified AutoFill Undo reverts standard + EEO fields together", async () => {
  const doc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/999");
  const firstName = el("input", { id: "first_name", name: "first_name" });
  const email = el("input", { id: "email", name: "email" });
  const gender = el("select", { id: "gender", "aria-label": "Gender" }, [
    el("option", { value: "", textContent: "Select" }),
    el("option", { value: "female", textContent: "Female" }),
  ]);
  const form = el("form", { id: "application_form" }, [firstName, email, gender]);
  doc.body.appendChild(form);

  const runtime = createAutofillRuntime({ doc, debounceMs: 0 });
  const scanRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_SCAN",
  });
  assert.equal(scanRes.standardFieldCount, 2);
  assert.equal(scanRes.eeoFieldCount, 1);

  // 1. Standard fill
  const stdRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: {
      profileData: {
        profile: { fullName: "Sofia Garza", email: "sofia@flowfru.mx" },
      },
      onlyEmpty: true,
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

  // 3. Single Undo must revert BOTH standard + EEO fields
  const undoRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_UNDO",
  });
  assert.equal(undoRes.ok, true);
  assert.equal(firstName.value, "");
  assert.equal(email.value, "");
  assert.equal(gender.value, "");

  // 4. popup.js must pass appendToUndoBatch: true on FLOWFRU_AUTOFILL_FILL_EEO
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");
  assert.match(
    popupJs,
    /FLOWFRU_AUTOFILL_FILL_EEO[\s\S]*?appendToUndoBatch:\s*true/,
    "popup.js must pass appendToUndoBatch: true when sending FLOWFRU_AUTOFILL_FILL_EEO"
  );

  runtime.destroy();
});
