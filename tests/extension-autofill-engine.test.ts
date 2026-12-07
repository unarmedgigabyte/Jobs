import test from "node:test";
import assert from "node:assert/strict";
import {
  createAutofillSession,
  createStepTransitionWatcher,
  isSubmitControl,
} from "../extension/lib/autofill-engine.js";
import {
  MockDocument,
  MockReactInput,
  createMockDataTransferCtor,
  createMockFileCtor,
  el,
} from "./helpers/synthetic-dom";

const SAMPLE_PROFILE_PAYLOAD = {
  profile: {
    fullName: "Sofia Garza",
    email: "sofia.garza@flowfru.mx",
    phone: "+52 55 1234 5678",
    address: "Av. Reforma 222",
    city: "Mexico City",
    region: "CDMX",
    country: "Mexico",
    headline: "Lead Analytics Engineer",
    linkedin: "https://linkedin.com/in/sofiagarza",
    website: "https://sofiagarza.dev",
    primaryCitizenship: "MX",
    secondaryCitizenship: "ES",
    applyCountries: ["MX", "US"],
    languageProficiencies: [
      {
        language: "English",
        general: "C1",
        reading: "C2",
        speaking: "C1",
        writing: "B2",
      },
      {
        language: "Spanish",
        general: "Native",
        reading: "Native",
        speaking: "Native",
        writing: "Native",
      },
    ],
    syncedCareer: {
      headline: "Lead Analytics Engineer",
      skills: ["SQL", "dbt", "BigQuery", "Python"],
      experience: [
        {
          company: "Kavak",
          title: "Senior Analytics Engineer",
          startDate: "2022-01",
          endDate: "Present",
          current: true,
        },
      ],
      education: [
        {
          school: "ITESM",
          degree: "B.S.",
          field: "Computer Science",
          startDate: "2015",
          endDate: "2019",
        },
      ],
    },
  },
  activeResume: {
    id: "res-1",
    name: "Analytics Lead CV",
    suggestedPdfFilename: "Sofia Garza - Lead Analytics Engineer - Resume.pdf",
  },
};

test("Slice 3: populates standard fields across Workday (with Shadow DOM & React controlled inputs), Greenhouse, Lever, Ashby, Workable & Generic Heuristic, supports Undo, and NEVER clicks Submit", () => {
  // 1. Workday fixture with React controlled input, Shadow DOM field, select, radio, Language Proficiency, Citizenship, EEO, open-ended, and Submit button
  const wdDoc = new MockDocument("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Analytics-Engineer/apply");
  const wdForm = el("form", { "data-automation-id": "applyFlowPage" });

  const reactFirstName = new MockReactInput("input", {
    "data-automation-id": "legalNameSection_firstName",
    type: "text",
  });
  const lastName = el("input", {
    "data-automation-id": "legalNameSection_lastName",
    type: "text",
  });
  const countrySelect = el("select", { "data-automation-id": "addressSection_country" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "US", textContent: "United States" }),
    el("option", { value: "MX", textContent: "Mexico" }),
  ]);
  const stateSelect = el("select", { "data-automation-id": "addressSection_stateProvince" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "JAL", textContent: "Jalisco" }),
    el("option", { value: "CMX", textContent: "Ciudad de México" }),
  ]);

  // Shadow DOM host wrapping email + English speaking proficiency select
  const shadowHost = el("div", { id: "wd-shadow-host" });
  const shadow = shadowHost.attachShadow();
  const shadowEmail = el("input", {
    id: "shadow-email",
    "data-automation-id": "email",
    type: "email",
    "aria-label": "Email Address",
  });
  const shadowLangSelect = el("select", {
    id: "english-speaking",
    "aria-label": "English Speaking Proficiency",
  }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "b1", textContent: "Intermediate (B1)" }),
    el("option", { value: "c1", textContent: "Full Professional / Fluent (C1)" }),
    el("option", { value: "native", textContent: "Native or Bilingual" }),
  ]);
  shadow.appendChild(shadowEmail);
  shadow.appendChild(shadowLangSelect);

  // Citizenship work-auth radio group
  const authYes = el("input", {
    type: "radio",
    name: "work_auth_mx",
    value: "Yes",
    "aria-label": "Yes",
  });
  const authNo = el("input", {
    type: "radio",
    name: "work_auth_mx",
    value: "No",
    "aria-label": "No",
  });
  const authGroup = el("fieldset", {}, [
    el("legend", { textContent: "Are you legally authorized to work in Mexico?" }),
    authYes,
    authNo,
  ]);

  // EEO select (MUST remain untouched during standard fill)
  const eeoGender = el("select", {
    id: "eeo-gender",
    "data-automation-id": "gender",
    "aria-label": "Gender",
  }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "female", textContent: "Female" }),
    el("option", { value: "male", textContent: "Male" }),
  ]);

  // Open-ended textarea (MUST remain untouched during standard fill)
  const openEnded = el("textarea", {
    id: "why-company",
    "aria-label": "Why do you want to join our analytics team?",
  });

  // Final Submit button (MUST NEVER be clicked)
  const submitBtn = el("button", {
    type: "submit",
    textContent: "Submit Application",
  });

  wdForm.appendChild(reactFirstName);
  wdForm.appendChild(lastName);
  wdForm.appendChild(countrySelect);
  wdForm.appendChild(stateSelect);
  wdForm.appendChild(shadowHost);
  wdForm.appendChild(authGroup);
  wdForm.appendChild(eeoGender);
  wdForm.appendChild(openEnded);
  wdForm.appendChild(submitBtn);
  wdDoc.body.appendChild(wdForm);

  const session = createAutofillSession({
    doc: wdDoc,
    url: wdDoc.location.href,
  });

  const scan = session.scanStep();
  assert.equal(scan.adapterName, "Workday");
  assert.equal(scan.eeoFieldCount, 1);
  assert.equal(scan.openEndedQuestions.length, 1);
  assert.equal(
    scan.openEndedQuestions[0].label,
    "Why do you want to join our analytics team?"
  );

  const result = session.fillStandardFields(SAMPLE_PROFILE_PAYLOAD);
  assert.equal(result.ok, true);
  assert.ok(result.filledCount >= 6);

  // React native setter + input/change/blur events dispatched
  assert.equal(reactFirstName.nativeSetterUsed, true);
  assert.equal(reactFirstName.reactStateValue, "Sofia");
  assert.ok(reactFirstName.events.some((e) => e.type === "input"));
  assert.ok(reactFirstName.events.some((e) => e.type === "change"));
  assert.ok(reactFirstName.events.some((e) => e.type === "blur"));
  assert.equal(reactFirstName.getAttribute("data-flowfru-filled"), "true");

  assert.equal(lastName.value, "Garza");
  assert.equal(countrySelect.value, "MX");
  assert.equal(stateSelect.value, "CMX");

  // Shadow DOM fields filled
  assert.equal(shadowEmail.value, "sofia.garza@flowfru.mx");
  assert.equal(shadowLangSelect.value, "c1");

  // Citizenship radio filled
  assert.equal(authYes.checked, true);
  assert.equal(authNo.checked, false);

  // EEO & Open-ended MUST stay untouched on standard fill
  assert.equal(eeoGender.value, "");
  assert.equal(openEnded.value, "");

  // Hard NEVER-click-Submit invariant
  assert.equal(submitBtn.clickCount, 0);
  assert.equal(wdForm.submitCount, 0);
  assert.equal(isSubmitControl(submitBtn), true);

  // 1-click Undo restores all filled fields cleanly
  const undone = session.undoLastFill();
  assert.ok(undone.restoredCount >= 6);
  assert.equal(reactFirstName.reactStateValue, "");
  assert.equal(lastName.value, "");
  assert.equal(countrySelect.value, "");
  assert.equal(shadowEmail.value, "");
  assert.equal(authYes.checked, false);
  assert.equal(reactFirstName.getAttribute("data-flowfru-filled"), null);
  assert.equal(submitBtn.clickCount, 0);

  // 2. Greenhouse (same-origin iframe + cross-origin iframe resilience)
  const ghDoc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/555");
  const sameOriginIframe = el("iframe", { id: "gh-frame" });
  const iframeDoc = new MockDocument("https://boards.greenhouse.io/embed/job_app");
  const ghFirst = el("input", { id: "first_name", name: "job_application[first_name]", type: "text" });
  const ghPhone = el("input", { id: "phone", name: "job_application[phone]", type: "tel", placeholder: "(XXX) XXX-XXXX" });
  const ghPhoneCode = el("select", { id: "phone_country_code" }, [
    el("option", { value: "+1", textContent: "United States (+1)" }),
    el("option", { value: "+52", textContent: "Mexico (+52)" }),
  ]);
  const ghSubmit = el("input", { type: "submit", value: "Submit Application" });
  iframeDoc.body.appendChild(
    el("form", { id: "application_form" }, [ghFirst, ghPhoneCode, ghPhone, ghSubmit])
  );
  sameOriginIframe.contentDocument = iframeDoc;
  const crossOriginIframe = el("iframe", { id: "tracker-frame", crossOrigin: true });
  ghDoc.body.appendChild(sameOriginIframe);
  ghDoc.body.appendChild(crossOriginIframe);

  const ghSession = createAutofillSession({ doc: ghDoc, url: ghDoc.location.href });
  ghSession.fillStandardFields(SAMPLE_PROFILE_PAYLOAD);
  assert.equal(ghFirst.value, "Sofia");
  assert.equal(ghPhoneCode.value, "+52");
  // Avoids double +52 when phone country code field is present
  assert.equal(ghPhone.value, "(551) 234-5678");
  assert.equal(ghSubmit.clickCount, 0);

  // 3. Lever (full_name + org + urls[LinkedIn] + custom open-ended card)
  const leverDoc = new MockDocument("https://jobs.lever.co/kavak/1234/apply");
  const leverName = el("input", { name: "name", type: "text" });
  const leverOrg = el("input", { name: "org", type: "text" });
  const leverLinkedin = el("input", { name: "urls[LinkedIn]", type: "url" });
  const leverCustom = el("textarea", {
    name: "cards[q1][field0]",
    "aria-label": "Describe a complex SQL pipeline you built",
  });
  const leverApplyBtn = el("button", { type: "button", textContent: "Apply Now" });
  leverDoc.body.appendChild(
    el("form", { class: "application-form" }, [leverName, leverOrg, leverLinkedin, leverCustom, leverApplyBtn])
  );
  const leverSession = createAutofillSession({ doc: leverDoc, url: leverDoc.location.href });
  const leverScan = leverSession.scanStep();
  assert.equal(leverScan.adapterName, "Lever");
  assert.equal(leverScan.openEndedQuestions.length, 1);
  leverSession.fillStandardFields(SAMPLE_PROFILE_PAYLOAD);
  assert.equal(leverName.value, "Sofia Garza");
  assert.equal(leverOrg.value, "Kavak");
  assert.equal(leverLinkedin.value, "https://linkedin.com/in/sofiagarza");
  assert.equal(leverCustom.value, "");
  assert.equal(leverApplyBtn.clickCount, 0);

  // 4. Ashby
  const ashbyDoc = new MockDocument("https://jobs.ashbyhq.com/ramp/abc/application");
  const ashbyName = el("input", { name: "_systemfield_name", type: "text" });
  const ashbyEmail = el("input", { name: "_systemfield_email", type: "email" });
  const ashbySubmit = el("button", { type: "submit", textContent: "Submit Application" });
  ashbyDoc.body.appendChild(
    el("form", { class: "ashby-application-form" }, [ashbyName, ashbyEmail, ashbySubmit])
  );
  const ashbySession = createAutofillSession({ doc: ashbyDoc, url: ashbyDoc.location.href });
  ashbySession.fillStandardFields(SAMPLE_PROFILE_PAYLOAD);
  assert.equal(ashbyName.value, "Sofia Garza");
  assert.equal(ashbyEmail.value, "sofia.garza@flowfru.mx");
  assert.equal(ashbySubmit.clickCount, 0);

  // 5. Workable
  const workableDoc = new MockDocument("https://apply.workable.com/clip/j/123/apply/");
  const wkFirst = el("input", { "data-ui": "firstname", name: "firstname", type: "text" });
  const wkLast = el("input", { "data-ui": "lastname", name: "lastname", type: "text" });
  const wkHeadline = el("input", { "data-ui": "headline", name: "headline", type: "text" });
  const wkSubmit = el("button", { type: "submit", textContent: "Submit application" });
  workableDoc.body.appendChild(
    el("form", { "data-ui": "application-form" }, [wkFirst, wkLast, wkHeadline, wkSubmit])
  );
  const wkSession = createAutofillSession({ doc: workableDoc, url: workableDoc.location.href });
  wkSession.fillStandardFields(SAMPLE_PROFILE_PAYLOAD);
  assert.equal(wkFirst.value, "Sofia");
  assert.equal(wkLast.value, "Garza");
  assert.equal(wkHeadline.value, "Lead Analytics Engineer");
  assert.equal(wkSubmit.clickCount, 0);

  // 6. Generic Heuristic (autocomplete, placeholder, label, checkbox, degree)
  const genDoc = new MockDocument("https://careers.acme-latam.com/apply");
  const genEmail = el("input", { id: "c-mail", type: "email", autocomplete: "email" });
  const genSchool = el("input", { id: "c-school", type: "text", placeholder: "University or School" });
  const genDegree = el("select", { id: "c-degree", "aria-label": "Highest Degree" }, [
    el("option", { value: "", textContent: "Choose..." }),
    el("option", { value: "bachelor", textContent: "Bachelor's Degree" }),
    el("option", { value: "master", textContent: "Master's Degree" }),
  ]);
  const genSubmit = el("button", { type: "button", textContent: "Enviar postulación" });
  genDoc.body.appendChild(el("form", {}, [genEmail, genSchool, genDegree, genSubmit]));
  const genSession = createAutofillSession({ doc: genDoc, url: genDoc.location.href });
  assert.equal(genSession.scanStep().adapterName, "Generic Heuristic");
  genSession.fillStandardFields(SAMPLE_PROFILE_PAYLOAD);
  assert.equal(genEmail.value, "sofia.garza@flowfru.mx");
  assert.equal(genSchool.value, "ITESM");
  assert.equal(genDegree.value, "bachelor");
  assert.equal(isSubmitControl(genSubmit), true);
  assert.equal(genSubmit.clickCount, 0);
});

test("Slice 4: multi-step ATS wizard re-scans on Next/Continue, DOM mutations & SPA route changes, fills only newly visible empty fields, and never overwrites user-edited inputs", () => {
  const doc = new MockDocument("https://acme.wd5.myworkdayjobs.com/en-US/apply#step1");
  const step1 = el("div", { id: "step-1" });
  const firstName = el("input", {
    "data-automation-id": "legalNameSection_firstName",
    type: "text",
  });
  const cityInput = el("input", {
    "data-automation-id": "addressSection_city",
    type: "text",
  });
  const nextBtn = el("button", {
    "data-automation-id": "bottom-navigation-next-button",
    type: "button",
    textContent: "Save and Continue",
  });
  step1.appendChild(firstName);
  step1.appendChild(cityInput);
  step1.appendChild(nextBtn);

  // Step 2 initially hidden
  const step2 = el("div", { id: "step-2", hidden: true });
  const linkedinInput = el("input", {
    "data-automation-id": "linkedinQuestion",
    type: "url",
  });
  const schoolInput = el("input", {
    id: "wd-school",
    type: "text",
    "aria-label": "University or School",
  });
  const finalSubmitBtn = el("button", {
    type: "submit",
    textContent: "Submit",
  });
  step2.appendChild(linkedinInput);
  step2.appendChild(schoolInput);
  step2.appendChild(finalSubmitBtn);

  const pageRoot = el("div", { "data-automation-id": "applyFlowPage" }, [step1, step2]);
  doc.body.appendChild(pageRoot);

  const session = createAutofillSession({ doc, url: doc.location.href });

  // Mock MutationObserver that lets the test trigger mutations deterministically
  const observerHook: { cb: (() => void) | null } = { cb: null };
  class FakeMutationObserver {
    constructor(cb: () => void) {
      observerHook.cb = cb;
    }
    observe() {}
    disconnect() {
      observerHook.cb = null;
    }
  }

  const winListeners = new Map<string, Array<() => void>>();
  const fakeWin = {
    addEventListener(type: string, cb: () => void) {
      const list = winListeners.get(type) ?? [];
      list.push(cb);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, cb: () => void) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(cb);
      if (idx >= 0) list.splice(idx, 1);
    },
    emit(type: string) {
      for (const cb of winListeners.get(type) ?? []) cb();
    },
  };

  const stepTransitions: Array<{ unfilledStandardFieldCount: number; standardFieldCount: number }> = [];
  const watcher = createStepTransitionWatcher({
    doc,
    win: fakeWin,
    session,
    MutationObserverCtor: FakeMutationObserver as any,
    debounceMs: 0,
    onStepChanged(scan: any) {
      stepTransitions.push({
        unfilledStandardFieldCount: scan.unfilledStandardFieldCount,
        standardFieldCount: scan.standardFieldCount,
      });
    },
  });

  // Step 1 fill
  const step1Fill = session.fillStandardFields(SAMPLE_PROFILE_PAYLOAD);
  assert.equal(step1Fill.filledCount, 2);
  assert.equal(firstName.value, "Sofia");
  assert.equal(cityInput.value, "Mexico City");

  // User manually edits cityInput -> MUST NEVER be overwritten on subsequent scans/fills
  cityInput.value = "Monterrey (Manual Edit)";
  cityInput.dispatchEvent({ type: "input", bubbles: true, cancelable: true });

  // Transition to Step 2: reveal step2, change hash, fire DOM mutation
  step2.hidden = false;
  step2.removeAttribute("hidden");
  doc.setUrl("https://acme.wd5.myworkdayjobs.com/en-US/apply#step2");
  assert.ok(observerHook.cb, "MutationObserver should be registered");
  observerHook.cb!();

  assert.equal(stepTransitions.length, 1);
  assert.equal(stepTransitions[0].unfilledStandardFieldCount, 2);

  // Fill Step 2 (even with onlyEmpty: false, user-edited cityInput must be preserved!)
  const step2Fill = session.fillStandardFields(SAMPLE_PROFILE_PAYLOAD, {
    onlyEmpty: false,
    respectUserEdits: true,
  });
  assert.equal(linkedinInput.value, "https://linkedin.com/in/sofiagarza");
  assert.equal(schoolInput.value, "ITESM");
  assert.equal(cityInput.value, "Monterrey (Manual Edit)");
  assert.equal(step2Fill.skippedUserEditedCount, 1);

  // Also test SPA hashchange transition to Step 3
  const step3 = el("div", { id: "step-3" }, [
    el("input", { id: "website-step3", type: "url", "aria-label": "Portfolio Website" }),
  ]);
  pageRoot.appendChild(step3);
  doc.setUrl("https://acme.wd5.myworkdayjobs.com/en-US/apply#step3");
  fakeWin.emit("hashchange");
  assert.equal(stepTransitions.length, 2);
  assert.equal(stepTransitions[1].unfilledStandardFieldCount, 1);

  // Next button and final Submit button were NEVER clicked programmatically
  assert.equal(nextBtn.clickCount, 0);
  assert.equal(finalSubmitBtn.clickCount, 0);

  watcher.stop();
});

test("Slice 5: detects already-uploaded CV (files.length, filename chip, Workday card, remove button), skips overwrite by default, supports explicit Replace CV, attaches via DataTransfer when empty, and provides Download fallback when blocked", () => {
  const DataTransferCtor = createMockDataTransferCtor();
  const FileCtor = createMockFileCtor();
  const samplePdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4

  // Case A: input.files already populated -> skip overwrite by default
  const docA = new MockDocument("https://boards.greenhouse.io/nubank/jobs/1");
  const fileInputA = el("input", {
    id: "resume",
    name: "resume",
    type: "file",
    files: [{ name: "Existing_Resume_2026.pdf", type: "application/pdf", size: 4096 }],
  });
  docA.body.appendChild(el("form", { id: "application_form" }, [fileInputA]));

  const sessionA = createAutofillSession({ doc: docA, url: docA.location.href });
  const scanA = sessionA.scanStep();
  assert.equal(scanA.resumeStatus.hasFileInput, true);
  assert.equal(scanA.resumeStatus.alreadyUploaded, true);
  assert.equal(scanA.resumeStatus.existingFilename, "Existing_Resume_2026.pdf");

  const skippedA = sessionA.attachResumePdf(
    samplePdfBytes,
    "Sofia Garza - Lead Analytics Engineer - Resume.pdf",
    { DataTransferCtor, FileCtor }
  );
  assert.equal(skippedA.status, "skipped_already_uploaded");
  assert.equal(fileInputA.files[0].name, "Existing_Resume_2026.pdf");

  // Explicit "Replace CV" action (`forceReplace: true`) replaces cleanly
  const replacedA = sessionA.attachResumePdf(
    samplePdfBytes,
    "Sofia Garza - Lead Analytics Engineer - Resume.pdf",
    { forceReplace: true, DataTransferCtor, FileCtor }
  );
  assert.equal(replacedA.ok, true);
  assert.equal(replacedA.status, "replaced");
  assert.equal(fileInputA.files.length, 1);
  assert.equal(fileInputA.files[0].name, "Sofia Garza - Lead Analytics Engineer - Resume.pdf");

  // Case B: Workday uploaded-resume card with filename chip & remove button (even though input.files is empty!)
  const docB = new MockDocument("https://acme.wd5.myworkdayjobs.com/en-US/apply");
  const fileInputB = el("input", {
    "data-automation-id": "file-upload-input-ref",
    type: "file",
  });
  const wdUploadedCard = el("div", { "data-automation-id": "file-upload-item-1" }, [
    el("span", { textContent: "Sofia_Garza_CV_Final.pdf" }),
    el("button", { type: "button", "aria-label": "Remove file", textContent: "Delete" }),
  ]);
  docB.body.appendChild(
    el("div", { "data-automation-id": "resumeSection" }, [fileInputB, wdUploadedCard])
  );

  const sessionB = createAutofillSession({ doc: docB, url: docB.location.href });
  const scanB = sessionB.scanStep();
  assert.equal(scanB.resumeStatus.alreadyUploaded, true);
  assert.equal(scanB.resumeStatus.existingFilename, "Sofia_Garza_CV_Final.pdf");

  const skippedB = sessionB.attachResumePdf(
    samplePdfBytes,
    "Sofia Garza - Resume.pdf",
    { DataTransferCtor, FileCtor }
  );
  assert.equal(skippedB.status, "skipped_already_uploaded");
  assert.equal(fileInputB.files.length, 0);

  // Case C: Empty file input -> attaches ATS Vector PDF via DataTransfer & dispatches change/input
  const docC = new MockDocument("https://jobs.lever.co/kavak/123/apply");
  const fileInputC = el("input", { name: "resume", type: "file" });
  docC.body.appendChild(el("form", { class: "application-form" }, [fileInputC]));

  const sessionC = createAutofillSession({ doc: docC, url: docC.location.href });
  const attachedC = sessionC.attachResumePdf(
    samplePdfBytes,
    "Sofia Garza - Kavak - Analytics Engineer.pdf",
    { DataTransferCtor, FileCtor }
  );
  assert.equal(attachedC.ok, true);
  assert.equal(attachedC.status, "attached");
  assert.equal(fileInputC.files.length, 1);
  assert.equal(fileInputC.files[0].name, "Sofia Garza - Kavak - Analytics Engineer.pdf");
  assert.ok(fileInputC.events.some((e) => e.type === "change"));

  // Case D: ATS rejects programmatic DataTransfer assignment -> clean fallback_download_required
  const docD = new MockDocument("https://jobs.ashbyhq.com/ramp/123/application");
  const blockedInput = el("input", {
    name: "_systemfield_resume",
    type: "file",
    rejectFilesAssignment: true,
  });
  docD.body.appendChild(el("form", { class: "ashby-application-form" }, [blockedInput]));

  const sessionD = createAutofillSession({ doc: docD, url: docD.location.href });
  const fallbackD = sessionD.attachResumePdf(
    samplePdfBytes,
    "Sofia Garza - Ramp - Resume.pdf",
    { DataTransferCtor, FileCtor }
  );
  assert.equal(fallbackD.ok, false);
  assert.equal(fallbackD.status, "fallback_download_required");
  assert.equal(fallbackD.filename, "Sofia Garza - Ramp - Resume.pdf");
});

test("Slice 6a: EEO autofill requires explicit opt-in, discards EEO data after fill, and open-ended answers insert ONLY on explicit candidate click without touching Submit", () => {
  const doc = new MockDocument("https://boards.greenhouse.io/nubank/jobs/999");
  const genderSelect = el("select", { id: "gender", "aria-label": "Gender" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "female", textContent: "Female" }),
    el("option", { value: "male", textContent: "Male" }),
  ]);
  const raceSelect = el("select", { id: "race", "aria-label": "Race / Ethnicity" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "hispanic", textContent: "Hispanic or Latino" }),
    el("option", { value: "white", textContent: "White" }),
  ]);
  const veteranSelect = el("select", { id: "veteran", "aria-label": "Veteran Status" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "no", textContent: "I am not a protected veteran" }),
  ]);
  const disabilitySelect = el("select", { id: "disability", "aria-label": "Disability Status" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "no", textContent: "No, I do not have a disability" }),
  ]);
  const essayBox = el("textarea", {
    id: "best-project",
    "aria-label": "What is the best data system you built and why?",
    maxLength: 500,
  });
  const submitBtn = el("button", { type: "submit", textContent: "Submit Application" });

  doc.body.appendChild(
    el("form", { id: "application_form" }, [
      genderSelect,
      raceSelect,
      veteranSelect,
      disabilitySelect,
      essayBox,
      submitBtn,
    ])
  );

  const session = createAutofillSession({ doc, url: doc.location.href });

  // EEO fill refused when eeoOptIn is false
  const blocked = session.fillEeoFields(
    {
      gender: "Woman",
      raceEthnicity: "Hispanic or Latino",
      veteranStatus: "Not a veteran",
      disabilityStatus: "No",
    },
    { eeoOptIn: false }
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "EEO_OPT_OUT");
  assert.equal(genderSelect.value, "");
  assert.equal(raceSelect.value, "");

  // EEO fill succeeds when explicitly opted in + triggered
  const filledEeo = session.fillEeoFields(
    {
      gender: "Woman",
      raceEthnicity: "Hispanic or Latino",
      veteranStatus: "Not a veteran",
      disabilityStatus: "No",
    },
    { eeoOptIn: true }
  );
  assert.equal(filledEeo.ok, true);
  assert.equal(filledEeo.filledCount, 4);
  assert.equal(genderSelect.value, "female");
  assert.equal(raceSelect.value, "hispanic");
  assert.equal(veteranSelect.value, "no");
  assert.equal(disabilitySelect.value, "no");

  // Open-ended question stayed empty until explicit insertOpenEndedAnswer call
  assert.equal(essayBox.value, "");
  const scan = session.scanStep();
  assert.equal(scan.openEndedQuestions.length, 1);
  assert.equal(scan.openEndedQuestions[0].maxLength, 500);

  const inserted = session.insertOpenEndedAnswer(
    scan.openEndedQuestions[0].fieldId,
    "At Kavak I redesigned our BigQuery dbt pipeline using incremental partitioning, cutting warehouse spend by 42%."
  );
  assert.equal(inserted.ok, true);
  assert.match(essayBox.value, /42%/);
  assert.ok(essayBox.events.some((e) => e.type === "input"));
  assert.ok(essayBox.events.some((e) => e.type === "change"));
  assert.ok(essayBox.events.some((e) => e.type === "blur"));

  // Submit button NEVER clicked
  assert.equal(submitBtn.clickCount, 0);
});

test("Slice 7: discovers visually hidden <input type='file'> (display:none, hidden, sr-only) for CV check & DataTransfer PDF attach while still skipping disabled file inputs and hidden non-file inputs", () => {
  const DataTransferCtor = createMockDataTransferCtor();
  const FileCtor = createMockFileCtor();
  const samplePdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

  // Case 1: Workday/Greenhouse style display:none file input inside visible dropzone (empty -> attaches PDF)
  const docDisplayNone = new MockDocument("https://acme.wd5.myworkdayjobs.com/en-US/apply");
  const hiddenFileInput = el("input", {
    "data-automation-id": "file-upload-input-ref",
    type: "file",
  });
  hiddenFileInput.style.display = "none";
  const hiddenTextInput = el("input", {
    id: "hidden-non-file",
    name: "first_name",
    type: "text",
  });
  hiddenTextInput.style.display = "none";
  const disabledFileInput = el("input", {
    id: "disabled-file",
    name: "resume",
    type: "file",
    disabled: true,
  });
  disabledFileInput.style.display = "none";
  const dropzone = el("div", { "data-automation-id": "resumeSection" }, [
    el("button", { type: "button", textContent: "Select files" }),
    disabledFileInput,
    hiddenFileInput,
    hiddenTextInput,
  ]);
  docDisplayNone.body.appendChild(dropzone);

  const session1 = createAutofillSession({ doc: docDisplayNone, url: docDisplayNone.location.href });
  const scan1 = session1.scanStep();
  assert.equal(scan1.resumeStatus.hasFileInput, true, "display:none <input type='file'> must be discovered");
  assert.equal(scan1.resumeStatus.alreadyUploaded, false);
  assert.equal(scan1.standardFieldCount, 0, "hidden non-file inputs must still be skipped");

  const attachRes1 = session1.attachResumePdf(
    samplePdfBytes,
    "Sofia Garza - Resume.pdf",
    { DataTransferCtor, FileCtor }
  );
  assert.equal(attachRes1.ok, true);
  assert.equal(attachRes1.status, "attached");
  assert.equal(hiddenFileInput.files.length, 1);
  assert.equal(hiddenFileInput.files[0].name, "Sofia Garza - Resume.pdf");
  assert.equal(disabledFileInput.files.length, 0, "disabled file inputs must be skipped");

  // Case 2: hidden-attribute <input type="file" hidden> with already-uploaded CV card -> detects CV without overwriting
  const docHiddenAttr = new MockDocument("https://boards.greenhouse.io/nubank/jobs/88");
  const attrHiddenFile = el("input", {
    id: "resume-hidden",
    name: "resume",
    type: "file",
    hidden: true,
  });
  const uploadedChip = el("span", { textContent: "Sofia_Garza_Existing.pdf" });
  docHiddenAttr.body.appendChild(
    el("form", { id: "application_form" }, [
      el("div", { class: "resume-dropzone" }, [attrHiddenFile, uploadedChip]),
    ])
  );
  const session2 = createAutofillSession({ doc: docHiddenAttr, url: docHiddenAttr.location.href });
  const scan2 = session2.scanStep();
  assert.equal(scan2.resumeStatus.hasFileInput, true, "hidden attribute <input type='file'> must be discovered");
  assert.equal(scan2.resumeStatus.alreadyUploaded, true);
  assert.equal(scan2.resumeStatus.existingFilename, "Sofia_Garza_Existing.pdf");

  // Case 3: sr-only / aria-hidden file input -> attaches cleanly
  const docSrOnly = new MockDocument("https://jobs.ashbyhq.com/ramp/abc/application");
  const srOnlyFile = el("input", {
    name: "_systemfield_resume",
    type: "file",
    class: "sr-only",
    "aria-hidden": "true",
  });
  docSrOnly.body.appendChild(
    el("form", { class: "ashby-application-form" }, [srOnlyFile])
  );
  const session3 = createAutofillSession({ doc: docSrOnly, url: docSrOnly.location.href });
  const scan3 = session3.scanStep();
  assert.equal(scan3.resumeStatus.hasFileInput, true, "sr-only/aria-hidden <input type='file'> must be discovered");
  const attachRes3 = session3.attachResumePdf(
    samplePdfBytes,
    "Sofia Garza - Ramp.pdf",
    { DataTransferCtor, FileCtor }
  );
  assert.equal(attachRes3.ok, true);
  assert.equal(srOnlyFile.files.length, 1);
});

test("Slice 8: dispatches KeyboardEvent (keydown/keyup) on text inputs and selects matching [role='option'] on custom [role='combobox'] controls", () => {
  const doc = new MockDocument("https://jobs.ashbyhq.com/ramp/xyz/application");

  // 1. Standard text input checks keydown + keyup alongside input/change/blur
  const emailInput = el("input", {
    name: "_systemfield_email",
    type: "email",
    "aria-label": "Email",
  });

  // 2. Custom [role="combobox"] with aria-controls pointing to a dynamically revealed [role="listbox"]
  const listbox = el("ul", { id: "country-listbox", role: "listbox", hidden: true });
  const optUs = el("li", { role: "option", id: "opt-us", textContent: "United States" });
  const optMx = el("li", { role: "option", id: "opt-mx", textContent: "Mexico" });
  const optCa = el("li", { role: "option", id: "opt-ca", textContent: "Canada" });
  listbox.appendChild(optUs);
  listbox.appendChild(optMx);
  listbox.appendChild(optCa);

  const countryCombo = el("input", {
    id: "country-combobox",
    type: "text",
    role: "combobox",
    "aria-label": "Country",
    "aria-haspopup": "listbox",
    "aria-controls": "country-listbox",
  });

  // Clicking the combobox opens the listbox (typical Workday/Ashby/Greenhouse React Select behavior)
  countryCombo.addEventListener("click", () => {
    listbox.hidden = false;
    listbox.removeAttribute("hidden");
  });

  let selectedOptionText = "";
  for (const opt of [optUs, optMx, optCa]) {
    opt.addEventListener("click", () => {
      selectedOptionText = opt.textContent;
      countryCombo.value = opt.textContent;
      listbox.hidden = true;
    });
  }

  // 3. Fallback [role="combobox"] where no [role="option"] renders -> falls back to native value + Enter
  const cityCombo = el("input", {
    id: "city-combobox",
    type: "text",
    role: "combobox",
    "aria-label": "City",
    "aria-haspopup": "listbox",
  });

  const submitBtn = el("button", { type: "submit", textContent: "Submit Application" });

  doc.body.appendChild(
    el("form", { class: "ashby-application-form" }, [
      emailInput,
      countryCombo,
      listbox,
      cityCombo,
      submitBtn,
    ])
  );

  const session = createAutofillSession({ doc, url: doc.location.href });
  const result = session.fillStandardFields(SAMPLE_PROFILE_PAYLOAD);
  assert.equal(result.ok, true);

  // KeyboardEvent (keydown & keyup) dispatched on standard input
  assert.equal(emailInput.value, "sofia.garza@flowfru.mx");
  assert.ok(emailInput.events.some((e) => e.type === "keydown"), "keydown must be dispatched");
  assert.ok(emailInput.events.some((e) => e.type === "keyup"), "keyup must be dispatched");
  assert.ok(emailInput.events.some((e) => e.type === "input"));
  assert.ok(emailInput.events.some((e) => e.type === "change"));
  assert.ok(emailInput.events.some((e) => e.type === "blur"));

  // Custom [role="combobox"] opened popup and clicked matching [role="option"]
  assert.ok(countryCombo.clickCount >= 1, "combobox must be clicked to open popup");
  assert.equal(optMx.clickCount, 1, "matching [role='option'] must be clicked");
  assert.equal(optUs.clickCount, 0);
  assert.equal(selectedOptionText, "Mexico");
  assert.equal(countryCombo.value, "Mexico");
  assert.ok(countryCombo.events.some((e) => e.type === "change"));
  assert.ok(countryCombo.events.some((e) => e.type === "blur"));

  // Fallback combobox without rendered options sets native value + Enter key event
  assert.equal(cityCombo.value, "Mexico City");
  assert.ok(
    cityCombo.events.some((e) => e.type === "keydown" && e.key === "Enter"),
    "fallback combobox must dispatch Enter keydown"
  );
  assert.equal(submitBtn.clickCount, 0);
});

test("Ticket #91 Slice 3: handles international phone code fallback, phone_device_type, postal_code without duplicating Address Line 1 into Line 2, split-row 4-dimension languages, skills chips, and How did you hear about us", async () => {
  const wdDoc = new MockDocument("https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Data-Engineer/apply");

  const phoneCodeSelect = el("select", { "data-automation-id": "countryPhoneCode", "aria-label": "Country Phone Code" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "+1", textContent: "United States (+1)" }),
    el("option", { value: "+52", textContent: "Mexico (+52)" }),
  ]);
  const phoneDeviceType = el("select", { "data-automation-id": "phone-device-type", "aria-label": "Phone Device Type" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "home", textContent: "Home" }),
    el("option", { value: "mobile", textContent: "Mobile" }),
  ]);
  const addressLine1 = el("input", { "data-automation-id": "addressSection_addressLine1", "aria-label": "Address Line 1", type: "text" });
  const addressLine2 = el("input", { "data-automation-id": "addressSection_addressLine2", "aria-label": "Address Line 2", type: "text" });
  const postalCode = el("input", { "data-automation-id": "addressSection_postalCode", "aria-label": "Postal Code", type: "text" });

  // Workday split-row 4-dimension Language Proficiency
  const langRow = el("div", { role: "row", "data-automation-id": "languageRow" }, [
    el("span", { textContent: "English" }),
    el("select", { "aria-label": "Reading" }, [
      el("option", { value: "", textContent: "Select..." }),
      el("option", { value: "B2", textContent: "Upper Intermediate (B2)" }),
      el("option", { value: "C1", textContent: "Advanced (C1)" }),
      el("option", { value: "C2", textContent: "Proficient (C2)" }),
    ]),
    el("select", { "aria-label": "Speaking" }, [
      el("option", { value: "", textContent: "Select..." }),
      el("option", { value: "B2", textContent: "Upper Intermediate (B2)" }),
      el("option", { value: "C1", textContent: "Advanced (C1)" }),
    ]),
    el("select", { "aria-label": "Writing" }, [
      el("option", { value: "", textContent: "Select..." }),
      el("option", { value: "B2", textContent: "Upper Intermediate (B2)" }),
      el("option", { value: "C1", textContent: "Advanced (C1)" }),
    ]),
    el("select", { "aria-label": "Comprehension" }, [
      el("option", { value: "", textContent: "Select..." }),
      el("option", { value: "B2", textContent: "Upper Intermediate (B2)" }),
      el("option", { value: "C1", textContent: "Advanced (C1)" }),
    ]),
  ]);

  // Skills chip input capturing Enter-submitted chips
  const addedSkills: string[] = [];
  const skillsInput = el("input", {
    type: "text",
    "data-automation-id": "skills-input",
    "aria-label": "Skills",
  });
  skillsInput.addEventListener("keydown", (evt) => {
    if (evt.key === "Enter" && skillsInput.value.trim()) {
      addedSkills.push(skillsInput.value.trim());
    }
  });

  // How did you hear about us?
  const hearSelect = el("select", { "data-automation-id": "source", "aria-label": "How did you hear about us?" }, [
    el("option", { value: "", textContent: "Select One" }),
    el("option", { value: "linkedin", textContent: "LinkedIn" }),
    el("option", { value: "other", textContent: "Other" }),
  ]);

  const form = el("form", { "data-automation-id": "applyFlowPage" }, [
    phoneCodeSelect,
    phoneDeviceType,
    addressLine1,
    addressLine2,
    postalCode,
    langRow,
    skillsInput,
    hearSelect,
  ]);
  wdDoc.body.appendChild(form);

  const profileNoPrefixPhone = {
    profile: {
      ...SAMPLE_PROFILE_PAYLOAD.profile,
      phone: "55 1234 5678", // No +52 prefix — should fall back to profile.country / primaryCitizenship
      postalCode: "06600",
    },
  };

  const session = createAutofillSession({ doc: wdDoc, url: wdDoc.location.href });
  const result = await session.fillStandardFieldsAsync(profileNoPrefixPhone, { onlyEmpty: false });
  assert.equal(result.ok, true);

  assert.equal(phoneCodeSelect.value, "+52");
  assert.equal(phoneDeviceType.value, "mobile");
  assert.equal(addressLine1.value, "Av. Reforma 222");
  assert.equal(addressLine2.value, "");
  assert.equal(postalCode.value, "06600");

  const [readingSel, speakingSel, writingSel, compSel] = langRow.children.slice(1);
  assert.equal(readingSel.value, "C2");
  assert.equal(speakingSel.value, "C1");
  assert.equal(writingSel.value, "B2");
  assert.equal(compSel.value, "C1");

  assert.deepEqual(addedSkills, ["SQL", "dbt", "BigQuery", "Python"]);
  assert.equal(hearSelect.value, "linkedin");
});

test("Ticket #91 Slice 4: evaluates dynamic country-aware work auth/sponsorship and maps all 8 Screening Defaults", async () => {
  // 1. Mexico posting without country in question text -> MX citizen is authorized, no sponsorship
  const mxDoc = new MockDocument("https://acme.wd5.myworkdayjobs.com/es-MX/careers/job/Data-Engineer/apply");
  const mxLoc = el("div", { "data-automation-id": "locations", textContent: "Ciudad de México, Mexico" });
  const mxWorkAuth = el("select", { id: "work_auth", "aria-label": "Are you legally authorized to work?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  const mxSponsor = el("select", { id: "sponsor", "aria-label": "Will you now or in the future require sponsorship?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);

  // All 8 Screening Defaults fields
  const age18 = el("select", { id: "age18", "aria-label": "Are you at least 18 years of age?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  const basicQuals = el("select", { id: "basic_quals", "aria-label": "Do you meet all basic qualifications for this role?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  const privacyNotice = el("input", {
    id: "privacy",
    type: "checkbox",
    "aria-label": "I accept the Applicant Privacy Notice and sensitive personal info terms",
  });
  const workedBefore = el("select", { id: "worked_before", "aria-label": "Have you worked here before?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  const relatives = el("select", { id: "relatives", "aria-label": "Do you have any relatives or intimate relationships at this company?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  const govOfficial = el("select", { id: "gov", "aria-label": "Are you a current or former government official?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  const nonCompete = el("select", { id: "non_compete", "aria-label": "Are you bound by a previous employer agreement or non-compete?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  const infonavit = el("select", { id: "infonavit", "aria-label": "Do you have an active INFONAVIT or FONACOT loan?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);

  mxDoc.body.appendChild(mxLoc);
  mxDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [
      mxWorkAuth,
      mxSponsor,
      age18,
      basicQuals,
      privacyNotice,
      workedBefore,
      relatives,
      govOfficial,
      nonCompete,
      infonavit,
    ])
  );

  const customScreeningPayload = {
    profile: {
      ...SAMPLE_PROFILE_PAYLOAD.profile,
      screeningDefaults: {
        age18Plus: true,
        meetsBasicQualifications: true,
        acceptPrivacyNotice: true,
        workedHereBefore: true,
        relativesAtCompany: false,
        governmentOfficial: false,
        previousEmployerRestriction: false,
        activeInfonavitFonacotLoan: true,
      },
    },
  };

  const mxSession = createAutofillSession({ doc: mxDoc, url: mxDoc.location.href });
  await mxSession.fillStandardFieldsAsync(customScreeningPayload, { onlyEmpty: false });

  assert.equal(mxWorkAuth.value, "yes");
  assert.equal(mxSponsor.value, "no");
  assert.equal(age18.value, "yes");
  assert.equal(basicQuals.value, "yes");
  assert.equal(privacyNotice.checked, true);
  assert.equal(workedBefore.value, "yes");
  assert.equal(relatives.value, "no");
  assert.equal(govOfficial.value, "no");
  assert.equal(nonCompete.value, "no");
  assert.equal(infonavit.value, "yes");

  // 2. US posting -> MX/ES citizen is NOT authorized, requires sponsorship
  const usDoc = new MockDocument("https://boards.greenhouse.io/acme/jobs/999");
  const usLoc = el("div", { class: "location", textContent: "San Francisco, CA, United States" });
  const usWorkAuth = el("select", { id: "us_auth", "aria-label": "Are you legally authorized to work?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  const usSponsor = el("select", { id: "us_sponsor", "aria-label": "Will you now or in the future require sponsorship?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  usDoc.body.appendChild(usLoc);
  usDoc.body.appendChild(el("form", { id: "application_form" }, [usWorkAuth, usSponsor]));

  const usSession = createAutofillSession({ doc: usDoc, url: usDoc.location.href });
  await usSession.fillStandardFieldsAsync(customScreeningPayload, { onlyEmpty: false });
  assert.equal(usWorkAuth.value, "no");
  assert.equal(usSponsor.value, "yes");

  // 3. Spain posting -> secondaryCitizenship "ES" is authorized, no sponsorship
  const esDoc = new MockDocument("https://boards.greenhouse.io/acme/jobs/1000");
  const esLoc = el("div", { class: "location", textContent: "Madrid, Spain" });
  const esWorkAuth = el("select", { id: "es_auth", "aria-label": "Are you legally authorized to work?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  const esSponsor = el("select", { id: "es_sponsor", "aria-label": "Will you now or in the future require sponsorship?" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "yes", textContent: "Yes" }),
    el("option", { value: "no", textContent: "No" }),
  ]);
  esDoc.body.appendChild(esLoc);
  esDoc.body.appendChild(el("form", { id: "application_form" }, [esWorkAuth, esSponsor]));

  const esSession = createAutofillSession({ doc: esDoc, url: esDoc.location.href });
  await esSession.fillStandardFieldsAsync(customScreeningPayload, { onlyEmpty: false });
  assert.equal(esWorkAuth.value, "yes");
  assert.equal(esSponsor.value, "no");
});

