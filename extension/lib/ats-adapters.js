/**
 * FlowFRU Browser Extension — Dedicated ATS Adapters & Generic Heuristic Fallback
 *
 * Adapted from CareerPulse/extension/ats-adapters.js for FlowFRU's 5 priority ATS
 * platforms (Workday, Greenhouse, Lever, Ashby, Workable) plus Generic Heuristic.
 *
 * HARD SAFETY INVARIANT (ADR-0007):
 *   Adapters inspect DOM read-only for step indicators and uploaded-CV containers.
 *   Adapters NEVER click Next, Apply, or Submit buttons.
 */
(function (root, factory) {
  const exportsObj = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.__flowfruAtsAdapters = exportsObj;
  }
})(typeof globalThis !== "undefined" ? globalThis : self, function () {
  "use strict";

  function safeQuery(doc, selector) {
    if (!doc || typeof doc.querySelector !== "function") return null;
    try {
      return doc.querySelector(selector);
    } catch {
      return null;
    }
  }

  function safeQueryAll(doc, selector) {
    if (!doc || typeof doc.querySelectorAll !== "function") return [];
    try {
      return Array.from(doc.querySelectorAll(selector));
    } catch {
      return [];
    }
  }

  // ─── 1. Workday Adapter ───────────────────────────────────────────────────

  const workday = {
    name: "Workday",
    key: "workday",

    match(url, doc) {
      if (/(?:myworkdayjobs|myworkdaysite)\.com/i.test(String(url || ""))) {
        return true;
      }
      return safeQuery(doc, "[data-automation-id]") !== null;
    },

    getFormRoot(doc) {
      return (
        safeQuery(doc, '[data-automation-id="applyFlowPage"]') ||
        safeQuery(doc, "form") ||
        doc
      );
    },

    getFieldMap() {
      return {
        '[data-automation-id="legalNameSection_firstName"]': "first_name",
        '[data-automation-id="legalNameSection_lastName"]': "last_name",
        '[data-automation-id="addressSection_addressLine1"]': "address_line_1",
        '[data-automation-id="addressSection_addressLine2"]': "address_line_2",
        '[data-automation-id="addressSection_city"]': "city",
        '[data-automation-id="addressSection_country"]': "country",
        '[data-automation-id="country"]': "country",
        '[data-automation-id="addressSection_countryRegion"]': "state",
        '[data-automation-id="addressSection_stateProvince"]': "state",
        '[data-automation-id="addressSection_postalCode"]': "postal_code",
        '[data-automation-id="phone-number"]': "phone",
        '[data-automation-id="phone-device-type"]': "phone_device_type",
        '[data-automation-id="phoneDeviceType"]': "phone_device_type",
        '[data-automation-id="countryPhoneCode"]': "phone_country_code",
        '[data-automation-id="email"]': "email",
        '[data-automation-id="linkedinQuestion"]': "linkedin_url",
        '[data-automation-id="websiteQuestion"]': "website",
        '[data-automation-id="jobTitle"]': "experience_job_title",
        '[data-automation-id="company"]': "experience_company",
        '[data-automation-id="school"]': "school",
        '[data-automation-id="degree"]': "degree",
        '[data-automation-id="fieldOfStudy"]': "field_of_study",
        '[data-automation-id="certificationName"]': "certification_name",
        '[data-automation-id="certification"]': "certification_name",
        '[data-automation-id="issuingOrganization"]': "certification_issuer",
        '[data-automation-id="certificationNumber"]': "certification_id",
        '[data-automation-id="language"]': "language_name",
        '[data-automation-id="native"]': "language_fluent",
        '[data-automation-id="fluent"]': "language_fluent",
        '[data-automation-id="currentlyWorkHere"]': "experience_current",
        '[data-automation-id="agreementCheckbox"]': "screening_privacy_notice",
        '[data-automation-id="consentCheckbox"]': "screening_privacy_notice",
        '[data-automation-id="privacyPolicyCheckbox"]': "screening_privacy_notice",
        '[data-automation-id="termsAndConditions"]': "screening_privacy_notice",
        '[data-automation-id="file-upload-input-ref"]': "resume",
        '[data-automation-id="gender"]': "eeo_gender",
        '[data-automation-id="hispanicOrLatino"]': "eeo_hispanic_latino",
        '[data-automation-id="ethnicityDropdown"]': "eeo_race_ethnicity",
        '[data-automation-id="veteranStatus"]': "eeo_veteran_status",
        '[data-automation-id="disabilityStatus"]': "eeo_disability_status",
      };
    },

    getNextStepIndicator(doc) {
      return (
        safeQuery(doc, '[data-automation-id="bottom-navigation-next-button"]') ||
        safeQuery(doc, '[data-automation-id="progressBar"]') ||
        null
      );
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(
        doc,
        '[data-automation-id*="file-upload-item"], [data-automation-id="resumeSection"], [data-automation-id*="attachments"]'
      );
    },

    enhanceField(field, el) {
      const autoId =
        el && typeof el.getAttribute === "function"
          ? el.getAttribute("data-automation-id")
          : null;
      const formFieldHost =
        el && typeof el.closest === "function"
          ? el.closest('[data-automation-id^="formField-"]')
          : null;
      const formFieldAutoId = formFieldHost
        ? formFieldHost.getAttribute("data-automation-id")
        : null;
      const formFieldKey = formFieldAutoId
        ? formFieldAutoId.replace(/^formField-/i, "")
        : null;

      const effectiveId =
        autoId && !/^(searchBox|selectWidget|promptIcon|input|dropdown)$/i.test(autoId)
          ? autoId
          : formFieldKey || autoId;

      if (effectiveId) {
        if (!field.atsHint) field.atsHint = effectiveId;
        if (
          !field.label ||
          /^(search\s*box|select\s*widget)$/i.test(field.label)
        ) {
          field.label = effectiveId
            .replace(/([A-Z])/g, " $1")
            .replace(/[_-]+/g, " ")
            .trim();
        }
      }
      return field;
    },
  };

  // ─── 2. Greenhouse Adapter ────────────────────────────────────────────────

  const greenhouse = {
    name: "Greenhouse",
    key: "greenhouse",

    match(url, doc) {
      if (/(?:boards|job-boards)\.greenhouse\.io/i.test(String(url || ""))) {
        return true;
      }
      return (
        safeQuery(doc, "#app_form") !== null ||
        safeQuery(doc, "#application_form") !== null ||
        safeQuery(doc, "#grnhse_app") !== null
      );
    },

    getFormRoot(doc) {
      return (
        safeQuery(doc, "#app_form") ||
        safeQuery(doc, "#application_form") ||
        safeQuery(doc, "#grnhse_app") ||
        safeQuery(doc, "form") ||
        doc
      );
    },

    getFieldMap() {
      return {
        "#first_name": "first_name",
        "#last_name": "last_name",
        "#email": "email",
        "#phone": "phone",
        "#phone_country_code": "phone_country_code",
        "#job_application_phone_country_code": "phone_country_code",
        'select[name="phone_country_code"]': "phone_country_code",
        "#job_application_location": "location",
        'input[name="job_application[first_name]"]': "first_name",
        'input[name="job_application[last_name]"]': "last_name",
        'input[name="job_application[email]"]': "email",
        'input[name="job_application[phone]"]': "phone",
        'input[name="first_name"]': "first_name",
        'input[name="last_name"]': "last_name",
        'input[name="email"]': "email",
        'input[name="phone"]': "phone",
        'input[name="resume"]': "resume",
        "#resume": "resume",
      };
    },

    getNextStepIndicator(_doc) {
      return null;
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(
        doc,
        '[data-field="resume"], .file-upload__filename, #resume_filename, .chosen, [class*="resume"]'
      );
    },

    enhanceField(field) {
      const id = (field.id || "").toLowerCase();
      const name = (field.name || "").toLowerCase();
      if (id === "resume" || name.includes("resume")) {
        field.atsHint = field.atsHint || "resume";
      }
      return field;
    },
  };

  // ─── 3. Lever Adapter ─────────────────────────────────────────────────────

  const lever = {
    name: "Lever",
    key: "lever",

    match(url, doc) {
      if (/jobs\.lever\.co/i.test(String(url || ""))) return true;
      return safeQuery(doc, "form.application-form, .application-form") !== null;
    },

    getFormRoot(doc) {
      return (
        safeQuery(doc, ".application-form") ||
        safeQuery(doc, "form") ||
        doc
      );
    },

    getFieldMap() {
      return {
        'input[name="name"]': "full_name",
        'input[name="email"]': "email",
        'input[name="phone"]': "phone",
        'input[name="org"]': "current_company",
        'input[name="location"]': "location",
        'input[name="urls[LinkedIn]"]': "linkedin_url",
        'input[name="urls[GitHub]"]': "github_url",
        'input[name="urls[Portfolio]"]': "website",
        'input[name="urls[Other]"]': "website",
        'textarea[name="comments"]': "open_ended",
        'input[name="resume"]': "resume",
      };
    },

    getNextStepIndicator(_doc) {
      return null;
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(
        doc,
        ".resume-upload-success, .resume-upload-label, .application-field .filename"
      );
    },

    enhanceField(field) {
      if (field.name && field.name.startsWith("cards[")) {
        field.atsHint = field.atsHint || "lever_custom_question";
      }
      return field;
    },
  };

  // ─── 4. Ashby Adapter ─────────────────────────────────────────────────────

  const ashby = {
    name: "Ashby",
    key: "ashby",

    match(url, doc) {
      if (/jobs\.ashbyhq\.com/i.test(String(url || ""))) return true;
      return (
        safeQuery(doc, '[class*="ashby-application-form"]') !== null ||
        safeQuery(doc, 'input[name^="_systemfield_"]') !== null
      );
    },

    getFormRoot(doc) {
      return (
        safeQuery(doc, '[class*="ashby-application-form"]') ||
        safeQuery(doc, "form") ||
        doc
      );
    },

    getFieldMap() {
      return {
        'input[name="_systemfield_name"]': "full_name",
        'input[name="_systemfield_email"]': "email",
        'input[name="_systemfield_phone"]': "phone",
        'input[name="_systemfield_location"]': "location",
        'input[name="_systemfield_linkedin"]': "linkedin_url",
        'input[name="_systemfield_github"]': "github_url",
        'input[name="_systemfield_website"]': "website",
        'input[name="_systemfield_resume"]': "resume",
      };
    },

    getNextStepIndicator(doc) {
      return safeQuery(doc, 'button[class*="next"], [data-testid*="next"]') || null;
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(
        doc,
        '[class*="file-upload"], [class*="resume-upload"], [data-testid*="resume"]'
      );
    },

    enhanceField(field) {
      return field;
    },
  };

  // ─── 5. Workable Adapter ──────────────────────────────────────────────────

  const workable = {
    name: "Workable",
    key: "workable",

    match(url, doc) {
      if (/apply\.workable\.com/i.test(String(url || ""))) return true;
      return (
        safeQuery(doc, '[data-ui="application-form"]') !== null ||
        safeQuery(doc, '[data-ui="firstname"]') !== null
      );
    },

    getFormRoot(doc) {
      return (
        safeQuery(doc, '[data-ui="application-form"]') ||
        safeQuery(doc, "form") ||
        doc
      );
    },

    getFieldMap() {
      return {
        '[data-ui="firstname"]': "first_name",
        '[data-ui="lastname"]': "last_name",
        '[data-ui="email"]': "email",
        '[data-ui="phone"]': "phone",
        '[data-ui="address"]': "address_line_1",
        '[data-ui="headline"]': "headline",
        '[data-ui="resume"]': "resume",
        'input[name="firstname"]': "first_name",
        'input[name="lastname"]': "last_name",
        'input[name="email"]': "email",
        'input[name="phone"]': "phone",
        'input[name="resume"]': "resume",
      };
    },

    getNextStepIndicator(doc) {
      return safeQuery(doc, '[data-ui="next-step"], button[data-ui*="continue"]') || null;
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(
        doc,
        '[data-ui="resume-filename"], [data-ui="resume-section"], [data-ui="resume"]'
      );
    },

    enhanceField(field) {
      const ui =
        field && field.atsHint
          ? field.atsHint
          : null;
      if (!ui && field.name === "summary") {
        field.atsHint = "open_ended";
      }
      return field;
    },
  };

  // ─── 5b. Oracle Cloud HCM Adapter ────────────────────────────────────────

  const oracle = {
    name: "Oracle Cloud HCM",
    key: "oracle",

    match(url, doc) {
      if (/oraclecloud\.com/i.test(String(url || ""))) return true;
      return (
        safeQuery(doc, ".oj-select-single, [data-oj-context], .apply-flow-content") !== null
      );
    },

    getFormRoot(doc) {
      return (
        safeQuery(doc, ".apply-flow-content") ||
        safeQuery(doc, "form") ||
        doc
      );
    },

    getFieldMap() {
      return {
        '[data-qa*="firstName"], input[name*="firstName"]': "first_name",
        '[data-qa*="lastName"], input[name*="lastName"]': "last_name",
        '[data-qa*="email"], input[name*="email"]': "email",
        '[data-qa*="phone"], input[name*="phone"]': "phone",
        '[data-qa*="addressLine1"]': "address_line_1",
        '[data-qa*="city"]': "city",
        '[data-qa*="postalCode"]': "postal_code",
        '[data-qa*="country"]': "country",
        'input[type="file"][id*="resume"], input[type="file"][name*="resume"]': "resume",
      };
    },

    getNextStepIndicator(doc) {
      return (
        safeQuery(doc, 'button[data-qa*="next"], button[id*="next-step"]') ||
        null
      );
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(
        doc,
        '[data-qa*="resume"], [class*="resume-upload"], [class*="attachment"]'
      );
    },

    enhanceField(field) {
      return field;
    },
  };

  // ─── 5c. SAP SuccessFactors Adapter ───────────────────────────────────────

  const successfactors = {
    name: "SAP SuccessFactors",
    key: "successfactors",

    match(url, doc) {
      if (/successfactors\.(?:com|eu)/i.test(String(url || ""))) return true;
      return (
        safeQuery(doc, ".sapMSelect, .sapMComboBox, [id*='rcmCandidate']") !== null
      );
    },

    getFormRoot(doc) {
      return (
        safeQuery(doc, "#rcmApplyForm") ||
        safeQuery(doc, "form") ||
        doc
      );
    },

    getFieldMap() {
      return {
        'input[id*="firstName"], input[name="firstName"]': "first_name",
        'input[id*="lastName"], input[name="lastName"]': "last_name",
        'input[id*="contactEmail"], input[name="contactEmail"]': "email",
        'input[id*="cellPhone"], input[name="cellPhone"]': "phone",
        'input[id*="city"], input[name="city"]': "city",
        'input[id*="zip"], input[name="zip"]': "postal_code",
        'input[type="file"][id*="resume"], input[type="file"][name*="resume"]': "resume",
      };
    },

    getNextStepIndicator(doc) {
      return safeQuery(doc, 'button[id*="next"], button[title*="Next"]') || null;
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(
        doc,
        '[id*="resume"], .sapMUploadCollection, [class*="attachment"]'
      );
    },

    enhanceField(field) {
      return field;
    },
  };

  // ─── 5d. SmartRecruiters Adapter ──────────────────────────────────────────

  const smartrecruiters = {
    name: "SmartRecruiters",
    key: "smartrecruiters",

    match(url, doc) {
      if (/smartrecruiters\.com/i.test(String(url || ""))) return true;
      return (
        safeQuery(doc, "oc-experience, oc-education, oc-consent, spl-select, spl-checkbox") !==
        null
      );
    },

    getFormRoot(doc) {
      return safeQuery(doc, "form") || doc;
    },

    getFieldMap() {
      return {
        'input[name="firstName"]': "first_name",
        'input[name="lastName"]': "last_name",
        'input[name="email"]': "email",
        'input[name="phoneNumber"]': "phone",
      };
    },

    getNextStepIndicator(doc) {
      return safeQuery(doc, 'oc-button[data-test="next"], button[data-test*="next"]') || null;
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(doc, '[data-test*="resume"], [class*="resume-upload"]');
    },

    enhanceField(field) {
      return field;
    },
  };

  // ─── 5e. iCIMS Adapter ────────────────────────────────────────────────────

  const icims = {
    name: "iCIMS",
    key: "icims",

    match(url, doc) {
      if (/icims\.com/i.test(String(url || ""))) return true;
      return safeQuery(doc, "#icims_content_iframe, .iCIMS_MainWrapper") !== null;
    },

    getFormRoot(doc) {
      return safeQuery(doc, ".iCIMS_MainWrapper") || safeQuery(doc, "form") || doc;
    },

    getFieldMap() {
      return {
        'input[id*="FirstName"]': "first_name",
        'input[id*="LastName"]': "last_name",
        'input[id*="Email"]': "email",
        'input[id*="Phone"]': "phone",
      };
    },

    getNextStepIndicator(doc) {
      return safeQuery(doc, ".iCIMS_PrimaryButton, #next_button") || null;
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(doc, '[id*="Resume"], [class*="iCIMS_Resume"]');
    },

    enhanceField(field) {
      return field;
    },
  };

  // ─── 6. Generic Heuristic Fallback Adapter ────────────────────────────────

  const GENERIC_ADAPTER = {
    name: "Generic Heuristic",
    key: "generic",

    match() {
      return true;
    },

    getFormRoot(doc) {
      return safeQuery(doc, "form") || doc;
    },

    getFieldMap() {
      return {};
    },

    getNextStepIndicator(doc) {
      const buttons = safeQueryAll(doc, "button, a");
      return (
        buttons.find((btn) => {
          const txt = String(btn.textContent || btn.getAttribute?.("aria-label") || "").trim();
          return /^(next|continue|save\s+and\s+continue|siguiente|continuar)$/i.test(txt);
        }) || null
      );
    },

    getResumeUploadContainers(doc) {
      return safeQueryAll(
        doc,
        '[class*="resume"], [class*="upload"], [id*="resume"], [data-testid*="resume"]'
      );
    },

    enhanceField(field) {
      return field;
    },
  };

  const ATS_ADAPTERS = [workday, greenhouse, lever, ashby, workable];
  const EXTENDED_ATS_ADAPTERS = [oracle, successfactors, smartrecruiters, icims];

  function detectAtsAdapter(url, doc) {
    for (const adapter of [...ATS_ADAPTERS, ...EXTENDED_ATS_ADAPTERS]) {
      try {
        if (adapter.match(url, doc)) return adapter;
      } catch {
        // Ignore broken DOM query on exotic page
      }
    }
    return GENERIC_ADAPTER;
  }

  function listAtsAdapters() {
    return [...ATS_ADAPTERS.map((a) => a.name), GENERIC_ADAPTER.name];
  }

  return {
    ATS_ADAPTERS,
    EXTENDED_ATS_ADAPTERS,
    GENERIC_ADAPTER,
    workday,
    greenhouse,
    lever,
    ashby,
    workable,
    oracle,
    successfactors,
    smartrecruiters,
    icims,
    detectAtsAdapter,
    listAtsAdapters,
  };
});
