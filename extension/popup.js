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

import { buildClipJobPayload } from "./lib/clipper.js";
import {
  DEFAULT_FLOWFRU_ORIGIN,
  isRestrictedBrowserUrl,
  sendRuntimeMessageSafe,
} from "./lib/flowfru-origin.js";
import { normalizeAppBaseUrl } from "./lib/storage.js";
import { detectWebAiProvider } from "./lib/web-ai-capture.js";

const extApi =
  (typeof globalThis !== "undefined" && (globalThis.browser || globalThis.chrome)) ||
  chrome;

const $ = (id) => document.getElementById(id);

const viewLoading = $("view-loading");
const viewConsent = $("view-consent");
const viewConnect = $("view-connect");
const viewMain = $("view-main");

const btnOpenSettings = $("btn-open-settings");
const btnDisconnectWipe = $("btn-disconnect-wipe");
const btnCloseDrawer = $("btn-close-drawer");

const consentEeoOptIn = $("consent-eeo-opt-in");
const consentPendingHandoff = $("consent-pending-handoff");
const consentError = $("consent-error");
const btnAcceptConsent = $("btn-accept-consent");

const btnSignInFlowFru = $("btn-sign-in-flowfru");
const btnSignUpFlowFru = $("btn-sign-up-flowfru");
const btnCheckConnection = $("btn-check-connection");
const connectError = $("connect-error");

const statusEmail = $("status-email");
const statusResume = $("status-resume");

// Workspace mode tabs
const tabAutofill = $("tab-autofill");
const tabClipper = $("tab-clipper");
const panelAutofill = $("panel-autofill");
const panelClipper = $("panel-clipper");

// Application Autofill controls
const btnRescanStep = $("btn-rescan-step");
const afStepBanner = $("af-step-banner");
const afNotice = $("af-notice");
const afError = $("af-error");
const btnFillStep = $("btn-fill-step");
const btnUndoAutofill = $("btn-undo-autofill");

const afOpenEndedCard = $("af-open-ended-card");
const afOpenEndedCount = $("af-open-ended-count");
const afBurbleCta = $("af-burble-cta");
const btnStartBurble = $("btn-start-burble");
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

// Human-in-the-Loop Web AI Capture controls (Gemini / ChatGPT / Claude)
const panelWebAi = $("panel-web-ai");
const webAiProviderBadge = $("web-ai-provider-badge");
const webAiError = $("web-ai-error");
const btnCaptureWebAi = $("btn-capture-web-ai");
const webAiResult = $("web-ai-result");
const webAiResultBadge = $("web-ai-result-badge");
const webAiResultText = $("web-ai-result-text");
const btnReviewWebAi = $("btn-review-web-ai");

let currentStatus = null;
let lastExtractedJob = null;
let lastSavedDashboardUrl = "";
let lastWebAiReviewUrl = "";
let activeTabId = null;
let hostTabId = null;
let isDrawerEmbedded = false;
let activeTabFrameIds = [];
let activeAtsFrameId = null;
let lastAutofillScan = null;

function getResolvedBaseUrl() {
  return normalizeAppBaseUrl(
    currentStatus?.resolvedAppBaseUrl ||
      currentStatus?.appBaseUrl ||
      DEFAULT_FLOWFRU_ORIGIN
  );
}

async function openTab(url) {
  if (!url) return;
  const bgRes = await sendBackgroundMessage("OPEN_TAB", { url });
  if (bgRes && bgRes.ok) return;
  const tabsApi =
    (extApi && extApi.tabs) || (typeof chrome !== "undefined" ? chrome.tabs : null);
  if (tabsApi && typeof tabsApi.create === "function") {
    void Promise.resolve(tabsApi.create({ url })).catch(() => {});
    return;
  }
  if (typeof window !== "undefined" && typeof window.open === "function") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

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
    show(btnOpenSettings);
    show(btnDisconnectWipe);
  } else {
    hide(btnOpenSettings);
    hide(btnDisconnectWipe);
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
  return isRestrictedBrowserUrl(url);
}

function sendBackgroundMessage(type, payload = {}) {
  return sendRuntimeMessageSafe(extApi, { type, payload });
}

function sendTabMessage(tabId, type, payload = {}, frameId = null) {
  return sendBackgroundMessage("SEND_TAB_MESSAGE", {
    tabId,
    frameId: typeof frameId === "number" ? frameId : null,
    messageType: type,
    messagePayload: payload,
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
    const tabRes = await sendBackgroundMessage("GET_ACTIVE_TAB");
    if (tabRes && tabRes.ok) {
      if (tabRes.isDrawerEmbedded && tabRes.tab && typeof tabRes.tab.id === "number") {
        isDrawerEmbedded = true;
        hostTabId = tabRes.tab.id;
      }
      const tab = tabRes.tab;
      if (tab && tab.id && !isRestrictedUrl(tab.url || "")) {
        activeTabId = tab.id;
        return tab;
      }
      if (tab && tab.id && isRestrictedUrl(tab.url || "")) {
        return null;
      }
    }
  } catch {
    // Fall back to direct tabs.query
  }

  try {
    const tabsApi =
      (extApi && extApi.tabs) || (typeof chrome !== "undefined" ? chrome.tabs : null);
    if (!tabsApi || typeof tabsApi.query !== "function") return null;
    const tabs = await tabsApi.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0] ? tabs[0] : null;
    if (!tab || !tab.id || isRestrictedUrl(tab.url || "")) return null;
    activeTabId = tab.id;
    return tab;
  } catch {
    return null;
  }
}

async function ensureAutofillRuntimeInjected(tabId) {
  const res = await sendBackgroundMessage("INJECT_AUTOFILL_RUNTIME", { tabId });
  if (res && res.ok) {
    activeTabFrameIds =
      Array.isArray(res.frameIds) && res.frameIds.length > 0 ? res.frameIds : [0];
    return { ok: true, frameIds: activeTabFrameIds };
  }
  activeTabFrameIds = [];
  return {
    ok: false,
    error: res?.error || "Could not inspect this tab for ATS form fields.",
  };
}

function renderConnectedStatus(status) {
  statusEmail.textContent = status.maskedEmail || "Connected to FlowFRU";
  statusResume.textContent = status.activeResumeTitle
    ? `Active Resume: ${status.activeResumeTitle}`
    : "Active Resume: Not set yet";
}

// ─── Application Autofill Rendering & Handlers ───────────────────────────────

function renderOpenEndedQuestions(scan) {
  const questions = (scan && scan.openEndedQuestions) || [];
  afOpenEndedCount.textContent = String(questions.length);
  openEndedList.textContent = "";

  if (questions.length === 0) {
    hide(afOpenEndedCard);
    hide(afBurbleCta);
    return;
  }

  show(afOpenEndedCard);
  if (currentStatus?.hasVerifiedCareerMemory === true) {
    hide(afBurbleCta);
  } else {
    show(afBurbleCta);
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
    btnFillStep.disabled = true;
    if (scan && scan.error) {
      afError.textContent = scan.error;
      show(afError);
    }
    renderOpenEndedQuestions(null);
    return;
  }

  // Keep "AutoFill" clickable on supported web tabs even when
  // initial scan finds 0 standard fields (e.g. embedded iframes or non-standard steps).
  btnFillStep.disabled = false;

  if (showStepBanner && scan.unfilledStandardFieldCount > 0) {
    afStepBanner.textContent = `New step detected — ${scan.unfilledStandardFieldCount} unfilled field${scan.unfilledStandardFieldCount === 1 ? "" : "s"} ready to fill.`;
    show(afStepBanner);
  } else {
    hide(afStepBanner);
  }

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
  if (!injected || !injected.ok) {
    renderAutofillScan({
      ok: false,
      error: injected?.error || "Could not inspect this tab for ATS form fields.",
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
    const resolved = await sendBackgroundMessage("GET_ACTIVE_TAB");
    if (resolved && resolved.ok && resolved.tab) {
      tab = resolved.tab;
    } else {
      const tabsApi = (extApi && extApi.tabs) || chrome.tabs;
      const tabs = await tabsApi.query({ active: true, currentWindow: true });
      tab = tabs && tabs[0] ? tabs[0] : null;
    }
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

  const scanRes = await sendBackgroundMessage("SCAN_JOB_POSTING", {
    tabId: tab.id,
    tabUrl,
  });
  if (!scanRes || !scanRes.ok) {
    lastExtractedJob = null;
    clipSourceBadge.textContent = "Scan unavailable";
    clipPageNotice.textContent =
      scanRes?.error ||
      "Could not inspect this tab automatically. Try reloading the job page and clicking again.";
    show(clipPageNotice);
    updateClipPreview(null, tabUrl);
    return null;
  }

  const extracted = scanRes.extracted || null;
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

// ─── Human-in-the-Loop Web AI Active-Tab Panel (URL-Only Detection) ──────────

async function syncActiveWebAiPanel() {
  hide(webAiError);
  hide(webAiResult);
  lastWebAiReviewUrl = "";

  const tab = await getActiveWebTab();
  const provider = tab ? detectWebAiProvider(tab.url || "") : null;
  if (!provider) {
    hide(panelWebAi);
    return null;
  }

  let badgeText = `${provider.label} (${provider.host})`;
  try {
    const sessionRes = await sendBackgroundMessage("GET_WEB_AI_SESSION", {
      tabId: tab.id,
      provider: provider.id,
    });
    const sessionJob = sessionRes?.ok ? sessionRes.session?.job : null;
    if (sessionJob?.title && sessionJob?.company) {
      badgeText = `${provider.label} · ${sessionJob.title} — ${sessionJob.company}`;
    } else if (sessionJob?.title) {
      badgeText = `${provider.label} · ${sessionJob.title}`;
    }
  } catch {
    // Keep default provider badge
  }

  webAiProviderBadge.textContent = badgeText;
  show(panelWebAi);
  return provider;
}

async function refreshActiveTabWorkspace() {
  // On Web AI tabs (Gemini / ChatGPT / Claude), NEVER scrape chats automatically —
  // wait strictly for explicit user click on "Finish and upload to your profile".
  const webAiProvider = await syncActiveWebAiPanel();
  if (webAiProvider) {
    return;
  }
  await Promise.all([
    scanActiveTabJobPosting(),
    scanActiveTabAutofill({ autoSwitchTab: true }),
  ]);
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
    showView(viewConnect);
    return;
  }

  renderConnectedStatus(status);
  showView(viewMain);
  await refreshActiveTabWorkspace();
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
  btnFillStep.textContent = "Filling…";

  const injected = await ensureAutofillRuntimeInjected(tab.id);
  if (!injected || !injected.ok) {
    btnFillStep.disabled = false;
    btnFillStep.textContent = "AutoFill";
    afError.textContent =
      injected?.error || "Could not inject autofill runtime into this tab.";
    show(afError);
    return;
  }

  const liveScan = await scanAllInjectedFrames(tab.id);
  renderAutofillScan(liveScan);

  if (!liveScan.ok) {
    btnFillStep.disabled = false;
    btnFillStep.textContent = "AutoFill";
    afError.textContent = liveScan.error || "Could not scan this ATS step.";
    show(afError);
    return;
  }

  let totalFilled = 0;
  let skippedEdits = 0;
  let canUndo = false;
  let attachedPdf = false;
  let filledEeoCount = 0;
  let autoDraftedOpenEndedCount = 0;

  if (liveScan.standardFieldCount > 0) {
    const profileRes = await sendBackgroundMessage("GET_PROFILE_CACHED");
    if (!profileRes.ok) {
      btnFillStep.disabled = false;
      btnFillStep.textContent = "AutoFill";
      afError.textContent = profileRes.error || "Unable to load Candidate Profile.";
      show(afError);
      return;
    }

    const fillRes = await sendTabMessage(
      tab.id,
      "FLOWFRU_AUTOFILL_FILL_STANDARD",
      {
        profileData: profileRes.data,
        onlyEmpty: false,
        company: liveScan?.jobContext?.company || lastExtractedJob?.company || "",
      },
      activeAtsFrameId
    );

    if (!fillRes.ok) {
      btnFillStep.disabled = false;
      btnFillStep.textContent = "AutoFill";
      afError.textContent = fillRes.error || "Autofill failed on this step.";
      show(afError);
      return;
    }

    totalFilled = fillRes.filledCount || 0;
    skippedEdits = fillRes.skippedUserEditedCount || 0;
    canUndo = Boolean(fillRes.canUndo);
    if (fillRes.scan) {
      renderAutofillScan(fillRes.scan);
    }
  }

  // Unified Active ATS Vector PDF attachment when a file input is present and empty
  if (liveScan.resumeStatus?.hasFileInput && !liveScan.resumeStatus?.alreadyUploaded) {
    const pdfRes = await sendBackgroundMessage("FETCH_ACTIVE_RESUME_PDF", {
      company: liveScan?.jobContext?.company || lastExtractedJob?.company || "",
      jobTitle: liveScan?.jobContext?.jobTitle || lastExtractedJob?.title || "",
    });
    if (pdfRes.ok) {
      const attachRes = await sendTabMessage(
        tab.id,
        "FLOWFRU_AUTOFILL_ATTACH_RESUME",
        {
          base64Bytes: pdfRes.base64Bytes,
          filename: pdfRes.filename,
          forceReplace: false,
        },
        activeAtsFrameId
      );
      if (attachRes.ok && attachRes.status === "attached") {
        attachedPdf = true;
      }
    }
  }

  // Unified zero-cache in-flight EEO fill when explicitly opted in
  if (currentStatus?.consent?.eeoAutofillOptIn === true && liveScan.eeoFieldCount > 0) {
    const eeoRes = await sendBackgroundMessage("FETCH_EEO_IN_FLIGHT");
    if (eeoRes.ok && eeoRes.eeo) {
      let eeoTransient = eeoRes.eeo;
      const applyRes = await sendTabMessage(
        tab.id,
        "FLOWFRU_AUTOFILL_FILL_EEO",
        {
          eeoOptIn: true,
          eeo: eeoTransient,
          appendToUndoBatch: true,
        },
        activeAtsFrameId
      );
      eeoTransient = null;
      if (applyRes.ok) {
        filledEeoCount = applyRes.filledCount || 0;
        canUndo = canUndo || Boolean(applyRes.canUndo);
      }
    }
  }

  // Auto-draft open-ended questions when verified Career Memory and an AI Connection exist
  if (
    currentStatus?.hasVerifiedCareerMemory === true &&
    currentStatus?.hasByokKey === true &&
    (liveScan.openEndedQuestions?.length || 0) > 0
  ) {
    const emptyQuestions = liveScan.openEndedQuestions.filter(
      (q) => !String(q.currentValue || "").trim()
    );
    if (emptyQuestions.length > 0) {
      btnFillStep.textContent = "Auto-drafting answers…";
      const jobTitle = liveScan?.jobContext?.jobTitle || lastExtractedJob?.title || "";
      const company = liveScan?.jobContext?.company || lastExtractedJob?.company || "";
      const jobDescription =
        liveScan?.jobContext?.jobDescription || lastExtractedJob?.description || "";

      const draftResults = await Promise.all(
        emptyQuestions.map(async (q) => {
          const draftRes = await sendBackgroundMessage("DRAFT_OPEN_ENDED_ANSWER", {
            question: q.label,
            jobTitle,
            company,
            jobDescription,
            previousDraft: "",
            refinementInstruction: "",
            maxLength: q.maxLength,
          });
          if (draftRes && draftRes.ok && typeof draftRes.draft === "string" && draftRes.draft.trim()) {
            return { fieldId: q.fieldId, answer: draftRes.draft.trim() };
          }
          return null;
        })
      );

      const draftedAnswers = draftResults.filter(Boolean);
      if (draftedAnswers.length > 0) {
        const oeFillRes = await sendTabMessage(
          tab.id,
          "FLOWFRU_AUTOFILL_FILL_OPEN_ENDED",
          {
            answers: draftedAnswers,
            appendToUndoBatch: true,
          },
          activeAtsFrameId
        );
        if (oeFillRes && oeFillRes.ok) {
          autoDraftedOpenEndedCount = oeFillRes.filledCount || 0;
          canUndo = canUndo || Boolean(oeFillRes.canUndo);
          if (oeFillRes.scan) {
            renderAutofillScan(oeFillRes.scan);
          }
        }
      }
    }
  }

  btnFillStep.disabled = false;
  btnFillStep.textContent = "AutoFill";
  btnUndoAutofill.disabled = !canUndo;

  const summaryParts = [];
  if (totalFilled > 0) {
    summaryParts.push(`Filled ${totalFilled} field${totalFilled === 1 ? "" : "s"}`);
  }
  if (attachedPdf) summaryParts.push("attached resume PDF");
  if (filledEeoCount > 0) {
    summaryParts.push(`filled ${filledEeoCount} EEO field${filledEeoCount === 1 ? "" : "s"}`);
  }
  if (autoDraftedOpenEndedCount > 0) {
    summaryParts.push(
      `auto-drafted ${autoDraftedOpenEndedCount} open-ended answer${
        autoDraftedOpenEndedCount === 1 ? "" : "s"
      } for review`
    );
  }
  if (summaryParts.length === 0) {
    afNotice.textContent =
      (liveScan.openEndedQuestions?.length || 0) > 0
        ? "No standard fields on this step — review Open-Ended Questions below."
        : "No unfilled ATS fields detected on this step.";
  } else {
    afNotice.textContent = `${summaryParts.join(" · ")}${
      skippedEdits
        ? ` (kept ${skippedEdits} manual edit${skippedEdits === 1 ? "" : "s"})`
        : ""
    }. Final Submit is never clicked automatically.`;
  }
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

btnOpenSettings.addEventListener("click", () => {
  const baseUrl = getResolvedBaseUrl();
  openTab(`${baseUrl}/settings`);
});

if (btnCloseDrawer) {
  btnCloseDrawer.addEventListener("click", () => {
    void sendBackgroundMessage("CLOSE_DRAWER");
  });
}

if (btnStartBurble) {
  btnStartBurble.addEventListener("click", () => {
    const baseUrl = getResolvedBaseUrl();
    openTab(`${baseUrl}/memory`);
  });
}

btnDisconnectWipe.addEventListener("click", async () => {
  btnDisconnectWipe.disabled = true;
  btnDisconnectWipe.textContent = "Disconnecting…";

  const res = await sendBackgroundMessage("DISCONNECT_AND_WIPE");

  btnDisconnectWipe.disabled = false;
  btnDisconnectWipe.textContent = "Disconnect";

  if (res.ok) {
    lastSavedDashboardUrl = "";
    lastAutofillScan = null;
    await renderByStatus(res);
  }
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

if (btnSignInFlowFru) {
  btnSignInFlowFru.addEventListener("click", async () => {
    hide(connectError);
    const prep = await sendBackgroundMessage("PREPARE_AUTH_HANDOFF");
    const baseUrl = normalizeAppBaseUrl(prep?.appBaseUrl || getResolvedBaseUrl());
    openTab(`${baseUrl}/login`);
  });
}

if (btnSignUpFlowFru) {
  btnSignUpFlowFru.addEventListener("click", async () => {
    hide(connectError);
    const prep = await sendBackgroundMessage("PREPARE_AUTH_HANDOFF");
    const baseUrl = normalizeAppBaseUrl(prep?.appBaseUrl || getResolvedBaseUrl());
    openTab(`${baseUrl}/signup`);
  });
}

if (btnCheckConnection) {
  btnCheckConnection.addEventListener("click", async () => {
    hide(connectError);
    btnCheckConnection.disabled = true;
    btnCheckConnection.textContent = "Checking FlowFRU session…";
    const res = await sendBackgroundMessage("AUTO_CONNECT");
    btnCheckConnection.disabled = false;
    btnCheckConnection.textContent = "Already signed in? Check connection";
    if (!res.ok || !res.connected) {
      connectError.textContent =
        res.autoConnectResult?.error ||
        "No signed-in FlowFRU session found yet. Sign in to FlowFRU above and this panel will connect automatically.";
      show(connectError);
      return;
    }
    await renderByStatus(res);
  });
}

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
    res.dashboardUrl || `${getResolvedBaseUrl()}/dashboard`;

  if (res.status === "duplicate") {
    clipResultBadge.textContent = "Already Saved";
    clipResultBadge.className = "pill pill-sky";
    clipResultText.textContent = "This External Job is already in FlowFRU.";
  } else {
    clipResultBadge.textContent = "Created";
    clipResultBadge.className = "pill pill-emerald";
    clipResultText.textContent =
      "External Job saved privately to your External tab.";
  }

  show(clipResult);
});

btnOpenTailor.addEventListener("click", () => {
  if (!lastSavedDashboardUrl) return;
  openTab(lastSavedDashboardUrl);
});

if (btnCaptureWebAi) {
  btnCaptureWebAi.addEventListener("click", async () => {
    hide(webAiError);
    hide(webAiResult);

    const tab = await getActiveWebTab();
    const provider = tab ? detectWebAiProvider(tab.url || "") : null;
    if (!tab || !provider) {
      webAiError.textContent =
        "Switch to an active Gemini, ChatGPT, or Claude chat tab first.";
      show(webAiError);
      return;
    }

    btnCaptureWebAi.disabled = true;
    btnCaptureWebAi.textContent = "Uploading…";

    const captureRes = await sendBackgroundMessage("CAPTURE_WEB_AI", {
      tabId: tab.id,
    });
    const extracted = captureRes && captureRes.ok ? captureRes.extracted : null;

    if (!extracted || !extracted.ok) {
      btnCaptureWebAi.disabled = false;
      btnCaptureWebAi.textContent = "Finish and upload to your profile";
      webAiError.textContent =
        (extracted && extracted.error) ||
        "No valid closing JSON block was found in the latest AI response yet. Finish your chat until the AI outputs the closing JSON block, then try again.";
      show(webAiError);
      return;
    }

    if (!extracted.parsed || !extracted.parsed.tailoredResume) {
      btnCaptureWebAi.disabled = false;
      btnCaptureWebAi.textContent = "Finish and upload to your profile";
      webAiError.textContent =
        "No tailored CV JSON block (tailoredResume) was found in the latest AI response yet. Ask the AI to output the closing tailored resume JSON, then try again.";
      show(webAiError);
      return;
    }

    const uploadRes = await sendBackgroundMessage("UPLOAD_PENDING_TAILORED_CV", {
      tabId: tab.id,
      rawOutput: extracted.rawJson,
      sourceProvider: provider.id,
      sourceUrl: tab.url || "",
    });

    btnCaptureWebAi.disabled = false;
    btnCaptureWebAi.textContent = "Finish and upload to your profile";

    if (!uploadRes.ok) {
      webAiError.textContent =
        uploadRes.error || "Could not upload tailored CV to FlowFRU.";
      show(webAiError);
      return;
    }

    const flowFruOrigin = normalizeAppBaseUrl(
      uploadRes.appBaseUrl || getResolvedBaseUrl()
    );
    lastWebAiReviewUrl = `${flowFruOrigin}/dashboard`;

    const savedMessage = uploadRes.message || "CV info saved";
    const memoryCount = Number(uploadRes.memoryCount || 0);
    webAiResultBadge.textContent = savedMessage;
    webAiResultText.textContent =
      memoryCount > 0
        ? `${savedMessage} (+${memoryCount} Career Memory ${
            memoryCount === 1 ? "card" : "cards"
          }). Return to FlowFRU to confirm.`
        : `${savedMessage}. Return to FlowFRU to make it your Active Resume.`;
    show(webAiResult);
  });
}

if (btnReviewWebAi) {
  btnReviewWebAi.addEventListener("click", () => {
    if (!lastWebAiReviewUrl) return;
    openTab(lastWebAiReviewUrl);
  });
}

function resetTabScanState() {
  activeTabFrameIds = [];
  activeAtsFrameId = null;
  lastExtractedJob = null;
  lastAutofillScan = null;
}

// Listen for ATS step transitions, tab navigation relays, and automatic post-login connection broadcasts
const runtimeOnMessage =
  (extApi && extApi.runtime && extApi.runtime.onMessage) ||
  (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage);
if (runtimeOnMessage) {
  runtimeOnMessage.addListener((message) => {
    if (message && message.type === "FLOWFRU_STEP_CHANGED" && message.payload) {
      renderAutofillScan(message.payload, { showStepBanner: true });
    } else if (message && message.type === "FLOWFRU_EXTENSION_CONNECTED" && message.payload) {
      void renderByStatus(message.payload);
    } else if (message && message.type === "FLOWFRU_ACTIVE_TAB_UPDATED" && message.payload) {
      const targetId = isDrawerEmbedded && hostTabId !== null ? hostTabId : activeTabId;
      if (
        message.payload.tabId === targetId &&
        currentStatus?.connected &&
        (message.payload.status === "complete" || typeof message.payload.url === "string")
      ) {
        if (typeof message.payload.url === "string" && message.payload.url) {
          resetTabScanState();
        }
        void refreshActiveTabWorkspace();
      }
    } else if (message && message.type === "FLOWFRU_ACTIVE_TAB_ACTIVATED" && message.payload) {
      if (isDrawerEmbedded && hostTabId !== null && message.payload.tabId !== hostTabId) {
        return;
      }
      activeTabId = message.payload.tabId;
      resetTabScanState();
      if (currentStatus?.connected) {
        void refreshActiveTabWorkspace();
      }
    }
  });
}

// Keep workspace synchronized across tab switches and page navigations
const tabsOnActivated =
  (extApi && extApi.tabs && extApi.tabs.onActivated) ||
  (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.onActivated);
if (tabsOnActivated) {
  tabsOnActivated.addListener((activeInfo) => {
    if (isDrawerEmbedded && hostTabId !== null && activeInfo.tabId !== hostTabId) {
      return;
    }
    activeTabId = activeInfo.tabId;
    resetTabScanState();
    if (currentStatus?.connected) {
      void refreshActiveTabWorkspace();
    }
  });
}

const tabsOnUpdated =
  (extApi && extApi.tabs && extApi.tabs.onUpdated) ||
  (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.onUpdated);
if (tabsOnUpdated) {
  tabsOnUpdated.addListener((tabId, changeInfo) => {
    const targetId = isDrawerEmbedded && hostTabId !== null ? hostTabId : activeTabId;
    if (
      tabId === targetId &&
      currentStatus?.connected &&
      (changeInfo.status === "complete" || typeof changeInfo.url === "string")
    ) {
      if (typeof changeInfo.url === "string") {
        resetTabScanState();
      }
      void refreshActiveTabWorkspace();
    }
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (currentStatus?.consent?.consentAccepted && !currentStatus.connected) {
    void init();
  } else if (currentStatus?.connected) {
    void refreshActiveTabWorkspace();
  }
});

async function init() {
  if (typeof window !== "undefined" && window.self !== window.top) {
    isDrawerEmbedded = true;
    show(btnCloseDrawer);
  }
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
