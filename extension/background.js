/**
 * FlowFRU Browser Extension — MV3 Background Service Worker / Event Page (ADR-0009)
 *
 * Hosts the extension UI inside a right-docked Shadow DOM drawer wrapping an
 * isolated cross-origin extension `<iframe>` on standard web pages in both
 * Chrome and Firefox, with an automatic toolbar popup fallback on restricted
 * browser pages. Enforces TRUSTED_CONTEXTS on session storage at startup.
 */

import { createBackgroundController } from "./lib/background-controller.js";
import { isFirefoxBrowserNamespace } from "./lib/flowfru-origin.js";
import { ensureTrustedSessionAccessLevel } from "./lib/storage.js";

const extApi =
  (typeof globalThis !== "undefined" && (globalThis.browser || globalThis.chrome)) ||
  chrome;

const controller = createBackgroundController({
  chromeApi: extApi,
  fetchImpl: fetch,
});

function initTrustedSessionStorage() {
  ensureTrustedSessionAccessLevel(extApi).catch(() => {
    // Best effort on startup; re-enforced before every session access.
  });
}

function syncActiveTabPopupState() {
  if (!extApi.tabs || typeof extApi.tabs.query !== "function") return;
  Promise.resolve(extApi.tabs.query({ active: true, currentWindow: true }))
    .then((tabs) => {
      const tab = Array.isArray(tabs) ? tabs[0] : null;
      if (tab) {
        return controller.syncActionPopupForTab(tab);
      }
      return undefined;
    })
    .catch(() => {});
}

initTrustedSessionStorage();
syncActiveTabPopupState();

if (extApi.runtime && extApi.runtime.onInstalled) {
  extApi.runtime.onInstalled.addListener(() => {
    initTrustedSessionStorage();
    syncActiveTabPopupState();
  });
}

if (extApi.runtime && extApi.runtime.onStartup) {
  extApi.runtime.onStartup.addListener(() => {
    initTrustedSessionStorage();
    syncActiveTabPopupState();
  });
}

// Toolbar click opens/toggles right-docked Shadow DOM drawer on standard pages
// and falls back cleanly to toolbar popup on restricted pages.
if (extApi.action && extApi.action.onClicked) {
  extApi.action.onClicked.addListener((tab) => {
    void controller.toggleDrawerForTab(tab);
  });
}

if (extApi.tabs && extApi.tabs.onActivated) {
  extApi.tabs.onActivated.addListener((activeInfo) => {
    if (extApi.tabs && typeof extApi.tabs.get === "function") {
      Promise.resolve(extApi.tabs.get(activeInfo.tabId))
        .then((tab) => controller.syncActionPopupForTab(tab))
        .catch(() => {});
    }
    if (typeof controller.handleTabActivated === "function") {
      void controller.handleTabActivated(activeInfo);
    }
  });
}

if (extApi.tabs && extApi.tabs.onUpdated) {
  extApi.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    void controller.handleTabUpdated(tabId, changeInfo, tab);
  });
}

if (extApi.runtime && extApi.runtime.onMessage) {
  const isBrowserNs = isFirefoxBrowserNamespace(extApi);
  extApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const responsePromise = controller
      .handleMessage(message, sender)
      .catch((err) => ({
        ok: false,
        code: "INTERNAL_ERROR",
        error: err instanceof Error ? err.message : "Extension request failed.",
      }));

    if (isBrowserNs) {
      return responsePromise;
    }

    responsePromise.then((response) => sendResponse(response));
    return true;
  });
}

if (extApi.commands && extApi.commands.onCommand) {
  extApi.commands.onCommand.addListener((command, tab) => {
    if (command === "clip-job-posting") {
      void controller.toggleDrawerForTab(tab);
    }
  });
}
