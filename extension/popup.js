/**
 * FlowFRU Browser Extension — Popup UI Controller
 *
 * Manages:
 *  1. First-open Privacy Consent screen (EEO Response opt-in OFF by default).
 *  2. 1-click /profile connection shortcut + manual Extension Token pairing.
 *  3. Disconnect & Wipe RAM control.
 *  4. On-demand Job Posting clipping via chrome.scripting.executeScript and
 *     "Open & Tailor in FlowFRU →" web-app handoff.
 *
 * Strictly zero CV editing/tailoring UI, zero PII in local storage, and zero
 * console logging.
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

const btnOpenProfileConnect = $("btn-open-profile-connect");
const formConnect = $("form-connect");
const inputAppBaseUrl = $("input-app-base-url");
const inputExtensionToken = $("input-extension-token");
const connectError = $("connect-error");
const btnConnectToken = $("btn-connect-token");

const statusEmail = $("status-email");
const statusResume = $("status-resume");
const statusEeoBadge = $("status-eeo-badge");

const clipSourceBadge = $("clip-source-badge");
const clipPageNotice = $("clip-page-notice");
const btnRescanJob = $("btn-rescan-job");
const formClipJob = $("form-clip-job");
const clipTitle = $("clip-title");
const clipCompany = $("clip-company");
const clipLocation = $("clip-location");
const clipPostedAt = $("clip-posted-at");
const clipUrl = $("clip-url");
const clipDescription = $("clip-description");
const clipError = $("clip-error");
const btnSaveJob = $("btn-save-job");

const clipResult = $("clip-result");
const clipResultBadge = $("clip-result-badge");
const clipResultText = $("clip-result-text");
const btnOpenTailor = $("btn-open-tailor");

let currentStatus = null;
let lastExtractedSource = "extension";
let lastSavedDashboardUrl = "";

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

function sendBackgroundMessage(type, payload = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, payload }, (response) => {
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          error: chrome.runtime.lastError.message || "Extension service worker unavailable.",
        });
        return;
      }
      resolve(response || { ok: false, error: "Empty response from extension background." });
    });
  });
}

function updateEeoUi(enabled) {
  settingsEeoOptIn.checked = Boolean(enabled);
  statusEeoBadge.textContent = enabled ? "EEO: OPT-IN" : "EEO: OFF";
  statusEeoBadge.className = enabled ? "pill pill-sky" : "pill pill-muted";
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
    clipSourceBadge.textContent = "Manual entry mode";
    clipPageNotice.textContent =
      "No active web tab detected. You can fill in the Job Posting details below.";
    show(clipPageNotice);
    return;
  }

  const tabUrl = tab.url || "";
  if (
    !tabUrl ||
    tabUrl.startsWith("chrome://") ||
    tabUrl.startsWith("edge://") ||
    tabUrl.startsWith("about:") ||
    tabUrl.startsWith("chrome-extension://")
  ) {
    clipSourceBadge.textContent = "Restricted browser page";
    clipPageNotice.textContent =
      "Browser internal pages cannot be scanned. Open a Job Posting page (LinkedIn, Indeed, Greenhouse, Lever, Workday, etc.) to auto-extract.";
    show(clipPageNotice);
    return;
  }

  let results = null;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractJobPostingFromPage,
    });
  } catch {
    clipSourceBadge.textContent = "Manual entry fallback";
    clipPageNotice.textContent =
      "Could not inspect this tab automatically. Review or complete the Job Posting fields below.";
    show(clipPageNotice);
    clipUrl.value = tabUrl;
    return;
  }

  const extracted = results && results[0] ? results[0].result : null;
  if (!extracted) {
    clipSourceBadge.textContent = "No structured metadata detected";
    clipUrl.value = tabUrl;
    return;
  }

  clipTitle.value = extracted.title || "";
  clipCompany.value = extracted.company || "";
  clipLocation.value = extracted.location || "";
  clipPostedAt.value = extracted.postedAt || "";
  clipUrl.value = extracted.url || tabUrl;
  clipDescription.value = extracted.description || "";
  lastExtractedSource = extracted.source || "extension";

  const methodLabel =
    extracted.method === "json-ld"
      ? "schema.org JSON-LD"
      : extracted.method === "site-dom"
        ? "live site DOM"
        : extracted.method === "opengraph"
          ? "OpenGraph meta"
          : "page heuristics";

  clipSourceBadge.textContent = `${lastExtractedSource} · via ${methodLabel}`;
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
  await scanActiveTabJobPosting();
}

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

btnOpenProfileConnect.addEventListener("click", () => {
  const baseUrl = normalizeAppBaseUrl(inputAppBaseUrl.value);
  chrome.tabs.create({ url: `${baseUrl}/profile#extension-connection` });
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
    await renderByStatus(res);
  }
});

btnRescanJob.addEventListener("click", () => {
  void scanActiveTabJobPosting();
});

formClipJob.addEventListener("submit", async (event) => {
  event.preventDefault();
  hide(clipError);
  hide(clipResult);

  const built = buildClipJobPayload(
    { source: lastExtractedSource },
    {
      title: clipTitle.value,
      company: clipCompany.value,
      location: clipLocation.value,
      postedAt: clipPostedAt.value,
      url: clipUrl.value,
      description: clipDescription.value,
      source: lastExtractedSource,
    }
  );

  if (!built.ok) {
    clipError.textContent = built.error;
    show(clipError);
    return;
  }

  btnSaveJob.disabled = true;
  btnSaveJob.textContent = "Saving to FlowFRU…";

  const res = await sendBackgroundMessage("CLIP_JOB", built.payload);

  btnSaveJob.disabled = false;
  btnSaveJob.textContent = "Save to FlowFRU";

  if (!res.ok) {
    clipError.textContent = res.error || "Could not save Job Posting.";
    show(clipError);
    return;
  }

  lastSavedDashboardUrl =
    res.dashboardUrl ||
    `${currentStatus?.appBaseUrl || "http://localhost:3000"}/dashboard`;

  if (res.status === "duplicate") {
    clipResultBadge.textContent = "Already Saved";
    clipResultBadge.className = "pill pill-sky";
    clipResultText.textContent = "This Job Posting is already in FlowFRU.";
  } else {
    clipResultBadge.textContent = "Created";
    clipResultBadge.className = "pill pill-emerald";
    clipResultText.textContent = "Job Posting saved to your FlowFRU feed.";
  }

  show(clipResult);
});

btnOpenTailor.addEventListener("click", () => {
  if (!lastSavedDashboardUrl) return;
  chrome.tabs.create({ url: lastSavedDashboardUrl });
});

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
