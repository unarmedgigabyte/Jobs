/**
 * FlowFRU Browser Extension — Shadow-DOM Open-Ended Question Overlay
 *
 * Renders style-isolated inline Draft / Refine / Insert controls next to
 * open-ended ATS fields without leaking page CSS or calling Chrome APIs directly.
 *
 * HARD INVARIANT (ADR-0007): NEVER clicks Submit / Apply buttons or calls .submit().
 */
(function (root, factory) {
  const exportsObj = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.__flowfruOpenEndedOverlay = exportsObj;
  }
})(typeof globalThis !== "undefined" ? globalThis : self, function () {
  "use strict";

  const OVERLAY_CSS = [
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

  function removeElementSafely(el) {
    if (!el) return;
    if (typeof el.remove === "function") {
      el.remove();
    } else if (el.parentElement && typeof el.parentElement.removeChild === "function") {
      el.parentElement.removeChild(el);
    }
  }

  /**
   * Mounts a Shadow-DOM Draft / Refine / Insert control box after `fieldEl`.
   *
   * @param {{
   *   doc: Document,
   *   question: { fieldId: string, label?: string, currentValue?: string, maxLength?: number },
   *   fieldEl: Element,
   *   jobContext?: { jobTitle?: string, company?: string, jobDescription?: string },
   *   onDraftRequest: (payload: Record<string, any>) => Promise<{ ok: boolean, draft?: string, error?: string }>,
   *   onInsertAnswer: (fieldId: string, answerText: string) => { ok: boolean, error?: string },
   * }} options
   */
  function mountOpenEndedOverlay({
    doc,
    question,
    fieldEl,
    jobContext,
    onDraftRequest,
    onInsertAnswer,
  }) {
    if (!doc || typeof doc.createElement !== "function" || !fieldEl) return null;
    const parent = fieldEl.parentElement || fieldEl.parentNode;
    if (!parent) return null;

    const host = doc.createElement("div");
    host.setAttribute("data-flowfru-open-ended-host", "true");
    host.setAttribute("data-flowfru-field-id", question.fieldId);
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
    styleEl.textContent = OVERLAY_CSS;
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
    previewArea.value = question.currentValue || "";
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

      const res = await onDraftRequest({
        question: question.label,
        jobTitle: jobContext?.jobTitle || "",
        company: jobContext?.company || "",
        jobDescription: jobContext?.jobDescription || "",
        previousDraft: String(previewArea.value || "").trim(),
        refinementInstruction: instruction,
        maxLength: question.maxLength,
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
      const res = onInsertAnswer(question.fieldId, text);
      if (!res || !res.ok) {
        statusEl.textContent = (res && res.error) || "Could not insert answer.";
        return;
      }
      statusEl.textContent = "Inserted for review — check before submitting.";
    });

    return {
      host,
      fieldEl,
      previewArea,
      statusEl,
    };
  }

  return {
    mountOpenEndedOverlay,
    removeElementSafely,
  };
});
