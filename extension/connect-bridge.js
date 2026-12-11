/**
 * FlowFRU /profile 1-Click Connect Bridge
 *
 * Scoped strictly to FlowFRU /profile pages via manifest content_scripts.
 * Listens for same-origin FLOWFRU_EXTENSION_CONNECT handoff messages from
 * ExtensionConnectionCard, forwards the scoped Extension Token to the MV3
 * service worker, and posts FLOWFRU_EXTENSION_CONNECT_ACK upon confirmed
 * connection. Never touches page localStorage, cookies, or PII.
 */

(() => {
  "use strict";

  const CONNECT_MESSAGE_TYPE = "FLOWFRU_EXTENSION_CONNECT";
  const CONNECT_ACK_TYPE = "FLOWFRU_EXTENSION_CONNECT_ACK";
  const CONNECT_EVENT_NAME = "flowfru:extension-connect";

  let lastForwardedToken = "";
  let lastForwardedAt = 0;

  function isAllowedConnectPathname(pathname) {
    return (
      pathname === "/profile" ||
      pathname.startsWith("/profile/") ||
      pathname === "/settings" ||
      pathname.startsWith("/settings/")
    );
  }

  function forwardHandoff(detail) {
    if (!detail || typeof detail !== "object") return;
    if (!isAllowedConnectPathname(window.location.pathname)) return;

    const token = typeof detail.token === "string" ? detail.token.trim() : "";
    if (!token || !token.startsWith("ffru_ext_")) return;

    // ExtensionConnectionCard dispatches both postMessage and CustomEvent
    // in the same click — deduplicate within 5 seconds.
    const now = Date.now();
    if (token === lastForwardedToken && now - lastForwardedAt < 5000) {
      return;
    }
    lastForwardedToken = token;
    lastForwardedAt = now;

    const payload = {
      token,
      appBaseUrl:
        typeof detail.appBaseUrl === "string" && detail.appBaseUrl
          ? detail.appBaseUrl
          : window.location.origin,
      tokenPrefix:
        typeof detail.tokenPrefix === "string" ? detail.tokenPrefix : "",
      label: typeof detail.label === "string" ? detail.label : "",
    };

    const extApi =
      (typeof globalThis !== "undefined" && (globalThis.browser || globalThis.chrome)) ||
      (typeof chrome !== "undefined" ? chrome : null);
    if (!extApi || !extApi.runtime || typeof extApi.runtime.sendMessage !== "function") {
      return;
    }

    const handleAck = (response) => {
      if (extApi.runtime.lastError) return;
      if (response && response.ok === true && response.ack === true) {
        window.postMessage(
          {
            type: CONNECT_ACK_TYPE,
            version: 1,
            connected: true,
          },
          window.location.origin
        );
      }
    };

    try {
      const maybePromise = extApi.runtime.sendMessage(
        { type: "CONNECT_HANDOFF", payload },
        handleAck
      );
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(handleAck).catch(() => {});
      }
    } catch {
      // Extension context may be reloaded; user still has manual copy fallback.
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type !== CONNECT_MESSAGE_TYPE) return;
    forwardHandoff(data);
  });

  window.addEventListener(CONNECT_EVENT_NAME, (event) => {
    forwardHandoff(event && event.detail);
  });
})();
