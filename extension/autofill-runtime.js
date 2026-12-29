/**
 * FlowFRU Browser Extension — On-Demand ATS Page Autofill Runtime
 *
 * Injected on demand into the active ATS tab via chrome.scripting.executeScript
 * (never loaded persistently via <all_urls> content_scripts).
 *
 * Manages:
 *  - Step scanning & multi-step DOM/SPA transition re-scanning
 *  - Standard Candidate Profile / Language Proficiency / Citizenship fill + Undo
 *  - CV-already-uploaded detection + DataTransfer ATS Vector PDF attachment
 *  - Zero-cache in-flight EEO Response fill (opt-in gated, discarded immediately)
 *
 * HARD INVARIANTS (ADR-0007 / ADR-0009):
 *  - NEVER clicks Submit / Apply buttons or calls .submit().
 *  - NEVER injects overlays or DOM nodes into employer ATS form trees.
 */
(function (root, factory) {
  const engine =
    (typeof require === "function" ? require("./lib/autofill-engine.js") : null) ||
    (root && root.__flowfruAutofillEngine);
  const exportsObj = factory(engine);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.__flowfruAutofillRuntimeApi = exportsObj;
    const extApi =
      (typeof globalThis !== "undefined" && (globalThis.browser || globalThis.chrome)) ||
      (typeof chrome !== "undefined" ? chrome : null);
    // Auto-install singleton message listener once when injected into a Chrome or Firefox tab
    if (
      typeof document !== "undefined" &&
      extApi &&
      extApi.runtime &&
      extApi.runtime.onMessage &&
      !root.__flowfruAutofillRuntimeInstance
    ) {
      const instance = exportsObj.createAutofillRuntime({
        doc: document,
        win: typeof window !== "undefined" ? window : null,
        chromeApi: extApi,
      });
      root.__flowfruAutofillRuntimeInstance = instance;
      const isBrowserNs =
        typeof globalThis !== "undefined" &&
        Boolean(globalThis.browser) &&
        extApi === globalThis.browser;

      extApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message.type !== "string" || !message.type.startsWith("FLOWFRU_AUTOFILL_")) {
          return isBrowserNs ? undefined : false;
        }
        const promise = instance
          .handleMessage(message)
          .catch((err) => ({
            ok: false,
            error: err instanceof Error ? err.message : "Autofill action failed.",
          }));
        if (isBrowserNs) {
          return promise;
        }
        promise.then((res) => sendResponse(res));
        return true;
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : self, function (engine) {
  "use strict";

  function base64ToUint8Array(base64) {
    if (!base64 || typeof base64 !== "string") return new Uint8Array(0);
    if (typeof Buffer !== "undefined") {
      return new Uint8Array(Buffer.from(base64, "base64"));
    }
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function sanitizeScanSummary(scan) {
    return {
      ok: true,
      adapterName: scan.adapterName,
      stepSignature: scan.stepSignature,
      stepChanged: scan.stepChanged,
      hasNextStepButton: scan.hasNextStepButton,
      standardFieldCount: scan.standardFieldCount,
      unfilledStandardFieldCount: scan.unfilledStandardFieldCount,
      eeoFieldCount: scan.eeoFieldCount,
      resumeStatus: scan.resumeStatus,
      jobContext: scan.jobContext,
    };
  }

  /**
   * @param {{
   *   doc: any,
   *   win?: any,
   *   chromeApi?: any,
   *   DataTransferCtor?: any,
   *   FileCtor?: any,
   *   MutationObserverCtor?: any,
   *   debounceMs?: number,
   * }} [options]
   */
  function createAutofillRuntime(options = {}) {
    const {
      doc,
      win = null,
      chromeApi = null,
      DataTransferCtor,
      FileCtor,
      MutationObserverCtor,
      debounceMs = 200,
    } = options;
    const session = engine.createAutofillSession({
      doc,
      url: (doc && doc.location && doc.location.href) || "",
    });

    const watcher = engine.createStepTransitionWatcher({
      doc,
      win,
      session,
      MutationObserverCtor,
      debounceMs,
      onStepChanged(scan) {
        if (chromeApi && chromeApi.runtime && typeof chromeApi.runtime.sendMessage === "function") {
          try {
            const maybePromise = chromeApi.runtime.sendMessage({
              type: "FLOWFRU_STEP_CHANGED",
              payload: sanitizeScanSummary(scan),
            });
            if (maybePromise && typeof maybePromise.catch === "function") {
              maybePromise.catch(() => {});
            }
          } catch {
            // Popup may be closed — ignore cleanly
          }
        }
      },
    });

    async function handleMessage(message) {
      const type = message && message.type;
      const payload = (message && message.payload) || {};

      switch (type) {
        case "FLOWFRU_AUTOFILL_SCAN": {
          const scan = session.scanStep();
          return sanitizeScanSummary(scan);
        }

        case "FLOWFRU_AUTOFILL_FILL_STANDARD": {
          const fillFn =
            typeof session.fillStandardFieldsAsync === "function"
              ? session.fillStandardFieldsAsync
              : session.fillStandardFields;
          const result = await fillFn(payload.profileData || {}, {
            onlyEmpty: payload.onlyEmpty !== false,
            respectUserEdits: true,
            company: typeof payload.company === "string" ? payload.company : "",
            comboboxTimeoutMs: payload.comboboxTimeoutMs,
            chipDelayMs: payload.chipDelayMs,
            sectionExpandTimeoutMs: payload.sectionExpandTimeoutMs,
          });
          const latestScan = session.scanStep();
          return {
            ...result,
            scan: sanitizeScanSummary(latestScan),
          };
        }

        case "FLOWFRU_AUTOFILL_FILL_EEO": {
          // Use EEO payload in-flight only and drop local reference immediately
          let eeoInFlight = payload.eeo || null;
          const fillEeoFn =
            typeof session.fillEeoFieldsAsync === "function"
              ? session.fillEeoFieldsAsync
              : session.fillEeoFields;
          const result = await fillEeoFn(eeoInFlight, {
            eeoOptIn: payload.eeoOptIn === true,
            onlyEmpty: payload.onlyEmpty === true,
            appendToUndoBatch: payload.appendToUndoBatch === true,
          });
          eeoInFlight = null;
          return result;
        }

        case "FLOWFRU_AUTOFILL_ATTACH_RESUME": {
          const bytes = base64ToUint8Array(payload.base64Bytes || "");
          return session.attachResumePdf(bytes, payload.filename || "Resume.pdf", {
            forceReplace: payload.forceReplace === true,
            DataTransferCtor,
            FileCtor,
          });
        }

        case "FLOWFRU_AUTOFILL_UNDO": {
          return session.undoLastFill();
        }

        default:
          return {
            ok: false,
            error: `Unsupported autofill runtime message: ${String(type)}`,
          };
      }
    }

    function destroy() {
      watcher.stop();
    }

    return {
      handleMessage,
      destroy,
    };
  }

  return {
    createAutofillRuntime,
    base64ToUint8Array,
  };
});
