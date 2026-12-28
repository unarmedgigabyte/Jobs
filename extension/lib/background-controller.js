/**
 * FlowFRU Browser Extension — Background Service Worker Controller (ADR-0009)
 *
 * Pure testable message router handling:
 *  - Privacy consent gate + immediate post-consent auto-connect
 *  - All-route same-origin FlowFRU connect bridge auto-pairing (bypassing
 *    cross-origin SameSite=Lax cookie blocks) + direct auto-connect fallback
 *  - Dynamic origin detection across localhost, 127.0.0.1, flowfru.com,
 *    *.flowfru.com, and *.vercel.app (defaulting to https://flowfru.com)
 *  - Right-docked Shadow DOM drawer toggling + restricted-page toolbar popup fallback
 *  - Active-tab resolution across tab switches, RAM-cached Candidate Profile,
 *    zero-cache EEO, Job Posting clipping, and Web AI capture import
 */

import {
  attemptSilentAutoConnect,
  clipJobToFlowFru,
  connectWithToken,
  draftOpenEndedAnswer,
  fetchActiveResumePdf,
  fetchEeoResponseInFlight,
  getCandidateProfileWithSessionCache,
  importWebAiCapture,
  learnOpenEndedAnswer,
  uploadPendingTailoredCv,
  verifyExtensionHealth,
} from "./api-client.js";
import {
  clearPendingConnectHandoffSession,
  clearPendingWebAiPaste,
  disconnectAndWipe,
  ensureTrustedSessionAccessLevel,
  getConnectionConfig,
  getConsentState,
  getPendingConnectHandoffSession,
  getPendingWebAiPaste,
  getWebAiTabSession,
  normalizeAppBaseUrl,
  saveConnectionConfig,
  saveConsentState,
  savePendingConnectHandoffSession,
  savePendingWebAiPaste,
  saveWebAiTabSession,
  setEeoAutofillOptIn,
} from "./storage.js";
import {
  DEFAULT_FLOWFRU_ORIGIN,
  extractFlowFruOrigin,
  extractOrigin,
  isAllowedFlowFruOrigin,
  isRestrictedBrowserUrl,
  sendRuntimeMessageSafe,
  sendTabMessageSafe,
} from "./flowfru-origin.js";
import {
  extractJobPostingFromPage,
  mergeExtractedJobFrames,
} from "./clipper.js";
import {
  detectWebAiProvider,
  extractWebAiOutputFromPage,
  getWebAiProviderUrl,
  pastePromptIntoWebAiPage,
} from "./web-ai-capture.js";

const AUTOFILL_RUNTIME_FILES = [
  "lib/normalize.js",
  "lib/ats-adapters.js",
  "lib/autofill-engine.js",
  "lib/open-ended-overlay.js",
  "autofill-runtime.js",
];

/**
 * @param {{ chromeApi?: any, fetchImpl?: any, now?: () => Date }} [options]
 */
export function createBackgroundController(options = {}) {
  const { chromeApi, fetchImpl, now = () => new Date() } = options;
  const deps = { chromeApi, fetchImpl, now };
  let suppressAutoConnect = false;
  const pasteInFlightByTab = new Set();
  const pendingExternalScanTabs = new Set();

  async function findOpenFlowFruTabs() {
    if (!chromeApi?.tabs?.query) return [];
    try {
      const tabs = await chromeApi.tabs.query({});
      const matches = [];
      for (const tab of tabs || []) {
        const origin = extractFlowFruOrigin(tab?.url || "");
        if (!origin) continue;
        matches.push({
          id: typeof tab.id === "number" ? tab.id : null,
          url: tab.url || "",
          origin,
          active: tab.active === true,
        });
      }
      // Prioritize currently active FlowFRU tabs first
      matches.sort((a, b) => Number(b.active) - Number(a.active));
      return matches;
    } catch {
      return [];
    }
  }

  async function detectOpenFlowFruOrigin() {
    const tabs = await findOpenFlowFruTabs();
    return tabs.length > 0 ? tabs[0].origin : null;
  }

  async function resolveEffectiveAppBaseUrl(explicitBaseUrl, storedConfig) {
    if (typeof explicitBaseUrl === "string" && explicitBaseUrl.trim()) {
      return normalizeAppBaseUrl(explicitBaseUrl);
    }
    const openOrigin = await detectOpenFlowFruOrigin();
    if (openOrigin) {
      return openOrigin;
    }
    if (storedConfig?.hasStoredAppBaseUrl && storedConfig?.appBaseUrl) {
      return normalizeAppBaseUrl(storedConfig.appBaseUrl);
    }
    return DEFAULT_FLOWFRU_ORIGIN;
  }

  async function tryAutoConnectViaTabBridge() {
    const flowFruTabs = await findOpenFlowFruTabs();
    if (flowFruTabs.length === 0) return null;
    if (!chromeApi?.tabs || typeof chromeApi.tabs.sendMessage !== "function") {
      return null;
    }

    let lastFailure = null;
    for (const tab of flowFruTabs) {
      if (tab.id === null) continue;

      let bridgeRes = await sendTabMessageSafe(chromeApi, tab.id, {
        type: "FLOWFRU_BRIDGE_AUTO_CONNECT",
      });

      // If content script wasn't injected yet (tab open before install), inject once and retry
      if (
        (!bridgeRes || (!bridgeRes.ok && !bridgeRes.code)) &&
        chromeApi?.scripting &&
        typeof chromeApi.scripting.executeScript === "function"
      ) {
        try {
          await chromeApi.scripting.executeScript({
            target: { tabId: tab.id },
            files: ["connect-bridge.js"],
          });
          bridgeRes = await sendTabMessageSafe(chromeApi, tab.id, {
            type: "FLOWFRU_BRIDGE_AUTO_CONNECT",
          });
        } catch {
          // Ignore injection error and fall through
        }
      }

      if (bridgeRes && bridgeRes.ok && bridgeRes.token) {
        const connected = await connectWithToken(deps, {
          appBaseUrl: bridgeRes.appBaseUrl || tab.origin,
          token: bridgeRes.token,
        });
        if (connected.ok) {
          return {
            ok: true,
            autoConnected: true,
            via: "tab-bridge",
            appBaseUrl: connected.appBaseUrl,
            health: connected.health,
          };
        }
        lastFailure = connected;
      } else if (bridgeRes && bridgeRes.code === "NOT_SIGNED_IN") {
        lastFailure = bridgeRes;
      }
    }

    return lastFailure;
  }

  async function attemptAutoConnect(explicitBaseUrl) {
    const consent = await getConsentState(chromeApi);
    if (!consent.consentAccepted) {
      return {
        ok: false,
        code: "CONSENT_REQUIRED",
        error: "Complete the first-open privacy consent screen before using FlowFRU.",
      };
    }

    const tabBridgeResult = await tryAutoConnectViaTabBridge();
    if (tabBridgeResult && tabBridgeResult.ok) {
      return tabBridgeResult;
    }

    const config = await getConnectionConfig(chromeApi);
    const detectedOrigin = await resolveEffectiveAppBaseUrl(explicitBaseUrl, config);
    return attemptSilentAutoConnect(deps, { appBaseUrl: detectedOrigin });
  }

  async function broadcastUiMessage(message) {
    if (!chromeApi?.runtime || typeof chromeApi.runtime.sendMessage !== "function") {
      return;
    }
    try {
      await sendRuntimeMessageSafe(chromeApi, message);
    } catch {
      // No open popup/drawer listener — ignore cleanly
    }
  }

  async function notifyConnectedUi(status) {
    return broadcastUiMessage({
      type: "FLOWFRU_EXTENSION_CONNECTED",
      payload: status,
    });
  }

  async function resolveTabTarget(payload = {}, sender = {}) {
    const resolved = await resolveActiveTab(sender);
    const explicitTabId = typeof payload.tabId === "number" ? payload.tabId : null;
    if (explicitTabId !== null) {
      if (resolved.tab && resolved.tab.id === explicitTabId) {
        return resolved.tab;
      }
      if (chromeApi?.tabs && typeof chromeApi.tabs.get === "function") {
        try {
          const fetched = await Promise.resolve(chromeApi.tabs.get(explicitTabId));
          if (fetched && typeof fetched.id === "number") {
            return {
              id: fetched.id,
              url: fetched.url || payload.tabUrl || "",
              title: fetched.title || "",
              windowId: fetched.windowId ?? null,
            };
          }
        } catch {
          // Fall back to payload url
        }
      }
      return {
        id: explicitTabId,
        url: typeof payload.tabUrl === "string" ? payload.tabUrl : "",
        title: "",
        windowId: null,
      };
    }
    return resolved.tab;
  }

  async function executeScriptWithFrameFallback(tabId, baseDetails) {
    if (!chromeApi?.scripting || typeof chromeApi.scripting.executeScript !== "function") {
      throw new Error("Extension scripting API is unavailable.");
    }
    try {
      return await Promise.resolve(
        chromeApi.scripting.executeScript({
          ...baseDetails,
          target: { tabId, allFrames: true },
        })
      );
    } catch (allFramesErr) {
      return await Promise.resolve(
        chromeApi.scripting.executeScript({
          ...baseDetails,
          target: { tabId },
        })
      ).catch(() => {
        throw allFramesErr;
      });
    }
  }

  async function handleOpenTab(payload = {}) {
    const rawUrl = typeof payload.url === "string" ? payload.url.trim() : "";
    if (!rawUrl || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
      return {
        ok: false,
        code: "INVALID_URL",
        error: "Valid http(s) URL is required.",
      };
    }
    if (!chromeApi?.tabs || typeof chromeApi.tabs.create !== "function") {
      return {
        ok: false,
        code: "TABS_UNAVAILABLE",
        error: "Extension tabs API is unavailable.",
      };
    }
    try {
      const created = await Promise.resolve(
        chromeApi.tabs.create({ url: rawUrl, active: payload.active !== false })
      );
      return {
        ok: true,
        tabId: typeof created?.id === "number" ? created.id : null,
        url: rawUrl,
      };
    } catch (err) {
      return {
        ok: false,
        code: "TAB_CREATE_FAILED",
        error: err instanceof Error ? err.message : "Could not open tab.",
      };
    }
  }

  async function handleOpenExternalJobForScan(payload = {}, sender = {}) {
    const senderUrl = sender?.url || sender?.tab?.url || "";
    const senderOrigin = extractOrigin(senderUrl);
    if (!senderOrigin || !isAllowedFlowFruOrigin(senderOrigin)) {
      return {
        ok: false,
        handled: false,
        code: "ORIGIN_MISMATCH",
        error: "External Job scan handoff is only accepted from an authorized FlowFRU origin.",
      };
    }

    const opened = await handleOpenTab({ url: payload.url, active: true });
    if (!opened.ok || typeof opened.tabId !== "number") {
      return { ...opened, handled: false };
    }

    pendingExternalScanTabs.add(opened.tabId);
    return {
      ok: true,
      handled: true,
      tabId: opened.tabId,
      url: opened.url,
    };
  }

  async function handleScanJobPosting(payload = {}, sender = {}) {
    const tab = await resolveTabTarget(payload, sender);
    if (!tab || typeof tab.id !== "number") {
      return {
        ok: false,
        code: "NO_ACTIVE_TAB",
        error: "Open a Job Posting page to scan.",
      };
    }

    const tabUrl = tab.url || "";
    if (isRestrictedBrowserUrl(tabUrl)) {
      return {
        ok: false,
        code: "RESTRICTED_URL",
        tab,
        error: "Browser internal pages cannot be scanned. Open a Job Posting page to scan and save.",
      };
    }

    try {
      const results = await executeScriptWithFrameFallback(tab.id, {
        func: extractJobPostingFromPage,
      });
      const extracted = mergeExtractedJobFrames(results, tabUrl);
      return {
        ok: true,
        tab,
        extracted,
        frameCount: Array.isArray(results) ? results.length : 0,
      };
    } catch (err) {
      return {
        ok: false,
        code: "SCAN_FAILED",
        tab,
        error:
          err instanceof Error && err.message
            ? err.message
            : "Could not inspect this tab automatically. Try reloading the job page and clicking again.",
      };
    }
  }

  async function handleInjectAutofillRuntime(payload = {}, sender = {}) {
    const tab = await resolveTabTarget(payload, sender);
    if (!tab || typeof tab.id !== "number") {
      return {
        ok: false,
        code: "NO_ACTIVE_TAB",
        frameIds: [],
        error: "Open an employer ATS form tab to run Application Autofill.",
      };
    }

    if (isRestrictedBrowserUrl(tab.url || "")) {
      return {
        ok: false,
        code: "RESTRICTED_URL",
        frameIds: [],
        error: "Restricted or non-web tab cannot be autofilled.",
      };
    }

    if (!chromeApi?.scripting || typeof chromeApi.scripting.executeScript !== "function") {
      return {
        ok: false,
        code: "SCRIPTING_UNAVAILABLE",
        frameIds: [],
        error: "Extension scripting API is unavailable.",
      };
    }

    // Best-effort MAIN-world ATS framework bridge (React-Select Fiber, Workday, Ashby, Oracle, SAP)
    try {
      await executeScriptWithFrameFallback(tab.id, {
        world: "MAIN",
        files: ["lib/main-world-bridge.js"],
      });
    } catch {
      // Fall back gracefully if browser version restricts MAIN world injection
    }

    try {
      const results = await executeScriptWithFrameFallback(tab.id, {
        files: AUTOFILL_RUNTIME_FILES,
      });
      const frameIds = Array.isArray(results)
        ? results
            .map((r) => r?.frameId)
            .filter((id) => typeof id === "number")
        : [];
      return {
        ok: true,
        tabId: tab.id,
        frameIds: frameIds.length > 0 ? Array.from(new Set(frameIds)) : [0],
      };
    } catch (err) {
      return {
        ok: false,
        code: "INJECT_FAILED",
        frameIds: [],
        error:
          err instanceof Error && err.message
            ? err.message
            : "Could not inspect this tab for ATS form fields.",
      };
    }
  }

  async function handleSendTabMessage(payload = {}, sender = {}) {
    const messageType = typeof payload.messageType === "string" ? payload.messageType : "";
    if (!messageType.startsWith("FLOWFRU_AUTOFILL_")) {
      return {
        ok: false,
        code: "FORBIDDEN_TAB_MESSAGE",
        error: "Unsupported tab message type.",
      };
    }

    const tab = await resolveTabTarget(payload, sender);
    if (!tab || typeof tab.id !== "number") {
      return {
        ok: false,
        code: "NO_ACTIVE_TAB",
        error: "No active ATS tab available.",
      };
    }

    const frameOptions =
      typeof payload.frameId === "number" ? { frameId: payload.frameId } : undefined;

    return sendTabMessageSafe(
      chromeApi,
      tab.id,
      { type: messageType, payload: payload.messagePayload ?? {} },
      frameOptions
    );
  }

  async function handleCaptureWebAi(payload = {}, sender = {}) {
    const tab = await resolveTabTarget(payload, sender);
    if (!tab || typeof tab.id !== "number") {
      return {
        ok: false,
        code: "NO_ACTIVE_TAB",
        error: "Switch to an active Gemini, ChatGPT, or Claude chat tab first.",
      };
    }
    if (!chromeApi?.scripting || typeof chromeApi.scripting.executeScript !== "function") {
      return {
        ok: false,
        code: "SCRIPTING_UNAVAILABLE",
        error: "Extension scripting API is unavailable.",
      };
    }
    try {
      const results = await Promise.resolve(
        chromeApi.scripting.executeScript({
          target: { tabId: tab.id },
          func: extractWebAiOutputFromPage,
        })
      );
      const extracted = Array.isArray(results) && results[0] ? results[0].result : null;
      return { ok: true, tab, extracted };
    } catch (err) {
      return {
        ok: false,
        code: "CAPTURE_FAILED",
        error: err instanceof Error ? err.message : "Could not read Web AI tab output.",
      };
    }
  }

  async function buildStatusResponse() {
    const [consent, config, pendingHandoff, openOrigin] = await Promise.all([
      getConsentState(chromeApi),
      getConnectionConfig(chromeApi),
      getPendingConnectHandoffSession(chromeApi),
      detectOpenFlowFruOrigin(),
    ]);

    const resolvedAppBaseUrl = config.extensionToken
      ? config.appBaseUrl
      : openOrigin ||
        (config.hasStoredAppBaseUrl ? config.appBaseUrl : DEFAULT_FLOWFRU_ORIGIN);

    return {
      ok: true,
      consent,
      connected: Boolean(config.extensionToken),
      appBaseUrl: config.appBaseUrl,
      resolvedAppBaseUrl,
      maskedEmail: config.maskedEmail,
      activeResumeTitle: config.activeResumeTitle,
      tokenPrefix: config.tokenPrefix,
      tokenLabel: config.tokenLabel,
      hasByokKey: config.hasByokKey,
      hasVerifiedCareerMemory: config.hasVerifiedCareerMemory,
      hasPendingHandoff: Boolean(pendingHandoff?.token),
      pendingHandoffBaseUrl: pendingHandoff?.appBaseUrl ?? null,
    };
  }

  async function resolveActiveTab(sender = {}) {
    if (sender?.tab && typeof sender.tab.id === "number") {
      return {
        tab: {
          id: sender.tab.id,
          url: sender.tab.url || "",
          title: sender.tab.title || "",
          windowId: sender.tab.windowId ?? null,
        },
        isDrawerEmbedded: true,
      };
    }

    if (!chromeApi?.tabs?.query) {
      return { tab: null, isDrawerEmbedded: false };
    }

    try {
      const tabs = await chromeApi.tabs.query({ active: true, currentWindow: true });
      const first = Array.isArray(tabs) ? tabs[0] : null;
      if (!first || typeof first.id !== "number") {
        return { tab: null, isDrawerEmbedded: false };
      }
      return {
        tab: {
          id: first.id,
          url: first.url || "",
          title: first.title || "",
          windowId: first.windowId ?? null,
        },
        isDrawerEmbedded: false,
      };
    } catch {
      return { tab: null, isDrawerEmbedded: false };
    }
  }

  async function setTabPopupSafe(tabId, popup) {
    if (!chromeApi?.action || typeof chromeApi.action.setPopup !== "function") return;
    try {
      const details = typeof tabId === "number" ? { tabId, popup } : { popup };
      await Promise.resolve(chromeApi.action.setPopup(details));
    } catch {
      // Ignore setPopup errors on closed or restricted tabs
    }
  }

  async function openPopupFallback(tabId, reason) {
    await setTabPopupSafe(tabId, "popup.html");
    if (chromeApi?.action && typeof chromeApi.action.openPopup === "function") {
      try {
        await Promise.resolve(chromeApi.action.openPopup());
      } catch {
        // Firefox < 127 or non-gesture contexts rely on setPopup on next click
      }
    }
    return {
      ok: true,
      mode: "popup-fallback",
      reason,
    };
  }

  async function syncActionPopupForTab(tab) {
    if (!tab || typeof tab.id !== "number") return;
    const restricted = isRestrictedBrowserUrl(tab.url || "");
    await setTabPopupSafe(tab.id, restricted ? "popup.html" : "");
  }

  async function attemptPendingWebAiPasteForTab(tabId, tabUrl = "") {
    if (typeof tabId !== "number") {
      return { ok: false, skipped: true, reason: "invalid-tab-id" };
    }
    if (pasteInFlightByTab.has(tabId)) {
      return { ok: false, skipped: true, reason: "in-flight" };
    }

    const pending = await getPendingWebAiPaste(chromeApi, tabId, now);
    if (!pending || !pending.prompt) {
      return { ok: false, skipped: true, reason: "no-pending-paste" };
    }

    if (tabUrl) {
      const detected = detectWebAiProvider(tabUrl);
      if (!detected || (pending.provider && detected.id !== pending.provider)) {
        return { ok: false, skipped: true, reason: "provider-url-mismatch" };
      }
    }

    if (!chromeApi?.scripting || typeof chromeApi.scripting.executeScript !== "function") {
      return {
        ok: false,
        pasted: false,
        code: "SCRIPTING_UNAVAILABLE",
        error: "Extension scripting API is unavailable for prompt auto-paste.",
      };
    }

    pasteInFlightByTab.add(tabId);
    try {
      const results = await chromeApi.scripting.executeScript({
        target: { tabId },
        func: pastePromptIntoWebAiPage,
        args: [pending.prompt, { provider: pending.provider }],
      });
      const outcome = Array.isArray(results) && results[0] ? results[0].result : null;
      if (outcome && outcome.ok === true && outcome.pasted === true) {
        await clearPendingWebAiPaste(chromeApi, tabId);
        return outcome;
      }
      return (
        outcome || {
          ok: false,
          pasted: false,
          error: "Could not paste prompt into Web AI composer.",
        }
      );
    } catch (err) {
      return {
        ok: false,
        pasted: false,
        error: err instanceof Error ? err.message : "Could not inject Web AI paste script.",
      };
    } finally {
      pasteInFlightByTab.delete(tabId);
    }
  }

  async function handleTabActivated(activeInfo = {}) {
    if (typeof activeInfo?.tabId !== "number") return;
    await broadcastUiMessage({
      type: "FLOWFRU_ACTIVE_TAB_ACTIVATED",
      payload: {
        tabId: activeInfo.tabId,
        windowId: activeInfo.windowId ?? null,
      },
    });
  }

  async function handleTabUpdated(tabId, changeInfo = {}, tab = null) {
    if (tab && (typeof changeInfo.url === "string" || changeInfo.status === "complete")) {
      await syncActionPopupForTab(tab);
    }

    if (typeof changeInfo.url === "string" || changeInfo.status === "complete") {
      void broadcastUiMessage({
        type: "FLOWFRU_ACTIVE_TAB_UPDATED",
        payload: {
          tabId,
          url: changeInfo.url || tab?.url || "",
          status: changeInfo.status || tab?.status || "",
        },
      });
    }

    if (changeInfo?.status === "complete" && pendingExternalScanTabs.has(tabId)) {
      pendingExternalScanTabs.delete(tabId);
      if (tab && !isRestrictedBrowserUrl(tab.url || "")) {
        void toggleDrawerForTab(tab);
      }
    }

    if (changeInfo?.status === "complete" || tab?.status === "complete") {
      return attemptPendingWebAiPasteForTab(tabId, tab?.url || changeInfo?.url || "");
    }
    return { ok: false, skipped: true, reason: "not-complete" };
  }

  async function handleLaunchWebAiPrompt(payload = {}, sender = {}) {
    const senderUrl = sender?.url || sender?.tab?.url || "";
    const senderOrigin = extractOrigin(senderUrl);
    if (!senderOrigin || !isAllowedFlowFruOrigin(senderOrigin)) {
      return {
        ok: false,
        handled: false,
        code: "ORIGIN_MISMATCH",
        error: "Web AI launch is only accepted from an authorized FlowFRU origin.",
      };
    }

    const [consent, config] = await Promise.all([
      getConsentState(chromeApi),
      getConnectionConfig(chromeApi),
    ]);
    if (!consent.consentAccepted) {
      return {
        ok: false,
        handled: false,
        code: "CONSENT_REQUIRED",
        error: "Complete extension privacy consent before launching Web AI.",
      };
    }
    if (!config.extensionToken) {
      return {
        ok: false,
        handled: false,
        code: "NOT_CONNECTED",
        error: "Connect the FlowFRU Browser Extension to auto-paste prompts.",
      };
    }

    const provider =
      typeof payload.provider === "string" ? payload.provider.trim().toLowerCase() : "";
    const prompt = typeof payload.prompt === "string" ? payload.prompt : "";
    const targetUrl = getWebAiProviderUrl(provider, payload.providerUrl);
    if (!targetUrl || !prompt.trim()) {
      return {
        ok: false,
        handled: false,
        code: "INVALID_PAYLOAD",
        error: "Valid Web AI provider and prompt text are required.",
      };
    }

    if (!chromeApi?.tabs || typeof chromeApi.tabs.create !== "function") {
      return {
        ok: false,
        handled: false,
        code: "TABS_UNAVAILABLE",
        error: "Extension tabs API is unavailable.",
      };
    }

    let createdTab;
    try {
      createdTab = await Promise.resolve(
        chromeApi.tabs.create({ url: targetUrl, active: true })
      );
    } catch (err) {
      return {
        ok: false,
        handled: false,
        code: "TAB_CREATE_FAILED",
        error: err instanceof Error ? err.message : "Could not open Web AI tab.",
      };
    }

    const tabId = typeof createdTab?.id === "number" ? createdTab.id : null;
    if (tabId === null) {
      return {
        ok: false,
        handled: false,
        code: "TAB_CREATE_FAILED",
        error: "Created Web AI tab did not return a tab id.",
      };
    }

    await Promise.all([
      saveWebAiTabSession(
        chromeApi,
        tabId,
        {
          provider,
          depth: payload.depth,
          baseProfileId: payload.baseProfileId,
          selectedKeywords: Array.isArray(payload.selectedKeywords)
            ? payload.selectedKeywords
            : [],
          job: payload.job,
          appBaseUrl: senderOrigin,
        },
        now
      ),
      savePendingWebAiPaste(chromeApi, tabId, { provider, prompt }, now),
    ]);

    if (createdTab.status === "complete") {
      void attemptPendingWebAiPasteForTab(tabId, createdTab.url || targetUrl);
    }

    return {
      ok: true,
      handled: true,
      requestId: typeof payload.requestId === "string" ? payload.requestId : null,
      tabId,
      provider,
      url: targetUrl,
    };
  }

  async function toggleDrawerForTab(tab) {
    const tabId = typeof tab?.id === "number" ? tab.id : null;
    const tabUrl = typeof tab?.url === "string" ? tab.url : "";

    if (tabId === null || isRestrictedBrowserUrl(tabUrl)) {
      return openPopupFallback(tabId, "restricted-url");
    }

    await setTabPopupSafe(tabId, "");

    const existingToggle = await sendTabMessageSafe(chromeApi, tabId, {
      type: "FLOWFRU_DRAWER_TOGGLE",
    });
    if (existingToggle && existingToggle.ok) {
      return {
        ok: true,
        mode: "right-drawer",
        dockSide: "right",
        open: existingToggle.open === true,
      };
    }

    if (!chromeApi?.scripting || typeof chromeApi.scripting.executeScript !== "function") {
      return openPopupFallback(tabId, "injection-unavailable");
    }

    try {
      await chromeApi.scripting.executeScript({
        target: { tabId },
        files: ["drawer-host.js"],
      });
    } catch {
      return openPopupFallback(tabId, "injection-blocked");
    }

    const opened = await sendTabMessageSafe(chromeApi, tabId, {
      type: "FLOWFRU_DRAWER_OPEN",
    });
    if (!opened || !opened.ok) {
      return openPopupFallback(tabId, "drawer-open-failed");
    }

    return {
      ok: true,
      mode: "right-drawer",
      dockSide: "right",
      open: opened.open !== false,
    };
  }

  async function handleMessage(message, sender = {}) {
    await ensureTrustedSessionAccessLevel(chromeApi);

    const type = message?.type;
    const payload = message?.payload ?? {};

    switch (type) {
      case "GET_STATUS": {
        const [consent, config, pendingHandoff] = await Promise.all([
          getConsentState(chromeApi),
          getConnectionConfig(chromeApi),
          getPendingConnectHandoffSession(chromeApi),
        ]);

        if (consent.consentAccepted) {
          if (config.extensionToken) {
            const health = await verifyExtensionHealth(deps, {
              appBaseUrl: config.appBaseUrl,
              token: config.extensionToken,
            });
            if (!health.ok && health.code === "UNAUTHORIZED") {
              await disconnectAndWipe(chromeApi);
            } else if (health.ok && health.health) {
              await saveConnectionConfig(chromeApi, {
                hasByokKey: health.health.hasByokKey,
                hasVerifiedCareerMemory: health.health.hasVerifiedCareerMemory,
                activeResumeTitle: health.health.activeResumeTitle,
                maskedEmail: health.health.maskedEmail,
              });
            }
          } else if (!suppressAutoConnect && !pendingHandoff?.token) {
            await attemptAutoConnect(payload.appBaseUrl);
          }
        }
        return buildStatusResponse();
      }

      case "AUTO_CONNECT": {
        suppressAutoConnect = false;
        const result = await attemptAutoConnect(payload.appBaseUrl);
        const status = await buildStatusResponse();
        return { ...status, autoConnectResult: result };
      }

      case "PREPARE_AUTH_HANDOFF": {
        suppressAutoConnect = false;
        const config = await getConnectionConfig(chromeApi);
        const appBaseUrl = await resolveEffectiveAppBaseUrl(
          payload.appBaseUrl,
          config
        );
        return { ok: true, appBaseUrl };
      }

      case "SHOULD_AUTO_PAIR": {
        const senderUrl = sender?.url || sender?.tab?.url || payload.appBaseUrl || "";
        const senderOrigin = extractOrigin(senderUrl);
        if (!senderOrigin || !isAllowedFlowFruOrigin(senderOrigin)) {
          return { ok: true, shouldPair: false };
        }
        const [consent, config] = await Promise.all([
          getConsentState(chromeApi),
          getConnectionConfig(chromeApi),
        ]);
        const shouldPair =
          consent.consentAccepted === true &&
          !config.extensionToken &&
          !suppressAutoConnect;
        return { ok: true, shouldPair };
      }

      case "SAVE_CONSENT": {
        suppressAutoConnect = false;
        const consent = await saveConsentState(chromeApi, {
          consentAccepted: payload.consentAccepted === true,
          eeoAutofillOptIn: payload.eeoAutofillOptIn === true,
          now,
        });

        let connectResult = null;
        let autoConnectResult = null;
        if (consent.consentAccepted) {
          const pending = await getPendingConnectHandoffSession(chromeApi);
          if (pending?.token) {
            connectResult = await connectWithToken(deps, {
              appBaseUrl: pending.appBaseUrl,
              token: pending.token,
            });
            await clearPendingConnectHandoffSession(chromeApi);
          } else {
            // Immediately trigger auto-connect right after consent acceptance
            autoConnectResult = await attemptAutoConnect(payload.appBaseUrl);
          }
        }

        const status = await buildStatusResponse();
        return {
          ...status,
          consent,
          handoffResult: connectResult,
          autoConnectResult,
        };
      }

      case "UPDATE_EEO_OPT_IN": {
        const consent = await setEeoAutofillOptIn(
          chromeApi,
          payload.eeoAutofillOptIn === true
        );
        return { ok: true, consent };
      }

      case "CONNECT_TOKEN": {
        suppressAutoConnect = false;
        const result = await connectWithToken(deps, {
          appBaseUrl: payload.appBaseUrl,
          token: payload.token,
        });
        if (!result.ok) return result;
        const status = await buildStatusResponse();
        return { ...status, health: result.health };
      }

      case "CONNECT_HANDOFF": {
        suppressAutoConnect = false;
        const token = typeof payload.token === "string" ? payload.token.trim() : "";
        if (!token || !token.startsWith("ffru_ext_")) {
          return {
            ok: false,
            code: "INVALID_TOKEN",
            error: "Invalid FlowFRU Extension Token.",
          };
        }

        const senderUrl = sender?.url || sender?.tab?.url || "";
        const senderOrigin = extractOrigin(senderUrl);
        const requestedBaseUrl = normalizeAppBaseUrl(
          payload.appBaseUrl || senderOrigin || ""
        );
        const requestedOrigin = extractOrigin(requestedBaseUrl);

        if (
          !senderOrigin ||
          !requestedOrigin ||
          senderOrigin !== requestedOrigin ||
          !isAllowedFlowFruOrigin(senderOrigin)
        ) {
          return {
            ok: false,
            code: "ORIGIN_MISMATCH",
            error: "Connection handoff is only accepted from an authorized FlowFRU origin.",
          };
        }

        const consent = await getConsentState(chromeApi);
        if (!consent.consentAccepted) {
          await savePendingConnectHandoffSession(chromeApi, {
            token,
            appBaseUrl: requestedOrigin,
            tokenPrefix: payload.tokenPrefix,
            label: payload.label,
          });
          return {
            ok: false,
            code: "CONSENT_REQUIRED",
            pendingConsent: true,
            ack: false,
            error:
              "Open the FlowFRU Browser Extension to review and accept privacy consent before connecting.",
          };
        }

        const result = await connectWithToken(deps, {
          appBaseUrl: requestedOrigin,
          token,
        });
        if (!result.ok) return { ...result, ack: false };

        const status = await buildStatusResponse();
        if (payload.source === "auto-bridge") {
          void notifyConnectedUi(status);
        }

        return {
          ok: true,
          connected: true,
          ack: true,
          health: result.health,
        };
      }

      case "VERIFY_HEALTH":
        return verifyExtensionHealth(deps, {
          appBaseUrl: payload.appBaseUrl,
          token: payload.token,
        });

      case "DISCONNECT_AND_WIPE": {
        suppressAutoConnect = true;
        await disconnectAndWipe(chromeApi);
        const status = await buildStatusResponse();
        return { ...status, wiped: true };
      }

      case "GET_ACTIVE_TAB": {
        const resolved = await resolveActiveTab(sender);
        return {
          ok: true,
          tab: resolved.tab,
          isDrawerEmbedded: resolved.isDrawerEmbedded,
        };
      }

      case "CLOSE_DRAWER": {
        const resolved = await resolveActiveTab(sender);
        const targetTabId = resolved.tab?.id ?? null;
        if (typeof targetTabId !== "number") {
          return { ok: false, error: "No active tab found to close drawer." };
        }
        return sendTabMessageSafe(chromeApi, targetTabId, {
          type: "FLOWFRU_DRAWER_CLOSE",
        });
      }

      case "OPEN_TAB":
        return handleOpenTab(payload);

      case "OPEN_EXTERNAL_JOB_FOR_SCAN":
        return handleOpenExternalJobForScan(payload, sender);

      case "SCAN_JOB_POSTING":
        return handleScanJobPosting(payload, sender);

      case "INJECT_AUTOFILL_RUNTIME":
        return handleInjectAutofillRuntime(payload, sender);

      case "SEND_TAB_MESSAGE":
        return handleSendTabMessage(payload, sender);

      case "CAPTURE_WEB_AI":
        return handleCaptureWebAi(payload, sender);

      case "CLIP_JOB":
        return clipJobToFlowFru(deps, payload);

      case "GET_PROFILE_CACHED":
        return getCandidateProfileWithSessionCache(deps, {
          forceRefresh: payload.forceRefresh === true,
        });

      case "FETCH_EEO_IN_FLIGHT":
        return fetchEeoResponseInFlight(deps);

      case "FETCH_ACTIVE_RESUME_PDF":
        return fetchActiveResumePdf(deps, payload);

      case "DRAFT_OPEN_ENDED_ANSWER":
        return draftOpenEndedAnswer(deps, payload);

      case "LEARN_OPEN_ENDED_ANSWER":
        return learnOpenEndedAnswer(deps, payload);

      case "LAUNCH_WEB_AI_PROMPT":
        return handleLaunchWebAiPrompt(payload, sender);

      case "GET_WEB_AI_SESSION": {
        const resolved = await resolveActiveTab(sender);
        const tabId =
          typeof payload.tabId === "number"
            ? payload.tabId
            : resolved.tab?.id ?? null;
        const provider =
          typeof payload.provider === "string" && payload.provider.trim()
            ? payload.provider.trim().toLowerCase()
            : detectWebAiProvider(resolved.tab?.url || "")?.id || null;
        const session = await getWebAiTabSession(chromeApi, { tabId, provider }, now);
        return { ok: true, session };
      }

      case "UPLOAD_PENDING_TAILORED_CV": {
        const resolved = await resolveActiveTab(sender);
        const tabId =
          typeof payload.tabId === "number"
            ? payload.tabId
            : resolved.tab?.id ?? null;
        const sourceProvider =
          typeof payload.sourceProvider === "string" && payload.sourceProvider.trim()
            ? payload.sourceProvider.trim().toLowerCase()
            : detectWebAiProvider(payload.sourceUrl || resolved.tab?.url || "")?.id ||
              undefined;
        const session = await getWebAiTabSession(
          chromeApi,
          { tabId, provider: sourceProvider },
          now
        );
        const selectedKeywords =
          Array.isArray(payload.selectedKeywords) && payload.selectedKeywords.length > 0
            ? payload.selectedKeywords
            : Array.isArray(session?.selectedKeywords)
              ? session.selectedKeywords
              : [];
        return uploadPendingTailoredCv(deps, {
          ...payload,
          sourceProvider: sourceProvider || session?.provider || undefined,
          baseProfileId:
            typeof payload.baseProfileId === "string" && payload.baseProfileId.trim()
              ? payload.baseProfileId.trim()
              : session?.baseProfileId || undefined,
          selectedKeywords,
          job:
            payload.job && typeof payload.job === "object"
              ? payload.job
              : session?.job || undefined,
        });
      }

      case "IMPORT_WEB_AI_CAPTURE":
        return importWebAiCapture(deps, payload);

      default:
        return {
          ok: false,
          code: "UNKNOWN_MESSAGE",
          error: `Unsupported extension message type: ${String(type)}`,
        };
    }
  }

  return {
    handleMessage,
    buildStatusResponse,
    toggleDrawerForTab,
    syncActionPopupForTab,
    handleTabUpdated,
    handleTabActivated,
  };
}
