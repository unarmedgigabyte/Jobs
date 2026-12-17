/**
 * FlowFRU Browser Extension — Right-Docked Shadow DOM Drawer Host (ADR-0009)
 *
 * Injected on demand into the top frame of standard web pages via
 * `scripting.executeScript`. Renders a right-edge slide-over Shadow DOM drawer
 * hosting a cross-origin extension `<iframe>` (`popup.html`), preserving
 * zero-leak isolation of bearer tokens and `storage.session` PII from host
 * webpages across both Chrome and Firefox.
 *
 * Zero console logging, zero page Web Storage access, zero PII in page DOM.
 */
(function (root, factory) {
  const exportsObj = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.__flowfruDrawerHostApi = exportsObj;
    const extApi =
      (typeof globalThis !== "undefined" && (globalThis.browser || globalThis.chrome)) ||
      (typeof chrome !== "undefined" ? chrome : null);
    if (
      typeof document !== "undefined" &&
      extApi &&
      extApi.runtime &&
      extApi.runtime.onMessage &&
      !root.__flowfruDrawerHostInstance
    ) {
      const instance = exportsObj.createDrawerHost({
        doc: document,
        win: typeof window !== "undefined" ? window : null,
        extApi,
      });
      root.__flowfruDrawerHostInstance = instance;

      const isBrowserNs =
        typeof globalThis !== "undefined" &&
        Boolean(globalThis.browser) &&
        extApi === globalThis.browser;

      extApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message.type !== "string" || !message.type.startsWith("FLOWFRU_DRAWER_")) {
          return undefined;
        }
        const res = instance.handleMessage(message);
        if (isBrowserNs) {
          return Promise.resolve(res);
        }
        sendResponse(res);
        return false;
      });
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const HOST_ATTR = "data-flowfru-drawer-host";
  const HOST_ID = "flowfru-extension-drawer-host";
  const DRAWER_WIDTH_PX = 392;

  const DRAWER_STYLES = `
    :host {
      all: initial;
      position: fixed !important;
      top: 0 !important;
      right: 0 !important;
      bottom: 0 !important;
      left: auto !important;
      z-index: 2147483647 !important;
      width: ${DRAWER_WIDTH_PX}px !important;
      max-width: 100vw !important;
      height: 100vh !important;
      pointer-events: auto !important;
      display: block !important;
    }
    .flowfru-drawer-shell {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      left: auto;
      width: ${DRAWER_WIDTH_PX}px;
      max-width: 100vw;
      height: 100vh;
      display: flex;
      flex-direction: column;
      background: #f8fafc;
      border-left: 1px solid #cbd5e1;
      box-shadow: -8px 0 32px rgba(15, 23, 42, 0.2);
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .flowfru-drawer-close {
      position: absolute;
      top: 10px;
      right: 10px;
      z-index: 2;
      width: 26px;
      height: 26px;
      border-radius: 999px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      color: #475569;
      font-size: 14px;
      line-height: 1;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .flowfru-drawer-close:hover {
      background: #f1f5f9;
      color: #0f172a;
    }
    .flowfru-drawer-frame {
      flex: 1;
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: #f8fafc;
    }
  `;

  function resolvePanelUrl(extApi, explicitUrl) {
    if (typeof explicitUrl === "string" && explicitUrl) return explicitUrl;
    if (extApi && extApi.runtime && typeof extApi.runtime.getURL === "function") {
      return extApi.runtime.getURL("popup.html");
    }
    return "popup.html";
  }

  function createDrawerHost({ doc, win = null, extApi = null, panelUrl = "" } = {}) {
    let hostEl = null;
    let keydownHandler = null;

    function isOpen() {
      if (!hostEl) return false;
      return Boolean(hostEl.parentElement) && hostEl.getAttribute("data-open") === "true";
    }

    function detachKeydown() {
      if (win && keydownHandler && typeof win.removeEventListener === "function") {
        win.removeEventListener("keydown", keydownHandler);
      }
      keydownHandler = null;
    }

    function close() {
      detachKeydown();
      if (hostEl && hostEl.parentElement && typeof hostEl.parentElement.removeChild === "function") {
        hostEl.parentElement.removeChild(hostEl);
      }
      hostEl = null;
      return { ok: true, open: false, dockSide: "right" };
    }

    function open() {
      if (!doc) {
        return { ok: false, open: false, error: "Document is unavailable." };
      }

      const mountTarget = doc.body || doc.documentElement;
      if (!mountTarget) {
        return { ok: false, open: false, error: "Mount target is unavailable." };
      }

      const iframeSrc = resolvePanelUrl(extApi, panelUrl);

      if (isOpen()) {
        return { ok: true, open: true, dockSide: "right", iframeSrc };
      }

      // Remove any stale host element before mounting fresh
      const existing =
        typeof doc.querySelector === "function"
          ? doc.querySelector(`[${HOST_ATTR}="true"]`)
          : null;
      if (existing && existing.parentElement && typeof existing.parentElement.removeChild === "function") {
        existing.parentElement.removeChild(existing);
      }

      const host = doc.createElement("div");
      host.setAttribute("id", HOST_ID);
      host.setAttribute(HOST_ATTR, "true");
      host.setAttribute("data-open", "true");
      host.setAttribute("data-dock-side", "right");
      host.style.position = "fixed";
      host.style.top = "0px";
      host.style.right = "0px";
      host.style.bottom = "0px";
      host.style.left = "auto";
      host.style.width = `${DRAWER_WIDTH_PX}px`;
      host.style.maxWidth = "100vw";
      host.style.height = "100vh";
      host.style.zIndex = "2147483647";

      const shadow = host.attachShadow({ mode: "open" });

      const styleEl = doc.createElement("style");
      styleEl.textContent = DRAWER_STYLES;
      shadow.appendChild(styleEl);

      const shell = doc.createElement("div");
      shell.setAttribute("class", "flowfru-drawer-shell");
      shell.setAttribute("data-flowfru-drawer-panel", "true");
      shell.setAttribute("role", "complementary");
      shell.setAttribute("aria-label", "FlowFRU Browser Extension");

      const closeBtn = doc.createElement("button");
      closeBtn.setAttribute("type", "button");
      closeBtn.setAttribute("class", "flowfru-drawer-close");
      closeBtn.setAttribute("data-flowfru-drawer-close", "true");
      closeBtn.setAttribute("aria-label", "Close FlowFRU drawer");
      closeBtn.textContent = "×";
      closeBtn.addEventListener("click", () => {
        close();
      });
      shell.appendChild(closeBtn);

      const iframe = doc.createElement("iframe");
      iframe.setAttribute("class", "flowfru-drawer-frame");
      iframe.setAttribute("data-flowfru-drawer-iframe", "true");
      iframe.setAttribute("title", "FlowFRU Browser Extension");
      iframe.setAttribute("src", iframeSrc);
      iframe.setAttribute("allow", "clipboard-write");
      shell.appendChild(iframe);

      shadow.appendChild(shell);
      mountTarget.appendChild(host);
      hostEl = host;

      if (win && typeof win.addEventListener === "function") {
        keydownHandler = (evt) => {
          if (evt && evt.key === "Escape") {
            close();
          }
        };
        win.addEventListener("keydown", keydownHandler);
      }

      return { ok: true, open: true, dockSide: "right", iframeSrc };
    }

    function toggle() {
      return isOpen() ? close() : open();
    }

    function handleMessage(message) {
      const type = message && message.type;
      switch (type) {
        case "FLOWFRU_DRAWER_OPEN":
          return open();
        case "FLOWFRU_DRAWER_CLOSE":
          return close();
        case "FLOWFRU_DRAWER_TOGGLE":
          return toggle();
        case "FLOWFRU_DRAWER_STATUS":
          return { ok: true, open: isOpen(), dockSide: "right" };
        default:
          return { ok: false, error: "Unsupported drawer message." };
      }
    }

    return {
      open,
      close,
      toggle,
      isOpen,
      destroy: close,
      handleMessage,
    };
  }

  return {
    createDrawerHost,
  };
});
