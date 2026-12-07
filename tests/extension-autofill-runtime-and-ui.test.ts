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
  assert.ok(popupJs.includes("autofill-runtime.js"));
  assert.ok(popupJs.includes("chrome.tabs.onActivated"));
  assert.ok(popupJs.includes("chrome.tabs.onUpdated"));

  // Ticket #78 + #85: multi-frame injection (allFrames: true) & AutoFill stays clickable even when standardFieldCount === 0
  assert.ok(popupJs.includes("allFrames: true"));
  assert.ok(
    !/btnFillStep\.disabled\s*=\s*scan\.standardFieldCount\s*===\s*0/.test(popupJs),
    "AutoFill must remain clickable even when initial scan finds 0 standard fields"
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
