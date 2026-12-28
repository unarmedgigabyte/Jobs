import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createAutofillRuntime } from "../extension/autofill-runtime.js";
import {
  createAutofillSession,
  createStepTransitionWatcher,
} from "../extension/lib/autofill-engine.js";
import {
  MockDocument,
  MockReactInput,
  el,
} from "./helpers/synthetic-dom";
import {
  setFrameworkControlledValue,
  selectCustomDropdownOption,
} from "../extension/lib/main-world-bridge.js";

const EXTENSION_DIR = path.join(process.cwd(), "extension");

test("Ticket #118 Slice 1: removes all open-ended drafting overlays and drawer UI controls completely", async () => {
  // 1. Deleted overlay module and background injection entry
  assert.equal(
    existsSync(path.join(EXTENSION_DIR, "lib", "open-ended-overlay.js")),
    false,
    "extension/lib/open-ended-overlay.js must be deleted"
  );

  const bgControllerSrc = readFileSync(
    path.join(EXTENSION_DIR, "lib", "background-controller.js"),
    "utf8"
  );
  assert.ok(
    !bgControllerSrc.includes("open-ended-overlay.js"),
    "background-controller.js must not inject open-ended-overlay.js"
  );

  // 2. Drawer HTML and JS contain zero open-ended drafting / Insert Answer controls
  const popupHtml = readFileSync(path.join(EXTENSION_DIR, "popup.html"), "utf8");
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");
  const runtimeJs = readFileSync(
    path.join(EXTENSION_DIR, "autofill-runtime.js"),
    "utf8"
  );

  for (const forbidden of [
    "Draft with Career Memory",
    "Insert Answer",
    "af-open-ended-card",
    "open-ended-list",
    "af-burble-cta",
    "btn-start-burble",
    "DRAFT_OPEN_ENDED_ANSWER",
    "LEARN_OPEN_ENDED_ANSWER",
    "FLOWFRU_AUTOFILL_INSERT_ANSWER",
    "FLOWFRU_AUTOFILL_FILL_OPEN_ENDED",
  ]) {
    assert.ok(!popupHtml.includes(forbidden), `popup.html must not contain ${forbidden}`);
    assert.ok(!popupJs.includes(forbidden), `popup.js must not contain ${forbidden}`);
  }
  assert.ok(!runtimeJs.includes("open-ended-overlay"), "autofill-runtime.js must not reference open-ended-overlay");
  assert.ok(!runtimeJs.includes("DRAFT_OPEN_ENDED_ANSWER"), "autofill-runtime.js must not send DRAFT_OPEN_ENDED_ANSWER");
  assert.ok(!runtimeJs.includes("LEARN_OPEN_ENDED_ANSWER"), "autofill-runtime.js must not send LEARN_OPEN_ENDED_ANSWER");

  // 3. Scanning a Workday form with a Role Description textarea mounts zero overlays and never mutates the form tree
  const doc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const roleDesc = el("textarea", {
    id: "role-description",
    "data-automation-id": "description",
    "aria-label": "Role Description",
  });
  const firstName = el("input", {
    "data-automation-id": "legalNameSection_firstName",
    type: "text",
  });
  const form = el("form", { "data-automation-id": "applyFlowPage" }, [firstName, roleDesc]);
  doc.body.appendChild(form);

  const initialChildCount = form.children.length;
  const sentMessages: unknown[] = [];
  const runtime = createAutofillRuntime({
    doc,
    chromeApi: {
      runtime: {
        sendMessage(msg: unknown) {
          sentMessages.push(msg);
          return Promise.resolve({ ok: true });
        },
      },
    },
    debounceMs: 0,
  });

  const scanRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_SCAN",
  });
  assert.equal(scanRes.ok, true);
  assert.equal(
    form.children.length,
    initialChildCount,
    "Scanning must never insert DOM nodes into employer React form trees"
  );
  assert.equal(
    doc.querySelectorAll('[data-flowfru-open-ended-host="true"]').length,
    0,
    "Zero open-ended overlays may be mounted"
  );

  // Blur on textarea must NOT trigger LEARN_OPEN_ENDED_ANSWER
  roleDesc.value = "Built high-throughput clinical data pipelines across 12 trials.";
  roleDesc.dispatchEvent({ type: "blur", bubbles: false, cancelable: false });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(sentMessages.length, 0, "Textarea blur must never send learn messages");

  // Legacy open-ended runtime messages are rejected
  const insertRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_INSERT_ANSWER",
    payload: { fieldId: "ff_2", answer: "test" },
  });
  assert.equal(insertRes.ok, false);

  const fillOeRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_OPEN_ENDED",
    payload: { answers: [{ fieldId: "ff_2", answer: "test" }] },
  });
  assert.equal(fillOeRes.ok, false);

  runtime.destroy();
});

test("Ticket #118 Slice 2: DOM scanner and step-transition MutationObserver strictly ignore FlowFRU-owned data-flowfru-* hosts to prevent self-triggered re-scan loops", () => {
  const doc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");

  // Real employer ATS form with 1 field
  const firstName = el("input", {
    "data-automation-id": "legalNameSection_firstName",
    type: "text",
  });
  const form = el("form", { "data-automation-id": "applyFlowPage" }, [firstName]);
  doc.body.appendChild(form);

  // FlowFRU right-docked Shadow DOM drawer host containing controls that MUST be ignored
  const drawerHost = el("div", {
    id: "flowfru-extension-drawer-host",
    "data-flowfru-drawer-host": "true",
    "data-open": "true",
  });
  const drawerShadow = drawerHost.attachShadow();
  const drawerEmailInput = el("input", {
    id: "drawer-email",
    type: "email",
    "aria-label": "Email",
  });
  const drawerCheckbox = el("input", {
    id: "af-overwrite-existing",
    type: "checkbox",
    "aria-label": "Overwrite existing",
  });
  drawerShadow.appendChild(drawerEmailInput);
  drawerShadow.appendChild(drawerCheckbox);
  doc.body.appendChild(drawerHost);

  // Additional FlowFRU-owned light-DOM host element (must also be ignored)
  const extraFlowFruHost = el("div", { "data-flowfru-ui": "true" }, [
    el("input", { id: "ff-internal-phone", type: "tel", "aria-label": "Phone" }),
  ]);
  doc.body.appendChild(extraFlowFruHost);

  const session = createAutofillSession({ doc, url: doc.location.href });
  const initialScan = session.scanStep();

  // Must ONLY discover the real employer field, never inputs inside FlowFRU hosts or their shadow roots
  assert.equal(initialScan.standardFieldCount, 1);

  // Filling must still work on employer field and subsequent scan must NOT lose it after data-flowfru-filled="true" is added
  const fillRes = session.fillStandardFields({
    profile: { fullName: "Sofia Garza", email: "sofia@flowfru.mx", phone: "+52 55 1234 5678" },
  });
  assert.equal(fillRes.ok, true);
  assert.equal(fillRes.filledCount, 1);
  assert.equal(firstName.value, "Sofia");
  assert.equal(drawerEmailInput.value, "", "Inputs inside FlowFRU hosts must never be filled");

  const rescanAfterFill = session.scanStep();
  assert.equal(
    rescanAfterFill.standardFieldCount,
    1,
    "Employer fields marked with data-flowfru-filled must remain discoverable on rescan"
  );

  // MutationObserver test: FlowFRU-owned mutations must NOT trigger onStepChanged even if stepSignature would shift
  const observerHook: { cb: ((records?: any[]) => void) | null } = { cb: null };
  class RecordAwareMutationObserver {
    constructor(cb: (records?: any[]) => void) {
      observerHook.cb = cb;
    }
    observe() {}
    disconnect() {
      observerHook.cb = null;
    }
  }

  let stepChangedCount = 0;
  const watcher = createStepTransitionWatcher({
    doc,
    win: { addEventListener() {}, removeEventListener() {} },
    session,
    MutationObserverCtor: RecordAwareMutationObserver as any,
    debounceMs: 0,
    onStepChanged() {
      stepChangedCount += 1;
    },
  });

  // Add a real field behind the scenes so signature WOULD change if a re-scan fired
  const lastName = el("input", {
    "data-automation-id": "legalNameSection_lastName",
    type: "text",
  });
  form.appendChild(lastName);

  // 1. Mutation inside FlowFRU drawer host -> MUST be ignored (no re-scan)
  observerHook.cb!([
    {
      type: "childList",
      target: drawerHost,
      addedNodes: [el("div", { "data-flowfru-drawer-panel": "true" })],
      removedNodes: [],
    },
  ]);
  assert.equal(stepChangedCount, 0, "Mutations targeting a FlowFRU host must be ignored");

  // 2. ChildList mutation on doc.body adding/removing ONLY a FlowFRU host -> MUST be ignored
  observerHook.cb!([
    {
      type: "childList",
      target: doc.body,
      addedNodes: [drawerHost],
      removedNodes: [],
    },
  ]);
  assert.equal(stepChangedCount, 0, "Adding a FlowFRU host to body must not trigger a step re-scan");

  // 3. Attribute mutation on data-flowfru-* attribute -> MUST be ignored
  observerHook.cb!([
    {
      type: "attributes",
      target: firstName,
      attributeName: "data-flowfru-filled",
      addedNodes: [],
      removedNodes: [],
    },
  ]);
  assert.equal(stepChangedCount, 0, "data-flowfru-* attribute mutations must not trigger a step re-scan");

  // 4. Genuine ATS form mutation -> MUST trigger onStepChanged
  observerHook.cb!([
    {
      type: "childList",
      target: form,
      addedNodes: [lastName],
      removedNodes: [],
    },
  ]);
  assert.equal(stepChangedCount, 1, "Genuine ATS DOM mutations must trigger step re-scan");

  watcher.stop();
});

test("Ticket #118 Slice 3: defaults to filling empty fields only (onlyEmpty: true) and exposes an unchecked 'Overwrite existing' toggle in the drawer", async () => {
  // 1. Static drawer UI check: Overwrite existing toggle present & unchecked by default, popup.js defaults onlyEmpty to true
  const popupHtml = readFileSync(path.join(EXTENSION_DIR, "popup.html"), "utf8");
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");

  const overwriteInputMatch = popupHtml.match(
    /<input[^>]*id="af-overwrite-existing"[^>]*>/i
  );
  assert.ok(overwriteInputMatch, "popup.html must expose #af-overwrite-existing toggle");
  assert.ok(
    !/\bchecked\b/i.test(overwriteInputMatch[0]),
    "#af-overwrite-existing must be unchecked by default"
  );
  assert.ok(
    popupHtml.includes("Overwrite existing"),
    'popup.html must label the toggle "Overwrite existing"'
  );
  assert.ok(
    popupJs.includes("af-overwrite-existing"),
    "popup.js must read #af-overwrite-existing when running AutoFill"
  );
  assert.ok(
    !/onlyEmpty:\s*false/.test(popupJs),
    "popup.js must not hardcode onlyEmpty: false"
  );

  // 2. Runtime behavior: default fill (omitting onlyEmpty) preserves pre-filled ATS-parsed fields and fills only empty fields
  const doc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const prefilledFirst = el("input", {
    "data-automation-id": "legalNameSection_firstName",
    type: "text",
    value: "Sofia (Parsed)",
  });
  const emptyLast = el("input", {
    "data-automation-id": "legalNameSection_lastName",
    type: "text",
    value: "",
  });
  const emptyEmail = el("input", {
    "data-automation-id": "email",
    type: "email",
    value: "",
  });
  const prefilledCountry = el("select", { "data-automation-id": "addressSection_country" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "US", textContent: "United States" }),
    el("option", { value: "MX", textContent: "Mexico" }),
  ]);
  prefilledCountry.value = "US";

  doc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [
      prefilledFirst,
      emptyLast,
      emptyEmail,
      prefilledCountry,
    ])
  );

  const runtime = createAutofillRuntime({ doc, debounceMs: 0 });
  const profileData = {
    profile: {
      fullName: "Sofia Garza",
      email: "sofia@flowfru.mx",
      country: "Mexico",
    },
  };

  // Default run (onlyEmpty omitted -> true)
  const defaultRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: { profileData },
  });
  assert.equal(defaultRes.ok, true);
  assert.equal(defaultRes.filledCount, 2);
  assert.equal(defaultRes.skippedAlreadyFilledCount, 2);
  assert.equal(prefilledFirst.value, "Sofia (Parsed)", "Pre-filled field must be preserved by default");
  assert.equal(prefilledCountry.value, "US", "Pre-selected dropdown must be preserved by default");
  assert.equal(emptyLast.value, "Garza");
  assert.equal(emptyEmail.value, "sofia@flowfru.mx");

  // Candidate manually edits emptyEmail -> even Overwrite existing must keep manual user edits
  emptyEmail.value = "custom.manual@flowfru.mx";
  emptyEmail.dispatchEvent({ type: "input", bubbles: true, cancelable: true });

  // Overwrite existing enabled (onlyEmpty: false) -> replaces pre-filled fields while keeping manual edits
  const overwriteRes: Record<string, any> = await runtime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: { profileData, onlyEmpty: false },
  });
  assert.equal(overwriteRes.ok, true);
  assert.equal(prefilledFirst.value, "Sofia");
  assert.equal(prefilledCountry.value, "MX");
  assert.equal(emptyEmail.value, "custom.manual@flowfru.mx", "Manual user edit must never be overwritten");
  assert.equal(overwriteRes.skippedUserEditedCount, 1);

  runtime.destroy();
});

test("Ticket #118 Slice 4: never invokes incomplete synthetic React __reactProps$.onChange or fiber onClick stubs and resets _valueTracker to previousValue with composed events", async () => {
  // 1. main-world-bridge: even if a React input drifts/resets on input, MUST NOT call __reactProps$.onChange(fakeStub)
  const reactInput = new MockReactInput("input", {
    type: "text",
    name: "first_name",
    value: "Initial",
  });
  const trackerLog: string[] = [];
  (reactInput as any)._valueTracker = {
    getValue: () => "Initial",
    setValue: (v: string) => trackerLog.push(v),
  };
  let reactPropsOnChangeCalled = false;
  (reactInput as any).__reactProps$workday = {
    onChange() {
      reactPropsOnChangeCalled = true;
    },
  };
  // Simulate a controlled component that rejects the write during input event
  reactInput.addEventListener("input", () => {
    reactInput.value = "Initial";
  });

  setFrameworkControlledValue(reactInput, "Sofia");
  assert.equal(
    reactPropsOnChangeCalled,
    false,
    "main-world-bridge must NEVER invoke incomplete synthetic __reactProps$.onChange stubs"
  );
  assert.deepEqual(
    trackerLog,
    ["Initial"],
    "_valueTracker.setValue must be reset to previousValue (never nextValue)"
  );

  // 2. main-world-bridge dropdown option: MUST NOT call fiber memoizedProps.onClick / innerProps.onClick with fake stub
  const doc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const triggerBtn = el("button", {
    type: "button",
    "data-automation-id": "addressSection_country",
    "aria-haspopup": "listbox",
    textContent: "Select One",
  });
  const listbox = el("div", { role: "listbox", hidden: true });
  const optMx = el("div", {
    role: "option",
    "data-automation-id": "promptOption",
    textContent: "Mexico",
  });
  let fakeFiberClickCalled = false;
  (optMx as any).__reactFiber$workday = {
    memoizedProps: {
      onClick() {
        fakeFiberClickCalled = true;
      },
      innerProps: {
        onClick() {
          fakeFiberClickCalled = true;
        },
      },
    },
    return: null,
  };
  triggerBtn.addEventListener("click", () => {
    listbox.hidden = false;
    listbox.removeAttribute("hidden");
  });
  optMx.addEventListener("click", () => {
    triggerBtn.textContent = "Mexico";
    triggerBtn.innerText = "Mexico";
    listbox.hidden = true;
  });
  listbox.appendChild(optMx);
  doc.body.appendChild(el("form", { "data-automation-id": "applyFlowPage" }, [triggerBtn, listbox]));

  const picked = selectCustomDropdownOption(triggerBtn, "Mexico", { doc });
  assert.equal(picked.ok, true);
  assert.equal(
    fakeFiberClickCalled,
    false,
    "main-world-bridge must NEVER invoke incomplete synthetic React fiber onClick stubs"
  );
  assert.equal(optMx.clickCount, 1, "Option must be selected via genuine DOM click sequence");
  assert.ok(
    optMx.events.some((e) => e.type === "mousedown") &&
      optMx.events.some((e) => e.type === "mouseup") &&
      optMx.events.some((e) => e.type === "click"),
    "Option selection must dispatch real pointer/mouse click sequence"
  );

  // 3. autofill-engine directly (without main-world-bridge): resets _valueTracker to previousValue & inserts zero DOM nodes into form
  const wdDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const directReactInput = new MockReactInput("input", {
    "data-automation-id": "legalNameSection_firstName",
    type: "text",
    value: "",
  });
  const directTrackerLog: string[] = [];
  (directReactInput as any)._valueTracker = {
    getValue: () => "",
    setValue: (v: string) => directTrackerLog.push(v),
  };
  const wdForm = el("form", { "data-automation-id": "applyFlowPage" }, [directReactInput]);
  wdDoc.body.appendChild(wdForm);

  const session = createAutofillSession({ doc: wdDoc, url: wdDoc.location.href });
  const fillRes = await session.fillStandardFieldsAsync({
    profile: { fullName: "Sofia Garza" },
  });
  assert.equal(fillRes.ok, true);
  assert.equal(directReactInput.nativeSetterUsed, true);
  assert.equal(directReactInput.reactStateValue, "Sofia");
  assert.deepEqual(
    directTrackerLog,
    [""],
    "autofill-engine fallback must also reset _valueTracker to previousValue"
  );
  assert.equal(wdForm.children.length, 1, "Autofill must never insert DOM nodes into React-owned forms");
});

test("Ticket #118 Slice 5: custom searchable dropdowns wait asynchronously past loading states, never force invalid non-option free text on blur, support Greenhouse React-Select, and throttle multi-chip fills", async () => {
  // 1. Workday searchable prompt (multiSelectContainer + searchBox) requiring Enter + async loading indicator
  const wdDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const multiContainer = el("div", {
    "data-automation-id": "multiSelectContainer",
  });
  const searchBox = el("input", {
    type: "text",
    role: "combobox",
    "data-automation-id": "searchBox",
    "aria-label": "Country",
    "aria-haspopup": "listbox",
  });
  multiContainer.appendChild(searchBox);

  let wdLoadingEl: ReturnType<typeof el> | null = null;
  let wdPopupEl: ReturnType<typeof el> | null = null;
  let enterTriggeredSearch = false;

  searchBox.addEventListener("keydown", (evt) => {
    if (evt.key === "Enter" && !enterTriggeredSearch) {
      enterTriggeredSearch = true;
      wdLoadingEl = el("div", {
        "data-automation-id": "loadingIndicator",
        textContent: "Loading...",
      });
      wdDoc.body.appendChild(wdLoadingEl);
      setTimeout(() => {
        if (wdLoadingEl) {
          wdLoadingEl.hidden = true;
          wdLoadingEl.setAttribute("hidden", "");
        }
        wdPopupEl = el("div", { "data-automation-id": "activeListContainer", role: "listbox" });
        const optMx = el("div", {
          "data-automation-id": "promptOption",
          textContent: "Mexico",
        });
        optMx.addEventListener("click", () => {
          const pill = el("div", {
            "data-automation-id": "selectedItem",
            textContent: "Mexico",
          });
          multiContainer.appendChild(pill);
          searchBox.value = "";
          if (wdPopupEl) wdPopupEl.hidden = true;
        });
        wdPopupEl.appendChild(optMx);
        wdDoc.body.appendChild(wdPopupEl);
      }, 40);
    }
  });

  // Unmatched searchable combobox where NO matching option renders -> MUST NOT force-write raw text on blur
  const unmatchedCombo = el("input", {
    id: "unmatched-state",
    type: "text",
    role: "combobox",
    "data-automation-id": "addressSection_stateProvince",
    "aria-label": "State",
    "aria-haspopup": "listbox",
  });

  // Multi-chip Skills input to verify throttled spacing
  const skillTimestamps: Array<{ skill: string; ts: number }> = [];
  const skillsInput = el("input", {
    type: "text",
    "data-automation-id": "skills-input",
    "aria-label": "Skills",
  });
  skillsInput.addEventListener("keydown", (evt) => {
    if (evt.key === "Enter" && skillsInput.value.trim()) {
      skillTimestamps.push({ skill: skillsInput.value.trim(), ts: Date.now() });
    }
  });

  wdDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [
      multiContainer,
      unmatchedCombo,
      skillsInput,
    ])
  );

  const session = createAutofillSession({ doc: wdDoc, url: wdDoc.location.href });
  const wdRes = await session.fillStandardFieldsAsync(
    {
      profile: {
        country: "Mexico",
        region: "CDMX",
        syncedCareer: { skills: ["SQL", "dbt", "BigQuery"] },
      },
    },
    { comboboxTimeoutMs: 140, chipDelayMs: 25 }
  );

  assert.equal(enterTriggeredSearch, true, "Workday searchBox prompt must press Enter to trigger search RPC");
  const pills = multiContainer.querySelectorAll('[data-automation-id="selectedItem"]');
  assert.equal(pills.length, 1, "Workday prompt must commit a selectedItem pill after async load");
  assert.equal(pills[0].textContent, "Mexico");

  // Unmatched combobox MUST be cleared and dismissed with Escape + blur (never left with invalid raw text!)
  assert.equal(
    unmatchedCombo.value,
    "",
    "Unmatched combobox must clear invalid raw text instead of force-submitting on blur"
  );
  assert.ok(
    unmatchedCombo.events.some((e) => e.type === "keydown" && e.key === "Escape"),
    "Unmatched combobox must dispatch Escape to dismiss popup cleanly"
  );
  assert.equal(unmatchedCombo.getAttribute("data-flowfru-filled"), null);
  assert.ok(
    wdRes.failedCount >= 1,
    "Unmatched combobox must be counted as failed instead of falsely reported as filled"
  );

  // Multi-chip Skills must be filled sequentially with throttling
  assert.deepEqual(
    skillTimestamps.map((s) => s.skill),
    ["SQL", "dbt", "BigQuery"]
  );
  const chipSpanMs =
    skillTimestamps[skillTimestamps.length - 1].ts - skillTimestamps[0].ts;
  assert.ok(
    chipSpanMs >= 30,
    `Multi-chip fills must be throttled safely (observed ${chipSpanMs}ms across 3 chips)`
  );

  // 2. Greenhouse React-Select async options with loading notice & disabled option filtering
  const ghDoc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/42");
  const rsControl = el("div", { class: "select__control" });
  const rsSingleValue = el("div", { class: "select__single-value", textContent: "" });
  const rsInput = el("input", {
    id: "gh-country",
    type: "text",
    role: "combobox",
    "aria-label": "Country",
    "aria-haspopup": "listbox",
  });
  rsControl.appendChild(rsSingleValue);
  rsControl.appendChild(rsInput);

  let rsMenu: ReturnType<typeof el> | null = null;
  rsInput.addEventListener("input", () => {
    if (rsMenu) return;
    rsMenu = el("div", { class: "select__menu" }, [
      el("div", { class: "select__menu-notice--loading", textContent: "Loading..." }),
    ]);
    ghDoc.body.appendChild(rsMenu);
    setTimeout(() => {
      if (!rsMenu) return;
      rsMenu.children[0].hidden = true;
      const disabledOpt = el("div", {
        class: "select__option select__option--is-disabled",
        textContent: "Mexico",
      });
      const enabledOpt = el("div", {
        class: "select__option",
        textContent: "Mexico",
      });
      // React-Select commits on mousedown
      enabledOpt.addEventListener("mousedown", () => {
        rsSingleValue.textContent = "Mexico";
        rsInput.value = "";
        if (rsMenu) rsMenu.hidden = true;
      });
      rsMenu.appendChild(disabledOpt);
      rsMenu.appendChild(enabledOpt);
    }, 30);
  });

  ghDoc.body.appendChild(el("form", { id: "application_form" }, [rsControl]));
  const ghSession = createAutofillSession({ doc: ghDoc, url: ghDoc.location.href });
  const ghRes = await ghSession.fillStandardFieldsAsync(
    { profile: { country: "Mexico" } },
    { comboboxTimeoutMs: 250 }
  );
  assert.equal(ghRes.ok, true);
  assert.equal(ghRes.filledCount, 1);
  assert.equal(rsSingleValue.textContent, "Mexico");
});

test("Ticket #118 Slice 6: verifies actual post-fill DOM values and detects Workday VPS| and [role='alert'] ATS error banners instead of falsely reporting success", async () => {
  // 1. Post-fill DOM verification catches React-reverted inputs
  const verifyDoc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/55");
  const rejectedFirst = el("input", { id: "first_name", name: "first_name", type: "text" });
  rejectedFirst.addEventListener("change", () => {
    // Simulates controlled component reverting programmatic value back to empty
    rejectedFirst.value = "";
  });
  const acceptedLast = el("input", { id: "last_name", name: "last_name", type: "text" });
  verifyDoc.body.appendChild(
    el("form", { id: "application_form" }, [rejectedFirst, acceptedLast])
  );

  const verifyRuntime = createAutofillRuntime({ doc: verifyDoc, debounceMs: 0 });
  const verifyRes: Record<string, any> = await verifyRuntime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: { profileData: { profile: { fullName: "Sofia Garza" } } },
  });
  assert.equal(verifyRes.ok, true);
  assert.equal(verifyRes.filledCount, 1, "Only verified persisted fields may be counted as filled");
  assert.equal(verifyRes.failedCount, 1, "Reverted field must be counted as failed");
  assert.equal(verifyRes.failedFields[0].reason, "value_not_persisted");
  assert.equal(
    rejectedFirst.getAttribute("data-flowfru-filled"),
    null,
    "Reverted field must not retain filled highlight"
  );
  assert.equal(acceptedLast.value, "Garza");
  verifyRuntime.destroy();

  // 2. Workday VPS| error banner detected mid-fill -> aborts remaining fills & returns ok: false
  const wdDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const wdFirst = el("input", {
    "data-automation-id": "legalNameSection_firstName",
    type: "text",
  });
  const wdLast = el("input", {
    "data-automation-id": "legalNameSection_lastName",
    type: "text",
  });
  const wdEmail = el("input", {
    "data-automation-id": "email",
    type: "email",
  });
  const hiddenAlert = el("div", {
    role: "alert",
    hidden: true,
    textContent: "Hidden template error VPS|0000",
  });

  // Trigger Workday VPS| banner when first field is filled
  wdFirst.addEventListener("change", () => {
    const vpsBanner = el("div", {
      "data-automation-id": "errorBanner",
      role: "alert",
      textContent: "Something went wrong. Error Code: VPS|9f8e7d6c-1234",
    });
    wdDoc.body.appendChild(vpsBanner);
  });

  wdDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [
      hiddenAlert,
      wdFirst,
      wdLast,
      wdEmail,
    ])
  );

  const wdRuntime = createAutofillRuntime({ doc: wdDoc, debounceMs: 0 });
  const wdRes: Record<string, any> = await wdRuntime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: {
      profileData: {
        profile: { fullName: "Sofia Garza", email: "sofia@flowfru.mx" },
      },
    },
  });
  assert.equal(wdRes.ok, false, "Workday VPS| error banner must fail the autofill result");
  assert.equal(wdRes.hasWorkdayVpsError, true);
  assert.ok(Array.isArray(wdRes.atsErrors) && wdRes.atsErrors.length >= 1);
  assert.equal(wdRes.atsErrors[0].code, "VPS|9f8e7d6c-1234");
  assert.match(String(wdRes.error || ""), /VPS\|9f8e7d6c-1234/);
  assert.equal(wdLast.value, "", "Fill must abort immediately after a Workday VPS| crash banner appears");
  assert.equal(wdEmail.value, "", "Subsequent fields must not be filled after VPS| error");
  assert.equal(wdRes.canUndo, true, "Undo must stay available to revert already-touched fields");
  wdRuntime.destroy();

  // 3. Generic [role="alert"] error banner appearing during fill is surfaced honestly
  const alertDoc = new MockDocument("https://jobs.lever.co/kavak/123/apply");
  const leverName = el("input", { name: "name", type: "text" });
  leverName.addEventListener("blur", () => {
    alertDoc.body.appendChild(
      el("div", {
        role: "alert",
        textContent: "Unable to process your input. Please verify this required field.",
      })
    );
  });
  alertDoc.body.appendChild(el("form", { class: "application-form" }, [leverName]));

  const alertRuntime = createAutofillRuntime({ doc: alertDoc, debounceMs: 0 });
  const alertRes: Record<string, any> = await alertRuntime.handleMessage({
    type: "FLOWFRU_AUTOFILL_FILL_STANDARD",
    payload: { profileData: { profile: { fullName: "Sofia Garza" } } },
  });
  assert.equal(alertRes.ok, false, "Visible [role='alert'] error banner must be surfaced as a failure");
  assert.ok(Array.isArray(alertRes.atsErrors) && alertRes.atsErrors.length >= 1);
  assert.match(String(alertRes.error || ""), /Unable to process/i);
  alertRuntime.destroy();

  // 4. Static popup.js check: surfaces ATS errors / failedCount honestly instead of claiming success
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");
  assert.ok(
    popupJs.includes("atsErrors") || popupJs.includes("hasWorkdayVpsError"),
    "popup.js must check ATS error banner fields on fill results"
  );
  assert.ok(
    popupJs.includes("failedCount"),
    "popup.js must surface failedCount honestly when fields fail verification"
  );
});
