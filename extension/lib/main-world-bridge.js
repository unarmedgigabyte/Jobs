/**
 * FlowFRU Browser Extension — Clean-Room MAIN-World ATS Framework Bridge
 *
 * Runs inside the active ATS tab's MAIN execution world (injected on demand via
 * scripting.executeScript({ world: "MAIN" })) to interoperate cleanly with
 * page-world framework internals without copying any third-party code:
 *  - React controlled inputs (_valueTracker reset + prototype native setter)
 *  - Vue v-model controlled inputs (composed input/change/blur dispatch)
 *  - Workday, Ashby, Oracle Cloud HCM (JET), and SAP SuccessFactors (UI5)
 *    custom button / listbox / menu dropdowns
 *  - Page-world File + DataTransfer construction for strict instanceof File checks
 *  - Non-intrusive SPA history.pushState / replaceState transition notifications
 *
 * HARD SAFETY INVARIANTS (ADR-0007):
 *  - NEVER clicks Submit / Apply buttons or invokes form submission.
 *  - NEVER accesses page Web Storage or logs PII/tokens to the console.
 */
(function (root, factory) {
  const exportsObj = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.__flowfruMainWorldBridge = exportsObj;
    if (
      typeof document !== "undefined" &&
      typeof window !== "undefined" &&
      !root.__flowfruMainWorldBridgeInstance
    ) {
      root.__flowfruMainWorldBridgeInstance = exportsObj.installMainWorldBridge({
        doc: document,
        win: window,
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : self, function () {
  "use strict";

  const BRIDGE_REQUEST_EVENT = "flowfru:main-bridge:req";
  const BRIDGE_RESPONSE_EVENT = "flowfru:main-bridge:res";
  const BRIDGE_TARGET_ATTR = "data-flowfru-bridge-target";
  const SPA_ROUTE_EVENT = "flowfru:spa-route-change";

  const SUBMIT_TEXT_PATTERN =
    /\b(submit|apply\s*now|send\s*application|submit\s*application|complete\s*application|finish\s*and\s*submit|enviar\s*postulaci[oó]n|postularme|enviar\s*solicitud)\b/i;

  const DROPDOWN_OPTION_SELECTORS = [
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

  function cleanText(value) {
    return String(value ?? "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function readText(el) {
    if (!el) return "";
    if (typeof el.fullText === "string" && el.fullText.trim()) return el.fullText.trim();
    return String(el.innerText || el.textContent || "").trim();
  }

  function isVisible(el) {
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

  function isSubmitControl(el) {
    if (!el || typeof el !== "object") return false;
    const tag = String(el.tagName || "").toUpperCase();
    const type = String(
      el.type || (el.getAttribute && el.getAttribute("type")) || ""
    ).toLowerCase();
    if (tag === "FORM" || type === "submit") return true;
    if (
      tag === "BUTTON" ||
      tag === "INPUT" ||
      tag === "A" ||
      (el.getAttribute && el.getAttribute("role") === "button")
    ) {
      const label = [
        el.textContent,
        el.value,
        el.getAttribute && el.getAttribute("aria-label"),
        el.getAttribute && el.getAttribute("data-automation-id"),
        el.id,
        el.name,
      ]
        .filter(Boolean)
        .join(" ");
      if (SUBMIT_TEXT_PATTERN.test(label)) return true;
    }
    return false;
  }

  function buildEvent(name, options = {}) {
    const bubbles = options.bubbles !== false;
    const cancelable = options.cancelable !== false;
    const composed = options.composed !== false;
    if (typeof Event === "function") {
      if (name === "input" && typeof InputEvent === "function") {
        return new InputEvent("input", {
          bubbles,
          cancelable,
          composed,
          inputType: "insertText",
          data: typeof options.data === "string" ? options.data : undefined,
        });
      }
      if ((name === "keydown" || name === "keyup") && typeof KeyboardEvent === "function") {
        return new KeyboardEvent(name, {
          bubbles,
          cancelable,
          composed,
          key: options.key || "Unidentified",
        });
      }
      if ((name === "pointerdown" || name === "pointerup") && typeof PointerEvent === "function") {
        return new PointerEvent(name, { bubbles, cancelable, composed });
      }
      if ((name === "mousedown" || name === "mouseup" || name === "click") && typeof MouseEvent === "function") {
        return new MouseEvent(name, { bubbles, cancelable, composed });
      }
      if ((name === "focus" || name === "blur") && typeof FocusEvent === "function") {
        return new FocusEvent(name, { bubbles: name === "focus" ? false : true, composed });
      }
      return new Event(name, { bubbles, cancelable, composed });
    }
    return {
      type: name,
      bubbles,
      cancelable,
      composed,
      ...(options.key ? { key: options.key } : {}),
    };
  }

  function emitEvents(el, names, options = {}) {
    if (!el || typeof el.dispatchEvent !== "function") return;
    for (const name of names) {
      try {
        el.dispatchEvent(buildEvent(name, options));
      } catch {
        try {
          el.dispatchEvent({
            type: name,
            bubbles: true,
            cancelable: true,
            ...(options.key ? { key: options.key } : {}),
          });
        } catch {
          // Ignore synthetic event rejection
        }
      }
    }
  }

  function decodeBase64(base64) {
    if (!base64 || typeof base64 !== "string") return new Uint8Array(0);
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(base64, "base64"));
    }
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }

  const FLOWFRU_FIELD_STATE_ATTRS = new Set([
    "data-flowfru-filled",
    "data-flowfru-review",
    "data-flowfru-bridge-target",
  ]);

  function isFlowFruHostElement(el) {
    if (!el || typeof el !== "object") return false;
    const id = String(el.id || (el.getAttribute && el.getAttribute("id")) || "").toLowerCase();
    if (id.startsWith("flowfru-")) return true;
    let attrNames = [];
    if (typeof el.getAttributeNames === "function") {
      try {
        attrNames = el.getAttributeNames();
      } catch {
        attrNames = [];
      }
    } else if (el.attributes instanceof Map) {
      attrNames = Array.from(el.attributes.keys());
    } else if (el.attributes) {
      try {
        attrNames = Array.from(el.attributes).map((a) => (a && a.name) || "").filter(Boolean);
      } catch {
        attrNames = [];
      }
    }
    return attrNames.some((name) => {
      const lower = String(name).toLowerCase();
      return lower.startsWith("data-flowfru-") && !FLOWFRU_FIELD_STATE_ATTRS.has(lower);
    });
  }

  function isInsideFlowFruHost(node) {
    let cur = node;
    while (cur) {
      if (isFlowFruHostElement(cur)) return true;
      cur = cur.parentElement || cur.host || null;
    }
    return false;
  }

  function deepFindOptions(root, selector) {
    const found = [];
    const seen = new Set();

    function walk(nodeRoot) {
      if (!nodeRoot || typeof nodeRoot.querySelectorAll !== "function") return;
      if (isInsideFlowFruHost(nodeRoot)) return;
      try {
        for (const match of nodeRoot.querySelectorAll(selector)) {
          if (isInsideFlowFruHost(match)) continue;
          if (!seen.has(match)) {
            seen.add(match);
            found.push(match);
          }
        }
      } catch {
        // Ignore selector error
      }
      let descendants = [];
      try {
        descendants = Array.from(nodeRoot.querySelectorAll("*"));
      } catch {
        descendants = [];
      }
      for (const child of descendants) {
        if (!child || isInsideFlowFruHost(child)) continue;
        if (child.shadowRoot) {
          walk(child.shadowRoot);
        }
      }
    }

    walk(root);
    return found;
  }

  function findReactFiberKey(el) {
    if (!el || typeof el !== "object") return null;
    try {
      const keys = Object.keys(el);
      return (
        keys.find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) ||
        null
      );
    } catch {
      return null;
    }
  }

  function findReactSelectInstance(el) {
    const fiberKey = findReactFiberKey(el);
    if (!fiberKey) return null;
    let fiber = el[fiberKey];
    for (let depth = 0; depth < 30 && fiber; depth++) {
      const stateNode = fiber.stateNode;
      if (stateNode && typeof stateNode === "object") {
        const candidate = stateNode.select || stateNode;
        if (
          candidate &&
          typeof candidate.setValue === "function" &&
          candidate.props &&
          Array.isArray(candidate.props.options)
        ) {
          return candidate;
        }
      }
      const props = fiber.memoizedProps || fiber.pendingProps;
      if (props && typeof props.setValue === "function" && Array.isArray(props.options)) {
        return { setValue: props.setValue, props };
      }
      fiber = fiber.return;
    }
    return null;
  }

  function flattenReactSelectOptions(options) {
    const out = [];
    if (!Array.isArray(options)) return out;
    for (const item of options) {
      if (!item || typeof item !== "object") continue;
      if (Array.isArray(item.options)) {
        out.push(...flattenReactSelectOptions(item.options));
      } else {
        out.push(item);
      }
    }
    return out;
  }

  function tryReactSelectFiberSelect(el, targetValue) {
    const selectInstance = findReactSelectInstance(el);
    if (!selectInstance) return null;
    const flatOptions = flattenReactSelectOptions(selectInstance.props.options);
    if (flatOptions.length === 0) return null;

    const targetClean = cleanText(targetValue);
    if (!targetClean) return null;

    const readOptLabel = (opt) =>
      cleanText(opt.label ?? opt.descriptor ?? opt.name ?? opt.text ?? opt.value ?? "");
    const readOptValue = (opt) => cleanText(opt.value ?? "");

    let matched = flatOptions.find(
      (opt) => readOptLabel(opt) === targetClean || readOptValue(opt) === targetClean
    );
    if (!matched && targetClean.length >= 3) {
      matched = flatOptions.find((opt) => {
        const lbl = readOptLabel(opt);
        return lbl.length >= 3 && (lbl.includes(targetClean) || targetClean.includes(lbl));
      });
    }
    if (!matched) return null;

    try {
      selectInstance.setValue(matched, "select-option");
      return {
        ok: true,
        matched: true,
        via: "react-select-fiber",
        selectedText: String(matched.label ?? matched.name ?? matched.value ?? targetValue),
      };
    } catch {
      return null;
    }
  }

  function invokeReactOptionFiber(optionEl, anchorEl) {
    const fiberKey = findReactFiberKey(optionEl);
    if (!fiberKey) return false;
    let fiber = optionEl[fiberKey];
    for (let depth = 0; depth < 15 && fiber; depth++) {
      const props = fiber.memoizedProps || fiber.pendingProps;
      if (props && props.data && props.data.value !== undefined) {
        const selectInstance = anchorEl ? findReactSelectInstance(anchorEl) : null;
        if (selectInstance) {
          try {
            selectInstance.setValue(props.data, "select-option");
            return true;
          } catch {
            // Fall through to genuine DOM click sequence
          }
        }
      }
      fiber = fiber.return;
    }
    return false;
  }

  /**
   * Sets a controlled input/textarea/select/contenteditable value using the
   * page-world native property descriptor, resets React's `_valueTracker` when
   * present, and dispatches composed React/Vue-compatible events.
   */
  function setFrameworkControlledValue(el, value, options = {}) {
    if (!el || isSubmitControl(el)) {
      return { ok: false, error: "Target element is missing or a submit control." };
    }

    const strVal = String(value ?? "");
    const tag = String(el.tagName || "").toUpperCase();
    const previousValue = el.isContentEditable ? String(el.textContent || "") : String(el.value || "");

    if (typeof el.focus === "function") {
      el.focus();
    }

    if (el.isContentEditable && tag !== "INPUT" && tag !== "TEXTAREA") {
      el.textContent = strVal;
      emitEvents(el, ["beforeinput", "input", "change", "blur"], { data: strVal });
      return { ok: true, framework: "contenteditable" };
    }

    const proto = Object.getPrototypeOf(el);
    const protoDesc = proto ? Object.getOwnPropertyDescriptor(proto, "value") : null;
    const inputDesc =
      typeof HTMLInputElement !== "undefined"
        ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")
        : null;
    const textareaDesc =
      typeof HTMLTextAreaElement !== "undefined"
        ? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")
        : null;
    const selectDesc =
      typeof HTMLSelectElement !== "undefined"
        ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")
        : null;

    const nativeSetter =
      (protoDesc && protoDesc.set) ||
      (tag === "TEXTAREA" && textareaDesc && textareaDesc.set) ||
      (tag === "SELECT" && selectDesc && selectDesc.set) ||
      (tag === "INPUT" && inputDesc && inputDesc.set) ||
      null;

    if (nativeSetter) {
      nativeSetter.call(el, strVal);
    } else {
      el.value = strVal;
    }

    // Reset React's internal value tracker so synthetic onChange detects a transition
    if (el._valueTracker && typeof el._valueTracker.setValue === "function") {
      try {
        el._valueTracker.setValue(previousValue);
      } catch {
        // Ignore readonly tracker
      }
    }

    const isVue = Boolean(el.__vueParentComponent || el.__vue__ || el._vModifiers);
    const eventList =
      Array.isArray(options.events) && options.events.length > 0
        ? options.events
        : tag === "SELECT"
          ? ["input", "change", "blur"]
          : ["keydown", "input", "keyup", "change", "blur"];

    emitEvents(el, eventList, {
      key: strVal.slice(-1) || "Unidentified",
      data: strVal,
      composed: true,
    });

    return {
      ok: true,
      framework: el._valueTracker ? "react" : isVue ? "vue" : "native",
    };
  }

  /**
   * Opens a custom React-Select / Workday / Ashby / Oracle JET / SAP SuccessFactors
   * dropdown control and selects the matching option without touching Submit controls.
   */
  function selectCustomDropdownOption(el, targetValue, options = {}) {
    if (!el || isSubmitControl(el)) {
      return { ok: false, error: "Target dropdown is missing or a submit control." };
    }
    const doc = options.doc || (typeof document !== "undefined" ? document : null);
    const targetClean = cleanText(targetValue);
    if (!targetClean) {
      return { ok: false, error: "Target option value is required." };
    }

    // Fast path: React-Select Fiber setValue (Greenhouse React / Ashby / Lever custom selects)
    const fiberResult = tryReactSelectFiberSelect(el, targetValue);
    if (fiberResult && fiberResult.ok) {
      emitEvents(el, ["change", "blur"], { composed: true });
      return fiberResult;
    }

    if (typeof el.focus === "function") {
      el.focus();
    }
    emitEvents(el, ["mousedown"]);
    if (typeof el.click === "function") {
      el.click();
    }

    const tag = String(el.tagName || "").toUpperCase();
    if (tag === "INPUT") {
      setFrameworkControlledValue(el, targetValue, {
        events: ["keydown", "input", "keyup"],
      });
    }

    const candidates = [];
    const seen = new Set();
    const collect = (node) => {
      if (!node || seen.has(node)) return;
      if (
        node.disabled ||
        node.getAttribute?.("aria-disabled") === "true" ||
        (node.classList && node.classList.contains("select__option--is-disabled"))
      ) {
        return;
      }
      if (isSubmitControl(node) || !isVisible(node)) return;
      seen.add(node);
      candidates.push(node);
    };

    const controls = String((el.getAttribute && el.getAttribute("aria-controls")) || "").trim();
    if (controls && doc && typeof doc.getElementById === "function") {
      for (const id of controls.split(/\s+/)) {
        const controlled = doc.getElementById(id);
        if (controlled) {
          for (const opt of deepFindOptions(controlled, DROPDOWN_OPTION_SELECTORS)) {
            collect(opt);
          }
        }
      }
    }

    if (candidates.length === 0 && doc) {
      for (const opt of deepFindOptions(doc, DROPDOWN_OPTION_SELECTORS)) {
        collect(opt);
      }
    }

    let matched = null;
    // Phase 1: exact normalized text/value match
    for (const opt of candidates) {
      const optLabel = cleanText(
        readText(opt) ||
          opt.getAttribute?.("aria-label") ||
          opt.getAttribute?.("data-value") ||
          opt.value ||
          ""
      );
      if (optLabel === targetClean) {
        matched = opt;
        break;
      }
    }
    // Phase 1.5: short boolean/screening leading polarity match ("No" -> "No, I have not...", "Yes" -> "Yes, I have...")
    if (!matched && (targetClean === "no" || targetClean === "yes")) {
      const polarityRe =
        targetClean === "no"
          ? /^(?:no|false|negative)(?:$|[^a-z0-9])/
          : /^(?:yes|si|true|affirmative)(?:$|[^a-z0-9])/;
      for (const opt of candidates) {
        const optLabel = cleanText(readText(opt) || opt.getAttribute?.("aria-label") || "");
        if (polarityRe.test(optLabel)) {
          matched = opt;
          break;
        }
      }
    }
    // Phase 2: containment match (>= 3 chars)
    if (!matched && targetClean.length >= 3) {
      for (const opt of candidates) {
        const optLabel = cleanText(readText(opt) || opt.getAttribute?.("aria-label") || "");
        if (optLabel.length >= 3 && (optLabel.includes(targetClean) || targetClean.includes(optLabel))) {
          matched = opt;
          break;
        }
      }
    }

    if (!matched) {
      return {
        ok: false,
        matched: false,
        optionCount: candidates.length,
      };
    }

    const chosenText = readText(matched) || String(targetValue);
    const fiberHandled = invokeReactOptionFiber(matched, el);
    if (!fiberHandled) {
      emitEvents(matched, ["pointerdown", "mousedown", "pointerup", "mouseup"]);
      if (typeof matched.click === "function") {
        matched.click();
      }
    }
    if (tag === "INPUT" && cleanText(el.value || "") !== cleanText(chosenText)) {
      setFrameworkControlledValue(el, chosenText, { events: ["input"] });
    }
    emitEvents(el, ["change", "blur"], { composed: true });

    return {
      ok: true,
      matched: true,
      via: fiberHandled ? "react-option-fiber" : "dom-click",
      selectedText: chosenText,
    };
  }

  /**
   * Attaches a PDF file inside the page's MAIN world so page-level ATS scripts
   * receive a genuine page-world File / DataTransfer instance.
   */
  function attachResumeFileInMainWorld(fileInput, base64Bytes, filename, options = {}) {
    if (!fileInput || isSubmitControl(fileInput)) {
      return { ok: false, status: "no_file_input", error: "Resume file input not found." };
    }
    const win = options.win || (typeof window !== "undefined" ? window : null);
    const FileCtor =
      options.FileCtor || (win && win.File) || (typeof File !== "undefined" ? File : null);
    const DataTransferCtor =
      options.DataTransferCtor ||
      (win && win.DataTransfer) ||
      (typeof DataTransfer !== "undefined" ? DataTransfer : null);

    const safeName = filename || "Resume.pdf";
    if (!FileCtor || !DataTransferCtor) {
      return {
        ok: false,
        status: "fallback_download_required",
        filename: safeName,
        error: "Page-world File or DataTransfer constructor is unavailable.",
      };
    }

    try {
      const bytes =
        base64Bytes instanceof Uint8Array ? base64Bytes : decodeBase64(base64Bytes);
      const file = new FileCtor([bytes], safeName, {
        type: options.mimeType || "application/pdf",
      });
      const dt = new DataTransferCtor();
      dt.items.add(file);
      fileInput.files = dt.files;

      if (fileInput._valueTracker && typeof fileInput._valueTracker.setValue === "function") {
        try {
          fileInput._valueTracker.setValue("");
        } catch {
          // Ignore readonly tracker
        }
      }

      emitEvents(fileInput, ["input", "change"], { composed: true });

      if (!fileInput.files || fileInput.files.length === 0) {
        return {
          ok: false,
          status: "fallback_download_required",
          filename: safeName,
          error: "ATS blocked programmatic page-world file attachment.",
        };
      }

      return {
        ok: true,
        status: "attached",
        filename: safeName,
      };
    } catch {
      return {
        ok: false,
        status: "fallback_download_required",
        filename: safeName,
        error: "ATS rejected page-world DataTransfer file injection.",
      };
    }
  }

  function findMarkedElement(doc, targetToken) {
    if (!doc || !targetToken) return null;
    const selector = `[${BRIDGE_TARGET_ATTR}="${targetToken}"]`;
    const direct =
      typeof doc.querySelector === "function" ? doc.querySelector(selector) : null;
    if (direct) return direct;
    const matches = deepFindOptions(doc, selector);
    return matches[0] || null;
  }

  function installMainWorldBridge({
    doc = typeof document !== "undefined" ? document : null,
    win = typeof window !== "undefined" ? window : null,
    FileCtor,
    DataTransferCtor,
  } = {}) {
    const eventTarget = (doc && doc.documentElement) || doc;

    function dispatchResponse(requestId, result) {
      if (!eventTarget || typeof eventTarget.dispatchEvent !== "function") return;
      const detail = { requestId, ...result };
      let evt;
      if (typeof CustomEvent === "function") {
        evt = new CustomEvent(BRIDGE_RESPONSE_EVENT, { detail, bubbles: false });
      } else {
        evt = { type: BRIDGE_RESPONSE_EVENT, detail, bubbles: false, cancelable: false };
      }
      eventTarget.dispatchEvent(evt);
    }

    function onBridgeRequest(evt) {
      const detail = evt && evt.detail;
      if (!detail || typeof detail !== "object" || !detail.requestId) return;
      const { requestId, action, targetToken } = detail;

      const targetEl = findMarkedElement(doc, targetToken);
      if (targetEl && typeof targetEl.removeAttribute === "function") {
        targetEl.removeAttribute(BRIDGE_TARGET_ATTR);
      }

      if (!targetEl) {
        dispatchResponse(requestId, { ok: false, error: "Bridge target not found." });
        return;
      }

      if (action === "SET_VALUE") {
        dispatchResponse(
          requestId,
          setFrameworkControlledValue(targetEl, detail.value, { events: detail.events })
        );
        return;
      }

      if (action === "SELECT_DROPDOWN") {
        dispatchResponse(
          requestId,
          selectCustomDropdownOption(targetEl, detail.value, { doc })
        );
        return;
      }

      if (action === "ATTACH_FILE") {
        dispatchResponse(
          requestId,
          attachResumeFileInMainWorld(targetEl, detail.base64Bytes, detail.filename, {
            win,
            FileCtor,
            DataTransferCtor,
          })
        );
        return;
      }

      dispatchResponse(requestId, { ok: false, error: "Unknown MAIN-world bridge action." });
    }

    if (eventTarget && typeof eventTarget.addEventListener === "function") {
      eventTarget.addEventListener(BRIDGE_REQUEST_EVENT, onBridgeRequest);
    }

    // Wrap history.pushState / replaceState to announce SPA route transitions
    const originalPushState =
      win && win.history && typeof win.history.pushState === "function"
        ? win.history.pushState
        : null;
    const originalReplaceState =
      win && win.history && typeof win.history.replaceState === "function"
        ? win.history.replaceState
        : null;

    function notifyRouteChange() {
      if (!win || typeof win.dispatchEvent !== "function") return;
      const evt =
        typeof CustomEvent === "function"
          ? new CustomEvent(SPA_ROUTE_EVENT, {
              detail: { href: doc && doc.location ? doc.location.href : "" },
            })
          : { type: SPA_ROUTE_EVENT, bubbles: false, cancelable: false };
      try {
        win.dispatchEvent(evt);
      } catch {
        // Ignore synthetic window dispatch error
      }
    }

    if (originalPushState) {
      win.history.pushState = function (...args) {
        const ret = originalPushState.apply(this, args);
        notifyRouteChange();
        return ret;
      };
    }
    if (originalReplaceState) {
      win.history.replaceState = function (...args) {
        const ret = originalReplaceState.apply(this, args);
        notifyRouteChange();
        return ret;
      };
    }

    function destroy() {
      if (eventTarget && typeof eventTarget.removeEventListener === "function") {
        eventTarget.removeEventListener(BRIDGE_REQUEST_EVENT, onBridgeRequest);
      }
      if (win && win.history && originalPushState) {
        win.history.pushState = originalPushState;
      }
      if (win && win.history && originalReplaceState) {
        win.history.replaceState = originalReplaceState;
      }
    }

    return {
      destroy,
      setFrameworkControlledValue,
      selectCustomDropdownOption,
      attachResumeFileInMainWorld,
    };
  }

  return {
    BRIDGE_REQUEST_EVENT,
    BRIDGE_RESPONSE_EVENT,
    BRIDGE_TARGET_ATTR,
    SPA_ROUTE_EVENT,
    setFrameworkControlledValue,
    selectCustomDropdownOption,
    attachResumeFileInMainWorld,
    installMainWorldBridge,
  };
});
