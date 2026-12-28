/**
 * FlowFRU All-Route Same-Origin Connect Bridge (ADR-0009)
 *
 * Scoped to FlowFRU origins (`localhost`, `127.0.0.1`, `flowfru.com`,
 * `*.flowfru.com`, `*.vercel.app`) across ALL routes via manifest content_scripts.
 *
 * Responsibilities:
 *  1. Same-origin automatic pairing on page load & on-demand background request
 *     (calls POST /api/extension/auto-connect with `credentials: "same-origin"`,
 *     bypassing cross-origin SameSite=Lax cookie blocks).
 *  2. 1-click manual reconnect handoff (`FLOWFRU_EXTENSION_CONNECT` /
 *     `flowfru:extension-connect`) from FlowFRU Settings, posting
 *     `FLOWFRU_EXTENSION_CONNECT_ACK` back to `window.location.origin`.
 *  3. Firefox MV3 Promise-only `browser.runtime.sendMessage` and Chrome MV3
 *     callback/Promise `chrome.runtime.sendMessage` compatibility.
 *
 * Zero console logging, zero page Web Storage access, zero PII retention.
 */
(function (root, factory) {
  const exportsObj = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exportsObj;
  }
  if (root) {
    root.__flowfruConnectBridgeApi = exportsObj;
    const extApi =
      (typeof globalThis !== "undefined" && (globalThis.browser || globalThis.chrome)) ||
      (typeof chrome !== "undefined" ? chrome : null);
    if (
      typeof window !== "undefined" &&
      extApi &&
      extApi.runtime &&
      !root.__flowfruConnectBridgeInstance
    ) {
      const instance = exportsObj.createConnectBridge({
        win: window,
        doc: typeof document !== "undefined" ? document : null,
        extApi,
        fetchImpl: typeof fetch === "function" ? fetch.bind(globalThis) : null,
      });
      root.__flowfruConnectBridgeInstance = instance;
      instance.install();
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const CONNECT_MESSAGE_TYPE = "FLOWFRU_EXTENSION_CONNECT";
  const CONNECT_ACK_TYPE = "FLOWFRU_EXTENSION_CONNECT_ACK";
  const CONNECT_EVENT_NAME = "flowfru:extension-connect";
  const WEB_AI_LAUNCH_MESSAGE_TYPE = "FLOWFRU_EXTENSION_WEB_AI_LAUNCH";
  const WEB_AI_LAUNCH_ACK_TYPE = "FLOWFRU_EXTENSION_WEB_AI_LAUNCH_ACK";
  const WEB_AI_LAUNCH_EVENT_NAME = "flowfru:extension-web-ai-launch";
  const EXTERNAL_SCAN_MESSAGE_TYPE = "FLOWFRU_EXTENSION_SCAN_EXTERNAL_JOB";
  const EXTERNAL_SCAN_ACK_TYPE = "FLOWFRU_EXTENSION_SCAN_EXTERNAL_JOB_ACK";
  const EXTERNAL_SCAN_EVENT_NAME = "flowfru:extension-scan-external-job";
  const BRIDGE_AUTO_CONNECT_TYPE = "FLOWFRU_BRIDGE_AUTO_CONNECT";

  const LOCALHOST_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(?::\d{1,5})?$/i;
  const FLOWFRU_SUBDOMAIN_RE = /^https:\/\/[a-z0-9-]+\.flowfru\.com$/i;
  const VERCEL_SUBDOMAIN_RE = /^https:\/\/[a-z0-9-]+\.vercel\.app$/i;

  function isAllowedFlowFruOrigin(origin) {
    if (typeof origin !== "string" || !origin) return false;
    const trimmed = origin.trim();
    if (trimmed === "https://flowfru.com") return true;
    if (LOCALHOST_ORIGIN_RE.test(trimmed)) return true;
    if (FLOWFRU_SUBDOMAIN_RE.test(trimmed)) return true;
    if (VERCEL_SUBDOMAIN_RE.test(trimmed)) return true;
    return false;
  }

  function isBrowserNamespace(extApi) {
    return (
      typeof globalThis !== "undefined" &&
      Boolean(globalThis.browser) &&
      extApi === globalThis.browser
    );
  }

  function sendRuntimeMessageSafe(extApi, message) {
    if (!extApi || !extApi.runtime || typeof extApi.runtime.sendMessage !== "function") {
      return Promise.resolve({ ok: false, error: "Extension runtime unavailable." });
    }

    if (isBrowserNamespace(extApi)) {
      try {
        return Promise.resolve(extApi.runtime.sendMessage(message))
          .then((res) => res || { ok: false, error: "Empty response from background." })
          .catch((err) => ({
            ok: false,
            error: err instanceof Error ? err.message : "Extension runtime error.",
          }));
      } catch (err) {
        return Promise.resolve({
          ok: false,
          error: err instanceof Error ? err.message : "Extension runtime error.",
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
            error: extApi.runtime.lastError.message || "Extension runtime error.",
          });
          return;
        }
        resolve(response || { ok: false, error: "Empty response from background." });
      };

      try {
        const maybePromise = extApi.runtime.sendMessage(message, finish);
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise.then(finish).catch((err) => {
            if (settled) return;
            settled = true;
            resolve({
              ok: false,
              error: err instanceof Error ? err.message : "Extension runtime error.",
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
              error: err instanceof Error ? err.message : "Extension runtime error.",
            });
          });
      }
    });
  }

  function createConnectBridge({ win, doc = null, extApi = null, fetchImpl = null } = {}) {
    let lastForwardedToken = "";
    let lastForwardedAt = 0;
    let autoPairInFlight = null;
    const seenLaunchRequestIds = new Map();

    function getOrigin() {
      return win && win.location && typeof win.location.origin === "string"
        ? win.location.origin
        : "";
    }

    async function forwardHandoff(detail) {
      if (!detail || typeof detail !== "object") {
        return { ok: false, code: "INVALID_PAYLOAD" };
      }

      const origin = getOrigin();
      if (!isAllowedFlowFruOrigin(origin)) {
        return { ok: false, code: "ORIGIN_MISMATCH" };
      }

      const token = typeof detail.token === "string" ? detail.token.trim() : "";
      if (!token || !token.startsWith("ffru_ext_")) {
        return { ok: false, code: "INVALID_TOKEN" };
      }

      // Deduplicate rapid dual postMessage + CustomEvent dispatches from the same click
      const now = Date.now();
      if (token === lastForwardedToken && now - lastForwardedAt < 5000) {
        return { ok: true, deduplicated: true };
      }
      lastForwardedToken = token;
      lastForwardedAt = now;

      const payload = {
        token,
        appBaseUrl:
          typeof detail.appBaseUrl === "string" && detail.appBaseUrl
            ? detail.appBaseUrl
            : origin,
        tokenPrefix:
          typeof detail.tokenPrefix === "string" ? detail.tokenPrefix : "",
        label: typeof detail.label === "string" ? detail.label : "",
      };

      const response = await sendRuntimeMessageSafe(extApi, {
        type: "CONNECT_HANDOFF",
        payload,
      });

      if (response && response.ok === true && response.ack === true && win && typeof win.postMessage === "function") {
        win.postMessage(
          {
            type: CONNECT_ACK_TYPE,
            version: 1,
            connected: true,
          },
          origin
        );
      }

      return response;
    }

    async function forwardWebAiLaunch(detail) {
      if (!detail || typeof detail !== "object") {
        return { ok: false, handled: false, code: "INVALID_PAYLOAD" };
      }

      const origin = getOrigin();
      if (!isAllowedFlowFruOrigin(origin)) {
        return { ok: false, handled: false, code: "ORIGIN_MISMATCH" };
      }

      const requestId =
        typeof detail.requestId === "string" && detail.requestId.trim()
          ? detail.requestId.trim()
          : "";
      const provider =
        typeof detail.provider === "string"
          ? detail.provider.trim().toLowerCase()
          : "";
      const prompt = typeof detail.prompt === "string" ? detail.prompt : "";

      if (!requestId || !provider || !prompt.trim()) {
        return { ok: false, handled: false, code: "INVALID_PAYLOAD" };
      }

      // Deduplicate rapid dual postMessage + CustomEvent dispatches from the same click
      const now = Date.now();
      for (const [id, ts] of seenLaunchRequestIds.entries()) {
        if (now - ts > 30000) seenLaunchRequestIds.delete(id);
      }
      if (seenLaunchRequestIds.has(requestId)) {
        return { ok: true, deduplicated: true };
      }
      seenLaunchRequestIds.set(requestId, now);

      const selectedKeywords = Array.isArray(detail.selectedKeywords)
        ? detail.selectedKeywords
            .filter((k) => typeof k === "string" && k.trim())
            .map((k) => k.trim().slice(0, 80))
            .slice(0, 60)
        : [];

      const launchMessage = {
        type: "LAUNCH_WEB_AI_PROMPT",
        payload: {
          requestId,
          provider,
          providerUrl:
            typeof detail.providerUrl === "string" ? detail.providerUrl : "",
          prompt,
          depth: detail.depth === "quick" || detail.depth === "deep" ? detail.depth : null,
          baseProfileId:
            typeof detail.baseProfileId === "string" ? detail.baseProfileId : "",
          selectedKeywords,
          job:
            detail.job && typeof detail.job === "object" && !Array.isArray(detail.job)
              ? detail.job
              : null,
          appBaseUrl: origin,
        },
      };

      let response = await sendRuntimeMessageSafe(extApi, launchMessage);

      // Retry once after a brief delay if an MV3 service worker was cold-waking
      if (
        !response ||
        (response.ok !== true && !response.code && response.handled !== false)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 80));
        response = await sendRuntimeMessageSafe(extApi, launchMessage);
      }

      if (win && typeof win.postMessage === "function") {
        if (response && response.ok === true && response.handled === true) {
          win.postMessage(
            {
              type: WEB_AI_LAUNCH_ACK_TYPE,
              version: 1,
              requestId,
              handled: true,
              tabId: typeof response.tabId === "number" ? response.tabId : null,
            },
            origin
          );
        } else if (response && response.handled === false) {
          win.postMessage(
            {
              type: WEB_AI_LAUNCH_ACK_TYPE,
              version: 1,
              requestId,
              handled: false,
              code: typeof response.code === "string" ? response.code : null,
            },
            origin
          );
        }
      }

      return response;
    }

    async function forwardExternalJobScan(detail) {
      if (!detail || typeof detail !== "object") {
        return { ok: false, handled: false, code: "INVALID_PAYLOAD" };
      }
      const origin = getOrigin();
      if (!isAllowedFlowFruOrigin(origin)) {
        return { ok: false, handled: false, code: "ORIGIN_MISMATCH" };
      }
      const url = typeof detail.url === "string" ? detail.url.trim() : "";
      if (!url || (!url.startsWith("http://") && !url.startsWith("https://"))) {
        return { ok: false, handled: false, code: "INVALID_URL" };
      }
      const requestId =
        typeof detail.requestId === "string" && detail.requestId.trim()
          ? detail.requestId.trim()
          : "";
      const response = await sendRuntimeMessageSafe(extApi, {
        type: "OPEN_EXTERNAL_JOB_FOR_SCAN",
        payload: { url, requestId },
      });
      if (win && typeof win.postMessage === "function") {
        win.postMessage(
          {
            type: EXTERNAL_SCAN_ACK_TYPE,
            version: 1,
            requestId,
            handled: Boolean(response && response.ok && response.handled),
            tabId: typeof response?.tabId === "number" ? response.tabId : null,
          },
          origin
        );
      }
      return response;
    }

    async function requestSameOriginAutoConnect() {
      const origin = getOrigin();
      if (!isAllowedFlowFruOrigin(origin)) {
        return { ok: false, code: "ORIGIN_MISMATCH" };
      }

      const fetchFn =
        fetchImpl || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
      if (typeof fetchFn !== "function") {
        return { ok: false, code: "NETWORK_ERROR" };
      }

      let response;
      try {
        response = await fetchFn(`${origin}/api/extension/auto-connect`, {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
        });
      } catch {
        return { ok: false, code: "NETWORK_ERROR" };
      }

      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (!response.ok || !data || data.connected !== true || !data.token) {
        return {
          ok: false,
          status: response.status,
          code: response.status === 401 ? "NOT_SIGNED_IN" : "AUTO_CONNECT_FAILED",
          error:
            (data && typeof data.error === "string" && data.error) ||
            "Not signed in to FlowFRU.",
        };
      }

      return {
        ok: true,
        token: data.token,
        appBaseUrl: origin,
        tokenPrefix: data.tokenRecord?.tokenPrefix || "",
        label: data.tokenRecord?.label || "",
        maskedEmail: data.maskedEmail || null,
      };
    }

    async function tryAutoPairOnLoad() {
      const origin = getOrigin();
      if (!isAllowedFlowFruOrigin(origin)) {
        return { ok: false, skipped: true, reason: "disallowed-origin" };
      }

      if (autoPairInFlight) {
        return autoPairInFlight;
      }

      autoPairInFlight = (async () => {
        const check = await sendRuntimeMessageSafe(extApi, {
          type: "SHOULD_AUTO_PAIR",
          payload: { appBaseUrl: origin },
        });
        if (!check || check.ok !== true || check.shouldPair !== true) {
          return { ok: false, skipped: true, reason: "pairing-not-needed" };
        }

        const minted = await requestSameOriginAutoConnect();
        if (!minted.ok || !minted.token) {
          return minted;
        }

        return sendRuntimeMessageSafe(extApi, {
          type: "CONNECT_HANDOFF",
          payload: {
            token: minted.token,
            appBaseUrl: minted.appBaseUrl,
            tokenPrefix: minted.tokenPrefix,
            label: minted.label,
            source: "auto-bridge",
          },
        });
      })();

      try {
        return await autoPairInFlight;
      } finally {
        autoPairInFlight = null;
      }
    }

    async function handleRuntimeMessage(message) {
      if (message && message.type === BRIDGE_AUTO_CONNECT_TYPE) {
        return requestSameOriginAutoConnect();
      }
      return { ok: false, code: "UNSUPPORTED_MESSAGE" };
    }

    function install() {
      if (!win || typeof win.addEventListener !== "function") return;
      const origin = getOrigin();
      if (!isAllowedFlowFruOrigin(origin)) return;

      win.addEventListener("message", (event) => {
        if (event.source !== win) return;
        if (event.origin !== origin) return;
        const data = event.data;
        if (!data || typeof data !== "object") return;
        if (data.type === CONNECT_MESSAGE_TYPE) {
          void forwardHandoff(data);
        } else if (data.type === WEB_AI_LAUNCH_MESSAGE_TYPE) {
          void forwardWebAiLaunch(data);
        } else if (data.type === EXTERNAL_SCAN_MESSAGE_TYPE) {
          void forwardExternalJobScan(data);
        }
      });

      win.addEventListener(CONNECT_EVENT_NAME, (event) => {
        void forwardHandoff(event && event.detail);
      });

      win.addEventListener(WEB_AI_LAUNCH_EVENT_NAME, (event) => {
        void forwardWebAiLaunch(event && event.detail);
      });

      win.addEventListener(EXTERNAL_SCAN_EVENT_NAME, (event) => {
        void forwardExternalJobScan(event && event.detail);
      });

      if (extApi && extApi.runtime && extApi.runtime.onMessage) {
        const isBrowserNs = isBrowserNamespace(extApi);
        extApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
          if (!message || message.type !== BRIDGE_AUTO_CONNECT_TYPE) {
            return undefined;
          }
          const promise = handleRuntimeMessage(message);
          if (isBrowserNs) {
            return promise;
          }
          promise.then((res) => sendResponse(res));
          return true;
        });
      }

      if (doc && typeof doc.addEventListener === "function") {
        doc.addEventListener("visibilitychange", () => {
          if (doc.visibilityState === "visible") {
            void tryAutoPairOnLoad();
          }
        });
      }

      void tryAutoPairOnLoad();
    }

    return {
      install,
      forwardHandoff,
      forwardWebAiLaunch,
      forwardExternalJobScan,
      requestSameOriginAutoConnect,
      tryAutoPairOnLoad,
      handleRuntimeMessage,
    };
  }

  return {
    createConnectBridge,
    isAllowedFlowFruOrigin,
    sendRuntimeMessageSafe,
  };
});
