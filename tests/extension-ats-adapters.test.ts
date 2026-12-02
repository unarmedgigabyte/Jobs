import test from "node:test";
import assert from "node:assert/strict";
import {
  ATS_ADAPTERS,
  GENERIC_ADAPTER,
  detectAtsAdapter,
  listAtsAdapters,
} from "../extension/lib/ats-adapters.js";
import { MockDocument, el } from "./helpers/synthetic-dom";

test("Slice 2: exposes all 5 dedicated ATS adapters (Workday, Greenhouse, Lever, Ashby, Workable) plus Generic Heuristic fallback", () => {
  const names = listAtsAdapters();
  assert.deepEqual(names, [
    "Workday",
    "Greenhouse",
    "Lever",
    "Ashby",
    "Workable",
    "Generic Heuristic",
  ]);
  assert.equal(ATS_ADAPTERS.length, 5);
  assert.equal(GENERIC_ADAPTER.name, "Generic Heuristic");
});

test("Slice 2: detects Workday, Greenhouse, Lever, Ashby, Workable by URL or DOM signatures and falls back to Generic Heuristic", () => {
  // 1. Workday (URL and DOM data-automation-id)
  const wdDoc = new MockDocument("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Data-Engineer/apply");
  wdDoc.body.appendChild(
    el("div", { "data-automation-id": "applyFlowPage" }, [
      el("input", { "data-automation-id": "legalNameSection_firstName", type: "text" }),
      el("button", { "data-automation-id": "bottom-navigation-next-button", textContent: "Save and Continue" }),
    ])
  );
  const wdAdapter = detectAtsAdapter(wdDoc.location.href, wdDoc);
  assert.equal(wdAdapter.name, "Workday");
  assert.equal(
    (wdAdapter.getFieldMap() as Record<string, string>)['[data-automation-id="legalNameSection_firstName"]'],
    "first_name"
  );
  assert.ok(wdAdapter.getNextStepIndicator(wdDoc));

  // 2. Greenhouse (classic + React/Remix)
  const ghDoc = new MockDocument("https://job-boards.greenhouse.io/nubank/jobs/12345");
  ghDoc.body.appendChild(
    el("form", { id: "application_form" }, [
      el("input", { id: "first_name", name: "first_name", type: "text" }),
      el("input", { id: "resume", name: "resume", type: "file" }),
    ])
  );
  const ghAdapter = detectAtsAdapter(ghDoc.location.href, ghDoc);
  assert.equal(ghAdapter.name, "Greenhouse");
  assert.equal((ghAdapter.getFieldMap() as Record<string, string>)['input[name="first_name"]'], "first_name");
  assert.equal(ghAdapter.getFormRoot(ghDoc)?.id, "application_form");

  // 3. Lever
  const leverDoc = new MockDocument("https://jobs.lever.co/kavak/98765/apply");
  leverDoc.body.appendChild(
    el("form", { class: "application-form" }, [
      el("input", { name: "name", type: "text" }),
      el("input", { name: "urls[LinkedIn]", type: "url" }),
      el("textarea", { name: "cards[abc][field0]" }),
    ])
  );
  const leverAdapter = detectAtsAdapter(leverDoc.location.href, leverDoc);
  assert.equal(leverAdapter.name, "Lever");
  assert.equal((leverAdapter.getFieldMap() as Record<string, string>)['input[name="name"]'], "full_name");
  assert.equal((leverAdapter.getFieldMap() as Record<string, string>)['input[name="urls[LinkedIn]"]'], "linkedin_url");

  // 4. Ashby
  const ashbyDoc = new MockDocument("https://jobs.ashbyhq.com/linear/abc-123/application");
  ashbyDoc.body.appendChild(
    el("form", { class: "ashby-application-form" }, [
      el("input", { name: "_systemfield_name", type: "text" }),
      el("input", { name: "_systemfield_email", type: "email" }),
      el("input", { name: "_systemfield_resume", type: "file" }),
    ])
  );
  const ashbyAdapter = detectAtsAdapter(ashbyDoc.location.href, ashbyDoc);
  assert.equal(ashbyAdapter.name, "Ashby");
  assert.equal((ashbyAdapter.getFieldMap() as Record<string, string>)['input[name="_systemfield_name"]'], "full_name");
  assert.equal((ashbyAdapter.getFieldMap() as Record<string, string>)['input[name="_systemfield_resume"]'], "resume");

  // 5. Workable
  const workableDoc = new MockDocument("https://apply.workable.com/clip/j/ABCD1234/apply/");
  workableDoc.body.appendChild(
    el("form", { "data-ui": "application-form" }, [
      el("input", { name: "firstname", "data-ui": "firstname", type: "text" }),
      el("input", { name: "lastname", "data-ui": "lastname", type: "text" }),
      el("input", { name: "resume", "data-ui": "resume", type: "file" }),
    ])
  );
  const workableAdapter = detectAtsAdapter(workableDoc.location.href, workableDoc);
  assert.equal(workableAdapter.name, "Workable");
  assert.equal((workableAdapter.getFieldMap() as Record<string, string>)['[data-ui="firstname"]'], "first_name");
  assert.equal((workableAdapter.getFieldMap() as Record<string, string>)['[data-ui="resume"]'], "resume");

  // 6. Generic Heuristic fallback on arbitrary employer portal
  const customDoc = new MockDocument("https://careers.random-startup.mx/apply/data-analyst");
  customDoc.body.appendChild(
    el("form", {}, [
      el("input", { name: "candidate_email", type: "email", autocomplete: "email" }),
    ])
  );
  const genericAdapter = detectAtsAdapter(customDoc.location.href, customDoc);
  assert.equal(genericAdapter.name, "Generic Heuristic");
});
