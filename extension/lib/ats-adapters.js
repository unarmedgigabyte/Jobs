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
      if (autoId) {
        if (!field.atsHint) field.atsHint = autoId;
        if (!field.label) {
          field.label = autoId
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

  function detectAtsAdapter(url, doc) {
    for (const adapter of ATS_ADAPTERS) {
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
    GENERIC_ADAPTER,
    workday,
    greenhouse,
    lever,
    ashby,
    workable,
    detectAtsAdapter,
    listAtsAdapters,
  };
});
