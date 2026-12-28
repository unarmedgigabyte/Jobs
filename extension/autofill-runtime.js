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
 *  - Explicit-click-only open-ended answer insertion
 *
 * HARD INVARIANT (ADR-0007): NEVER clicks Submit / Apply buttons or calls .submit().
 */
(function (root, factory) {
  const engine =
    (typeof require === "function" ? require("./lib/autofill-engine.js") : null) ||
    (root && root.__flowfruAutofillEngine);
  const overlay =
    (typeof require === "function" ? require("./lib/open-ended-overlay.js") : null) ||
    (root && root.__flowfruOpenEndedOverlay);
  const exportsObj = factory(engine, overlay);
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
})(typeof globalThis !== "undefined" ? globalThis : self, function (engine, overlay) {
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
      openEndedQuestions: scan.openEndedQuestions,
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

    const mountedOpenEndedHosts = new Map();
    const observedOpenEndedElements = new WeakSet();
    const lastProgrammaticDraftByEl = new WeakMap();
    const uploadedLearnKeys = new Set();
    const MIN_LEARN_ANSWER_LENGTH = 20;

    function attachOpenEndedLearnListener(q, fieldEl, statusEl) {
      if (!fieldEl || typeof fieldEl.addEventListener !== "function") return;
      if (observedOpenEndedElements.has(fieldEl)) return;
      observedOpenEndedElements.add(fieldEl);

      async function handleCommit() {
        const raw = fieldEl.isContentEditable ? fieldEl.textContent : fieldEl.value;
        const answer = String(raw || "").trim();
        if (answer.length < MIN_LEARN_ANSWER_LENGTH) return;
        if (lastProgrammaticDraftByEl.get(fieldEl) === answer) return;

        const questionPrompt = String(q.label || "Open-ended application question").trim();
        if (!questionPrompt) return;

        const dedupeKey = `${questionPrompt}\0${answer}`;
        if (uploadedLearnKeys.has(dedupeKey)) return;
        uploadedLearnKeys.add(dedupeKey);

        const res = await sendExtensionRuntimeMessage("LEARN_OPEN_ENDED_ANSWER", {
          questionPrompt,
          answer,
        });
        if (res && res.ok) {
          if (statusEl) {
            statusEl.textContent = "Saved to Career Memory for future Burble interviews.";
          }
        } else {
          uploadedLearnKeys.delete(dedupeKey);
        }
      }

      fieldEl.addEventListener("blur", () => {
        void handleCommit();
      });
      fieldEl.addEventListener("change", () => {
        void handleCommit();
      });
    }

    function sendExtensionRuntimeMessage(type, payload) {
      if (!chromeApi || !chromeApi.runtime || typeof chromeApi.runtime.sendMessage !== "function") {
        return Promise.resolve({
          ok: false,
          error: "FlowFRU extension background is unavailable.",
        });
      }
      try {
        const res = chromeApi.runtime.sendMessage({ type, payload });
        if (res && typeof res.then === "function") {
          return res.catch((err) => ({
            ok: false,
            error: err instanceof Error ? err.message : "Extension request failed.",
          }));
        }
        return Promise.resolve(res || { ok: false, error: "Empty response." });
      } catch (err) {
        return Promise.resolve({
          ok: false,
          error: err instanceof Error ? err.message : "Extension request failed.",
        });
      }
    }

    function syncOpenEndedOverlays(scan) {
      const questions = (scan && Array.isArray(scan.openEndedQuestions)) ? scan.openEndedQuestions : [];
      const activeIds = new Set(questions.map((q) => q.fieldId));

      for (const [fieldId, entry] of mountedOpenEndedHosts.entries()) {
        if (!activeIds.has(fieldId)) {
          overlay.removeElementSafely(entry.host);
          mountedOpenEndedHosts.delete(fieldId);
        }
      }

      for (const q of questions) {
        const fieldEl =
          typeof session.getFieldElement === "function"
            ? session.getFieldElement(q.fieldId)
            : null;
        if (!fieldEl) continue;

        const existing = mountedOpenEndedHosts.get(q.fieldId);
        if (existing && existing.fieldEl === fieldEl) {
          continue;
        }
        if (existing) {
          overlay.removeElementSafely(existing.host);
          mountedOpenEndedHosts.delete(q.fieldId);
        }

        const mounted =
          overlay && typeof overlay.mountOpenEndedOverlay === "function"
            ? overlay.mountOpenEndedOverlay({
                doc,
                question: q,
                fieldEl,
                jobContext: scan.jobContext,
                onDraftRequest: (payload) =>
                  sendExtensionRuntimeMessage("DRAFT_OPEN_ENDED_ANSWER", payload),
                onInsertAnswer: (fieldId, text) => {
                  const res = session.insertOpenEndedAnswer(fieldId, text, {
                    appendToUndoBatch: true,
                  });
                  if (res && res.ok) {
                    lastProgrammaticDraftByEl.set(fieldEl, text);
                  }
                  return res;
                },
              })
            : null;
        if (mounted) {
          mountedOpenEndedHosts.set(q.fieldId, mounted);
        }
        attachOpenEndedLearnListener(q, fieldEl, mounted ? mounted.statusEl : null);
      }
    }

    const watcher = engine.createStepTransitionWatcher({
      doc,
      win,
      session,
      MutationObserverCtor,
      debounceMs,
      onStepChanged(scan) {
        syncOpenEndedOverlays(scan);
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
          syncOpenEndedOverlays(scan);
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

        case "FLOWFRU_AUTOFILL_INSERT_ANSWER": {
          return session.insertOpenEndedAnswer(payload.fieldId, payload.answer, {
            appendToUndoBatch: payload.appendToUndoBatch === true,
          });
        }

        case "FLOWFRU_AUTOFILL_FILL_OPEN_ENDED": {
          const result = session.fillOpenEndedAnswers(payload.answers || [], {
            appendToUndoBatch: payload.appendToUndoBatch !== false,
            onlyEmpty: payload.onlyEmpty !== false,
            respectUserEdits: true,
          });
          if (result && Array.isArray(result.filledFieldIds)) {
            const answerById = new Map(
              (Array.isArray(payload.answers) ? payload.answers : []).map((a) => [a.fieldId, a.answer])
            );
            for (const fid of result.filledFieldIds) {
              const entry = mountedOpenEndedHosts.get(fid);
              const filledText = answerById.get(fid) || "";
              const targetEl =
                typeof session.getFieldElement === "function"
                  ? session.getFieldElement(fid)
                  : null;
              if (targetEl && filledText) {
                lastProgrammaticDraftByEl.set(targetEl, String(filledText).trim());
              }
              if (entry) {
                entry.previewArea.value = filledText;
                entry.statusEl.textContent = "Auto-drafted for review — check before submitting.";
              }
            }
          }
          const latestScan = session.scanStep();
          return {
            ...result,
            scan: sanitizeScanSummary(latestScan),
          };
        }

        case "FLOWFRU_AUTOFILL_UNDO": {
          const undoResult = session.undoLastFill();
          for (const entry of mountedOpenEndedHosts.values()) {
            if (entry.statusEl) {
              entry.statusEl.textContent = "FlowFRU Career Memory ready (never auto-submits).";
            }
          }
          return undoResult;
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
      for (const entry of mountedOpenEndedHosts.values()) {
        if (overlay && typeof overlay.removeElementSafely === "function") {
          overlay.removeElementSafely(entry.host);
        }
      }
      mountedOpenEndedHosts.clear();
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
