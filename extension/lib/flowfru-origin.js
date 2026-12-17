/**
 * FlowFRU Browser Extension — Shared Origin, Restricted-URL, and Cross-Browser Messaging Helpers
 *
 * Pure ES module imported by background-controller.js, storage.js, and popup.js.
 * Zero console logging, zero page Web Storage access.
 */

export const DEFAULT_FLOWFRU_ORIGIN = "https://flowfru.com";

const LOCALHOST_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(?::\d{1,5})?$/i;
const FLOWFRU_SUBDOMAIN_RE = /^https:\/\/[a-z0-9-]+\.flowfru\.com$/i;
const VERCEL_SUBDOMAIN_RE = /^https:\/\/[a-z0-9-]+\.vercel\.app$/i;

export function isAllowedFlowFruOrigin(origin) {
  if (typeof origin !== "string" || !origin) return false;
  const trimmed = origin.trim();
  if (trimmed === "https://flowfru.com") return true;
  if (LOCALHOST_ORIGIN_RE.test(trimmed)) return true;
  if (FLOWFRU_SUBDOMAIN_RE.test(trimmed)) return true;
  if (VERCEL_SUBDOMAIN_RE.test(trimmed)) return true;
  return false;
}

export function extractOrigin(url) {
  if (typeof url !== "string" || !url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function extractFlowFruOrigin(url) {
  const origin = extractOrigin(url);
  if (!origin || !isAllowedFlowFruOrigin(origin)) return null;
  return origin;
}

export function isRestrictedBrowserUrl(url) {
  if (typeof url !== "string" || !url.trim()) return true;
  const lower = url.trim().toLowerCase();
  if (
    lower.startsWith("chrome://") ||
    lower.startsWith("edge://") ||
    lower.startsWith("brave://") ||
    lower.startsWith("opera://") ||
    lower.startsWith("about:") ||
    lower.startsWith("chrome-extension://") ||
    lower.startsWith("moz-extension://") ||
    lower.startsWith("view-source:") ||
    lower.startsWith("file://") ||
    lower.startsWith("data:") ||
    lower.startsWith("javascript:")
  ) {
    return true;
  }
  if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
    return true;
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "chromewebstore.google.com" ||
      host === "addons.mozilla.org" ||
      (host === "chrome.google.com" && parsed.pathname.startsWith("/webstore"))
    ) {
      return true;
    }
  } catch {
    return true;
  }
  return false;
}

export function isFirefoxBrowserNamespace(extApi) {
  return (
    typeof globalThis !== "undefined" &&
    Boolean(globalThis.browser) &&
    extApi === globalThis.browser
  );
}

/**
 * Sends a runtime message safely across both Firefox Promise-only `browser.runtime.sendMessage`
 * and Chrome callback/Promise `chrome.runtime.sendMessage`.
 */
export function sendRuntimeMessageSafe(extApi, message) {
  if (!extApi || !extApi.runtime || typeof extApi.runtime.sendMessage !== "function") {
    return Promise.resolve({
      ok: false,
      code: "RUNTIME_UNAVAILABLE",
      error: "Extension runtime is unavailable.",
    });
  }

  if (isFirefoxBrowserNamespace(extApi)) {
    try {
      return Promise.resolve(extApi.runtime.sendMessage(message))
        .then(
          (res) =>
            res || {
              ok: false,
              error: "Empty response from extension background.",
            }
        )
        .catch((err) => ({
          ok: false,
          error:
            err instanceof Error ? err.message : "Extension service worker unavailable.",
        }));
    } catch (err) {
      return Promise.resolve({
        ok: false,
        error:
          err instanceof Error ? err.message : "Extension service worker unavailable.",
      });
    }
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (response) => {
      if (settled) return;
      settled = true;
      if (extApi.runtime && extApi.runtime.lastError) {
        resolve({
          ok: false,
          error:
            extApi.runtime.lastError.message ||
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
    };

    try {
      const maybePromise = extApi.runtime.sendMessage(message, finish);
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(finish).catch((err) => {
          if (settled) return;
          settled = true;
          resolve({
            ok: false,
            error:
              err instanceof Error ? err.message : "Extension service worker unavailable.",
          });
        });
      }
    } catch {
      Promise.resolve(extApi.runtime.sendMessage(message))
        .then(finish)
        .catch((err) => {
          if (settled) return;
          settled = true;
          resolve({
            ok: false,
            error:
              err instanceof Error ? err.message : "Extension service worker unavailable.",
          });
        });
    }
  });
}

/**
 * Sends a tab message safely across both Firefox Promise-only `browser.tabs.sendMessage`
 * and Chrome callback/Promise `chrome.tabs.sendMessage`.
 */
export function sendTabMessageSafe(extApi, tabId, message, options) {
  if (!extApi || !extApi.tabs || typeof extApi.tabs.sendMessage !== "function") {
    return Promise.resolve({
      ok: false,
      code: "TABS_UNAVAILABLE",
      error: "Extension tabs API is unavailable.",
    });
  }

  const hasFrameOption =
    options && typeof options === "object" && typeof options.frameId === "number";

  if (isFirefoxBrowserNamespace(extApi)) {
    try {
      const promise = hasFrameOption
        ? extApi.tabs.sendMessage(tabId, message, { frameId: options.frameId })
        : extApi.tabs.sendMessage(tabId, message);
      return Promise.resolve(promise)
        .then((res) => res || { ok: false, error: "Empty response from tab." })
        .catch((err) => ({
          ok: false,
          error: err instanceof Error ? err.message : "Could not reach active tab.",
        }));
    } catch (err) {
      return Promise.resolve({
        ok: false,
        error: err instanceof Error ? err.message : "Could not reach active tab.",
      });
    }
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (response) => {
      if (settled) return;
      settled = true;
      if (extApi.runtime && extApi.runtime.lastError) {
        resolve({
          ok: false,
          error:
            extApi.runtime.lastError.message || "Could not reach active tab.",
        });
        return;
      }
      resolve(response || { ok: false, error: "Empty response from tab." });
    };

    try {
      const maybePromise = hasFrameOption
        ? extApi.tabs.sendMessage(tabId, message, { frameId: options.frameId }, finish)
        : extApi.tabs.sendMessage(tabId, message, finish);
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(finish).catch((err) => {
          if (settled) return;
          settled = true;
          resolve({
            ok: false,
            error: err instanceof Error ? err.message : "Could not reach active tab.",
          });
        });
      }
    } catch {
      const retryPromise = hasFrameOption
        ? extApi.tabs.sendMessage(tabId, message, { frameId: options.frameId })
        : extApi.tabs.sendMessage(tabId, message);
      Promise.resolve(retryPromise)
        .then(finish)
        .catch((err) => {
          if (settled) return;
          settled = true;
          resolve({
            ok: false,
            error: err instanceof Error ? err.message : "Could not reach active tab.",
          });
        });
    }
  });
}
