/**
 * FlowFRU Browser Extension — MV3 Service Worker
 *
 * Enforces TRUSTED_CONTEXTS on chrome.storage.session at startup and routes
 * popup / /profile connect-bridge messages through the zero-leak controller.
 */

import { createBackgroundController } from "./lib/background-controller.js";
import { ensureTrustedSessionAccessLevel } from "./lib/storage.js";

const controller = createBackgroundController({
  chromeApi: chrome,
  fetchImpl: fetch,
});

function initTrustedSessionStorage() {
  ensureTrustedSessionAccessLevel(chrome).catch(() => {
    // Best effort on startup; re-enforced before every session access.
  });
}

initTrustedSessionStorage();

chrome.runtime.onInstalled.addListener(() => {
  initTrustedSessionStorage();
});

chrome.runtime.onStartup.addListener(() => {
  initTrustedSessionStorage();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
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

if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener((command) => {
    if (command === "clip-job-posting" && chrome.action?.openPopup) {
      chrome.action.openPopup().catch(() => {
        // Browser may disallow openPopup when no active window is focused.
      });
    }
  });
}
