/**
 * FlowFRU Browser Extension — Multi-Step ATS Application Autofill Engine
 *
 * Implements:
 *  - Deep Shadow DOM + accessible same-origin iframe traversal
 *  - 7-step label resolution + 5 ATS adapters + Generic Heuristic matching
 *  - React/framework-compatible native value setter + input/change/blur dispatch
 *  - Visual highlight & 1-click Undo restoring original field state
 *  - Strict field separation: standard vs EEO vs resume upload vs open-ended
 *  - Multi-step wizard re-scanning & user-edit protection
 *  - Already-uploaded CV check + DataTransfer ATS Vector PDF attachment + fallback
 *  - Zero-cache in-flight EEO fill (requires explicit opt-in)
 *  - Explicit-click-only open-ended answer insertion
 *
 * HARD SAFETY INVARIANT (ADR-0007):
 *   This module NEVER invokes .click() or .submit() on any Submit / Apply button
 *   or HTMLFormElement under any code path.
 */
(function (root, factory) {
  const normalize =
    (typeof require === "function" ? require("./normalize.js") : null) ||
    (root && root.__flowfruNormalize);
  const atsAdapters =
    (typeof require === "function" ? require("./ats-adapters.js") : null) ||
    (root && root.__flowfruAtsAdapters);
  const exportsObj = factory(normalize, atsAdapters);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.__flowfruAutofillEngine = exportsObj;
  }
})(typeof globalThis !== "undefined" ? globalThis : self, function (normalize, atsAdapters) {
  "use strict";

  const SUBMIT_TEXT_PATTERN =
    /\b(submit|apply\s*now|send\s*application|submit\s*application|complete\s*application|finish\s*and\s*submit|enviar\s*postulaci[oó]n|postularme|enviar\s*solicitud)\b/i;

  const NEXT_STEP_TEXT_PATTERN =
    /^(next|continue|save\s*(?:&|and)\s*continue|next\s*step|siguiente|continuar|guardar\s*y\s*continuar)$/i;

  const EEO_FIELD_PATTERN =
    /\b(gender|sex|race|racial|ethnicity|ethnic|hispanic|latino|veteran|disabilit\w*|self.?identify|equal\s*employment|eeo|genero|género|discapacidad|veterano)\b/i;

  const RESUME_FILENAME_PATTERN =
    /\b[^\s/\\<>:"|?*]+\.(?:pdf|docx?|rtf)\b/i;

  const REMOVE_FILE_TEXT_PATTERN =
    /\b(remove|delete|replace|clear|eliminar|quitar|reemplazar)\b/i;

  const PLACEHOLDER_OPTION_PATTERN =
    /^(?:select(?:\s+one|\s+an?\s+option)?|choose(?:\s+an?\s+option)?|please\s+select|seleccionar(?:\s+uno)?|seleccione(?:\s+una?\s+opci[oó]n)?|--\s*select\s*--|--|\.\.\.)(?:\s*\*|\s*\.{3})?$/i;

  // ─── Hard Never-Submit Guard ──────────────────────────────────────────────

  function isSubmitControl(el) {
    if (!el || typeof el !== "object") return false;
    const tag = String(el.tagName || "").toUpperCase();
    const type = String(el.type || (el.getAttribute && el.getAttribute("type")) || "").toLowerCase();

    if (tag === "FORM") return true;
    if (type === "submit") return true;

    if (tag === "BUTTON" || tag === "INPUT" || tag === "A" || (el.getAttribute && el.getAttribute("role") === "button")) {
      const text = [
        el.textContent,
        el.value,
        el.getAttribute && el.getAttribute("aria-label"),
        el.getAttribute && el.getAttribute("data-automation-id"),
        el.id,
        el.name,
      ]
        .filter(Boolean)
        .join(" ");
      if (SUBMIT_TEXT_PATTERN.test(text)) return true;
    }

    return false;
  }

  function isNextStepButton(el) {
    if (!el || isSubmitControl(el)) return false;
    const tag = String(el.tagName || "").toUpperCase();
    if (tag !== "BUTTON" && tag !== "A" && !(el.getAttribute && el.getAttribute("role") === "button")) {
      return false;
    }
    const autoId = String((el.getAttribute && el.getAttribute("data-automation-id")) || "");
    if (/bottom-navigation-next-button|next-step/i.test(autoId)) return true;
    const text = String(
      el.textContent || (el.getAttribute && el.getAttribute("aria-label")) || ""
    ).trim();
    return NEXT_STEP_TEXT_PATTERN.test(text);
  }

  function safeInteractControl(el) {
    if (!el || isSubmitControl(el)) return false;
    dispatchInputEvents(el, ["pointerdown", "mousedown", "pointerup", "mouseup"]);
    if (typeof el.click === "function") {
      el.click();
      return true;
    }
    return false;
  }

  // ─── FlowFRU Host Exclusion & Deep Shadow DOM / Iframe Traversal ─────────

  const FLOWFRU_FIELD_STATE_ATTRS = new Set([
    "data-flowfru-filled",
    "data-flowfru-review",
    "data-flowfru-bridge-target",
  ]);

  function getElementAttributeNames(el) {
    if (!el || typeof el !== "object") return [];
    if (typeof el.getAttributeNames === "function") {
      try {
        return el.getAttributeNames();
      } catch {
        // Fall through
      }
    }
    if (el.attributes) {
      if (el.attributes instanceof Map) {
        return Array.from(el.attributes.keys());
      }
      try {
        return Array.from(el.attributes)
          .map((attr) => (attr && typeof attr.name === "string" ? attr.name : ""))
          .filter(Boolean);
      } catch {
        return [];
      }
    }
    return [];
  }

  function isFlowFruHostElement(el) {
    if (!el || typeof el !== "object") return false;
    const id = String(el.id || (el.getAttribute && el.getAttribute("id")) || "").toLowerCase();
    if (id.startsWith("flowfru-")) return true;
    for (const name of getElementAttributeNames(el)) {
      const lower = String(name).toLowerCase();
      if (lower.startsWith("data-flowfru-") && !FLOWFRU_FIELD_STATE_ATTRS.has(lower)) {
        return true;
      }
    }
    return false;
  }

  function isInsideFlowFruHost(node) {
    let cur = node;
    while (cur) {
      if (isFlowFruHostElement(cur)) return true;
      cur = cur.parentElement || cur.host || null;
    }
    return false;
  }

  function deepQuerySelectorAll(root, selector) {
    const results = [];
    const seen = new Set();

    function addMatches(nodeRoot) {
      if (!nodeRoot || typeof nodeRoot.querySelectorAll !== "function") return;
      if (isInsideFlowFruHost(nodeRoot)) return;
      try {
        for (const match of nodeRoot.querySelectorAll(selector)) {
          if (isInsideFlowFruHost(match)) continue;
          if (!seen.has(match)) {
            seen.add(match);
            results.push(match);
          }
        }
      } catch {
        // Ignore unsupported selector syntax
      }
    }

    function walkRoot(nodeRoot) {
      if (!nodeRoot || typeof nodeRoot.querySelectorAll !== "function") return;
      if (isInsideFlowFruHost(nodeRoot)) return;
      addMatches(nodeRoot);

      let allNodes = [];
      try {
        allNodes = Array.from(nodeRoot.querySelectorAll("*"));
      } catch {
        allNodes = [];
      }

      for (const node of allNodes) {
        if (!node || isInsideFlowFruHost(node)) continue;
        if (node.shadowRoot) {
          walkRoot(node.shadowRoot);
        }
        if (String(node.tagName || "").toUpperCase() === "IFRAME") {
          try {
            const iframeDoc = node.contentDocument || (node.contentWindow && node.contentWindow.document);
            if (iframeDoc) {
              walkRoot(iframeDoc);
            }
          } catch {
            // Cross-origin iframe — safely skipped
          }
        }
      }
    }

    walkRoot(root);
    return results;
  }

  // ─── Visibility & Label Resolution ────────────────────────────────────────

  function isElementVisible(el) {
    if (!el) return false;
    if (el.hidden) return false;
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return false;
    if (el.style && (el.style.display === "none" || el.style.visibility === "hidden")) {
      return false;
    }
    let parent = el.parentElement;
    while (parent) {
      if (parent.hidden) return false;
      if (parent.style && (parent.style.display === "none" || parent.style.visibility === "hidden")) {
        return false;
      }
      parent = parent.parentElement;
    }
    return true;
  }

  function readElementText(el) {
    if (!el) return "";
    if (typeof el.fullText === "string" && el.fullText.trim()) return el.fullText.trim();
    return String(el.innerText || el.textContent || "").trim();
  }

  function findFieldLabel(el, doc) {
    if (!el) return "";
    try {
      // 1. Explicit <label for="id"> (supports same-origin iframes & Shadow DOM)
      if (el.id) {
        const lbl = findCheckboxLabel(el, doc);
        if (lbl) {
          const txt = readElementText(lbl);
          if (txt) return txt;
        }
      }

      // 2. aria-labelledby
      const labelledBy = el.getAttribute && el.getAttribute("aria-labelledby");
      if (labelledBy && doc && typeof doc.getElementById === "function") {
        const parts = labelledBy
          .split(/\s+/)
          .map((id) => {
            const ref = doc.getElementById(id);
            return ref ? readElementText(ref) : "";
          })
          .filter(Boolean);
        if (parts.length > 0) return parts.join(" ");
      }

      // 3. aria-label
      const ariaLabel = el.getAttribute && el.getAttribute("aria-label");
      if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

      // 4. Ancestor <label>
      if (typeof el.closest === "function") {
        const parentLabel = el.closest("label");
        if (parentLabel) {
          const txt = readElementText(parentLabel);
          if (txt) return txt;
        }
      }

      // 5. Preceding sibling label/span/div
      const prev = el.previousElementSibling;
      if (prev && ["LABEL", "SPAN", "DIV", "P"].includes(String(prev.tagName || "").toUpperCase())) {
        const txt = readElementText(prev);
        if (txt && txt.length < 220) return txt;
      }

      // 6. Ancestor fieldset/question heading
      let ancestor = el.parentElement;
      for (let i = 0; i < 6 && ancestor; i++) {
        if (typeof ancestor.querySelector === "function") {
          const heading = ancestor.querySelector('legend, [role="heading"], h3, h4, label');
          if (heading && heading !== el) {
            const txt = readElementText(heading);
            if (txt && txt.length < 240) return txt;
          }
        }
        ancestor = ancestor.parentElement;
      }

      // 7. Ancestor Workday formField-* / Placeholder / data-automation-id / name fallback
      if (el.placeholder) return String(el.placeholder).trim();
      const autoId = el.getAttribute && el.getAttribute("data-automation-id");
      const isDatePart =
        autoId && /^dateSection(Month|Day|Year)-input$/i.test(autoId);
      const isGenericAutoId =
        !autoId || /^(searchBox|selectWidget|promptIcon|input|dropdown)$/i.test(autoId);
      if ((isGenericAutoId || isDatePart) && typeof el.closest === "function") {
        const ffHost = el.closest('[data-automation-id^="formField-"]');
        const ffId = ffHost && ffHost.getAttribute && ffHost.getAttribute("data-automation-id");
        if (ffId) {
          const ffLabel = ffId
            .replace(/^formField-/i, "")
            .replace(/([A-Z])/g, " $1")
            .replace(/[_-]+/g, " ")
            .trim();
          if (isDatePart) {
            const part = autoId.replace(/^dateSection/i, "").replace(/-input$/i, "");
            return `${ffLabel} ${part}`.trim();
          }
          return ffLabel;
        }
      }
      if (autoId) {
        return autoId
          .replace(/([A-Z])/g, " $1")
          .replace(/[_-]+/g, " ")
          .trim();
      }
      return String(el.name || "").trim();
    } catch {
      return "";
    }
  }

  function findRowContextLabel(el) {
    let ancestor = el && el.parentElement;
    for (let i = 0; i < 6 && ancestor; i++) {
      const role = String(ancestor.getAttribute?.("role") || "").toLowerCase();
      const tag = String(ancestor.tagName || "").toUpperCase();
      const autoId = String(ancestor.getAttribute?.("data-automation-id") || "").toLowerCase();
      if (autoId.endsWith("section")) break;
      if (
        role === "row" ||
        tag === "TR" ||
        tag === "FIELDSET" ||
        (autoId.includes("language") && !autoId.includes("section"))
      ) {
        if (typeof ancestor.querySelectorAll === "function") {
          const parts = [];
          for (const child of Array.from(ancestor.children || [])) {
            if (child === el) continue;
            const cTag = String(child.tagName || "").toUpperCase();
            if (["SPAN", "LABEL", "DIV", "P", "TD", "TH", "LEGEND", "H3", "H4"].includes(cTag)) {
              // Skip wrapper containers that hold form controls (such as <select> option lists)
              if (
                typeof child.querySelector === "function" &&
                child.querySelector("select, input, textarea, button")
              ) {
                continue;
              }
              const txt = readElementText(child);
              if (txt && txt.length < 120) parts.push(txt);
            } else if (cTag === "SELECT" && child.value) {
              const selectedOpt = Array.from(child.options || []).find(
                (o) => String(o.value || "") === String(child.value)
              );
              const txt = selectedOpt ? readElementText(selectedOpt) : String(child.value);
              if (txt && !PLACEHOLDER_OPTION_PATTERN.test(txt)) parts.push(txt);
            } else if (cTag === "BUTTON") {
              const txt = readElementText(child);
              if (txt && !PLACEHOLDER_OPTION_PATTERN.test(txt)) parts.push(txt);
            }
          }
          if (parts.length > 0) return parts.join(" ");
        }
        break;
      }
      ancestor = ancestor.parentElement;
    }
    return "";
  }

  function findGroupQuestionLabel(el, doc) {
    let ancestor = el && el.parentElement;
    for (let i = 0; i < 6 && ancestor; i++) {
      if (typeof ancestor.querySelector === "function") {
        const heading = ancestor.querySelector('legend, [role="heading"], h3, h4');
        if (heading && heading !== el) {
          const txt = readElementText(heading);
          if (txt) return txt;
        }
      }
      ancestor = ancestor.parentElement;
    }
    return findFieldLabel(el, doc);
  }

  // ─── Clean-Room MAIN-World Bridge Dispatch Helper ─────────────────────────

  const MAIN_BRIDGE_REQ_EVENT = "flowfru:main-bridge:req";
  const MAIN_BRIDGE_RES_EVENT = "flowfru:main-bridge:res";
  const MAIN_BRIDGE_TARGET_ATTR = "data-flowfru-bridge-target";
  const SPA_ROUTE_CHANGE_EVENT = "flowfru:spa-route-change";
  let bridgeReqCounter = 0;

  function callMainWorldBridge(doc, el, action, payload = {}) {
    if (!doc || !el || typeof el.setAttribute !== "function") return null;
    const eventTarget = doc.documentElement || doc;
    if (
      !eventTarget ||
      typeof eventTarget.addEventListener !== "function" ||
      typeof eventTarget.dispatchEvent !== "function"
    ) {
      return null;
    }

    const requestId = `ffmb_${++bridgeReqCounter}_${Date.now()}`;
    const targetToken = `ffmt_${bridgeReqCounter}`;
    let bridgeResponse = null;

    const onResponse = (evt) => {
      const detail = evt && evt.detail;
      if (detail && detail.requestId === requestId) {
        bridgeResponse = detail;
      }
    };

    try {
      el.setAttribute(MAIN_BRIDGE_TARGET_ATTR, targetToken);
      eventTarget.addEventListener(MAIN_BRIDGE_RES_EVENT, onResponse);
      const detail = { requestId, targetToken, action, ...payload };
      const reqEvent =
        typeof CustomEvent === "function"
          ? new CustomEvent(MAIN_BRIDGE_REQ_EVENT, { detail, bubbles: false })
          : { type: MAIN_BRIDGE_REQ_EVENT, detail, bubbles: false, cancelable: false };
      eventTarget.dispatchEvent(reqEvent);
    } catch {
      bridgeResponse = null;
    } finally {
      try {
        eventTarget.removeEventListener(MAIN_BRIDGE_RES_EVENT, onResponse);
      } catch {
        // Ignore cleanup failure
      }
      try {
        if (typeof el.removeAttribute === "function") {
          el.removeAttribute(MAIN_BRIDGE_TARGET_ATTR);
        }
      } catch {
        // Ignore cleanup failure
      }
    }

    return bridgeResponse;
  }

  // ─── React / Framework-Compatible Value Setter & Event Dispatch ───────────

  function setNativeValue(el, value) {
    const strVal = String(value ?? "");
    const tag = String(el.tagName || "").toUpperCase();
    const previousValue =
      el.isContentEditable && tag !== "INPUT" && tag !== "TEXTAREA"
        ? String(el.textContent || "")
        : String(el.value || "");

    if (el.isContentEditable && tag !== "INPUT" && tag !== "TEXTAREA") {
      el.textContent = strVal;
      return;
    }

    const proto = Object.getPrototypeOf(el);
    const protoDescriptor = proto ? Object.getOwnPropertyDescriptor(proto, "value") : null;
    const htmlInputDesc =
      typeof HTMLInputElement !== "undefined"
        ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")
        : null;
    const htmlTextareaDesc =
      typeof HTMLTextAreaElement !== "undefined"
        ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")
        : null;
    const htmlSelectDesc =
      typeof HTMLSelectElement !== "undefined"
        ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")
        : null;

    const nativeSetter =
      (protoDescriptor && protoDescriptor.set) ||
      (tag === "TEXTAREA" && htmlTextareaDesc && htmlTextareaDesc.set) ||
      (tag === "SELECT" && htmlSelectDesc && htmlSelectDesc.set) ||
      (tag === "INPUT" && htmlInputDesc && htmlInputDesc.set) ||
      null;

    if (nativeSetter) {
      nativeSetter.call(el, strVal);
    } else {
      el.value = strVal;
    }

    // Reset React's _valueTracker to previousValue (never strVal) so React detects a diff on input
    if (el._valueTracker && typeof el._valueTracker.setValue === "function") {
      try {
        el._valueTracker.setValue(previousValue);
      } catch {
        // Ignore readonly tracker
      }
    }
  }

  function createDomEvent(name, options = {}) {
    const key = options && typeof options.key === "string" ? options.key : undefined;
    if (name === "keydown" || name === "keyup") {
      if (typeof KeyboardEvent === "function") {
        return new KeyboardEvent(name, {
          bubbles: true,
          cancelable: true,
          composed: true,
          key: key || "Unidentified",
        });
      }
      if (typeof Event === "function") {
        const evt = new Event(name, { bubbles: true, cancelable: true, composed: true });
        try {
          Object.defineProperty(evt, "key", {
            value: key || "Unidentified",
            configurable: true,
          });
        } catch {
          // Ignore non-configurable property on host Event implementation
        }
        return evt;
      }
      return {
        type: name,
        bubbles: true,
        cancelable: true,
        composed: true,
        key: key || "Unidentified",
      };
    }

    if (typeof Event === "function") {
      if (name === "input" && typeof InputEvent === "function") {
        return new InputEvent("input", {
          bubbles: true,
          cancelable: true,
          composed: true,
          inputType: "insertText",
        });
      }
      if ((name === "pointerdown" || name === "pointerup") && typeof PointerEvent === "function") {
        return new PointerEvent(name, { bubbles: true, cancelable: true, composed: true });
      }
      if ((name === "mousedown" || name === "mouseup" || name === "click") && typeof MouseEvent === "function") {
        return new MouseEvent(name, { bubbles: true, cancelable: true, composed: true });
      }
      if ((name === "focus" || name === "blur") && typeof FocusEvent === "function") {
        return new FocusEvent(name, { bubbles: true, composed: true });
      }
      return new Event(name, { bubbles: true, cancelable: true, composed: true });
    }
    return { type: name, bubbles: true, cancelable: true, composed: true };
  }

  function dispatchInputEvents(el, eventNames = ["keydown", "input", "keyup", "change", "blur"], options = {}) {
    if (!el || typeof el.dispatchEvent !== "function") return;
    for (const name of eventNames) {
      try {
        el.dispatchEvent(createDomEvent(name, options));
      } catch {
        try {
          el.dispatchEvent({
            type: name,
            bubbles: true,
            cancelable: true,
            ...(options && options.key ? { key: options.key } : {}),
          });
        } catch {
          // Ignore synthetic dispatch failure
        }
      }
    }
  }

  // ─── Field Identification & Semantic Mapping ──────────────────────────────

  function matchAdapterHint(el, adapter) {
    if (!adapter || typeof adapter.getFieldMap !== "function") return null;
    const map = adapter.getFieldMap();
    for (const [selector, semantic] of Object.entries(map)) {
      try {
        if (typeof el.matches === "function" && el.matches(selector)) {
          return semantic;
        }
      } catch {
        // Ignore selector error
      }
    }
    return null;
  }

  function classifySemanticKey(field, adapterHint) {
    const tag = field.tag;
    const type = field.type;
    const combined = normalize.cleanKey(
      [
        adapterHint,
        field.label,
        field.groupLabel,
        field.name,
        field.id,
        field.placeholder,
        field.autocomplete,
        field.atsHint,
      ]
        .filter(Boolean)
        .join(" ")
    );

    // 1. Resume / CV file upload
    if (type === "file") {
      if (
        adapterHint === "resume" ||
        /\b(resume|cv|curriculum|hoja\s*de\s*vida|attachment)\b/i.test(combined) ||
        !/\b(cover\s*letter|carta|photo|avatar|portfolio)\b/i.test(combined)
      ) {
        return { category: "file_resume", semantic: "resume" };
      }
      return { category: "ignored", semantic: "other_file" };
    }

    // 2. EEO Response fields (strictly isolated — NEVER auto-filled on standard fill!)
    if (
      (adapterHint && adapterHint.startsWith("eeo_")) ||
      EEO_FIELD_PATTERN.test(combined)
    ) {
      if (adapterHint === "eeo_gender" || /\b(gender|sex|genero)\b/i.test(combined)) {
        return { category: "eeo", semantic: "eeo_gender" };
      }
      if (adapterHint === "eeo_hispanic_latino" || /\b(hispanic|latino)\b/i.test(combined)) {
        return { category: "eeo", semantic: "eeo_hispanic_latino" };
      }
      if (adapterHint === "eeo_race_ethnicity" || /\b(race|racial|ethnicity|ethnic)\b/i.test(combined)) {
        return { category: "eeo", semantic: "eeo_race_ethnicity" };
      }
      if (adapterHint === "eeo_veteran_status" || /\b(veteran|veterano)\b/i.test(combined)) {
        return { category: "eeo", semantic: "eeo_veteran_status" };
      }
      if (adapterHint === "eeo_disability_status" || /\b(disabilit\w*|discapacidad)\b/i.test(combined)) {
        return { category: "eeo", semantic: "eeo_disability_status" };
      }
    }

    // 3. Open-ended questions (textareas or Lever custom question cards — NEVER auto-inserted!)
    if (
      adapterHint === "open_ended" ||
      tag === "textarea" ||
      field.isContentEditable ||
      (field.atsHint === "lever_custom_question" && tag === "textarea")
    ) {
      // Short address/summary exceptions? No — keep all essay/open-ended textareas review-gated!
      return { category: "open_ended", semantic: "open_ended" };
    }

    // 4. Adapter explicit mapping
    if (adapterHint && !adapterHint.startsWith("eeo_")) {
      return { category: "standard", semantic: adapterHint };
    }

    // 4b. Section-scoped repeatable fields (Certifications, Experience/Education dates & current flag)
    if (field.sectionType === "certifications") {
      if (/\b(expir\w*|end\s*date|valid\s*until|fecha\s*de\s*vencimiento)\b/i.test(combined)) {
        if (/\b(month|mes)\b/i.test(combined)) return { category: "standard", semantic: "certification_expiration_month" };
        if (/\b(year|ano|anio)\b/i.test(combined)) return { category: "standard", semantic: "certification_expiration_year" };
        return { category: "standard", semantic: "certification_expiration_date" };
      }
      if (/\b(issue\w*|effective\s*date|start\s*date|date\s*obtained|fecha\s*de\s*emision)\b/i.test(combined)) {
        if (/\b(month|mes)\b/i.test(combined)) return { category: "standard", semantic: "certification_issue_month" };
        if (/\b(year|ano|anio)\b/i.test(combined)) return { category: "standard", semantic: "certification_issue_year" };
        return { category: "standard", semantic: "certification_issue_date" };
      }
      if (/\b(credential\s*id|certification\s*number|license\s*number|certificate\s*number|numero|id)\b/i.test(combined)) {
        return { category: "standard", semantic: "certification_id" };
      }
      if (/\b(url|link|website)\b/i.test(combined)) {
        return { category: "standard", semantic: "certification_url" };
      }
      if (/\b(issu\w*|organization|org|authority|body|provider|specialty|emisor)\b/i.test(combined)) {
        return { category: "standard", semantic: "certification_issuer" };
      }
      if (/\b(certif\w*|license|credential|name|title|nombre)\b/i.test(combined)) {
        return { category: "standard", semantic: "certification_name" };
      }
    }

    if (field.sectionType === "experience") {
      if (/\b(currently\s*work|current\s*role|i\s*currently\s*work|trabajo\s*actualmente)\b/i.test(combined)) {
        return { category: "standard", semantic: "experience_current" };
      }
      if (/\b(start\s*date|from\s*date|\bfrom\b|fecha\s*de\s*inicio)\b/i.test(combined)) {
        if (/\b(month|mes)\b/i.test(combined)) return { category: "standard", semantic: "experience_start_month" };
        if (/\b(year|ano|anio)\b/i.test(combined)) return { category: "standard", semantic: "experience_start_year" };
        return { category: "standard", semantic: "experience_start_date" };
      }
      if (/\b(end\s*date|to\s*date|\bto\b|fecha\s*de\s*fin)\b/i.test(combined)) {
        if (/\b(month|mes)\b/i.test(combined)) return { category: "standard", semantic: "experience_end_month" };
        if (/\b(year|ano|anio)\b/i.test(combined)) return { category: "standard", semantic: "experience_end_year" };
        return { category: "standard", semantic: "experience_end_date" };
      }
    }

    if (field.sectionType === "education") {
      if (/\b(gpa|grade\s*point|promedio)\b/i.test(combined)) {
        return { category: "standard", semantic: "education_gpa" };
      }
      if (/\b(start\s*date|from\s*date|\bfrom\b|fecha\s*de\s*inicio)\b/i.test(combined)) {
        if (/\b(month|mes)\b/i.test(combined)) return { category: "standard", semantic: "education_start_month" };
        if (/\b(year|ano|anio)\b/i.test(combined)) return { category: "standard", semantic: "education_start_year" };
        return { category: "standard", semantic: "education_start_date" };
      }
      if (/\b(end\s*date|to\s*date|\bto\b|graduat\w*|fecha\s*de\s*fin)\b/i.test(combined)) {
        if (/\b(month|mes)\b/i.test(combined)) return { category: "standard", semantic: "education_end_month" };
        if (/\b(year|ano|anio)\b/i.test(combined)) return { category: "standard", semantic: "education_end_year" };
        return { category: "standard", semantic: "education_end_date" };
      }
    }

    if (field.sectionType === "languages") {
      if (
        field.kind === "checkbox" &&
        /\b(fluent|native|fluido|nativo|i\s*am\s*fluent)\b/i.test(combined)
      ) {
        return { category: "standard", semantic: "language_fluent" };
      }
      if (
        /\b(proficiency|level|fluency|reading|speaking|writing|comprehension|overall|listening|cefr|nivel|lectura|escritura|oral)\b/i.test(
          combined
        )
      ) {
        return { category: "standard", semantic: "language_proficiency" };
      }
      if (field.kind !== "checkbox" && /\b(language|idioma)\b/i.test(combined)) {
        return { category: "standard", semantic: "language_name" };
      }
    }

    // 5. Generic Heuristic standard field matching
    if (/\b(first\s*name|given.?name|nombre\b(?!.*completo))\b/i.test(combined)) {
      return { category: "standard", semantic: "first_name" };
    }
    if (/\b(last\s*name|family.?name|surname|apellido)\b/i.test(combined)) {
      return { category: "standard", semantic: "last_name" };
    }
    if (/\b(full\s*name|your\s*name|candidate\s*name|nombre\s*completo|^name$)\b/i.test(combined) || field.autocomplete === "name") {
      return { category: "standard", semantic: "full_name" };
    }
    if (type === "email" || field.autocomplete === "email" || /\b(e.?mail|correo)\b/i.test(combined)) {
      return { category: "standard", semantic: "email" };
    }
    if (/\b(phone\s*country\s*code|country\s*phone\s*code|dial\s*code|lada)\b/i.test(combined)) {
      return { category: "standard", semantic: "phone_country_code" };
    }
    if (/\b(phone\s*device\s*type|device\s*type|phone\s*type|tipo\s*de\s*tel[eé]fono)\b/i.test(combined)) {
      return { category: "standard", semantic: "phone_device_type" };
    }
    if (/\b(phone\s*ext|extension)\b/i.test(combined)) {
      return { category: "ignored", semantic: "phone_extension" };
    }
    if (type === "tel" || field.autocomplete === "tel" || /\b(phone|mobile|telephone|telefono|celular)\b/i.test(combined)) {
      return { category: "standard", semantic: "phone" };
    }
    if (/\b(linkedin)\b/i.test(combined)) {
      return { category: "standard", semantic: "linkedin_url" };
    }
    if (/\b(github)\b/i.test(combined)) {
      return { category: "standard", semantic: "github_url" };
    }
    if (/\b(website|portfolio|personal\s*site|blog|sitio\s*web)\b/i.test(combined)) {
      return { category: "standard", semantic: "website" };
    }
    if (
      field.kind === "checkbox" &&
      /\b(i\s*am\s*fluent\s*in\s*this\s*language|fluent\s*in\s*this\s*language)\b/i.test(combined)
    ) {
      return { category: "standard", semantic: "language_fluent" };
    }
    if (/\b(english|spanish|portuguese|french|german|language|idioma|ingles|espanol)\b/i.test(combined) &&
        /\b(proficiency|level|fluency|reading|speaking|writing|comprehension|overall|listening|cefr|nivel)\b/i.test(combined)) {
      return { category: "standard", semantic: "language_proficiency" };
    }
    if (field.kind !== "checkbox" && /^\s*(?:language|idioma)\s*$/i.test(normalize.cleanKey(field.label || ""))) {
      return { category: "standard", semantic: "language_name" };
    }
    if (/\b(skills?|technical\s*skills|habilidades|competencias)\b/i.test(combined)) {
      return { category: "standard", semantic: "skills" };
    }
    if (
      adapterHint === "source" ||
      /\b(how\s*did\s*you\s*hear|referral\s*source|hear\s*about\s*us|como\s*te\s*enteraste)\b/i.test(combined)
    ) {
      return { category: "standard", semantic: "how_did_you_hear" };
    }
    if (/\b(citizenship|nationality|ciudadania|nacionalidad|work\s*auth|authorized?\s*to\s*work|legally\s*auth|sponsor|sponsorship|visa\s*sponsor|itar)\b/i.test(combined)) {
      return { category: "standard", semantic: "citizenship_work_auth" };
    }
    if (/\b(18\s*years|at\s*least\s*18|age\s*18|over\s*18|legal\s*working\s*age|mayor\s*de\s*edad)\b/i.test(combined)) {
      return { category: "standard", semantic: "screening_age_18_plus" };
    }
    if (/\b(basic\s*qualifications|minimum\s*qualifications|meet\s*all\s*(?:the\s*)?(?:basic|minimum)\s*requirements|requisitos\s*m[ií]nimos)\b/i.test(combined)) {
      return { category: "standard", semantic: "screening_basic_qualifications" };
    }
    if (
      field.kind === "checkbox" &&
      /\b(marketing|promotional|newsletter|sms\s*(?:alert|message|update|opt|notification)|job\s*alerts?|special\s*offers?|communications?\s*about\s*future)\b/i.test(
        combined
      )
    ) {
      return { category: "ignored", semantic: "marketing_opt_in" };
    }
    if (
      /\b(privacy\s*(?:notice|policy|statement|agreement)|terms\s*(?:and\s*conditions|of\s*use|of\s*service)|applicant\s*agreement|candidate\s*(?:consent|agreement|acknowledg\w*)|sensitive\s*personal\s*info|data\s*(?:privacy|processing)|aviso\s*de\s*privacidad|datos\s*personales|t[eé]rminos\s*y\s*condiciones|agreement\s*checkbox|consent\s*checkbox)\b/i.test(
        combined
      ) ||
      (field.kind === "checkbox" &&
        /\b(i\s*(?:agree|accept|acknowledge|certify|confirm)|certify\s+that\s+all\s+information|true\s+and\s+(?:accurate|complete)|consent|acknowledg\w*)\b/i.test(
          combined
        ))
    ) {
      return { category: "standard", semantic: "screening_privacy_notice" };
    }
    if (/\b(worked\s*(?:here|for\s*(?:this|us))\s*before|previously\s*(?:been\s*)?employed|prior\s*employment|former\s*employee|trabajado\s*antes)\b/i.test(combined)) {
      return { category: "standard", semantic: "screening_worked_here_before" };
    }
    if (/\b(relatives?|family\s*members?|intimate\s*relationship|close\s*personal\s*relationship|familiares)\b/i.test(combined)) {
      return { category: "standard", semantic: "screening_relatives_at_company" };
    }
    if (/\b(government\s*official|public\s*official|public\s*sector|funcionario\s*p[uú]blico)\b/i.test(combined)) {
      return { category: "standard", semantic: "screening_government_official" };
    }
    if (/\b(non.?compete|previous\s*employer\s*(?:agreement|restriction)|post.?employment\s*restriction|acuerdo\s*de\s*confidencialidad)\b/i.test(combined)) {
      return { category: "standard", semantic: "screening_previous_employer_restriction" };
    }
    if (/\b(infonavit|fonacot)\b/i.test(combined)) {
      return { category: "standard", semantic: "screening_infonavit_fonacot_loan" };
    }
    if (
      field.autocomplete === "postal-code" ||
      /\b(postal\s*code|zip\s*code|zip|codigo\s*postal|c\.p\.)\b/i.test(combined)
    ) {
      return { category: "standard", semantic: "postal_code" };
    }
    if (
      field.autocomplete === "address-line2" ||
      /\b(address\s*line\s*2|address\s*2|apt|suite|unit|interior|ext\.?\s*int|colonia)\b/i.test(combined)
    ) {
      return { category: "standard", semantic: "address_line_2" };
    }
    if (/\b(address|street|direccion|calle)\b/i.test(combined) || field.autocomplete === "street-address") {
      return { category: "standard", semantic: "address_line_1" };
    }
    if (/\b(city|ciudad)\b/i.test(combined) || field.autocomplete === "address-level2") {
      return { category: "standard", semantic: "city" };
    }
    if (/\b(state|province|region|estado|entidad)\b/i.test(combined) || field.autocomplete === "address-level1") {
      return { category: "standard", semantic: "state" };
    }
    if (/\b(country|pais)\b/i.test(combined) || field.autocomplete === "country" || field.autocomplete === "country-name") {
      return { category: "standard", semantic: "country" };
    }
    if (/\b(location|ubicacion)\b/i.test(combined)) {
      if (field.sectionType === "experience") {
        return { category: "standard", semantic: "experience_location" };
      }
      return { category: "standard", semantic: "location" };
    }
    if (/\b(current\s*company|company|employer|organization|empresa)\b/i.test(combined) || field.autocomplete === "organization") {
      if (field.sectionType === "experience") {
        return { category: "standard", semantic: "experience_company" };
      }
      return { category: "standard", semantic: "current_company" };
    }
    if (
      /\b(job\s*title|current\s*title|position\s*title|role\s*title|puesto)\b/i.test(combined) ||
      field.autocomplete === "organization-title" ||
      (field.sectionType === "experience" && /\b(title|role|position)\b/i.test(combined))
    ) {
      return { category: "standard", semantic: "experience_job_title" };
    }
    if (/\b(headline|professional\s*headline|profile\s*headline|titular)\b/i.test(combined)) {
      return { category: "standard", semantic: "headline" };
    }
    if (/\b(school|university|college|institution|universidad)\b/i.test(combined)) {
      return { category: "standard", semantic: "school" };
    }
    if (/\b(degree|education\s*level|highest\s*degree|qualification|titulo|grado)\b/i.test(combined)) {
      return { category: "standard", semantic: "degree" };
    }
    if (/\b(major|field\s*of\s*study|discipline|carrera)\b/i.test(combined)) {
      return { category: "standard", semantic: "field_of_study" };
    }
    if (/\b(issuing\s*organization|issued\s*by|certifying\s*body)\b/i.test(combined)) {
      return { category: "standard", semantic: "certification_issuer" };
    }
    if (/\b(credential\s*id|certification\s*number|license\s*number)\b/i.test(combined)) {
      return { category: "standard", semantic: "certification_id" };
    }
    if (/\b(certification\s*name|license\s*or\s*certification|certification)\b/i.test(combined) && field.kind !== "checkbox") {
      return { category: "standard", semantic: "certification_name" };
    }

    // Long-form custom text prompt questions -> treat as open_ended if asking a question
    if (
      tag === "input" &&
      (type === "text" || !type) &&
      /\?$/.test(String(field.label || "").trim()) &&
      String(field.label || "").trim().length > 35
    ) {
      return { category: "open_ended", semantic: "open_ended" };
    }

    return { category: "unmapped", semantic: "unmapped" };
  }

  // ─── Value Resolution from Candidate Profile ──────────────────────────────

  function detectLanguageAndDimension(hintsText) {
    const cleaned = normalize.cleanKey(hintsText);
    let language = null;
    for (const group of normalize.LANGUAGES) {
      for (const variant of group) {
        const v = normalize.cleanKey(variant);
        if (v.length < 3) continue;
        const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`).test(cleaned)) {
          language = group[0];
          break;
        }
      }
      if (language) break;
    }

    let dimension = "general";
    if (/\b(reading|lectura)\b/i.test(cleaned)) dimension = "reading";
    else if (/\b(speaking|oral|hablado|conversacion)\b/i.test(cleaned)) dimension = "speaking";
    else if (/\b(writing|written|escritura|escrito)\b/i.test(cleaned)) dimension = "writing";
    else if (/\b(comprehension|overall|listening|general|comprension)\b/i.test(cleaned)) dimension = "general";

    return { language, dimension };
  }

  function extractPostalCode(address) {
    const raw = String(address || "").trim();
    if (!raw) return "";
    const cpMatch = raw.match(/(?:c\.?p\.?|postal\s*code|zip)\s*[:#-]?\s*([A-Z0-9 -]{4,10})/i);
    if (cpMatch) return cpMatch[1].trim();
    const trailingDigits = raw.match(/\b(\d{5}(?:-\d{4})?)\b\s*$/);
    if (trailingDigits) return trailingDigits[1];
    return "";
  }

  function resolveStandardValue(field, profilePayload, context) {
    const profile = (profilePayload && profilePayload.profile) || profilePayload || {};
    const career = profile.syncedCareer || {};
    const entryIndex =
      typeof field.entryIndex === "number" && field.entryIndex >= 0 ? field.entryIndex : 0;
    const expList = Array.isArray(career.experience) ? career.experience : [];
    const eduList = Array.isArray(career.education) ? career.education : [];
    const certList = Array.isArray(career.certifications) ? career.certifications : [];
    const primaryExp = expList[entryIndex] || {};
    const primaryEdu = eduList[entryIndex] || {};
    const primaryCert = certList[entryIndex] || {};
    const { firstName, lastName } = normalize.splitFullName(profile.fullName || "");

    switch (field.semantic) {
      case "first_name":
        return firstName;
      case "last_name":
        return lastName;
      case "full_name":
        return profile.fullName || "";
      case "email":
        return profile.email || "";
      case "phone_country_code":
        return normalize.extractCountryDialCode(
          profile.phone || "",
          profile.country || profile.primaryCitizenship || ""
        );
      case "phone_device_type":
        return "Mobile";
      case "phone":
        return normalize.formatPhoneLike(profile.phone || "", field.placeholder || "", {
          stripCountryCode: context.hasPhoneCountryCodeField,
          countryCode: normalize.extractCountryDialCode(
            profile.phone || "",
            profile.country || profile.primaryCitizenship || ""
          ),
        });
      case "address_line_1":
        return profile.address || "";
      case "address_line_2":
        return profile.addressLine2 || profile.address_line_2 || "";
      case "postal_code":
        return (
          profile.postalCode ||
          profile.postal_code ||
          profile.zipCode ||
          extractPostalCode(profile.address || "") ||
          ""
        );
      case "skills":
        return Array.isArray(career.skills) ? career.skills.filter(Boolean) : [];
      case "how_did_you_hear": {
        const opts = Array.isArray(field.optionLabels) ? field.optionLabels : [];
        if (opts.length === 0) return "__FIRST_VALID_OPTION__";
        const valid = opts.find((opt) => {
          const t = String(opt || "").trim();
          return t && !PLACEHOLDER_OPTION_PATTERN.test(t);
        });
        return valid || "";
      }
      case "city":
        return profile.city || "";
      case "state":
        return profile.region || "";
      case "country":
        return profile.country || profile.primaryCitizenship || "";
      case "location":
        return [profile.city, profile.region, profile.country].filter(Boolean).join(", ");
      case "linkedin_url":
        return profile.linkedin || "";
      case "website":
        return profile.website || "";
      case "github_url":
        return /github\.com/i.test(profile.website || "") ? profile.website : "";
      case "experience_company":
      case "current_company":
        return String(primaryExp.company || "").trim();
      case "experience_job_title":
        return String(primaryExp.title || "").trim();
      case "experience_location":
        return String(primaryExp.location || "").trim();
      case "experience_current":
        return primaryExp.current ? "Yes" : "No";
      case "experience_start_date":
        return String(primaryExp.startDate || "").trim();
      case "experience_start_month":
        return normalize.parseMonthYear(primaryExp.startDate || "").month;
      case "experience_start_year":
        return normalize.parseMonthYear(primaryExp.startDate || "").year;
      case "experience_end_date":
        return primaryExp.current ? "" : String(primaryExp.endDate || "").trim();
      case "experience_end_month":
        return primaryExp.current ? "" : normalize.parseMonthYear(primaryExp.endDate || "").month;
      case "experience_end_year":
        return primaryExp.current ? "" : normalize.parseMonthYear(primaryExp.endDate || "").year;
      case "headline":
        return profile.headline || career.headline || (expList[0] && expList[0].title) || "";
      case "school":
        return primaryEdu.school || primaryEdu.institution || "";
      case "degree":
        return primaryEdu.degree || "";
      case "field_of_study":
        return primaryEdu.field || primaryEdu.fieldOfStudy || "";
      case "education_gpa":
        return String(primaryEdu.gpa || "").trim();
      case "education_start_date":
        return String(primaryEdu.startDate || "").trim();
      case "education_start_month":
        return normalize.parseMonthYear(primaryEdu.startDate || "").month;
      case "education_start_year":
        return normalize.parseMonthYear(primaryEdu.startDate || "").year;
      case "education_end_date":
        return String(primaryEdu.endDate || "").trim();
      case "education_end_month":
        return normalize.parseMonthYear(primaryEdu.endDate || "").month;
      case "education_end_year":
        return normalize.parseMonthYear(primaryEdu.endDate || "").year;
      case "certification_name":
        return String(primaryCert.name || "").trim();
      case "certification_issuer":
        return String(primaryCert.issuer || "").trim();
      case "certification_id":
        return String(primaryCert.credentialId || "").trim();
      case "certification_url":
        return String(primaryCert.url || "").trim();
      case "certification_issue_date":
        return String(primaryCert.issueDate || "").trim();
      case "certification_issue_month":
        return normalize.parseMonthYear(primaryCert.issueDate || "").month;
      case "certification_issue_year":
        return normalize.parseMonthYear(primaryCert.issueDate || "").year;
      case "certification_expiration_date":
        return String(primaryCert.expirationDate || "").trim();
      case "certification_expiration_month":
        return normalize.parseMonthYear(primaryCert.expirationDate || "").month;
      case "certification_expiration_year":
        return normalize.parseMonthYear(primaryCert.expirationDate || "").year;
      case "language_name": {
        const langList = Array.isArray(profile.languageProficiencies)
          ? profile.languageProficiencies
          : [];
        const entry = langList[entryIndex];
        return entry && entry.language ? String(entry.language).trim() : "";
      }
      case "language_fluent": {
        const langList = Array.isArray(profile.languageProficiencies)
          ? profile.languageProficiencies
          : [];
        const { language } = detectLanguageAndDimension(
          [field.label, field.groupLabel, field.name, field.id].filter(Boolean).join(" ")
        );
        let entry = null;
        if (language) {
          entry =
            langList.find(
              (item) => item && item.language && normalize.areEquivalent(item.language, language)
            ) || null;
        }
        if (!entry) {
          entry = langList[entryIndex] || null;
        }
        if (!entry) return "";
        const level = entry.general || entry.speaking || entry.reading || entry.writing || "";
        return normalize.isFluentLanguageLevel(level) ? "Yes" : "No";
      }
      case "language_proficiency": {
        const langList = Array.isArray(profile.languageProficiencies)
          ? profile.languageProficiencies
          : [];
        const { language, dimension } = detectLanguageAndDimension(
          [field.label, field.groupLabel, field.name, field.id].filter(Boolean).join(" ")
        );
        if (language) {
          return normalize.resolveLanguageLevel(langList, language, dimension);
        }
        if (field.sectionType === "languages" && langList[entryIndex]) {
          return normalize.resolveLanguageLevel(
            [langList[entryIndex]],
            langList[entryIndex].language,
            dimension
          );
        }
        return normalize.resolveLanguageLevel(langList, "English", dimension);
      }
      case "citizenship_work_auth":
        return normalize.resolveCitizenshipAnswer(
          profile,
          {
            label: field.groupLabel || field.label,
            name: field.name,
            id: field.id,
            placeholder: field.placeholder,
          },
          field.optionLabels || [],
          {
            postingCountry: context?.jobContext?.postingCountry || "",
          }
        );
      case "screening_age_18_plus":
      case "screening_basic_qualifications":
      case "screening_privacy_notice":
      case "screening_worked_here_before":
      case "screening_relatives_at_company":
      case "screening_government_official":
      case "screening_previous_employer_restriction":
      case "screening_infonavit_fonacot_loan": {
        const keyMap = {
          screening_age_18_plus: "age18Plus",
          screening_basic_qualifications: "meetsBasicQualifications",
          screening_privacy_notice: "acceptPrivacyNotice",
          screening_worked_here_before: "workedHereBefore",
          screening_relatives_at_company: "relativesAtCompany",
          screening_government_official: "governmentOfficial",
          screening_previous_employer_restriction: "previousEmployerRestriction",
          screening_infonavit_fonacot_loan: "activeInfonavitFonacotLoan",
        };
        const currentCompany =
          (context && context.company) ||
          (context && context.jobContext && context.jobContext.company) ||
          "";
        const screeningKey = keyMap[field.semantic];
        const boolVal =
          typeof normalize.resolveScreeningDefaultForCompany === "function"
            ? normalize.resolveScreeningDefaultForCompany(
                profile.screeningDefaults,
                screeningKey,
                currentCompany
              )
            : Boolean(
                {
                  age18Plus: true,
                  meetsBasicQualifications: true,
                  acceptPrivacyNotice: true,
                  workedHereBefore: false,
                  relativesAtCompany: false,
                  governmentOfficial: false,
                  previousEmployerRestriction: false,
                  activeInfonavitFonacotLoan: false,
                  ...(profile.screeningDefaults && typeof profile.screeningDefaults === "object"
                    ? profile.screeningDefaults
                    : {}),
                }[screeningKey]
              );
        const rawAnswer = boolVal ? "Yes" : "No";
        const opts = Array.isArray(field.optionLabels) ? field.optionLabels : [];
        if (opts.length > 0) {
          const idx = normalize.normalizedMatch(opts, rawAnswer, [normalize.BOOLEAN_YES_NO]);
          if (idx >= 0) return opts[idx];
        }
        return rawAnswer;
      }
      default:
        return "";
    }
  }

  function resolveEeoValue(field, eeoData) {
    if (!eeoData || typeof eeoData !== "object") return "";
    switch (field.semantic) {
      case "eeo_gender":
        return eeoData.gender || "";
      case "eeo_race_ethnicity":
        return eeoData.raceEthnicity || "";
      case "eeo_hispanic_latino": {
        const race = normalize.cleanKey(eeoData.raceEthnicity || "");
        if (!race) return "";
        if (/hispanic|latino|latina/.test(race)) return "Yes";
        if (/decline|prefer not/.test(race)) return "Decline to self-identify";
        return "No";
      }
      case "eeo_veteran_status":
        return eeoData.veteranStatus || "";
      case "eeo_disability_status":
        return eeoData.disabilityStatus || "";
      default:
        return "";
    }
  }

  // ─── Control Filling & Undo Snapshot ──────────────────────────────────────

  function isCheckboxChecked(el) {
    if (!el) return false;
    const tag = String(el.tagName || "").toUpperCase();
    const type = String(el.type || (el.getAttribute && el.getAttribute("type")) || "").toLowerCase();
    if (tag === "INPUT" && type === "checkbox") {
      return Boolean(el.checked);
    }
    return String(el.getAttribute?.("aria-checked") || "").toLowerCase() === "true";
  }

  function findCheckboxLabel(el, doc) {
    if (!el) return null;
    if (el.id) {
      const sel = `label[for="${el.id}"]`;
      if (doc && typeof doc.querySelector === "function") {
        const byFor = doc.querySelector(sel);
        if (byFor) return byFor;
      }
      // Search element's local root (same-origin iframe or Shadow DOM)
      let root = el;
      while (root.parentElement) root = root.parentElement;
      if (root && typeof root.querySelector === "function") {
        const localFor = root.querySelector(sel);
        if (localFor) return localFor;
      }
      if (doc) {
        const deepFor = deepQuerySelectorAll(doc, sel)[0];
        if (deepFor) return deepFor;
      }
    }
    if (typeof el.closest === "function") {
      return el.closest("label");
    }
    return null;
  }

  function setCheckboxState(el, desired, doc) {
    if (!el || isSubmitControl(el)) return false;
    const want = Boolean(desired);
    if (isCheckboxChecked(el) === want) return true;

    const tag = String(el.tagName || "").toUpperCase();
    const type = String(el.type || (el.getAttribute && el.getAttribute("type")) || "").toLowerCase();
    const isNativeCheckbox = tag === "INPUT" && type === "checkbox";

    if (typeof el.focus === "function") {
      el.focus();
    }
    safeInteractControl(el);
    if (isCheckboxChecked(el) === want) {
      dispatchInputEvents(el, ["input", "change", "blur"]);
      return true;
    }

    if (isNativeCheckbox) {
      // Fallback 1: click associated <label> (handles visually hidden React/styled checkboxes)
      const label = findCheckboxLabel(el, doc);
      if (label && !isSubmitControl(label)) {
        safeInteractControl(label);
        if (isCheckboxChecked(el) === want) {
          dispatchInputEvents(el, ["input", "change", "blur"]);
          return true;
        }
      }

      // Fallback 2: native prototype checked setter + React _valueTracker reset to prev + bubbling events
      const prev = Boolean(el.checked);
      const proto = Object.getPrototypeOf(el);
      const protoDesc = proto ? Object.getOwnPropertyDescriptor(proto, "checked") : null;
      const htmlInputDesc =
        typeof HTMLInputElement !== "undefined"
          ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")
          : null;
      const nativeCheckedSetter =
        (protoDesc && protoDesc.set) || (htmlInputDesc && htmlInputDesc.set) || null;

      if (nativeCheckedSetter) {
        nativeCheckedSetter.call(el, want);
      } else {
        el.checked = want;
      }

      if (el._valueTracker && typeof el._valueTracker.setValue === "function") {
        try {
          el._valueTracker.setValue(String(prev));
        } catch {
          // Ignore readonly tracker
        }
      }

      dispatchInputEvents(el, ["click", "input", "change", "blur"]);
      return isCheckboxChecked(el) === want;
    }

    // Fallback for ARIA [role="checkbox"]: Space key activation (never fake via setAttribute alone)
    dispatchInputEvents(el, ["keydown", "keyup"], { key: " " });
    return isCheckboxChecked(el) === want;
  }

  function readFieldCurrentValue(field) {
    if (field.kind === "radio_group") {
      const checked = field.elements.find((r) => Boolean(r.checked));
      return checked ? String(checked.value || "") : "";
    }
    if (field.kind === "checkbox") {
      return isCheckboxChecked(field.el) ? "checked" : "";
    }
    if (field.tag === "select") {
      return String(field.el.value || "");
    }
    if (field.tag === "button") {
      const text = readElementText(field.el);
      return PLACEHOLDER_OPTION_PATTERN.test(text) ? "" : text;
    }
    if (field.isContentEditable) {
      return String(field.el.textContent || "").trim();
    }
    return String(field.el.value || "");
  }

  function captureFieldSnapshot(field) {
    if (field.kind === "radio_group") {
      return {
        field,
        kind: "radio_group",
        checkedStates: field.elements.map((r) => Boolean(r.checked)),
      };
    }
    if (field.kind === "checkbox") {
      return {
        field,
        kind: "checkbox",
        checked: isCheckboxChecked(field.el),
      };
    }
    if (field.tag === "button") {
      return {
        field,
        kind: "button_text",
        value: readElementText(field.el),
      };
    }
    return {
      field,
      kind: "value",
      value: field.isContentEditable ? String(field.el.textContent || "") : String(field.el.value || ""),
    };
  }

  function markFieldHighlighted(el) {
    if (!el || typeof el.setAttribute !== "function") return;
    el.setAttribute("data-flowfru-filled", "true");
    if (el.style) {
      el.style.outline = "2px solid #0369a1";
      el.style.backgroundColor = "#f0f9ff";
    }
  }

  function clearFieldHighlight(el) {
    if (!el || typeof el.removeAttribute !== "function") return;
    el.removeAttribute("data-flowfru-filled");
    if (el.style) {
      el.style.outline = "";
      el.style.backgroundColor = "";
    }
  }

  function isWorkdaySearchBox(el) {
    if (!el || typeof el.getAttribute !== "function") return false;
    const autoId = String(el.getAttribute("data-automation-id") || "");
    if (/^searchBox$/i.test(autoId)) return true;
    if (typeof el.closest === "function" && el.closest('[data-automation-id="multiSelectContainer"]')) {
      return true;
    }
    return false;
  }

  function getComboboxSelectionContainer(el) {
    if (!el || typeof el.closest !== "function") return null;
    return (
      el.closest('[data-automation-id="multiSelectContainer"]') ||
      el.closest(".select__control") ||
      null
    );
  }

  function readContainerSelections(container) {
    if (!container || typeof container.querySelectorAll !== "function") return [];
    const pills = container.querySelectorAll(
      '[data-automation-id="selectedItem"], .select__single-value, .select__multi-value__label'
    );
    return Array.from(pills)
      .map((node) => readElementText(node))
      .filter(Boolean);
  }

  function isCustomCombobox(el, doc) {
    if (!el || typeof el.getAttribute !== "function") return false;
    if (isSubmitControl(el) || isNextStepButton(el) || isSectionAddButton(el)) return false;
    const tag = String(el.tagName || "").toLowerCase();
    if (tag === "select") return false;
    const role = String(el.getAttribute("role") || "").toLowerCase();
    if (role === "combobox" || role === "listbox") return true;
    const hasPopup = String(el.getAttribute("aria-haspopup") || "").toLowerCase();
    if (hasPopup === "listbox" || hasPopup === "menu") return true;
    if (tag === "button" && el.getAttribute("aria-expanded") !== null) return true;
    const cls = String(el.className || "");
    if (
      /\b(?:oj-select-single|oj-combobox-one|oj-select|sapMSelect|sapMComboBox)\b/.test(cls) ||
      (/\bashby/i.test(cls) && /(?:select|dropdown|combobox)/i.test(cls))
    ) {
      return true;
    }
    const autoId = String(el.getAttribute("data-automation-id") || "");
    if (autoId && /(?:dropdown|select|prompt|listbox|searchBox)/i.test(autoId) && tag !== "li") {
      return true;
    }
    if (isWorkdaySearchBox(el)) return true;
    const controls = String(el.getAttribute("aria-controls") || "").trim();
    if (controls && doc && typeof doc.getElementById === "function") {
      for (const id of controls.split(/\s+/)) {
        const controlled = doc.getElementById(id);
        if (
          controlled &&
          (String(controlled.getAttribute?.("role") || "").toLowerCase() === "listbox" ||
            deepQuerySelectorAll(controlled, '[role="option"]').length > 0)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  function tryMainWorldDropdownSelect(field, targetVal, activeDoc) {
    if (!field || !field.el || !activeDoc || targetVal === "__FIRST_VALID_OPTION__") {
      return { handled: false, bridgeAttempted: false };
    }
    const bridgeRes = callMainWorldBridge(activeDoc, field.el, "SELECT_DROPDOWN", {
      value: targetVal,
    });
    if (bridgeRes && bridgeRes.ok) {
      markFieldHighlighted(field.el);
      return { handled: true, bridgeAttempted: true };
    }
    return { handled: false, bridgeAttempted: Boolean(bridgeRes) };
  }

  const CUSTOM_OPTION_SELECTOR = [
    '[role="option"]',
    '[role="menuitem"]',
    '[role="menuitemradio"]',
    '[data-automation-id="promptOption"]',
    '[data-automation-id="promptLeafNode"]',
    '[data-automation-id="menuItem"]',
    '[data-automation-id*="promptOption"]',
    ".select__option",
    ".oj-listbox-result",
    ".oj-select-choice",
    ".sapMSelectListItem",
    ".sapMSLI",
    "spl-select-option",
    "spl-dropdown-item",
    "spl-custom-option",
  ].join(", ");

  const LOADING_INDICATOR_SELECTOR =
    '[data-automation-id*="loading"], .select__menu-notice--loading, [aria-busy="true"]';

  function hasVisibleLoadingIndicator(doc) {
    if (!doc) return false;
    return deepQuerySelectorAll(doc, LOADING_INDICATOR_SELECTOR).some((node) =>
      isElementVisible(node)
    );
  }

  function collectComboboxOptions(el, doc) {
    const options = [];
    const seen = new Set();
    const addOption = (opt) => {
      if (!opt || seen.has(opt)) return;
      if (
        opt.disabled ||
        opt.getAttribute?.("aria-disabled") === "true" ||
        (opt.classList && opt.classList.contains("select__option--is-disabled"))
      ) {
        return;
      }
      if (isSubmitControl(opt)) return;
      if (!isElementVisible(opt)) return;
      seen.add(opt);
      options.push(opt);
    };

    const controls = String((el.getAttribute && el.getAttribute("aria-controls")) || "").trim();
    if (controls && doc) {
      for (const id of controls.split(/\s+/)) {
        const listbox =
          typeof doc.getElementById === "function"
            ? doc.getElementById(id)
            : deepQuerySelectorAll(doc, `#${id}`)[0];
        if (listbox) {
          for (const opt of deepQuerySelectorAll(listbox, CUSTOM_OPTION_SELECTOR)) {
            addOption(opt);
          }
        }
      }
    }

    if (options.length === 0 && doc) {
      for (const opt of deepQuerySelectorAll(doc, CUSTOM_OPTION_SELECTOR)) {
        addOption(opt);
      }
    }

    return options;
  }

  function selectMatchedComboboxOption(field, targetVal, options, hintTables) {
    if (!Array.isArray(options) || options.length === 0) {
      return { matched: false, committed: false };
    }
    const optTexts = options.map(
      (o) =>
        readElementText(o) ||
        String(o.getAttribute?.("aria-label") || o.getAttribute?.("data-value") || o.value || "").trim()
    );
    const optValues = options.map(
      (o) => String(o.getAttribute?.("data-value") || o.value || readElementText(o) || "").trim()
    );

    let matchIdx = -1;
    if (targetVal === "__FIRST_VALID_OPTION__") {
      matchIdx = optTexts.findIndex((t) => t && !PLACEHOLDER_OPTION_PATTERN.test(t));
    } else if (field.semantic === "degree" && typeof normalize.matchDegreeOption === "function") {
      matchIdx = normalize.matchDegreeOption(optTexts, targetVal);
      if (matchIdx < 0) {
        matchIdx = normalize.matchDegreeOption(optValues, targetVal);
      }
    } else if (
      field.semantic === "field_of_study" &&
      typeof normalize.matchFieldOfStudyOption === "function"
    ) {
      matchIdx = normalize.matchFieldOfStudyOption(optTexts, targetVal);
      if (matchIdx < 0) {
        matchIdx = normalize.matchFieldOfStudyOption(optValues, targetVal);
      }
    } else {
      matchIdx = normalize.normalizedMatch(optTexts, targetVal, hintTables);
      if (matchIdx < 0) {
        matchIdx = normalize.normalizedMatch(optValues, targetVal, hintTables);
      }
      if (matchIdx < 0) {
        const targetLower = targetVal.toLowerCase();
        matchIdx = optTexts.findIndex((t) => t.toLowerCase() === targetLower);
      }
    }
    if (matchIdx < 0) return { matched: false, committed: false };

    const chosenOption = options[matchIdx];
    const chosenText = optTexts[matchIdx] || targetVal;
    const container = getComboboxSelectionContainer(field.el);
    const beforeSelections = readContainerSelections(container);

    safeInteractControl(chosenOption);

    const afterSelections = readContainerSelections(container);
    const committedViaContainer =
      afterSelections.length > beforeSelections.length ||
      afterSelections.some((s) => normalize.cleanKey(s) === normalize.cleanKey(chosenText));

    if (
      field.tag === "input" &&
      !committedViaContainer &&
      !container &&
      String(field.el.value || "").trim() !== chosenText
    ) {
      setNativeValue(field.el, chosenText);
    }
    const committed = container ? committedViaContainer : true;
    if (committed) {
      dispatchInputEvents(field.el, ["change", "blur"]);
      markFieldHighlighted(field.el);
    }
    return { matched: true, committed, chosenOption, chosenText };
  }

  function prepareCustomComboboxInteraction(field, targetVal) {
    if (isSubmitControl(field.el)) return false;
    if (typeof field.el.focus === "function") {
      field.el.focus();
    }
    safeInteractControl(field.el);
    if (field.tag === "input") {
      setNativeValue(field.el, targetVal);
      dispatchInputEvents(field.el, ["keydown", "input", "keyup"], {
        key: targetVal.slice(-1) || "Unidentified",
      });
      // Workday searchBox prompts require Enter to issue their async backend search RPC
      if (isWorkdaySearchBox(field.el)) {
        dispatchInputEvents(field.el, ["keydown", "keyup"], { key: "Enter" });
      }
    }
    return true;
  }

  function dismissUnmatchedCombobox(field, previousValue = "") {
    if (field.tag === "input" || field.isContentEditable) {
      setNativeValue(field.el, previousValue);
      dispatchInputEvents(field.el, ["input"]);
    }
    dispatchInputEvents(field.el, ["keydown", "keyup"], { key: "Escape" });
    dispatchInputEvents(field.el, ["blur"]);
    clearFieldHighlight(field.el);
    return false;
  }

  function waitForComboboxOptions(
    el,
    doc,
    { timeoutMs = 2000, pollIntervalMs = 20, excludeElements = null } = {}
  ) {
    const filterFound = (list) =>
      excludeElements ? list.filter((opt) => !excludeElements.has(opt)) : list;

    const immediate = filterFound(collectComboboxOptions(el, doc));
    if (immediate.length > 0 && !hasVisibleLoadingIndicator(doc)) {
      return Promise.resolve(immediate);
    }

    return new Promise((resolve) => {
      const startedAt = Date.now();
      let settled = false;
      let observer = null;
      let timer = null;

      const finish = (opts) => {
        if (settled) return;
        settled = true;
        if (observer && typeof observer.disconnect === "function") {
          try {
            observer.disconnect();
          } catch {
            // Ignore cleanup errors
          }
        }
        if (timer) clearTimeout(timer);
        resolve(opts);
      };

      const check = () => {
        const loading = hasVisibleLoadingIndicator(doc);
        const found = filterFound(collectComboboxOptions(el, doc));
        if (found.length > 0 && !loading) {
          finish(found);
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          finish(found);
          return;
        }
        timer = setTimeout(check, pollIntervalMs);
      };

      const ObserverCtor =
        (doc && doc.defaultView && doc.defaultView.MutationObserver) ||
        (typeof MutationObserver !== "undefined" ? MutationObserver : null);
      if (ObserverCtor && doc && doc.body) {
        try {
          observer = new ObserverCtor(() => {
            if (hasVisibleLoadingIndicator(doc)) return;
            const found = filterFound(collectComboboxOptions(el, doc));
            if (found.length > 0) finish(found);
          });
          observer.observe(doc.body, { childList: true, subtree: true });
        } catch {
          observer = null;
        }
      }

      timer = setTimeout(check, pollIntervalMs);
    });
  }

  function sleepMs(ms) {
    if (!ms || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function applySimpleFieldValue(field, targetVal, hintTables, activeDoc) {
    if (field.kind === "radio_group") {
      const optionTexts = field.elements.map(
        (r) => String(r.getAttribute?.("aria-label") || r.value || "").trim()
      );
      const matchIdx = normalize.normalizedMatch(
        optionTexts,
        targetVal,
        hintTables.length > 0 ? hintTables : [normalize.BOOLEAN_YES_NO, normalize.CITIZENSHIP_WORK_AUTH]
      );
      if (matchIdx < 0) return false;
      const targetRadio = field.elements[matchIdx];
      if (!targetRadio || isSubmitControl(targetRadio)) return false;
      for (const r of field.elements) {
        r.checked = r === targetRadio;
      }
      dispatchInputEvents(targetRadio, ["input", "change", "blur"]);
      markFieldHighlighted(targetRadio);
      return true;
    }

    if (field.kind === "checkbox") {
      const wantsChecked = normalize.areEquivalent(targetVal, "yes");
      if (isCheckboxChecked(field.el) === wantsChecked) return false;
      const toggled = setCheckboxState(field.el, wantsChecked, activeDoc || field._doc);
      if (toggled) {
        markFieldHighlighted(field.el);
      }
      return toggled;
    }

    if (field.tag === "select") {
      const opts = Array.from(field.el.options || []);
      const optTexts = opts.map((o) => readElementText(o) || String(o.value || ""));
      const optValues = opts.map((o) => String(o.value || ""));
      let matchIdx = normalize.normalizedMatch(optTexts, targetVal, hintTables);
      if (matchIdx < 0) {
        matchIdx = normalize.normalizedMatch(optValues, targetVal, hintTables);
      }
      if (matchIdx < 0) return false;
      const chosen = opts[matchIdx];
      const bridgeRes = callMainWorldBridge(activeDoc || field._doc, field.el, "SET_VALUE", {
        value: chosen.value,
        events: ["input", "change", "blur"],
      });
      if (!bridgeRes || !bridgeRes.ok) {
        setNativeValue(field.el, chosen.value);
        dispatchInputEvents(field.el, ["input", "change", "blur"]);
      }
      markFieldHighlighted(field.el);
      return true;
    }

    // Standard text / email / tel / url / textarea / contenteditable — prefer MAIN-world bridge when present
    const bridgeRes = callMainWorldBridge(activeDoc || field._doc, field.el, "SET_VALUE", {
      value: targetVal,
    });
    if (!bridgeRes || !bridgeRes.ok) {
      setNativeValue(field.el, targetVal);
      dispatchInputEvents(field.el, ["keydown", "input", "keyup", "change", "blur"], {
        key: targetVal.slice(-1) || "Unidentified",
      });
    }
    markFieldHighlighted(field.el);
    return true;
  }

  function applyArrayChipValues(field, items, docOverride, asyncMode, options = {}) {
    const cleanItems = items.map((s) => String(s || "").trim()).filter(Boolean);
    if (cleanItems.length === 0) return asyncMode ? Promise.resolve(false) : false;

    if (!asyncMode) {
      if (field.tag === "input" && !isCustomCombobox(field.el, docOverride)) {
        for (const item of cleanItems) {
          setNativeValue(field.el, item);
          dispatchInputEvents(field.el, ["keydown", "input", "keyup"], { key: "Enter" });
        }
        dispatchInputEvents(field.el, ["change", "blur"]);
        markFieldHighlighted(field.el);
        return true;
      }
      return applyValueToField(field, cleanItems.join(", "), docOverride, options);
    }

    const chipDelayMs =
      typeof options.chipDelayMs === "number" && options.chipDelayMs >= 0
        ? options.chipDelayMs
        : 60;
    const comboboxTimeoutMs =
      typeof options.comboboxTimeoutMs === "number" && options.comboboxTimeoutMs > 0
        ? options.comboboxTimeoutMs
        : 1000;

    return (async () => {
      if (field.tag === "input") {
        let addedCount = 0;
        const isCombo = isCustomCombobox(field.el, docOverride);
        for (let i = 0; i < cleanItems.length; i++) {
          const item = cleanItems[i];
          if (i > 0 && chipDelayMs > 0) {
            await sleepMs(chipDelayMs);
          }
          if (isCombo) {
            if (!prepareCustomComboboxInteraction(field, item)) continue;
            const opts = await waitForComboboxOptions(field.el, docOverride, {
              timeoutMs: comboboxTimeoutMs,
            });
            if (selectMatchedComboboxOption(field, item, opts, []).matched) {
              addedCount += 1;
            } else {
              dismissUnmatchedCombobox(field, "");
            }
          } else {
            setNativeValue(field.el, item);
            dispatchInputEvents(field.el, ["keydown", "input", "keyup"], { key: "Enter" });
            addedCount += 1;
          }
        }
        if (addedCount > 0) {
          dispatchInputEvents(field.el, ["change", "blur"]);
          markFieldHighlighted(field.el);
          return true;
        }
        return false;
      }
      return applyValueToFieldAsync(field, cleanItems.join(", "), docOverride, options);
    })();
  }

  function applyValueToField(field, rawValue, docOverride, options = {}) {
    if (Array.isArray(rawValue)) {
      return applyArrayChipValues(
        field,
        rawValue,
        docOverride || field._doc || (typeof document !== "undefined" ? document : null),
        false,
        options
      );
    }
    const targetVal = String(rawValue ?? "").trim();
    if (!targetVal) return false;
    const activeDoc = docOverride || field._doc || (typeof document !== "undefined" ? document : null);

    const hintTables = normalize.detectFieldCategory([
      field.label,
      field.groupLabel,
      field.name,
      field.id,
      field.semantic,
    ]);

    if (isCustomCombobox(field.el, activeDoc)) {
      const previousValue =
        field.tag === "input" || field.isContentEditable
          ? String(field.isContentEditable ? field.el.textContent || "" : field.el.value || "")
          : "";
      const bridgeAttempt = tryMainWorldDropdownSelect(field, targetVal, activeDoc);
      if (bridgeAttempt.handled) return true;
      if (!bridgeAttempt.bridgeAttempted && !prepareCustomComboboxInteraction(field, targetVal)) {
        return false;
      }
      const optionsFound = collectComboboxOptions(field.el, activeDoc);
      if (selectMatchedComboboxOption(field, targetVal, optionsFound, hintTables).matched) {
        return true;
      }
      return dismissUnmatchedCombobox(field, previousValue);
    }

    return applySimpleFieldValue(field, targetVal, hintTables, activeDoc);
  }

  async function applyValueToFieldAsync(field, rawValue, docOverride, options = {}) {
    if (Array.isArray(rawValue)) {
      return applyArrayChipValues(
        field,
        rawValue,
        docOverride || field._doc || (typeof document !== "undefined" ? document : null),
        true,
        options
      );
    }
    const targetVal = String(rawValue ?? "").trim();
    if (!targetVal) return false;
    const activeDoc = docOverride || field._doc || (typeof document !== "undefined" ? document : null);

    const hintTables = normalize.detectFieldCategory([
      field.label,
      field.groupLabel,
      field.name,
      field.id,
      field.semantic,
    ]);

    if (isCustomCombobox(field.el, activeDoc)) {
      const previousValue =
        field.tag === "input" || field.isContentEditable
          ? String(field.isContentEditable ? field.el.textContent || "" : field.el.value || "")
          : "";
      const timeoutMs =
        typeof options.comboboxTimeoutMs === "number" && options.comboboxTimeoutMs > 0
          ? options.comboboxTimeoutMs
          : 2000;

      const queries =
        field.tag === "input" &&
        field.semantic === "field_of_study" &&
        typeof normalize.buildFieldOfStudyQueries === "function"
          ? normalize.buildFieldOfStudyQueries(targetVal)
          : [targetVal];

      for (let qi = 0; qi < queries.length; qi++) {
        const query = queries[qi];
        if (qi === 0) {
          const bridgeAttempt = tryMainWorldDropdownSelect(field, query, activeDoc);
          if (bridgeAttempt.handled) return true;
          if (!bridgeAttempt.bridgeAttempted) {
            if (!prepareCustomComboboxInteraction(field, query)) {
              return false;
            }
          } else if (field.tag === "input" && isWorkdaySearchBox(field.el)) {
            dispatchInputEvents(field.el, ["keydown", "keyup"], { key: "Enter" });
          }
        } else {
          if (!prepareCustomComboboxInteraction(field, query)) {
            break;
          }
        }

        const optionsFound = await waitForComboboxOptions(field.el, activeDoc, { timeoutMs });
        const picked = selectMatchedComboboxOption(field, targetVal, optionsFound, hintTables);
        if (picked.matched) {
          if (picked.committed) return true;
          // Workday hierarchical prompt: clicking a category node may expand child promptLeafNode items
          const leafTimeout = Math.min(timeoutMs, 350);
          const leafOptions = await waitForComboboxOptions(field.el, activeDoc, {
            timeoutMs: leafTimeout,
            excludeElements: new Set([picked.chosenOption]),
          });
          const leafNodes = leafOptions.filter(
            (opt) =>
              String(opt.getAttribute?.("data-automation-id") || "").toLowerCase() === "promptleafnode"
          );
          const nextCandidates = leafNodes.length > 0 ? leafNodes : leafOptions;
          if (nextCandidates.length > 0) {
            const leafPick = selectMatchedComboboxOption(field, targetVal, nextCandidates, hintTables);
            if (leafPick.matched && leafPick.committed) return true;
            // Fallback to first leaf node under the already-matched category
            if (!leafPick.matched && leafNodes.length > 0) {
              const container = getComboboxSelectionContainer(field.el);
              const before = readContainerSelections(container);
              safeInteractControl(leafNodes[0]);
              const after = readContainerSelections(container);
              if (after.length > before.length) {
                dispatchInputEvents(field.el, ["change", "blur"]);
                markFieldHighlighted(field.el);
                return true;
              }
            }
          }
          const container = getComboboxSelectionContainer(field.el);
          if (readContainerSelections(container).length > 0) {
            dispatchInputEvents(field.el, ["change", "blur"]);
            markFieldHighlighted(field.el);
            return true;
          }
        }
      }

      return dismissUnmatchedCombobox(field, previousValue);
    }

    return applySimpleFieldValue(field, targetVal, hintTables, activeDoc);
  }

  const ATS_ERROR_BANNER_SELECTOR = [
    '[data-automation-id="errorBanner"]',
    '[data-automation-id="errorMessage"]',
    '[data-automation-id="pageError"]',
    '[data-automation-id="validationErrorMessage"]',
    '[role="alert"]',
    ".error-banner",
    ".alert-danger",
    ".alert-error",
  ].join(", ");

  const WORKDAY_VPS_CODE_PATTERN = /\bVPS\|[A-Za-z0-9._-]+/i;

  const ATS_ALERT_ERROR_TEXT_PATTERN =
    /\b(vps\||something\s+went\s+wrong|error\s+code|error\b|failed|unable\s+to|invalid|required|unexpected|please\s+select\s+a\s+valid|cannot\s+be\s+empty|could\s+not)\b/i;

  function detectAtsErrorBanners(doc) {
    if (!doc) return [];
    const nodes = deepQuerySelectorAll(doc, ATS_ERROR_BANNER_SELECTOR);
    const errors = [];
    const seen = new Set();

    for (const node of nodes) {
      if (!node || !isElementVisible(node)) continue;
      const text = readElementText(node);
      if (!text) continue;
      const autoId = String(node.getAttribute?.("data-automation-id") || "").toLowerCase();
      const isExplicitBanner =
        autoId === "errorbanner" ||
        autoId === "errormessage" ||
        autoId === "pageerror" ||
        autoId === "validationerrormessage";
      const vpsMatch = text.match(WORKDAY_VPS_CODE_PATTERN);
      if (!isExplicitBanner && !vpsMatch && !ATS_ALERT_ERROR_TEXT_PATTERN.test(text)) {
        continue;
      }
      const key = normalize.cleanKey(text);
      if (seen.has(key)) continue;
      seen.add(key);
      errors.push({
        code: vpsMatch ? vpsMatch[0] : null,
        message: text,
        isWorkdayVps: Boolean(vpsMatch),
      });
    }

    return errors;
  }

  function verifyFieldPersisted(field, targetVal, snapshot, activeDoc) {
    if (Array.isArray(targetVal)) {
      return true;
    }
    if (field.kind === "radio_group") {
      return field.elements.some((r) => Boolean(r.checked));
    }
    if (field.kind === "checkbox") {
      const wantsChecked = normalize.areEquivalent(targetVal, "yes");
      return isCheckboxChecked(field.el) === wantsChecked;
    }
    if (field.tag === "select") {
      return String(field.el.value || "").trim().length > 0;
    }
    if (field.tag === "button") {
      const text = readElementText(field.el);
      return Boolean(text) && !PLACEHOLDER_OPTION_PATTERN.test(text);
    }
    if (isCustomCombobox(field.el, activeDoc)) {
      const container = getComboboxSelectionContainer(field.el);
      if (readContainerSelections(container).length > 0) return true;
      return readFieldCurrentValue(field).trim().length > 0;
    }
    const actual = readFieldCurrentValue(field).trim();
    if (!actual) return false;
    if (
      snapshot &&
      snapshot.kind === "value" &&
      snapshot.value &&
      normalize.cleanKey(snapshot.value) !== normalize.cleanKey(targetVal) &&
      actual === String(snapshot.value).trim()
    ) {
      return false;
    }
    return true;
  }

  function collectActiveAtsErrors(doc, baselineMessages) {
    const current = detectAtsErrorBanners(doc);
    return current.filter(
      (err) => err.isWorkdayVps || !baselineMessages.has(normalize.cleanKey(err.message))
    );
  }

  function formatAtsErrorSummary(atsErrors) {
    if (!Array.isArray(atsErrors) || atsErrors.length === 0) return undefined;
    const vps = atsErrors.find((e) => e.isWorkdayVps);
    if (vps) {
      return `Workday error detected (${vps.code}): ${vps.message}`;
    }
    return `ATS error detected: ${atsErrors[0].message}`;
  }

  function restoreFieldSnapshot(snapshot) {
    if (snapshot.kind === "radio_group") {
      snapshot.field.elements.forEach((r, idx) => {
        r.checked = Boolean(snapshot.checkedStates[idx]);
        clearFieldHighlight(r);
        dispatchInputEvents(r, ["input", "change", "blur"]);
      });
      return;
    }
    if (snapshot.kind === "checkbox") {
      setCheckboxState(snapshot.field.el, Boolean(snapshot.checked), snapshot.field._doc);
      clearFieldHighlight(snapshot.field.el);
      return;
    }
    if (snapshot.kind === "button_text") {
      snapshot.field.el.textContent = snapshot.value;
      snapshot.field.el.innerText = snapshot.value;
      clearFieldHighlight(snapshot.field.el);
      dispatchInputEvents(snapshot.field.el, ["change", "blur"]);
      return;
    }
    setNativeValue(snapshot.field.el, snapshot.value);
    clearFieldHighlight(snapshot.field.el);
    dispatchInputEvents(snapshot.field.el, ["input", "change", "blur"]);
  }

  // ─── Resume / CV Already-Uploaded Detection & DataTransfer Attachment ─────

  function detectExistingResumeUpload(fileInput, doc, adapter) {
    // 1. Direct DOM FileList on <input type="file">
    if (fileInput && fileInput.files && fileInput.files.length > 0) {
      const firstFile = fileInput.files[0];
      return {
        alreadyUploaded: true,
        existingFilename: (firstFile && firstFile.name) || "Attached CV",
        reason: "file_input_populated",
      };
    }

    // 2. Inspect nearby container & adapter-specific uploaded-resume cards/chips
    const containersToCheck = [];
    if (fileInput) {
      let parent = fileInput.parentElement;
      for (let i = 0; i < 4 && parent; i++) {
        containersToCheck.push(parent);
        parent = parent.parentElement;
      }
    }
    if (adapter && typeof adapter.getResumeUploadContainers === "function" && doc) {
      for (const c of adapter.getResumeUploadContainers(doc)) {
        if (c && !containersToCheck.includes(c)) containersToCheck.push(c);
      }
    }

    for (const container of containersToCheck) {
      if (!container || !isElementVisible(container)) continue;

      const text = readElementText(container);
      const fileMatch = text.match(RESUME_FILENAME_PATTERN);
      if (fileMatch) {
        return {
          alreadyUploaded: true,
          existingFilename: fileMatch[0],
          reason: "uploaded_filename_chip",
        };
      }

      // Check for Workday uploaded-file card or explicit remove-file button inside resume container
      if (typeof container.querySelector === "function") {
        const wdCard = container.querySelector('[data-automation-id*="file-upload-item"]');
        if (wdCard) {
          const cardText = readElementText(wdCard);
          const cardMatch = cardText.match(RESUME_FILENAME_PATTERN);
          return {
            alreadyUploaded: true,
            existingFilename: (cardMatch && cardMatch[0]) || cardText || "Attached CV",
            reason: "workday_uploaded_card",
          };
        }

        const removeBtns = container.querySelectorAll
          ? Array.from(container.querySelectorAll('button, a, [role="button"]'))
          : [];
        const hasRemoveFileButton = removeBtns.some((btn) => {
          if (isSubmitControl(btn)) return false;
          const btnMeta = [
            readElementText(btn),
            btn.getAttribute && btn.getAttribute("aria-label"),
            btn.getAttribute && btn.getAttribute("data-automation-id"),
            btn.className,
          ]
            .filter(Boolean)
            .join(" ");
          return (
            REMOVE_FILE_TEXT_PATTERN.test(btnMeta) &&
            /\b(file|resume|cv|upload|attachment|document|delete-file|remove-file)\b/i.test(btnMeta)
          );
        });
        if (hasRemoveFileButton) {
          return {
            alreadyUploaded: true,
            existingFilename: "Attached CV",
            reason: "remove_file_button_detected",
          };
        }
      }
    }

    return {
      alreadyUploaded: false,
      existingFilename: null,
      reason: null,
    };
  }

  function attachResumePdfToInput(fileInput, pdfBytes, filename, options = {}) {
    const {
      forceReplace = false,
      doc = null,
      adapter = null,
      DataTransferCtor = typeof DataTransfer !== "undefined" ? DataTransfer : null,
      FileCtor = typeof File !== "undefined" ? File : null,
    } = options;

    if (!fileInput) {
      return {
        ok: false,
        status: "no_file_input",
        filename: filename || "Resume.pdf",
        error: "No resume file upload input found on this step.",
      };
    }

    const existing = detectExistingResumeUpload(fileInput, doc, adapter);
    if (existing.alreadyUploaded && !forceReplace) {
      return {
        ok: true,
        status: "skipped_already_uploaded",
        alreadyUploaded: true,
        existingFilename: existing.existingFilename,
        reason: existing.reason,
        filename: filename || "Resume.pdf",
      };
    }

    const safeFilename = filename || "Resume.pdf";
    const bytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes || []);

    // Prefer MAIN-world File + DataTransfer when the clean-room bridge is active on the page
    if (doc) {
      let base64 = "";
      if (typeof Buffer !== "undefined") {
        base64 = Buffer.from(bytes).toString("base64");
      } else if (typeof btoa === "function") {
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        base64 = btoa(bin);
      }
      if (base64) {
        const bridgeRes = callMainWorldBridge(doc, fileInput, "ATTACH_FILE", {
          base64Bytes: base64,
          filename: safeFilename,
        });
        if (bridgeRes && bridgeRes.ok) {
          markFieldHighlighted(fileInput);
          return {
            ok: true,
            status: forceReplace ? "replaced" : "attached",
            filename: safeFilename,
            replacedExisting: existing.alreadyUploaded,
            viaMainWorldBridge: true,
          };
        }
      }
    }

    if (!DataTransferCtor || !FileCtor) {
      return {
        ok: false,
        status: "fallback_download_required",
        filename: safeFilename,
        error: "Programmatic DataTransfer upload is unavailable in this browser context.",
      };
    }

    try {
      const file = new FileCtor([bytes], safeFilename, { type: "application/pdf" });
      const dt = new DataTransferCtor();
      dt.items.add(file);
      fileInput.files = dt.files;
      dispatchInputEvents(fileInput, ["input", "change"]);

      if (!fileInput.files || fileInput.files.length === 0) {
        return {
          ok: false,
          status: "fallback_download_required",
          filename: safeFilename,
          error: "This ATS blocked programmatic file attachment. Download your Active ATS Vector PDF instead.",
        };
      }

      markFieldHighlighted(fileInput);
      return {
        ok: true,
        status: forceReplace ? "replaced" : "attached",
        filename: safeFilename,
        replacedExisting: existing.alreadyUploaded,
      };
    } catch {
      return {
        ok: false,
        status: "fallback_download_required",
        filename: safeFilename,
        error: "This ATS rejected DataTransfer file injection. Download your Active ATS Vector PDF instead.",
      };
    }
  }

  // ─── Repeatable Section & Entry-Block Context Detection ───────────────────

  const SECTION_CONFIGS = [
    {
      type: "experience",
      sectionSelector:
        '[data-automation-id="workExperienceSection"], [data-automation-id*="workExperienceSection"], [data-section="experience"], oc-experience',
      blockSelector:
        '[data-automation-id^="workExperience-"], [data-automation-id="workExperiencePanel"], [data-automation-id="panelSetRow"], oc-experience-entry, [data-entry-index], .work-experience-entry, .experience-entry, .repeatable-entry',
      headingPattern: /\b(work\s*experience|employment\s*history|professional\s*experience|experiencia\s*laboral)\b/i,
    },
    {
      type: "education",
      sectionSelector:
        '[data-automation-id="educationSection"], [data-automation-id*="educationSection"], [data-section="education"], oc-education',
      blockSelector:
        '[data-automation-id^="education-"], [data-automation-id="educationPanel"], [data-automation-id="panelSetRow"], oc-education-entry, [data-entry-index], .education-entry, .repeatable-entry',
      headingPattern: /\b(education|academic\s*background|educaci[oó]n|formaci[oó]n)\b/i,
    },
    {
      type: "certifications",
      sectionSelector:
        '[data-automation-id="certificationSection"], [data-automation-id="licenseSection"], [data-automation-id*="certificationSection"], [data-section="certifications"], [data-section="certification"]',
      blockSelector:
        '[data-automation-id^="certification-"], [data-automation-id^="license-"], [data-automation-id="certificationPanel"], [data-automation-id="panelSetRow"], [data-entry-index], .certification-entry, .license-entry, .repeatable-entry',
      headingPattern: /\b(certifications?|licenses?(?:\s*(?:&|and)\s*certifications?)?|certificaciones?)\b/i,
    },
    {
      type: "languages",
      sectionSelector:
        '[data-automation-id="languageSection"], [data-automation-id*="languageSection"], [data-section="languages"], [data-section="language"]',
      blockSelector:
        '[data-automation-id^="language-"], [data-automation-id="languageRow"], [data-automation-id="languagePanel"], [data-automation-id="panelSetRow"], [role="row"], [data-entry-index], .language-entry, .repeatable-entry',
      headingPattern: /\b(languages?|idiomas?)\b/i,
    },
  ];

  function getDirectHeadingText(container) {
    if (!container || typeof container.querySelector !== "function") return "";
    const heading = container.querySelector('h1, h2, h3, h4, legend, [role="heading"]');
    return heading ? readElementText(heading) : "";
  }

  function findSectionEntryBlocks(sectionRoot, config) {
    if (!sectionRoot || !config) return [];
    const matched = deepQuerySelectorAll(sectionRoot, config.blockSelector).filter(
      (node) => node !== sectionRoot && isElementVisible(node)
    );
    // Keep only outermost blocks (avoid nested matches inside a block)
    return matched.filter(
      (candidate) => !matched.some((other) => other !== candidate && isAncestorOf(other, candidate))
    );
  }

  function isAncestorOf(potentialAncestor, node) {
    let cur = node && node.parentElement;
    while (cur) {
      if (cur === potentialAncestor) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  function detectSectionEntryContext(el) {
    if (!el) return { sectionType: null, entryIndex: 0, sectionRoot: null, entryBlock: null };

    for (const config of SECTION_CONFIGS) {
      let sectionRoot = null;
      if (typeof el.closest === "function") {
        try {
          sectionRoot = el.closest(config.sectionSelector);
        } catch {
          sectionRoot = null;
        }
      }
      if (!sectionRoot) {
        let cur = el.parentElement;
        while (cur) {
          const tag = String(cur.tagName || "").toUpperCase();
          if (tag === "SECTION" || tag === "FIELDSET") {
            const heading = getDirectHeadingText(cur);
            if (heading && config.headingPattern.test(heading)) {
              sectionRoot = cur;
              break;
            }
          }
          cur = cur.parentElement;
        }
      }
      if (!sectionRoot) continue;

      const blocks = findSectionEntryBlocks(sectionRoot, config);
      let entryBlock = null;
      let entryIndex = 0;
      for (let i = 0; i < blocks.length; i++) {
        if (blocks[i] === el || isAncestorOf(blocks[i], el)) {
          entryBlock = blocks[i];
          entryIndex = i;
          break;
        }
      }
      return {
        sectionType: config.type,
        entryIndex,
        sectionRoot,
        entryBlock,
      };
    }

    return { sectionType: null, entryIndex: 0, sectionRoot: null, entryBlock: null };
  }

  const ADD_ANOTHER_TEXT_PATTERN =
    /^(?:\+\s*)?(?:add(?:\s+another)?(?:\s+(?:work\s+experience|experience|education|language|certification|license|entry|row|position|item))?|agregar(?:\s+otro)?(?:\s+(?:experiencia|educaci[oó]n|idioma|certificaci[oó]n))?)$/i;

  const ADD_BUTTON_AUTOID_PATTERN =
    /^(?:add-button|add\s*another|add|panelsetaddbutton|addexperience|addeducation|addlanguage|addcertification)$/i;

  function isSectionAddButton(el) {
    if (!el || el.disabled || !isElementVisible(el)) return false;
    if (isSubmitControl(el) || isNextStepButton(el)) return false;
    const tag = String(el.tagName || "").toUpperCase();
    const role = String(el.getAttribute?.("role") || "").toLowerCase();
    if (tag !== "BUTTON" && tag !== "A" && role !== "button") return false;
    const autoId = String(el.getAttribute?.("data-automation-id") || "").trim();
    if (autoId && ADD_BUTTON_AUTOID_PATTERN.test(autoId)) return true;
    const text = String(
      readElementText(el) || el.getAttribute?.("aria-label") || ""
    ).trim();
    return Boolean(text) && ADD_ANOTHER_TEXT_PATTERN.test(text);
  }

  function findSectionRoots(doc, config) {
    if (!doc || !config) return [];
    const roots = [];
    const seen = new Set();
    const addRoot = (node) => {
      if (!node || seen.has(node) || !isElementVisible(node)) return;
      seen.add(node);
      roots.push(node);
    };

    for (const match of deepQuerySelectorAll(doc, config.sectionSelector)) {
      addRoot(match);
    }
    if (roots.length === 0) {
      for (const candidate of deepQuerySelectorAll(doc, "section, fieldset")) {
        const heading = getDirectHeadingText(candidate);
        if (heading && config.headingPattern.test(heading)) {
          addRoot(candidate);
        }
      }
    }
    return roots;
  }

  function findSectionAddButton(sectionRoot) {
    if (!sectionRoot) return null;
    const buttons = deepQuerySelectorAll(sectionRoot, 'button, a, [role="button"]');
    return buttons.find((btn) => isSectionAddButton(btn)) || null;
  }

  function getRepeatableSectionItemCount(sectionType, profilePayload) {
    const profile = (profilePayload && profilePayload.profile) || profilePayload || {};
    const career = profile.syncedCareer || {};
    let count = 0;
    if (sectionType === "experience") {
      count = Array.isArray(career.experience) ? career.experience.length : 0;
    } else if (sectionType === "education") {
      count = Array.isArray(career.education) ? career.education.length : 0;
    } else if (sectionType === "certifications") {
      count = Array.isArray(career.certifications) ? career.certifications.length : 0;
    } else if (sectionType === "languages") {
      count = Array.isArray(profile.languageProficiencies)
        ? profile.languageProficiencies.length
        : 0;
    }
    return Math.min(count, 15);
  }

  function blockHasInteractiveControl(block) {
    if (!block) return false;
    return deepQuerySelectorAll(block, FIELD_SELECTORS).some(
      (ctrl) => !ctrl.disabled && !isSubmitControl(ctrl)
    );
  }

  function waitForNewSectionBlock(
    sectionRoot,
    config,
    beforeBlocks,
    { timeoutMs = 2500, pollIntervalMs = 20 } = {}
  ) {
    const findNew = () => {
      const current = findSectionEntryBlocks(sectionRoot, config);
      return (
        current.find(
          (block) => !beforeBlocks.has(block) && blockHasInteractiveControl(block)
        ) || null
      );
    };

    const immediate = findNew();
    if (immediate) return Promise.resolve(immediate);

    return new Promise((resolve) => {
      const startedAt = Date.now();
      let settled = false;
      let timer = null;

      const finish = (block) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(block);
      };

      const check = () => {
        const found = findNew();
        if (found) {
          finish(found);
          return;
        }
        if (Date.now() - startedAt >= timeoutMs) {
          finish(null);
          return;
        }
        timer = setTimeout(check, pollIntervalMs);
      };

      timer = setTimeout(check, pollIntervalMs);
    });
  }

  // ─── Form Scanning ────────────────────────────────────────────────────────

  const FIELD_SELECTORS =
    'input, select, textarea, [contenteditable="true"], [role="combobox"], [role="textbox"], [role="checkbox"], [aria-haspopup="listbox"], [aria-haspopup="menu"], button[aria-expanded], button[data-automation-id*="select"], button[data-automation-id*="dropdown"], .oj-select-single, .oj-combobox-one, .sapMSelect, .sapMComboBox';

  function scanFormFields(doc, url, options = {}) {
    const effectiveUrl = url || (doc && doc.location && doc.location.href) || "";
    const adapter = options.adapter || atsAdapters.detectAtsAdapter(effectiveUrl, doc);
    const scopeRoot = options.scopeRoot || null;
    const sectionOverride = options.sectionOverride || null;
    const formRoot =
      scopeRoot ||
      (adapter && typeof adapter.getFormRoot === "function" && adapter.getFormRoot(doc)) ||
      doc;

    const elements = deepQuerySelectorAll(formRoot, FIELD_SELECTORS);
    // Also scan full doc if formRoot missed shadow/iframe siblings (only when not block-scoped)
    if (!scopeRoot && formRoot !== doc && doc) {
      for (const extra of deepQuerySelectorAll(doc, FIELD_SELECTORS)) {
        if (!elements.includes(extra)) elements.push(extra);
      }
    }

    const fields = [];
    const seenRadioNames = new Set();
    let fieldCounter = 0;

    for (const el of elements) {
      if (!el || el.disabled) continue;
      if (isSubmitControl(el)) continue;

      const tag = String(el.tagName || "").toLowerCase();
      const type = String(el.type || (el.getAttribute && el.getAttribute("type")) || "").toLowerCase();
      const isListboxButton = tag === "button" && isCustomCombobox(el, doc);
      if (
        type === "hidden" ||
        type === "submit" ||
        type === "image" ||
        type === "reset" ||
        (type === "button" && !isListboxButton)
      ) {
        continue;
      }

      // ATS platforms (Workday, Greenhouse, Lever, Ashby) routinely hide <input type="file">
      // and styled <input type="checkbox"> visually behind custom dropzones or <label> elements.
      const isFileInput = tag === "input" && type === "file";
      const isRoleCheckbox =
        String((el.getAttribute && el.getAttribute("role")) || "").toLowerCase() === "checkbox";
      const hasVisibleCheckboxLabel =
        tag === "input" &&
        type === "checkbox" &&
        Boolean(findCheckboxLabel(el, doc)) &&
        isElementVisible(findCheckboxLabel(el, doc));
      if (!isFileInput && !hasVisibleCheckboxLabel && !isElementVisible(el)) continue;

      if (type === "radio") {
        const groupName = el.name || el.id || `radio_${fieldCounter}`;
        if (seenRadioNames.has(groupName)) continue;
        seenRadioNames.add(groupName);

        const groupElements = elements.filter(
          (candidate) =>
            String(candidate.type || "").toLowerCase() === "radio" &&
            candidate.name === el.name &&
            !candidate.disabled &&
            isElementVisible(candidate)
        );

        const field = {
          fieldId: `ff_${++fieldCounter}`,
          kind: "radio_group",
          el,
          elements: groupElements.length > 0 ? groupElements : [el],
          tag,
          type,
          name: el.name || "",
          id: el.id || "",
          placeholder: "",
          autocomplete: "",
          label: findFieldLabel(el, doc),
          groupLabel: findGroupQuestionLabel(el, doc),
          optionLabels: (groupElements.length > 0 ? groupElements : [el]).map(
            (r) => String(r.getAttribute?.("aria-label") || r.value || "").trim()
          ),
          required: Boolean(el.required || el.getAttribute?.("aria-required") === "true"),
          isContentEditable: false,
          atsHint: null,
        };

        const adapterHint = matchAdapterHint(el, adapter);
        if (adapter && typeof adapter.enhanceField === "function") {
          adapter.enhanceField(field, el);
        }
        const classified = classifySemanticKey(field, adapterHint);
        field.category = classified.category;
        field.semantic = classified.semantic;
        fields.push(field);
        continue;
      }

      const sectionCtx = sectionOverride || detectSectionEntryContext(el);
      const field = {
        fieldId: `ff_${++fieldCounter}`,
        kind:
          type === "checkbox" || isRoleCheckbox
            ? "checkbox"
            : tag === "select"
              ? "select"
              : "input",
        el,
        elements: [el],
        tag,
        type,
        name: el.name || "",
        id: el.id || "",
        placeholder: el.placeholder || "",
        autocomplete: el.autocomplete || (el.getAttribute && el.getAttribute("autocomplete")) || "",
        label: findFieldLabel(el, doc),
        groupLabel: findRowContextLabel(el),
        sectionType: sectionCtx.sectionType,
        entryIndex: sectionCtx.entryIndex,
        optionLabels:
          tag === "select"
            ? Array.from(el.options || []).map((o) => readElementText(o) || String(o.value || ""))
            : [],
        required: Boolean(el.required || el.getAttribute?.("aria-required") === "true"),
        maxLength: typeof el.maxLength === "number" && el.maxLength > 0 ? el.maxLength : undefined,
        isContentEditable: Boolean(el.isContentEditable && tag !== "input" && tag !== "textarea"),
        atsHint: null,
        _doc: doc,
      };

      const adapterHint = matchAdapterHint(el, adapter);
      if (adapter && typeof adapter.enhanceField === "function") {
        adapter.enhanceField(field, el);
      }
      const classified = classifySemanticKey(field, adapterHint);
      field.category = classified.category;
      field.semantic = classified.semantic;
      fields.push(field);
    }

    return {
      adapter,
      adapterName: adapter ? adapter.name : "Generic Heuristic",
      fields,
    };
  }

  function humanizeSlug(slug) {
    return String(slug || "")
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  function deriveCompanyFromUrl(rawUrl) {
    if (!rawUrl) return "";
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return "";
    }
    const host = parsed.hostname.toLowerCase();
    const parts = parsed.pathname.split("/").filter(Boolean);

    const wdMatch = host.match(/^([a-z0-9-]+?)(?:\.wd\d+)?\.(?:myworkdayjobs|myworkdaysite)\.com$/i);
    if (wdMatch && wdMatch[1]) return humanizeSlug(wdMatch[1]);

    if (/(?:boards|job-boards)\.greenhouse\.io$/i.test(host) && parts[0]) {
      return humanizeSlug(parts[0]);
    }
    if (/jobs\.lever\.co$/i.test(host) && parts[0]) {
      return humanizeSlug(parts[0]);
    }
    if (/jobs\.ashbyhq\.com$/i.test(host) && parts[0]) {
      return humanizeSlug(parts[0]);
    }
    if (/apply\.workable\.com$/i.test(host) && parts[0]) {
      return humanizeSlug(parts[0]);
    }
    const oracleMatch = host.match(/^fa-([a-z0-9-]+?)\./i);
    if (oracleMatch && oracleMatch[1] && /oraclecloud\.com$/i.test(host)) {
      return humanizeSlug(oracleMatch[1]);
    }
    if (/successfactors\.(?:com|eu)$/i.test(host)) {
      const qsCompany = parsed.searchParams.get("company");
      if (qsCompany) return humanizeSlug(qsCompany);
    }
    const careerSub = host.match(
      /^(?:careers|jobs|apply|talent|join|hiring)\.([a-z0-9-]+)\.[a-z.]+$/i
    );
    if (careerSub && careerSub[1]) return humanizeSlug(careerSub[1]);

    return "";
  }

  function deriveCompanyFromTitle(titleText) {
    const text = String(titleText || "").trim();
    if (!text) return "";
    const atMatch = text.match(/\bat\s+([^|\-–—]{2,80})$/i);
    if (atMatch && atMatch[1]) return atMatch[1].trim();
    const dashMatch = text.match(/(?:\s[-–—|]\s)([^|\-–—]{2,80})$/);
    if (dashMatch && dashMatch[1]) {
      const candidate = dashMatch[1].replace(/\b(careers|jobs|apply|application)\b/gi, "").trim();
      if (candidate.length >= 2) return candidate;
    }
    return "";
  }

  function extractPageJobContext(doc, url) {
    const titleEl = doc && typeof doc.querySelector === "function"
      ? doc.querySelector("h1, [data-automation-id='jobPostingHeader'], .posting-headline h2")
      : null;
    const companyEl = doc && typeof doc.querySelector === "function"
      ? doc.querySelector('[data-automation-id="companyName"], .company-name, [data-qa="company-name"]')
      : null;
    const siteMeta = doc && typeof doc.querySelector === "function"
      ? doc.querySelector('meta[property="og:site_name"], meta[name="company"]')
      : null;
    const locEl = doc && typeof doc.querySelector === "function"
      ? doc.querySelector('[data-automation-id="locations"], [data-automation-id="jobPostingLocation"], .location, [class*="location"]')
      : null;
    const descEl = doc && typeof doc.querySelector === "function"
      ? doc.querySelector('[data-automation-id="jobPostingDescription"], #content, .section-wrapper, main')
      : null;
    const effectiveUrl = url || (doc && doc.location && doc.location.href) || "";
    const jobTitle = readElementText(titleEl) || String((doc && doc.title) || "").trim();
    const companyFromDom =
      readElementText(companyEl) ||
      String((siteMeta && siteMeta.getAttribute && siteMeta.getAttribute("content")) || "").trim();
    const company =
      companyFromDom ||
      deriveCompanyFromTitle(String((doc && doc.title) || "") || jobTitle) ||
      deriveCompanyFromUrl(effectiveUrl);
    const jobLocation = readElementText(locEl);
    const jobDescription = readElementText(descEl).slice(0, 4000);
    const postingCountry =
      (normalize.extractMentionedCountry &&
        (normalize.extractMentionedCountry(jobLocation) ||
          normalize.extractMentionedCountry(jobTitle) ||
          normalize.extractMentionedCountry(jobDescription.slice(0, 1000)))) ||
      (/\/es-mx\b|\.mx\b/i.test(effectiveUrl)
        ? "mexico"
        : /\/en-us\b/i.test(effectiveUrl)
          ? "united states"
          : "");
    return {
      url: effectiveUrl,
      jobTitle,
      company,
      jobLocation,
      postingCountry,
      jobDescription,
    };
  }

  // ─── Stateful Autofill Session (Multi-Step, User-Edit Guard, Undo) ────────

  function createAutofillSession({ doc, url, adapter: explicitAdapter } = {}) {
    const userEditedElements = new WeakSet();
    const attachedListeners = new WeakSet();
    let isApplyingProgrammatic = false;
    let lastUndoBatch = [];
    let lastFieldsById = new Map();
    let lastFileInput = null;
    let lastAdapter = explicitAdapter || null;
    let lastStepSignature = "";

    function trackUserEdits(field) {
      for (const target of field.elements) {
        if (!target || attachedListeners.has(target) || typeof target.addEventListener !== "function") {
          continue;
        }
        attachedListeners.add(target);
        const onUserChange = () => {
          if (!isApplyingProgrammatic) {
            userEditedElements.add(target);
          }
        };
        target.addEventListener("input", onUserChange);
        target.addEventListener("change", onUserChange);
      }
    }

    function isFieldUserEdited(field) {
      return field.elements.some((target) => userEditedElements.has(target));
    }

    function computeStepSignature(fields, currentUrl) {
      const keys = fields
        .map((f) => `${f.category}:${f.semantic}:${f.id || f.name || f.label}`)
        .sort()
        .join("|");
      return `${currentUrl}::${keys}`;
    }

    function scanStep(urlOverride) {
      const currentUrl = urlOverride || (doc && doc.location && doc.location.href) || url || "";
      const scanned = scanFormFields(doc, currentUrl, { adapter: explicitAdapter });
      lastAdapter = scanned.adapter;
      lastFieldsById = new Map();
      lastFileInput = null;

      const standardFields = [];
      const unfilledStandardFields = [];
      const eeoFields = [];
      const openEndedQuestions = [];

      for (const field of scanned.fields) {
        trackUserEdits(field);
        lastFieldsById.set(field.fieldId, field);

        if (field.category === "standard") {
          standardFields.push(field);
          const currentVal = readFieldCurrentValue(field);
          if (!currentVal && !isFieldUserEdited(field)) {
            unfilledStandardFields.push(field);
          }
        } else if (field.category === "eeo") {
          eeoFields.push(field);
        } else if (field.category === "file_resume" && !lastFileInput) {
          lastFileInput = field.el;
        } else if (field.category === "open_ended") {
          openEndedQuestions.push({
            fieldId: field.fieldId,
            label: field.label || field.placeholder || "Open-ended question",
            currentValue: readFieldCurrentValue(field),
            required: field.required,
            maxLength: field.maxLength,
          });
        }
      }

      const resumeStatus = lastFileInput
        ? {
            hasFileInput: true,
            ...detectExistingResumeUpload(lastFileInput, doc, lastAdapter),
          }
        : {
            hasFileInput: false,
            alreadyUploaded: false,
            existingFilename: null,
            reason: null,
          };

      const signature = computeStepSignature(scanned.fields, currentUrl);
      const stepChanged = Boolean(lastStepSignature && signature !== lastStepSignature);
      lastStepSignature = signature;

      const hasNextStepButton = Boolean(
        (lastAdapter && typeof lastAdapter.getNextStepIndicator === "function" && lastAdapter.getNextStepIndicator(doc)) ||
          deepQuerySelectorAll(doc, 'button, a, [role="button"]').some(isNextStepButton)
      );

      return {
        adapterName: scanned.adapterName,
        stepSignature: signature,
        stepChanged,
        hasNextStepButton,
        standardFieldCount: standardFields.length,
        unfilledStandardFieldCount: unfilledStandardFields.length,
        eeoFieldCount: eeoFields.length,
        resumeStatus,
        openEndedQuestions,
        jobContext: extractPageJobContext(doc, currentUrl),
        _fields: scanned.fields,
      };
    }

    function fillStandardFields(profilePayload, options = {}) {
      const {
        onlyEmpty = true,
        respectUserEdits = true,
        company = "",
        comboboxTimeoutMs,
        chipDelayMs,
      } = options;
      const scan = scanStep();
      const standardFields = scan._fields.filter((f) => f.category === "standard");
      const hasPhoneCountryCodeField = standardFields.some(
        (f) => f.semantic === "phone_country_code"
      );
      const baselineErrorMessages = new Set(
        detectAtsErrorBanners(doc).map((e) => normalize.cleanKey(e.message))
      );

      const batch = [];
      const failedFields = [];
      let filledCount = 0;
      let skippedUserEditedCount = 0;
      let skippedAlreadyFilledCount = 0;

      isApplyingProgrammatic = true;
      try {
        for (const field of standardFields) {
          if (respectUserEdits && isFieldUserEdited(field)) {
            skippedUserEditedCount += 1;
            continue;
          }
          const currentVal = readFieldCurrentValue(field);
          if (onlyEmpty && currentVal) {
            skippedAlreadyFilledCount += 1;
            continue;
          }

          const targetVal = resolveStandardValue(field, profilePayload, {
            hasPhoneCountryCodeField,
            jobContext: scan.jobContext,
            company: company || scan.jobContext.company || "",
          });
          if (!targetVal || (Array.isArray(targetVal) && targetVal.length === 0)) continue;

          if (field.kind === "checkbox") {
            const wantsChecked = normalize.areEquivalent(targetVal, "yes");
            if (isCheckboxChecked(field.el) === wantsChecked) continue;
          }

          const snapshot = captureFieldSnapshot(field);
          const applied = applyValueToField(field, targetVal, doc, {
            comboboxTimeoutMs,
            chipDelayMs,
          });
          if (applied && verifyFieldPersisted(field, targetVal, snapshot, doc)) {
            batch.push(snapshot);
            filledCount += 1;
          } else {
            clearFieldHighlight(field.el);
            failedFields.push({
              fieldId: field.fieldId,
              semantic: field.semantic,
              label: field.label || field.name || field.id,
              reason: applied ? "value_not_persisted" : "unmatched_or_rejected",
            });
          }

          if (detectAtsErrorBanners(doc).some((e) => e.isWorkdayVps)) {
            break;
          }
        }
      } finally {
        isApplyingProgrammatic = false;
      }

      if (batch.length > 0) {
        lastUndoBatch = batch;
      }

      const atsErrors = collectActiveAtsErrors(doc, baselineErrorMessages);
      const hasWorkdayVpsError = atsErrors.some((e) => e.isWorkdayVps);
      const ok = atsErrors.length === 0;

      return {
        ok,
        adapterName: scan.adapterName,
        filledCount,
        verifiedCount: filledCount,
        failedCount: failedFields.length,
        failedFields,
        skippedUserEditedCount,
        skippedAlreadyFilledCount,
        atsErrors,
        hasWorkdayVpsError,
        ...(ok ? {} : { error: formatAtsErrorSummary(atsErrors) }),
        canUndo: lastUndoBatch.length > 0,
        openEndedCount: scan.openEndedQuestions.length,
        eeoFieldCount: scan.eeoFieldCount,
        resumeStatus: scan.resumeStatus,
      };
    }

    async function fillStandardFieldsAsync(profilePayload, options = {}) {
      const {
        onlyEmpty = true,
        respectUserEdits = true,
        company = "",
        comboboxTimeoutMs,
        chipDelayMs,
        sectionExpandTimeoutMs = 2500,
      } = options;
      const scan = scanStep();
      const standardFields = scan._fields.filter((f) => f.category === "standard");
      const hasPhoneCountryCodeField = standardFields.some(
        (f) => f.semantic === "phone_country_code"
      );
      const baselineErrorMessages = new Set(
        detectAtsErrorBanners(doc).map((e) => normalize.cleanKey(e.message))
      );

      const batch = [];
      const failedFields = [];
      let filledCount = 0;
      let skippedUserEditedCount = 0;
      let skippedAlreadyFilledCount = 0;

      async function fillFieldListAsync(fieldsToFill) {
        for (const field of fieldsToFill) {
          if (respectUserEdits && isFieldUserEdited(field)) {
            skippedUserEditedCount += 1;
            continue;
          }
          const currentVal = readFieldCurrentValue(field);
          if (onlyEmpty && currentVal) {
            skippedAlreadyFilledCount += 1;
            continue;
          }

          const targetVal = resolveStandardValue(field, profilePayload, {
            hasPhoneCountryCodeField,
            jobContext: scan.jobContext,
            company: company || scan.jobContext.company || "",
          });
          if (!targetVal || (Array.isArray(targetVal) && targetVal.length === 0)) continue;

          if (field.kind === "checkbox") {
            const wantsChecked = normalize.areEquivalent(targetVal, "yes");
            if (isCheckboxChecked(field.el) === wantsChecked) continue;
          }

          const snapshot = captureFieldSnapshot(field);
          const applied = await applyValueToFieldAsync(field, targetVal, doc, {
            comboboxTimeoutMs,
            chipDelayMs,
          });
          if (applied && verifyFieldPersisted(field, targetVal, snapshot, doc)) {
            batch.push(snapshot);
            filledCount += 1;
          } else {
            clearFieldHighlight(field.el);
            failedFields.push({
              fieldId: field.fieldId,
              semantic: field.semantic,
              label: field.label || field.name || field.id,
              reason: applied ? "value_not_persisted" : "unmatched_or_rejected",
            });
          }

          if (detectAtsErrorBanners(doc).some((e) => e.isWorkdayVps)) {
            return false;
          }
        }
        return true;
      }

      isApplyingProgrammatic = true;
      try {
        const okAfterInitial = await fillFieldListAsync(standardFields);

        // Sequential repeatable section expansion & block-scoped filling (Work Experience, Education, Certifications, Languages)
        if (okAfterInitial && !detectAtsErrorBanners(doc).some((e) => e.isWorkdayVps)) {
          for (const config of SECTION_CONFIGS) {
            if (detectAtsErrorBanners(doc).some((e) => e.isWorkdayVps)) break;
            const desiredCount = getRepeatableSectionItemCount(config.type, profilePayload);
            if (desiredCount <= 0) continue;

            const sectionRoots = findSectionRoots(doc, config);
            for (const sectionRoot of sectionRoots) {
              if (detectAtsErrorBanners(doc).some((e) => e.isWorkdayVps)) break;
              let existingBlocks = findSectionEntryBlocks(sectionRoot, config);
              while (existingBlocks.length < desiredCount) {
                if (detectAtsErrorBanners(doc).some((e) => e.isWorkdayVps)) break;
                const addBtn = findSectionAddButton(sectionRoot);
                if (!addBtn) break;

                const beforeBlocks = new Set(existingBlocks);
                safeInteractControl(addBtn);

                const newBlock = await waitForNewSectionBlock(sectionRoot, config, beforeBlocks, {
                  timeoutMs: sectionExpandTimeoutMs,
                });
                if (!newBlock) break;

                existingBlocks = findSectionEntryBlocks(sectionRoot, config);
                const newBlockIndex = existingBlocks.indexOf(newBlock);
                const effectiveIndex = newBlockIndex >= 0 ? newBlockIndex : existingBlocks.length - 1;

                // Scan strictly inside the newly mounted block and assign section context
                const blockScan = scanFormFields(doc, (doc && doc.location && doc.location.href) || url || "", {
                  adapter: lastAdapter || explicitAdapter,
                  scopeRoot: newBlock,
                  sectionOverride: { sectionType: config.type, entryIndex: effectiveIndex },
                });
                const blockStandardFields = blockScan.fields.filter(
                  (f) => f.category === "standard"
                );
                for (const bf of blockStandardFields) {
                  trackUserEdits(bf);
                  lastFieldsById.set(bf.fieldId, bf);
                }

                const cont = await fillFieldListAsync(blockStandardFields);
                if (!cont) break;
              }
            }
          }
        }
      } finally {
        isApplyingProgrammatic = false;
      }

      if (batch.length > 0) {
        lastUndoBatch = batch;
      }

      const atsErrors = collectActiveAtsErrors(doc, baselineErrorMessages);
      const hasWorkdayVpsError = atsErrors.some((e) => e.isWorkdayVps);
      const ok = atsErrors.length === 0;

      return {
        ok,
        adapterName: scan.adapterName,
        filledCount,
        verifiedCount: filledCount,
        failedCount: failedFields.length,
        failedFields,
        skippedUserEditedCount,
        skippedAlreadyFilledCount,
        atsErrors,
        hasWorkdayVpsError,
        ...(ok ? {} : { error: formatAtsErrorSummary(atsErrors) }),
        canUndo: lastUndoBatch.length > 0,
        openEndedCount: scan.openEndedQuestions.length,
        eeoFieldCount: scan.eeoFieldCount,
        resumeStatus: scan.resumeStatus,
      };
    }

    /**
     * Zero-cache in-flight EEO Response fill (ADR-0007).
     * Requires explicit eeoOptIn === true. Never retains eeoData on session state.
     */
    function fillEeoFields(eeoData, { eeoOptIn = false, appendToUndoBatch = false } = {}) {
      if (eeoOptIn !== true) {
        return {
          ok: false,
          code: "EEO_OPT_OUT",
          error: "EEO Response autofill is OFF. Enable opt-in in Privacy settings first.",
          filledCount: 0,
        };
      }

      const scan = scanStep();
      const eeoFields = scan._fields.filter((f) => f.category === "eeo");
      const batch = [];
      let filledCount = 0;

      isApplyingProgrammatic = true;
      try {
        for (const field of eeoFields) {
          if (isFieldUserEdited(field)) continue;
          const targetVal = resolveEeoValue(field, eeoData);
          if (!targetVal) continue;
          const snapshot = captureFieldSnapshot(field);
          if (applyValueToField(field, targetVal, doc)) {
            batch.push(snapshot);
            filledCount += 1;
          }
        }
      } finally {
        isApplyingProgrammatic = false;
      }

      if (batch.length > 0) {
        lastUndoBatch = appendToUndoBatch ? [...lastUndoBatch, ...batch] : batch;
      }

      return {
        ok: true,
        filledCount,
        canUndo: lastUndoBatch.length > 0,
      };
    }

    async function fillEeoFieldsAsync(
      eeoData,
      { eeoOptIn = false, appendToUndoBatch = false } = {}
    ) {
      if (eeoOptIn !== true) {
        return {
          ok: false,
          code: "EEO_OPT_OUT",
          error: "EEO Response autofill is OFF. Enable opt-in in Privacy settings first.",
          filledCount: 0,
        };
      }

      const scan = scanStep();
      const eeoFields = scan._fields.filter((f) => f.category === "eeo");
      const batch = [];
      let filledCount = 0;

      isApplyingProgrammatic = true;
      try {
        for (const field of eeoFields) {
          if (isFieldUserEdited(field)) continue;
          const targetVal = resolveEeoValue(field, eeoData);
          if (!targetVal) continue;
          const snapshot = captureFieldSnapshot(field);
          if (await applyValueToFieldAsync(field, targetVal, doc)) {
            batch.push(snapshot);
            filledCount += 1;
          }
        }
      } finally {
        isApplyingProgrammatic = false;
      }

      if (batch.length > 0) {
        lastUndoBatch = appendToUndoBatch ? [...lastUndoBatch, ...batch] : batch;
      }

      return {
        ok: true,
        filledCount,
        canUndo: lastUndoBatch.length > 0,
      };
    }

    function attachResumePdf(pdfBytes, filename, options = {}) {
      if (!lastFileInput) {
        scanStep();
      }
      return attachResumePdfToInput(lastFileInput, pdfBytes, filename, {
        ...options,
        doc,
        adapter: lastAdapter,
      });
    }

    function undoLastFill() {
      if (lastUndoBatch.length === 0) {
        return { ok: true, restoredCount: 0, canUndo: false };
      }
      const batch = lastUndoBatch;
      lastUndoBatch = [];

      isApplyingProgrammatic = true;
      try {
        for (const snapshot of batch) {
          restoreFieldSnapshot(snapshot);
        }
      } finally {
        isApplyingProgrammatic = false;
      }

      return {
        ok: true,
        restoredCount: batch.length,
        canUndo: false,
      };
    }

    function markUserEditedForTest(el) {
      if (el) userEditedElements.add(el);
    }

    function getFieldElement(fieldId) {
      const field = lastFieldsById.get(fieldId);
      return field ? field.el || null : null;
    }

    return {
      scanStep,
      fillStandardFields,
      fillStandardFieldsAsync,
      fillEeoFields,
      fillEeoFieldsAsync,
      attachResumePdf,
      undoLastFill,
      getFieldElement,
      markUserEdited: markUserEditedForTest,
    };
  }

  // ─── Multi-Step / Multi-Page ATS Wizard Transition Watcher ────────────────

  function createStepTransitionWatcher({
    doc,
    win,
    session,
    onStepChanged,
    MutationObserverCtor = typeof MutationObserver !== "undefined" ? MutationObserver : null,
    debounceMs = 150,
  }) {
    let timer = null;
    let stopped = false;
    let lastEmittedSignature = session.scanStep().stepSignature;

    function checkNow() {
      if (stopped) return;
      const scan = session.scanStep();
      if (scan.stepSignature !== lastEmittedSignature) {
        lastEmittedSignature = scan.stepSignature;
        if (typeof onStepChanged === "function") {
          onStepChanged(scan);
        }
      }
    }

    function scheduleCheck() {
      if (stopped) return;
      if (debounceMs <= 0) {
        checkNow();
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        checkNow();
      }, debounceMs);
    }

    function isFlowFruOnlyMutation(records) {
      if (!Array.isArray(records) || records.length === 0) return false;
      return records.every((record) => {
        if (!record || typeof record !== "object") return true;
        if (isInsideFlowFruHost(record.target)) return true;
        if (
          record.type === "attributes" &&
          typeof record.attributeName === "string" &&
          record.attributeName.toLowerCase().startsWith("data-flowfru-")
        ) {
          return true;
        }
        if (record.type === "childList") {
          const added = Array.from(record.addedNodes || []);
          const removed = Array.from(record.removedNodes || []);
          const touched = [...added, ...removed];
          if (touched.length > 0 && touched.every((n) => isInsideFlowFruHost(n))) {
            return true;
          }
        }
        return false;
      });
    }

    // 1. Observe DOM mutations (newly revealed wizard steps; ignore FlowFRU-owned hosts)
    let observer = null;
    if (MutationObserverCtor && doc && doc.body) {
      observer = new MutationObserverCtor((records) => {
        if (isFlowFruOnlyMutation(records)) return;
        scheduleCheck();
      });
      try {
        observer.observe(doc.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["hidden", "style", "class", "aria-hidden"],
        });
      } catch {
        observer = null;
      }
    }

    // 2. Observe user clicks on Next / Continue buttons (read-only listener; NEVER clicks!)
    const onDocumentClick = (evt) => {
      const target = evt && evt.target;
      if (target && isNextStepButton(target)) {
        scheduleCheck();
      }
    };
    if (doc && doc.body && typeof doc.body.addEventListener === "function") {
      doc.body.addEventListener("click", onDocumentClick);
    }

    // 3. Observe SPA route / hash / pushState transitions
    const onRouteChange = () => scheduleCheck();
    if (win && typeof win.addEventListener === "function") {
      win.addEventListener("popstate", onRouteChange);
      win.addEventListener("hashchange", onRouteChange);
      win.addEventListener(SPA_ROUTE_CHANGE_EVENT, onRouteChange);
    }

    function stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (observer && typeof observer.disconnect === "function") {
        observer.disconnect();
      }
      if (doc && doc.body && typeof doc.body.removeEventListener === "function") {
        doc.body.removeEventListener("click", onDocumentClick);
      }
      if (win && typeof win.removeEventListener === "function") {
        win.removeEventListener("popstate", onRouteChange);
        win.removeEventListener("hashchange", onRouteChange);
        win.removeEventListener(SPA_ROUTE_CHANGE_EVENT, onRouteChange);
      }
    }

    return {
      triggerCheck: checkNow,
      scheduleCheck,
      stop,
    };
  }

  return {
    isSubmitControl,
    isNextStepButton,
    safeInteractControl,
    deepQuerySelectorAll,
    findFieldLabel,
    setNativeValue,
    dispatchInputEvents,
    detectExistingResumeUpload,
    attachResumePdfToInput,
    scanFormFields,
    createAutofillSession,
    createStepTransitionWatcher,
  };
});
