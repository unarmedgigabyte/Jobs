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
  const exportsObj = factory(engine);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.__flowfruAutofillRuntimeApi = exportsObj;
    // Auto-install singleton message listener once when injected into a real Chrome tab
    if (
      typeof document !== "undefined" &&
      typeof chrome !== "undefined" &&
      chrome.runtime &&
      chrome.runtime.onMessage &&
      !root.__flowfruAutofillRuntimeInstance
    ) {
      const instance = exportsObj.createAutofillRuntime({
        doc: document,
        win: typeof window !== "undefined" ? window : null,
        chromeApi: chrome,
      });
      root.__flowfruAutofillRuntimeInstance = instance;
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message.type !== "string" || !message.type.startsWith("FLOWFRU_AUTOFILL_")) {
          return false;
        }
        instance
          .handleMessage(message)
          .then((res) => sendResponse(res))
          .catch((err) => {
            sendResponse({
              ok: false,
              error: err instanceof Error ? err.message : "Autofill action failed.",
            });
          });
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

    function removeElementSafely(el) {
      if (!el) return;
      if (typeof el.remove === "function") {
        el.remove();
      } else if (el.parentElement && typeof el.parentElement.removeChild === "function") {
        el.parentElement.removeChild(el);
      }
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

    function buildShadowInlineControls(q, fieldEl, jobContext) {
      if (!doc || typeof doc.createElement !== "function" || !fieldEl) return null;
      const parent = fieldEl.parentElement || fieldEl.parentNode;
      if (!parent) return null;

      const host = doc.createElement("div");
      host.setAttribute("data-flowfru-open-ended-host", "true");
      host.setAttribute("data-flowfru-field-id", q.fieldId);
      if (typeof host.attachShadow !== "function") return null;

      if (typeof parent.insertBefore === "function") {
        parent.insertBefore(host, fieldEl.nextSibling || null);
      } else if (typeof parent.appendChild === "function") {
        parent.appendChild(host);
      } else {
        return null;
      }

      const shadow = host.attachShadow({ mode: "open" });

      const styleEl = doc.createElement("style");
      styleEl.textContent = [
        ":host { display: block; margin: 8px 0 12px; font-family: system-ui, -apple-system, sans-serif; font-size: 13px; color: #0f172a; }",
        ".ffru-box { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px; background: #f8fafc; box-shadow: 0 1px 2px rgba(15,23,42,0.06); }",
        ".ffru-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }",
        ".ffru-btn { border: 1px solid #cbd5e1; border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 600; cursor: pointer; background: #ffffff; color: #0f172a; }",
        ".ffru-btn-primary { background: #0369a1; border-color: #0369a1; color: #ffffff; }",
        ".ffru-btn:disabled { opacity: 0.6; cursor: not-allowed; }",
        ".ffru-preview { width: 100%; box-sizing: border-box; margin-top: 8px; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; font-family: inherit; font-size: 12px; min-height: 54px; resize: vertical; background: #ffffff; color: #0f172a; }",
        ".ffru-refine-input { flex: 1; min-width: 140px; padding: 5px 8px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 12px; background: #ffffff; color: #0f172a; }",
        ".ffru-status { margin-top: 6px; font-size: 11px; color: #475569; }",
      ].join("\n");
      shadow.appendChild(styleEl);

      const box = doc.createElement("div");
      box.className = "ffru-box";

      const actionRow = doc.createElement("div");
      actionRow.className = "ffru-row";

      const draftBtn = doc.createElement("button");
      draftBtn.type = "button";
      draftBtn.className = "ffru-btn";
      draftBtn.setAttribute("data-flowfru-action", "draft");
      draftBtn.textContent = "Draft with Career Memory";

      const insertBtn = doc.createElement("button");
      insertBtn.type = "button";
      insertBtn.className = "ffru-btn ffru-btn-primary";
      insertBtn.setAttribute("data-flowfru-action", "insert");
      insertBtn.textContent = "Insert Answer";

      actionRow.appendChild(draftBtn);
      actionRow.appendChild(insertBtn);
      box.appendChild(actionRow);

      const previewArea = doc.createElement("textarea");
      previewArea.className = "ffru-preview";
      previewArea.setAttribute("data-flowfru-role", "draft-preview");
      previewArea.placeholder = "Drafted answer preview will appear here before inserting.";
      previewArea.value = q.currentValue || "";
      box.appendChild(previewArea);

      const refineRow = doc.createElement("div");
      refineRow.className = "ffru-row";
      refineRow.style.marginTop = "6px";

      const refineInput = doc.createElement("input");
      refineInput.type = "text";
      refineInput.className = "ffru-refine-input";
      refineInput.setAttribute("data-flowfru-role", "refine-input");
      refineInput.placeholder = "Refine prompt (e.g. shorter, highlight metrics)";

      const refineBtn = doc.createElement("button");
      refineBtn.type = "button";
      refineBtn.className = "ffru-btn";
      refineBtn.setAttribute("data-flowfru-action", "refine");
      refineBtn.textContent = "Refine";

      refineRow.appendChild(refineInput);
      refineRow.appendChild(refineBtn);
      box.appendChild(refineRow);

      const statusEl = doc.createElement("div");
      statusEl.className = "ffru-status";
      statusEl.setAttribute("data-flowfru-role", "status");
      statusEl.textContent = "FlowFRU Career Memory ready (never auto-submits).";
      box.appendChild(statusEl);

      shadow.appendChild(box);

      async function handleDraft(instruction = "") {
        draftBtn.disabled = true;
        refineBtn.disabled = true;
        statusEl.textContent = instruction
          ? "Refining draft with Career Memory…"
          : "Drafting with verified Career Memory…";

        const res = await sendExtensionRuntimeMessage("DRAFT_OPEN_ENDED_ANSWER", {
          question: q.label,
          jobTitle: jobContext?.jobTitle || "",
          company: jobContext?.company || "",
          jobDescription: jobContext?.jobDescription || "",
          previousDraft: String(previewArea.value || "").trim(),
          refinementInstruction: instruction,
          maxLength: q.maxLength,
        });

        draftBtn.disabled = false;
        refineBtn.disabled = false;

        if (!res || !res.ok) {
          statusEl.textContent = (res && res.error) || "Could not draft answer.";
          return;
        }
        previewArea.value = res.draft || "";
        if (instruction) {
          refineInput.value = "";
        }
        statusEl.textContent = "Draft ready — click Insert Answer to apply.";
      }

      draftBtn.addEventListener("click", () => {
        void handleDraft("");
      });

      refineBtn.addEventListener("click", () => {
        const instruction = String(refineInput.value || "").trim();
        if (!instruction) {
          statusEl.textContent = "Enter a refinement instruction first.";
          return;
        }
        void handleDraft(instruction);
      });

      insertBtn.addEventListener("click", () => {
        const text = String(previewArea.value || "").trim();
        if (!text) {
          statusEl.textContent = "Draft or write an answer before inserting.";
          return;
        }
        const res = session.insertOpenEndedAnswer(q.fieldId, text, {
          appendToUndoBatch: true,
        });
        if (!res || !res.ok) {
          statusEl.textContent = (res && res.error) || "Could not insert answer.";
          return;
        }
        lastProgrammaticDraftByEl.set(fieldEl, text);
        statusEl.textContent = "Inserted for review — check before submitting.";
      });

      return {
        host,
        fieldEl,
        previewArea,
        statusEl,
      };
    }

    function syncOpenEndedOverlays(scan) {
      const questions = (scan && Array.isArray(scan.openEndedQuestions)) ? scan.openEndedQuestions : [];
      const activeIds = new Set(questions.map((q) => q.fieldId));

      for (const [fieldId, entry] of mountedOpenEndedHosts.entries()) {
        if (!activeIds.has(fieldId)) {
          removeElementSafely(entry.host);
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
          removeElementSafely(existing.host);
          mountedOpenEndedHosts.delete(q.fieldId);
        }

        const mounted = buildShadowInlineControls(q, fieldEl, scan.jobContext);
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
        removeElementSafely(entry.host);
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
