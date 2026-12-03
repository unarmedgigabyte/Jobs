/**
 * FlowFRU Browser Extension — Popup UI Controller
 *
 * Manages:
 *  1. First-open Privacy Consent screen (EEO Response opt-in OFF by default).
 *  2. 1-click /profile connection shortcut + manual Extension Token pairing.
 *  3. Disconnect & Wipe RAM control.
 *  4. On-demand Job Posting clipping via chrome.scripting.executeScript and
 *     "Open & Tailor in FlowFRU →" web-app handoff.
 *  5. Multi-step ATS Application Autofill:
 *     - Standard fields fill ("Scan & Fill This Step") + 1-click Undo
 *     - CV already-uploaded check + ATS Vector PDF DataTransfer attach + Download fallback
 *     - Opt-in zero-cache in-flight EEO Response fill
 *     - Open-Ended Question review, interactive prompt box refinement, explicit
 *       "Insert Answer", and 1-click "Save to Career Memory"
 *
 * Strictly zero CV editing/tailoring UI, zero PII in local storage, zero
 * console logging, and NEVER clicks final Submit buttons.
 */

import {
  buildClipJobPayload,
  extractJobPostingFromPage,
} from "./lib/clipper.js";
import { normalizeAppBaseUrl } from "./lib/storage.js";

const $ = (id) => document.getElementById(id);

const viewLoading = $("view-loading");
const viewConsent = $("view-consent");
const viewConnect = $("view-connect");
const viewMain = $("view-main");

const btnToggleSettings = $("btn-toggle-settings");
const settingsPanel = $("settings-panel");
const settingsEeoOptIn = $("settings-eeo-opt-in");
const settingsTokenMeta = $("settings-token-meta");
const btnDisconnectWipe = $("btn-disconnect-wipe");

const consentEeoOptIn = $("consent-eeo-opt-in");
const consentPendingHandoff = $("consent-pending-handoff");
const consentError = $("consent-error");
const btnAcceptConsent = $("btn-accept-consent");

const btnAutoConnect = $("btn-auto-connect");
const btnOpenProfileConnect = $("btn-open-profile-connect");
const formConnect = $("form-connect");
const inputAppBaseUrl = $("input-app-base-url");
const inputExtensionToken = $("input-extension-token");
const connectError = $("connect-error");
const btnConnectToken = $("btn-connect-token");

const statusEmail = $("status-email");
const statusResume = $("status-resume");
const statusEeoBadge = $("status-eeo-badge");

// Workspace mode tabs
const tabAutofill = $("tab-autofill");
const tabClipper = $("tab-clipper");
const panelAutofill = $("panel-autofill");
const panelClipper = $("panel-clipper");

// Application Autofill controls
const afAdapterBadge = $("af-adapter-badge");
const afStepSummary = $("af-step-summary");
const btnRescanStep = $("btn-rescan-step");
const afStepBanner = $("af-step-banner");
const afNotice = $("af-notice");
const afError = $("af-error");
const btnFillStep = $("btn-fill-step");
const btnUndoAutofill = $("btn-undo-autofill");

const afResumeStatus = $("af-resume-status");
const afResumeBadge = $("af-resume-badge");
const afResumeFeedback = $("af-resume-feedback");
const btnAttachResume = $("btn-attach-resume");
const btnReplaceResume = $("btn-replace-resume");
const btnDownloadResume = $("btn-download-resume");

const afEeoStatus = $("af-eeo-status");
const afEeoFeedback = $("af-eeo-feedback");
const btnFillEeo = $("btn-fill-eeo");

const afOpenEndedCount = $("af-open-ended-count");
const openEndedList = $("open-ended-list");

// Job Clipper controls
const clipSourceBadge = $("clip-source-badge");
const clipPageNotice = $("clip-page-notice");
const btnRescanJob = $("btn-rescan-job");
const clipPreviewTitle = $("clip-preview-title");
const clipPreviewMeta = $("clip-preview-meta");
const clipError = $("clip-error");
const btnCreateExternalJob = $("btn-create-external-job");

const clipResult = $("clip-result");
const clipResultBadge = $("clip-result-badge");
const clipResultText = $("clip-result-text");
const btnOpenTailor = $("btn-open-tailor");

const AUTOFILL_RUNTIME_FILES = [
  "lib/normalize.js",
  "lib/ats-adapters.js",
  "lib/autofill-engine.js",
  "autofill-runtime.js",
];

let currentStatus = null;
let lastExtractedJob = null;
let lastSavedDashboardUrl = "";
let activeTabId = null;
let activeTabFrameIds = [];
let activeAtsFrameId = null;
let lastAutofillScan = null;
let lastPdfDownloadCache = null; // In-memory only for current popup session

function show(el) {
  if (el) el.classList.remove("hidden");
}

function hide(el) {
  if (el) el.classList.add("hidden");
}

function showView(activeView) {
  [viewLoading, viewConsent, viewConnect, viewMain].forEach(hide);
  show(activeView);
  if (activeView === viewMain) {
    show(btnToggleSettings);
  } else {
    hide(btnToggleSettings);
    hide(settingsPanel);
  }
}

function selectWorkspaceTab(mode) {
  const isAutofill = mode === "autofill";
  tabAutofill.classList.toggle("active", isAutofill);
  tabAutofill.setAttribute("aria-selected", String(isAutofill));
  tabClipper.classList.toggle("active", !isAutofill);
  tabClipper.setAttribute("aria-selected", String(!isAutofill));
  if (isAutofill) {
    show(panelAutofill);
    hide(panelClipper);
  } else {
    hide(panelAutofill);
    show(panelClipper);
  }
}

function isRestrictedUrl(url) {
  return (
    !url ||
    url.startsWith("chrome://") ||
    url.startsWith("edge://") ||
    url.startsWith("about:") ||
    url.startsWith("chrome-extension://")
  );
}

function sendBackgroundMessage(type, payload = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, payload }, (response) => {
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          error:
            chrome.runtime.lastError.message ||
            "Extension service worker unavailable.",
        });
        return;
      }
      resolve(
        response || {
          ok: false,
          error: "Empty response from extension background.",
        }
      );
    });
  });
}

function sendTabMessage(tabId, type, payload = {}, frameId = null) {
  return new Promise((resolve) => {
    const callback = (response) => {
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          error:
            chrome.runtime.lastError.message ||
            "Could not reach active tab autofill runtime.",
        });
        return;
      }
      resolve(response || { ok: false, error: "Empty response from tab." });
    };

    if (typeof frameId === "number") {
      chrome.tabs.sendMessage(tabId, { type, payload }, { frameId }, callback);
    } else {
      chrome.tabs.sendMessage(tabId, { type, payload }, callback);
    }
  });
}

function scoreFrameScan(scan) {
  if (!scan || !scan.ok) return -1;
  let score = 0;
  score += (scan.standardFieldCount || 0) * 10;
  if (scan.resumeStatus?.hasFileInput) score += 8;
  score += (scan.eeoFieldCount || 0) * 5;
  score += (scan.openEndedQuestions?.length || 0) * 5;
  if (scan.adapterName && scan.adapterName !== "Generic Heuristic") score += 6;
  return score;
}

async function scanAllInjectedFrames(tabId) {
  const frameIds =
    Array.isArray(activeTabFrameIds) && activeTabFrameIds.length > 0
      ? activeTabFrameIds
      : [null];

  const responses = await Promise.all(
    frameIds.map(async (frameId) => ({
      frameId,
      res: await sendTabMessage(tabId, "FLOWFRU_AUTOFILL_SCAN", {}, frameId),
    }))
  );

  let best = null;
  let bestScore = -1;
  for (const item of responses) {
    if (!item.res || !item.res.ok) continue;
    const s = scoreFrameScan(item.res);
    if (s > bestScore) {
      bestScore = s;
      best = item;
    }
  }

  if (best) {
    activeAtsFrameId = typeof best.frameId === "number" ? best.frameId : null;
    return best.res;
  }

  return responses[0]?.res || { ok: false, error: "Could not scan ATS form." };
}

async function getActiveWebTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0] ? tabs[0] : null;
    if (!tab || !tab.id || isRestrictedUrl(tab.url || "")) return null;
    activeTabId = tab.id;
    return tab;
  } catch {
    return null;
  }
}

async function ensureAutofillRuntimeInjected(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: AUTOFILL_RUNTIME_FILES,
    });
    if (Array.isArray(results) && results.length > 0) {
      const ids = results
        .map((r) => r?.frameId)
        .filter((id) => typeof id === "number");
      activeTabFrameIds = ids;
    } else {
      activeTabFrameIds = [];
    }
    return true;
  } catch {
    activeTabFrameIds = [];
    return false;
  }
}

function updateEeoUi(enabled) {
  settingsEeoOptIn.checked = Boolean(enabled);
  statusEeoBadge.textContent = enabled ? "EEO: OPT-IN" : "EEO: OFF";
  statusEeoBadge.className = enabled ? "pill pill-sky" : "pill pill-muted";
  renderEeoSection(lastAutofillScan);
}

function renderConnectedStatus(status) {
  statusEmail.textContent = status.maskedEmail || "Connected to FlowFRU";
  statusResume.textContent = status.activeResumeTitle
    ? `Active Resume: ${status.activeResumeTitle}`
    : "Active Resume: Not set yet";
  settingsTokenMeta.textContent = status.tokenPrefix
    ? `Token: ${status.tokenPrefix}… (${status.tokenLabel || "Browser Extension"}) · ${status.appBaseUrl}`
    : `Connected to ${status.appBaseUrl}`;
  updateEeoUi(status.consent?.eeoAutofillOptIn === true);
}

// ─── Application Autofill Rendering & Handlers ───────────────────────────────

function renderResumeSection(scan) {
  hide(afResumeFeedback);
  const resume = scan && scan.resumeStatus ? scan.resumeStatus : null;

  if (!resume || !resume.hasFileInput) {
    afResumeStatus.textContent = "No resume upload input detected on this step.";
    afResumeBadge.textContent = "No input";
    afResumeBadge.className = "pill pill-muted";
    hide(btnAttachResume);
    hide(btnReplaceResume);
    return;
  }

  if (resume.alreadyUploaded) {
    afResumeStatus.textContent = `CV already attached (${resume.existingFilename || "existing file"}). Auto-upload skipped.`;
    afResumeBadge.textContent = "CV Attached";
    afResumeBadge.className = "pill pill-amber";
    hide(btnAttachResume);
    show(btnReplaceResume);
  } else {
    afResumeStatus.textContent =
      "Resume input is empty — ready to attach your Active ATS Vector PDF.";
    afResumeBadge.textContent = "Ready";
    afResumeBadge.className = "pill pill-emerald";
    show(btnAttachResume);
    hide(btnReplaceResume);
  }
}

function renderEeoSection(scan) {
  hide(afEeoFeedback);
  const eeoOptIn = currentStatus?.consent?.eeoAutofillOptIn === true;
  const eeoCount = scan ? scan.eeoFieldCount || 0 : 0;

  if (!eeoOptIn) {
    afEeoStatus.textContent =
      "OFF by default. Enable opt-in inside Privacy Settings to fill voluntary EEO fields.";
    btnFillEeo.disabled = true;
    return;
  }

  if (eeoCount === 0) {
    afEeoStatus.textContent = "No voluntary EEO Response fields detected on this step.";
    btnFillEeo.disabled = true;
    return;
  }

  afEeoStatus.textContent = `${eeoCount} voluntary EEO field${eeoCount === 1 ? "" : "s"} detected (zero-cache in-flight).`;
  btnFillEeo.disabled = false;
}

function renderOpenEndedQuestions(scan) {
  const questions = (scan && scan.openEndedQuestions) || [];
  afOpenEndedCount.textContent = String(questions.length);
  openEndedList.textContent = "";

  if (questions.length === 0) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No open-ended textareas detected on this step.";
    openEndedList.appendChild(empty);
    return;
  }

  for (const q of questions) {
    const item = document.createElement("div");
    item.className = "open-ended-item";
    item.dataset.fieldId = q.fieldId;

    const labelEl = document.createElement("div");
    labelEl.className = "open-ended-label";
    labelEl.textContent = q.label;
    item.appendChild(labelEl);

    if (q.maxLength || q.required) {
      const metaEl = document.createElement("div");
      metaEl.className = "open-ended-meta";
      metaEl.textContent = [
        q.required ? "Required" : "Optional",
        q.maxLength ? `Max ${q.maxLength} chars` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      item.appendChild(metaEl);
    }

    const chipsContainer = document.createElement("div");
    chipsContainer.className = "memory-chips hidden";
    item.appendChild(chipsContainer);

    const draftTextarea = document.createElement("textarea");
    draftTextarea.className = "open-ended-textarea";
    draftTextarea.placeholder =
      "Click 'Draft with Career Memory' or type your answer here. Review before inserting.";
    draftTextarea.value = q.currentValue || "";
    item.appendChild(draftTextarea);

    // Interactive prompt box for iterative refinement
    const promptRow = document.createElement("div");
    promptRow.className = "prompt-box-row";
    const promptInput = document.createElement("input");
    promptInput.type = "text";
    promptInput.className = "prompt-box-input";
    promptInput.placeholder =
      "Refine prompt (e.g. shorten to 2 sentences, focus on Snowflake)";
    const refineBtn = document.createElement("button");
    refineBtn.type = "button";
    refineBtn.className = "btn btn-secondary btn-sm";
    refineBtn.textContent = "Refine";
    promptRow.appendChild(promptInput);
    promptRow.appendChild(refineBtn);
    item.appendChild(promptRow);

    const itemStatus = document.createElement("div");
    itemStatus.className = "notice notice-info hidden";
    item.appendChild(itemStatus);

    const actions = document.createElement("div");
    actions.className = "open-ended-actions";

    const draftBtn = document.createElement("button");
    draftBtn.type = "button";
    draftBtn.className = "btn btn-secondary btn-sm";
    draftBtn.textContent = "Draft with Career Memory";

    const insertBtn = document.createElement("button");
    insertBtn.type = "button";
    insertBtn.className = "btn btn-primary btn-sm";
    insertBtn.textContent = "Insert Answer";

    const saveMemoryBtn = document.createElement("button");
    saveMemoryBtn.type = "button";
    saveMemoryBtn.className = "btn btn-secondary btn-sm";
    saveMemoryBtn.textContent = "Save to Career Memory";

    actions.appendChild(draftBtn);
    actions.appendChild(insertBtn);
    actions.appendChild(saveMemoryBtn);
    item.appendChild(actions);

    function showItemStatus(text, isError = false) {
      itemStatus.textContent = text;
      itemStatus.className = isError ? "notice notice-error" : "notice notice-info";
      show(itemStatus);
    }

    async function runDraft(instructionText = "") {
      draftBtn.disabled = true;
      refineBtn.disabled = true;
      showItemStatus(
        instructionText
          ? "Refining draft with verified Career Memory…"
          : "Drafting grounded answer from verified Career Memory…"
      );

      const res = await sendBackgroundMessage("DRAFT_OPEN_ENDED_ANSWER", {
        question: q.label,
        jobTitle: scan?.jobContext?.jobTitle || lastExtractedJob?.title || "",
        company: scan?.jobContext?.company || lastExtractedJob?.company || "",
        jobDescription:
          scan?.jobContext?.jobDescription || lastExtractedJob?.description || "",
        previousDraft: draftTextarea.value.trim(),
        refinementInstruction: instructionText,
        maxLength: q.maxLength,
      });

      draftBtn.disabled = false;
      refineBtn.disabled = false;

      if (!res.ok) {
        showItemStatus(res.error || "Could not draft answer.", true);
        return;
      }

      draftTextarea.value = res.draft || "";
      chipsContainer.textContent = "";
      if (Array.isArray(res.groundedMemories) && res.groundedMemories.length > 0) {
        for (const mem of res.groundedMemories) {
          const chip = document.createElement("span");
          chip.className = "memory-chip";
          chip.textContent = `Grounded: ${mem.label}`;
          chipsContainer.appendChild(chip);
        }
        show(chipsContainer);
      } else {
        hide(chipsContainer);
      }

      if (instructionText) {
        promptInput.value = "";
      }
      showItemStatus(
        "Draft ready. Edit or refine below, then click 'Insert Answer' when satisfied."
      );
    }

    draftBtn.addEventListener("click", () => {
      void runDraft("");
    });

    refineBtn.addEventListener("click", () => {
      const instruction = promptInput.value.trim();
      if (!instruction) {
        showItemStatus("Enter a refinement instruction in the prompt box first.", true);
        return;
      }
      void runDraft(instruction);
    });

    insertBtn.addEventListener("click", async () => {
      const answerText = draftTextarea.value.trim();
      if (!answerText) {
        showItemStatus("Write or draft an answer before inserting.", true);
        return;
      }
      if (!activeTabId) {
        showItemStatus("No active ATS tab available.", true);
        return;
      }
      const res = await sendTabMessage(
        activeTabId,
        "FLOWFRU_AUTOFILL_INSERT_ANSWER",
        {
          fieldId: q.fieldId,
          answer: answerText,
        },
        activeAtsFrameId
      );
      if (!res.ok) {
        showItemStatus(res.error || "Failed to insert answer into page.", true);
        return;
      }
      btnUndoAutofill.disabled = !res.canUndo;
      showItemStatus("Inserted into ATS textarea. Review carefully before submitting.");
    });

    saveMemoryBtn.addEventListener("click", async () => {
      const answerText = draftTextarea.value.trim();
      if (!answerText) {
        showItemStatus("Finalize an answer before saving to Career Memory.", true);
        return;
      }
      saveMemoryBtn.disabled = true;
      const res = await sendBackgroundMessage("LEARN_OPEN_ENDED_ANSWER", {
        questionPrompt: q.label,
        answer: answerText,
      });
      saveMemoryBtn.disabled = false;
      if (!res.ok) {
        showItemStatus(res.error || "Could not save to Career Memory.", true);
        return;
      }
      showItemStatus("Saved to Career Memory as a verified reusable answer.");
    });

    openEndedList.appendChild(item);
  }
}

function renderAutofillScan(scan, { showStepBanner = false } = {}) {
  lastAutofillScan = scan;
  hide(afError);

  if (!scan || !scan.ok) {
    afAdapterBadge.textContent = "Unavailable";
    afStepSummary.textContent =
      (scan && scan.error) || "Open an ATS application page to use Application Autofill.";
    btnFillStep.disabled = true;
    renderResumeSection(null);
    renderEeoSection(null);
    renderOpenEndedQuestions(null);
    return;
  }

  afAdapterBadge.textContent = scan.adapterName || "Generic Heuristic";
  const parts = [
    `${scan.unfilledStandardFieldCount} unfilled / ${scan.standardFieldCount} standard`,
  ];
  if (scan.hasNextStepButton) parts.push("Multi-step wizard");
  afStepSummary.textContent = parts.join(" · ");
  // Keep "Scan & Fill This Step" clickable on supported web tabs even when
  // initial scan finds 0 standard fields (e.g. embedded iframes or non-standard steps).
  btnFillStep.disabled = false;

  if (showStepBanner && scan.unfilledStandardFieldCount > 0) {
    afStepBanner.textContent = `New step detected — ${scan.unfilledStandardFieldCount} unfilled field${scan.unfilledStandardFieldCount === 1 ? "" : "s"} ready to fill.`;
    show(afStepBanner);
  } else {
    hide(afStepBanner);
  }

  renderResumeSection(scan);
  renderEeoSection(scan);
  renderOpenEndedQuestions(scan);
}

async function scanActiveTabAutofill({ autoSwitchTab = false } = {}) {
  hide(afError);
  hide(afNotice);
  const tab = await getActiveWebTab();
  if (!tab) {
    renderAutofillScan({
      ok: false,
      error: "Restricted or non-web tab cannot be autofilled.",
    });
    return;
  }

  const injected = await ensureAutofillRuntimeInjected(tab.id);
  if (!injected) {
    renderAutofillScan({
      ok: false,
      error: "Could not inspect this tab for ATS form fields.",
    });
    return;
  }

  const scan = await scanAllInjectedFrames(tab.id);
  renderAutofillScan(scan);

  if (autoSwitchTab && scan && scan.ok) {
    const looksLikeAtsForm =
      scan.adapterName !== "Generic Heuristic" ||
      scan.standardFieldCount >= 2 ||
      scan.resumeStatus?.hasFileInput ||
      scan.openEndedQuestions?.length > 0;
    if (looksLikeAtsForm) {
      selectWorkspaceTab("autofill");
    }
  }
}

function triggerLocalPdfDownload(base64Bytes, filename) {
  const binary = atob(base64Bytes);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: "application/pdf" });
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename || "Resume.pdf";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
}

async function handleAttachOrReplaceResume(forceReplace) {
  hide(afResumeFeedback);
  const tab = await getActiveWebTab();
  if (!tab) {
    afResumeFeedback.textContent = "No active ATS tab available.";
    afResumeFeedback.className = "notice notice-error";
    show(afResumeFeedback);
    return;
  }

  btnAttachResume.disabled = true;
  btnReplaceResume.disabled = true;

  const pdfRes = await sendBackgroundMessage("FETCH_ACTIVE_RESUME_PDF", {
    company: lastAutofillScan?.jobContext?.company || lastExtractedJob?.company || "",
    jobTitle: lastAutofillScan?.jobContext?.jobTitle || lastExtractedJob?.title || "",
  });

  if (!pdfRes.ok) {
    btnAttachResume.disabled = false;
    btnReplaceResume.disabled = false;
    afResumeFeedback.textContent =
      pdfRes.error || "Could not fetch Active ATS Vector PDF from FlowFRU.";
    afResumeFeedback.className = "notice notice-error";
    show(afResumeFeedback);
    return;
  }

  lastPdfDownloadCache = {
    base64Bytes: pdfRes.base64Bytes,
    filename: pdfRes.filename,
  };

  await ensureAutofillRuntimeInjected(tab.id);
  const attachRes = await sendTabMessage(
    tab.id,
    "FLOWFRU_AUTOFILL_ATTACH_RESUME",
    {
      base64Bytes: pdfRes.base64Bytes,
      filename: pdfRes.filename,
      forceReplace,
    },
    activeAtsFrameId
  );

  btnAttachResume.disabled = false;
  btnReplaceResume.disabled = false;

  if (attachRes.status === "skipped_already_uploaded") {
    afResumeFeedback.textContent = `CV already attached (${attachRes.existingFilename || "existing file"}). Click 'Replace with Active ATS Vector PDF' to overwrite.`;
    afResumeFeedback.className = "notice notice-warn";
    show(afResumeFeedback);
    show(btnReplaceResume);
    hide(btnAttachResume);
    return;
  }

  if (attachRes.status === "fallback_download_required") {
    afResumeFeedback.textContent =
      attachRes.error ||
      "ATS blocked programmatic file attach. Use 'Download Active ATS Vector PDF' below to upload manually.";
    afResumeFeedback.className = "notice notice-warn";
    show(afResumeFeedback);
    return;
  }

  if (!attachRes.ok) {
    afResumeFeedback.textContent = attachRes.error || "Could not attach PDF.";
    afResumeFeedback.className = "notice notice-error";
    show(afResumeFeedback);
    return;
  }

  afResumeFeedback.textContent = `${attachRes.status === "replaced" ? "Replaced" : "Attached"} ${attachRes.filename}.`;
  afResumeFeedback.className = "notice notice-info";
  show(afResumeFeedback);
  await scanActiveTabAutofill();
}

// ─── Single-Button External Job Scanner ──────────────────────────────────────

function updateClipPreview(extracted, tabUrl = "") {
  if (!extracted || (!extracted.title && !extracted.description)) {
    clipPreviewTitle.textContent = "No structured job detected yet";
    clipPreviewMeta.textContent = tabUrl
      ? `Click "Create External Job Post for Flow" to scan ${tabUrl} live.`
      : "Open a Job Posting page to scan and save.";
    return;
  }
  clipPreviewTitle.textContent = extracted.title || "Untitled Job Posting";
  const metaParts = [
    extracted.company || "Unknown company",
    extracted.location || null,
    extracted.description
      ? `${extracted.description.length.toLocaleString()} chars`
      : null,
  ].filter(Boolean);
  clipPreviewMeta.textContent = metaParts.join(" · ");
}

async function scanActiveTabJobPosting() {
  hide(clipError);
  hide(clipPageNotice);
  hide(clipResult);
  clipSourceBadge.textContent = "Scanning active tab…";

  let tab = null;
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = tabs && tabs[0] ? tabs[0] : null;
  } catch {
    tab = null;
  }

  if (!tab || !tab.id) {
    lastExtractedJob = null;
    clipSourceBadge.textContent = "No active web tab";
    clipPageNotice.textContent =
      "Open a Job Posting page (LinkedIn, Indeed, Greenhouse, Lever, Workday, etc.) to scan.";
    show(clipPageNotice);
    updateClipPreview(null);
    return null;
  }

  const tabUrl = tab.url || "";
  if (isRestrictedUrl(tabUrl)) {
    lastExtractedJob = null;
    clipSourceBadge.textContent = "Restricted browser page";
    clipPageNotice.textContent =
      "Browser internal pages cannot be scanned. Open a Job Posting page to scan and save.";
    show(clipPageNotice);
    updateClipPreview(null);
    return null;
  }

  let results = null;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractJobPostingFromPage,
    });
  } catch {
    lastExtractedJob = null;
    clipSourceBadge.textContent = "Scan unavailable";
    clipPageNotice.textContent =
      "Could not inspect this tab automatically. Try reloading the job page and clicking again.";
    show(clipPageNotice);
    updateClipPreview(null, tabUrl);
    return null;
  }

  const extracted = results && results[0] ? results[0].result : null;
  if (!extracted) {
    lastExtractedJob = null;
    clipSourceBadge.textContent = "No structured metadata detected";
    updateClipPreview(null, tabUrl);
    return null;
  }

  lastExtractedJob = extracted;
  const sourceLabel = extracted.source || "extension";
  const methodLabel =
    extracted.method === "json-ld"
      ? "schema.org JSON-LD"
      : extracted.method === "site-dom"
        ? "live site DOM"
        : extracted.method === "opengraph"
          ? "OpenGraph meta"
          : "page heuristics";

  clipSourceBadge.textContent = `${sourceLabel} · via ${methodLabel}`;
  updateClipPreview(extracted, tabUrl);
  return extracted;
}

async function renderByStatus(status) {
  currentStatus = status;

  if (!status || !status.consent?.consentAccepted) {
    // Strictly OFF by default on first open
    consentEeoOptIn.checked = false;
    hide(consentError);
    if (status?.hasPendingHandoff) {
      show(consentPendingHandoff);
    } else {
      hide(consentPendingHandoff);
    }
    showView(viewConsent);
    return;
  }

  if (!status.connected) {
    hide(connectError);
    inputAppBaseUrl.value = status.appBaseUrl || "http://localhost:3000";
    inputExtensionToken.value = "";
    showView(viewConnect);
    return;
  }

  renderConnectedStatus(status);
  showView(viewMain);
  await Promise.all([
    scanActiveTabJobPosting(),
    scanActiveTabAutofill({ autoSwitchTab: true }),
  ]);
}

// ─── Event Listeners ─────────────────────────────────────────────────────────

tabAutofill.addEventListener("click", () => {
  selectWorkspaceTab("autofill");
  void scanActiveTabAutofill();
});

tabClipper.addEventListener("click", () => {
  selectWorkspaceTab("clipper");
});

btnRescanStep.addEventListener("click", () => {
  void scanActiveTabAutofill();
});

btnFillStep.addEventListener("click", async () => {
  hide(afError);
  hide(afNotice);
  const tab = await getActiveWebTab();
  if (!tab) {
    afError.textContent = "Open an employer ATS form tab to run Application Autofill.";
    show(afError);
    return;
  }

  btnFillStep.disabled = true;
  btnFillStep.textContent = "Scanning & Filling…";

  const injected = await ensureAutofillRuntimeInjected(tab.id);
  if (!injected) {
    btnFillStep.disabled = false;
    btnFillStep.textContent = "Scan & Fill This Step";
    afError.textContent = "Could not inject autofill runtime into this tab.";
    show(afError);
    return;
  }

  const liveScan = await scanAllInjectedFrames(tab.id);
  renderAutofillScan(liveScan);

  if (!liveScan.ok) {
    btnFillStep.disabled = false;
    btnFillStep.textContent = "Scan & Fill This Step";
    afError.textContent = liveScan.error || "Could not scan this ATS step.";
    show(afError);
    return;
  }

  if (liveScan.standardFieldCount === 0) {
    btnFillStep.disabled = false;
    btnFillStep.textContent = "Scan & Fill This Step";
    afNotice.textContent =
      liveScan.resumeStatus?.hasFileInput ||
      liveScan.eeoFieldCount > 0 ||
      (liveScan.openEndedQuestions?.length || 0) > 0
        ? "No standard text/select fields on this step — use Resume, EEO, or Open-Ended sections below."
        : "No standard ATS fields detected on this step yet.";
    show(afNotice);
    return;
  }

  const profileRes = await sendBackgroundMessage("GET_PROFILE_CACHED");
  if (!profileRes.ok) {
    btnFillStep.disabled = false;
    btnFillStep.textContent = "Scan & Fill This Step";
    afError.textContent = profileRes.error || "Unable to load Candidate Profile.";
    show(afError);
    return;
  }

  const fillRes = await sendTabMessage(
    tab.id,
    "FLOWFRU_AUTOFILL_FILL_STANDARD",
    {
      profileData: profileRes.data,
      onlyEmpty: true,
    },
    activeAtsFrameId
  );

  btnFillStep.disabled = false;
  btnFillStep.textContent = "Scan & Fill This Step";

  if (!fillRes.ok) {
    afError.textContent = fillRes.error || "Autofill failed on this step.";
    show(afError);
    return;
  }

  if (fillRes.scan) {
    renderAutofillScan(fillRes.scan);
  }
  btnUndoAutofill.disabled = !fillRes.canUndo;
  afNotice.textContent = `Filled ${fillRes.filledCount} field${fillRes.filledCount === 1 ? "" : "s"}${
    fillRes.skippedUserEditedCount
      ? ` (kept ${fillRes.skippedUserEditedCount} manual edit${fillRes.skippedUserEditedCount === 1 ? "" : "s"})`
      : ""
  }. Final Submit is never clicked automatically.`;
  show(afNotice);
});

btnUndoAutofill.addEventListener("click", async () => {
  if (!activeTabId) return;
  const res = await sendTabMessage(
    activeTabId,
    "FLOWFRU_AUTOFILL_UNDO",
    {},
    activeAtsFrameId
  );
  if (res.ok) {
    btnUndoAutofill.disabled = true;
    afNotice.textContent = `Undid ${res.restoredCount || 0} filled field${res.restoredCount === 1 ? "" : "s"}.`;
    show(afNotice);
    await scanActiveTabAutofill();
  }
});

btnAttachResume.addEventListener("click", () => {
  void handleAttachOrReplaceResume(false);
});

btnReplaceResume.addEventListener("click", () => {
  void handleAttachOrReplaceResume(true);
});

btnDownloadResume.addEventListener("click", async () => {
  hide(afResumeFeedback);
  btnDownloadResume.disabled = true;
  let pdfData = lastPdfDownloadCache;
  if (!pdfData) {
    const pdfRes = await sendBackgroundMessage("FETCH_ACTIVE_RESUME_PDF", {
      company: lastAutofillScan?.jobContext?.company || lastExtractedJob?.company || "",
      jobTitle: lastAutofillScan?.jobContext?.jobTitle || lastExtractedJob?.title || "",
    });
    if (!pdfRes.ok) {
      btnDownloadResume.disabled = false;
      afResumeFeedback.textContent =
        pdfRes.error || "Could not download Active ATS Vector PDF.";
      afResumeFeedback.className = "notice notice-error";
      show(afResumeFeedback);
      return;
    }
    pdfData = { base64Bytes: pdfRes.base64Bytes, filename: pdfRes.filename };
    lastPdfDownloadCache = pdfData;
  }

  triggerLocalPdfDownload(pdfData.base64Bytes, pdfData.filename);
  btnDownloadResume.disabled = false;
  afResumeFeedback.textContent = `Downloaded ${pdfData.filename}.`;
  afResumeFeedback.className = "notice notice-info";
  show(afResumeFeedback);
});

btnFillEeo.addEventListener("click", async () => {
  hide(afEeoFeedback);
  if (currentStatus?.consent?.eeoAutofillOptIn !== true) {
    afEeoFeedback.textContent =
      "EEO Response autofill is OFF. Enable opt-in inside Privacy Settings first.";
    afEeoFeedback.className = "notice notice-warn";
    show(afEeoFeedback);
    return;
  }

  const tab = await getActiveWebTab();
  if (!tab) return;

  btnFillEeo.disabled = true;
  const eeoRes = await sendBackgroundMessage("FETCH_EEO_IN_FLIGHT");
  if (!eeoRes.ok) {
    btnFillEeo.disabled = false;
    afEeoFeedback.textContent = eeoRes.error || "Could not fetch EEO Response.";
    afEeoFeedback.className = "notice notice-error";
    show(afEeoFeedback);
    return;
  }

  // Pass EEO in-flight directly to active tab and immediately discard local copy
  let eeoTransient = eeoRes.eeo;
  await ensureAutofillRuntimeInjected(tab.id);
  const applyRes = await sendTabMessage(
    tab.id,
    "FLOWFRU_AUTOFILL_FILL_EEO",
    {
      eeoOptIn: true,
      eeo: eeoTransient,
    },
    activeAtsFrameId
  );
  eeoTransient = null;
  btnFillEeo.disabled = false;

  if (!applyRes.ok) {
    afEeoFeedback.textContent = applyRes.error || "Could not fill EEO fields.";
    afEeoFeedback.className = "notice notice-error";
    show(afEeoFeedback);
    return;
  }

  btnUndoAutofill.disabled = !applyRes.canUndo;
  afEeoFeedback.textContent = `Filled ${applyRes.filledCount} voluntary EEO field${applyRes.filledCount === 1 ? "" : "s"} in-flight (zero-cache discarded).`;
  afEeoFeedback.className = "notice notice-info";
  show(afEeoFeedback);
});

btnAcceptConsent.addEventListener("click", async () => {
  hide(consentError);
  btnAcceptConsent.disabled = true;
  btnAcceptConsent.textContent = "Saving…";

  const res = await sendBackgroundMessage("SAVE_CONSENT", {
    consentAccepted: true,
    eeoAutofillOptIn: consentEeoOptIn.checked === true,
  });

  btnAcceptConsent.disabled = false;
  btnAcceptConsent.textContent = "Accept & Continue";

  if (!res.ok) {
    consentError.textContent = res.error || "Could not save privacy preferences.";
    show(consentError);
    return;
  }

  await renderByStatus(res);
});

if (btnAutoConnect) {
  btnAutoConnect.addEventListener("click", async () => {
    hide(connectError);
    btnAutoConnect.disabled = true;
    btnAutoConnect.textContent = "Checking FlowFRU Session…";
    const appBaseUrl = normalizeAppBaseUrl(inputAppBaseUrl.value);
    const res = await sendBackgroundMessage("AUTO_CONNECT", { appBaseUrl });
    btnAutoConnect.disabled = false;
    btnAutoConnect.textContent = "Auto-Connect with FlowFRU Session";
    if (!res.ok || !res.connected) {
      connectError.textContent =
        res.autoConnectResult?.error ||
        "No active FlowFRU web session found. Sign in to FlowFRU in this browser first.";
      show(connectError);
      return;
    }
    await renderByStatus(res);
  });
}

btnOpenProfileConnect.addEventListener("click", () => {
  const baseUrl = normalizeAppBaseUrl(inputAppBaseUrl.value);
  chrome.tabs.create({ url: `${baseUrl}/settings` });
});

formConnect.addEventListener("submit", async (event) => {
  event.preventDefault();
  hide(connectError);

  const appBaseUrl = normalizeAppBaseUrl(inputAppBaseUrl.value);
  const token = inputExtensionToken.value.trim();

  if (!token) {
    connectError.textContent = "Paste an Extension Token from FlowFRU /profile.";
    show(connectError);
    return;
  }

  btnConnectToken.disabled = true;
  btnConnectToken.textContent = "Verifying…";

  const res = await sendBackgroundMessage("CONNECT_TOKEN", {
    appBaseUrl,
    token,
  });

  btnConnectToken.disabled = false;
  btnConnectToken.textContent = "Verify & Connect";

  if (!res.ok) {
    connectError.textContent = res.error || "Could not connect to FlowFRU.";
    show(connectError);
    return;
  }

  inputExtensionToken.value = "";
  await renderByStatus(res);
});

btnToggleSettings.addEventListener("click", () => {
  const isHidden = settingsPanel.classList.contains("hidden");
  if (isHidden) {
    show(settingsPanel);
    btnToggleSettings.setAttribute("aria-expanded", "true");
  } else {
    hide(settingsPanel);
    btnToggleSettings.setAttribute("aria-expanded", "false");
  }
});

settingsEeoOptIn.addEventListener("change", async () => {
  const desired = settingsEeoOptIn.checked === true;
  const res = await sendBackgroundMessage("UPDATE_EEO_OPT_IN", {
    eeoAutofillOptIn: desired,
  });
  if (res.ok) {
    if (currentStatus && currentStatus.consent) {
      currentStatus.consent.eeoAutofillOptIn = res.consent?.eeoAutofillOptIn === true;
    }
    updateEeoUi(res.consent?.eeoAutofillOptIn === true);
  } else {
    updateEeoUi(!desired);
  }
});

btnDisconnectWipe.addEventListener("click", async () => {
  btnDisconnectWipe.disabled = true;
  btnDisconnectWipe.textContent = "Wiping RAM…";

  const res = await sendBackgroundMessage("DISCONNECT_AND_WIPE");

  btnDisconnectWipe.disabled = false;
  btnDisconnectWipe.textContent = "Disconnect & Wipe RAM";

  if (res.ok) {
    lastSavedDashboardUrl = "";
    lastPdfDownloadCache = null;
    lastAutofillScan = null;
    await renderByStatus(res);
  }
});

btnRescanJob.addEventListener("click", () => {
  void scanActiveTabJobPosting();
});

btnCreateExternalJob.addEventListener("click", async () => {
  hide(clipError);
  hide(clipResult);

  btnCreateExternalJob.disabled = true;
  btnCreateExternalJob.textContent = "Scanning Page & Saving…";

  const extracted = (await scanActiveTabJobPosting()) || lastExtractedJob;
  if (!extracted) {
    btnCreateExternalJob.disabled = false;
    btnCreateExternalJob.textContent = "Create External Job Post for Flow";
    clipError.textContent =
      "Could not scan a Job Posting from this tab. Open a job page and try again.";
    show(clipError);
    return;
  }

  const built = buildClipJobPayload(extracted);
  if (!built.ok) {
    btnCreateExternalJob.disabled = false;
    btnCreateExternalJob.textContent = "Create External Job Post for Flow";
    clipError.textContent = built.error;
    show(clipError);
    return;
  }

  const res = await sendBackgroundMessage("CLIP_JOB", built.payload);

  btnCreateExternalJob.disabled = false;
  btnCreateExternalJob.textContent = "Create External Job Post for Flow";

  if (!res.ok) {
    clipError.textContent = res.error || "Could not create External Job.";
    show(clipError);
    return;
  }

  lastSavedDashboardUrl =
    res.dashboardUrl ||
    `${currentStatus?.appBaseUrl || "http://localhost:3000"}/dashboard`;

  if (res.status === "duplicate") {
    clipResultBadge.textContent = "Already Saved";
    clipResultBadge.className = "pill pill-sky";
    clipResultText.textContent = "This External Job is already in FlowFRU.";
  } else {
    clipResultBadge.textContent = "Created";
    clipResultBadge.className = "pill pill-emerald";
    clipResultText.textContent =
      "External Job saved privately to your External & Recommended feeds.";
  }

  show(clipResult);
});

btnOpenTailor.addEventListener("click", () => {
  if (!lastSavedDashboardUrl) return;
  chrome.tabs.create({ url: lastSavedDashboardUrl });
});

// Listen for multi-step ATS wizard transitions reported by the active tab runtime
if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "FLOWFRU_STEP_CHANGED" && message.payload) {
      renderAutofillScan(message.payload, { showStepBanner: true });
    }
  });
}

async function init() {
  showView(viewLoading);
  const status = await sendBackgroundMessage("GET_STATUS");
  if (!status.ok) {
    showView(viewConsent);
    consentError.textContent =
      status.error || "Unable to initialize extension state.";
    show(consentError);
    return;
  }
  await renderByStatus(status);
}

document.addEventListener("DOMContentLoaded", () => {
  void init();
});
