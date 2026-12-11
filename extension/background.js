/**
 * FlowFRU Browser Extension — MV3 Background Service Worker / Event Page
 *
 * Supports Chrome/Edge (`sidePanel`, `background.service_worker`) and Firefox
 * (`sidebarAction`, `background.scripts`). Enforces TRUSTED_CONTEXTS on
 * session storage at startup and routes sidebar / connect-bridge messages
 * through the zero-leak controller.
 */

import { createBackgroundController } from "./lib/background-controller.js";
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

function initSidePanelBehavior() {
  if (extApi.sidePanel && typeof extApi.sidePanel.setPanelBehavior === "function") {
    extApi.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
      // Best effort; older browser builds may not support setPanelBehavior.
    });
  }
}

function openExtensionSidebar(tab) {
  if (extApi.sidePanel && typeof extApi.sidePanel.open === "function" && tab?.windowId) {
    return extApi.sidePanel.open({ windowId: tab.windowId }).catch(() => {
      // Browser may disallow open when no active window is focused.
    });
  }
  if (extApi.sidebarAction && typeof extApi.sidebarAction.open === "function") {
    return Promise.resolve(extApi.sidebarAction.open()).catch(() => {
      // Firefox requires user gesture for sidebarAction.open.
    });
  }
  if (extApi.sidebarAction && typeof extApi.sidebarAction.toggle === "function") {
    return Promise.resolve(extApi.sidebarAction.toggle()).catch(() => {
      // Ignore toggle error outside gesture.
    });
  }
  if (extApi.action?.openPopup) {
    return extApi.action.openPopup().catch(() => {
      // Browser may disallow openPopup when no active window is focused.
    });
  }
  return Promise.resolve();
}

initTrustedSessionStorage();
initSidePanelBehavior();

extApi.runtime.onInstalled.addListener(() => {
  initTrustedSessionStorage();
  initSidePanelBehavior();
});

extApi.runtime.onStartup.addListener(() => {
  initTrustedSessionStorage();
  initSidePanelBehavior();
});

// Firefox MV3 action click opens native sidebar_action (Chrome uses sidePanel.setPanelBehavior)
if (
  !extApi.sidePanel &&
  extApi.sidebarAction &&
  extApi.action &&
  extApi.action.onClicked
) {
  extApi.action.onClicked.addListener((tab) => {
    void openExtensionSidebar(tab);
  });
}

extApi.runtime.onMessage.addListener((message, sender, sendResponse) => {
  controller
    .handleMessage(message, sender)
    .then((response) => sendResponse(response))
    .catch((err) => {
      sendResponse({
        ok: false,
        code: "INTERNAL_ERROR",
        error: err instanceof Error ? err.message : "Extension request failed.",
      });
    });
  return true;
});

if (extApi.commands && extApi.commands.onCommand) {
  extApi.commands.onCommand.addListener((command, tab) => {
    if (command === "clip-job-posting") {
      void openExtensionSidebar(tab);
    }
  });
}
