/**
 * FlowFRU Browser Extension — Web AI Prompt Auto-Paste & Explicit Capture (ADR-0009)
 *
 * Supports:
 *  - On-demand composer auto-paste when launched from FlowFRU's "Prompt Your AI"
 *    action on gemini.google.com, chatgpt.com, or claude.ai (NEVER auto-submits).
 *  - Explicit click-only closing JSON extraction when the candidate clicks
 *    "Finish and upload to your profile" inside the right-docked drawer.
 *
 * HARD INVARIANTS (ADR-0009):
 *  - ZERO automated Send clicks, form submits, or Enter key dispatches.
 *  - ZERO background chat scraping, setInterval timers, or MutationObservers.
 *  - ZERO console logging or page Web Storage access.
 *  - Extension NEVER modifies resume_profiles directly; tailoredResume is uploaded
 *    as a pending tailored CV until confirmed Yes/No inside FlowFRU.
 */

export const WEB_AI_PROVIDERS = [
  {
    id: "gemini",
    label: "Google Gemini",
    host: "gemini.google.com",
    url: "https://gemini.google.com/app",
  },
  {
    id: "chatgpt",
    label: "ChatGPT",
    host: "chatgpt.com",
    url: "https://chatgpt.com/",
  },
  {
    id: "claude",
    label: "Claude",
    host: "claude.ai",
    url: "https://claude.ai/new",
  },
];

export const EXTENSION_CAPTURE_HASH_PREFIX = "#flowfru-capture=";
export const MAX_EXTENSION_CAPTURE_HASH_BYTES = 16 * 1024;

export function getWebAiProviderUrl(providerId, requestedUrl) {
  const normalizedId = typeof providerId === "string" ? providerId.trim().toLowerCase() : "";
  const provider = WEB_AI_PROVIDERS.find((p) => p.id === normalizedId);
  if (!provider) return null;

  if (typeof requestedUrl === "string" && requestedUrl.trim()) {
    try {
      const parsed = new URL(requestedUrl.trim());
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        parsed.hostname.toLowerCase() === provider.host
      ) {
        return parsed.toString();
      }
    } catch {
      // Fall back to canonical provider URL
    }
  }

  return provider.url;
}

export function detectWebAiProvider(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase();
  for (const provider of WEB_AI_PROVIDERS) {
    if (host === provider.host) {
      return { ...provider };
    }
  }
  return null;
}

function encodeUtf8Base64Url(text) {
  const bytes = new TextEncoder().encode(String(text || ""));
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  let base64 = "";
  if (typeof btoa === "function") {
    base64 = btoa(binary);
  } else if (typeof Buffer !== "undefined") {
    base64 = Buffer.from(bytes).toString("base64");
  }
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Builds the FlowFRU web review URL and sidebar preview summary for a Web AI
 * capture result. Encodes validated `tailoredResume` handoff state into
 * `#flowfru-capture=<utf8-base64url>` when within 16KB; if larger, omits the
 * hash and adds `?captureTooLarge=1` so FlowFRU prompts the user to paste.
 */
export function buildExtensionWebAiReviewUrl(baseReviewUrl, importResult = {}) {
  const fallbackBase = "http://localhost:3000/memory?review=extension";
  let parsedUrl;
  try {
    parsedUrl = new URL(baseReviewUrl || fallbackBase);
  } catch {
    parsedUrl = new URL(fallbackBase);
  }

  parsedUrl.pathname = "/memory";
  parsedUrl.searchParams.set("review", "extension");
  if (importResult.sourceProvider && !parsedUrl.searchParams.get("source")) {
    parsedUrl.searchParams.set("source", String(importResult.sourceProvider));
  }
  parsedUrl.hash = "";

  const memoryCount = Number(importResult.memoryCount || 0);
  const tailoredResume =
    importResult.tailoredResume &&
    typeof importResult.tailoredResume === "object" &&
    !Array.isArray(importResult.tailoredResume)
      ? importResult.tailoredResume
      : null;
  const changeCount = Array.isArray(importResult.resumeChanges)
    ? importResult.resumeChanges.length
    : 0;

  let hasTailoredHash = false;
  let tooLarge = false;

  if (tailoredResume) {
    const handoffPayload = {
      sourceProvider:
        typeof importResult.sourceProvider === "string"
          ? importResult.sourceProvider
          : null,
      memoryCount,
      assistantReply:
        typeof importResult.assistantReply === "string"
          ? importResult.assistantReply
          : null,
      tailoredResume,
    };
    const encoded = encodeUtf8Base64Url(JSON.stringify(handoffPayload));
    const encodedByteLength = new TextEncoder().encode(
      EXTENSION_CAPTURE_HASH_PREFIX + encoded
    ).length;

    if (encodedByteLength <= MAX_EXTENSION_CAPTURE_HASH_BYTES) {
      parsedUrl.hash = `flowfru-capture=${encoded}`;
      hasTailoredHash = true;
    } else {
      parsedUrl.searchParams.set("captureTooLarge", "1");
      tooLarge = true;
    }
  }

  const providerLabel =
    WEB_AI_PROVIDERS.find((p) => p.id === importResult.sourceProvider)?.label ||
    importResult.providerLabel ||
    "Web AI";

  const summaryParts = [];
  if (memoryCount > 0) {
    summaryParts.push(
      `${memoryCount} draft Career Memory card${memoryCount === 1 ? "" : "s"}`
    );
  }
  if (tailoredResume) {
    const changeDetail =
      changeCount > 0
        ? ` (${changeCount} change${changeCount === 1 ? "" : "s"} to review)`
        : "";
    summaryParts.push(`tailored resume preview${changeDetail}`);
  }

  let previewSummary =
    summaryParts.length > 0
      ? `Captured ${summaryParts.join(" + ")} from ${providerLabel}.`
      : `Captured output from ${providerLabel}.`;

  if (tooLarge) {
    previewSummary +=
      " Tailored resume exceeds the 16KB link limit — open FlowFRU and paste the JSON block directly to apply resume updates.";
  }

  return {
    url: parsedUrl.toString(),
    hasTailoredHash,
    tooLarge,
    previewSummary,
  };
}

/**
 * Self-contained read-only page extractor for chrome/browser.scripting.executeScript({ func }).
 * Must remain 100% self-contained with zero external closures and zero DOM writes.
 * Accepts optional `(docOverride, urlOverride)` so document tests and in-page execution
 * share one unified implementation including balanced-brace JSON fallback.
 */
export function extractWebAiOutputFromPage(docOverride, urlOverride) {
  const providers = [
    { id: "gemini", label: "Google Gemini", host: "gemini.google.com" },
    { id: "chatgpt", label: "ChatGPT", host: "chatgpt.com" },
    { id: "claude", label: "Claude", host: "claude.ai" },
  ];

  const doc = docOverride || (typeof document !== "undefined" ? document : null);
  const href = String(
    urlOverride ||
      (doc && doc.location && doc.location.href) ||
      (typeof window !== "undefined" && window.location && window.location.href) ||
      ""
  );

  let host = "";
  let protocolOk = false;
  try {
    const parsedUrl = new URL(href);
    protocolOk = parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:";
    host = parsedUrl.hostname.toLowerCase();
  } catch {
    host =
      typeof window !== "undefined" && window.location && window.location.hostname
        ? String(window.location.hostname).toLowerCase()
        : "";
    protocolOk = Boolean(host);
  }

  const provider = protocolOk
    ? providers.find((p) => p.host === host) || null
    : null;

  if (!provider) {
    return {
      ok: false,
      provider: null,
      url: href,
      error: "Open a Gemini, ChatGPT, or Claude chat tab to capture FlowFRU output.",
    };
  }

  if (!doc || typeof doc.querySelectorAll !== "function") {
    return {
      ok: false,
      provider: { ...provider },
      url: href,
      error: "Unable to read the active Web AI tab.",
    };
  }

  function readNodeText(node) {
    if (!node) return "";
    if (typeof node.fullText === "string" && node.fullText.trim()) {
      return node.fullText.trim();
    }
    return String(node.innerText || node.textContent || "").trim();
  }

  function tryParse(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return null;

    const candidates = [];

    // 1. Fenced ```json ... ``` blocks (prefer latest block in message)
    const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    let m;
    while ((m = fenceRegex.exec(text)) !== null) {
      if (m[1] && m[1].trim()) candidates.push(m[1].trim());
    }

    // 2. Raw text itself if it looks like a JSON object
    if (text.startsWith("{") && text.endsWith("}")) {
      candidates.push(text);
    }

    // 3. Balanced top-level JSON object slices (handles prose around un-fenced JSON)
    for (let i = text.length - 1; i >= 0; i--) {
      if (text[i] !== "}") continue;
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (let j = i; j >= 0; j--) {
        const ch = text[j];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }
        if (ch === '"') {
          inString = true;
        } else if (ch === "}") {
          depth += 1;
        } else if (ch === "{") {
          depth -= 1;
          if (depth === 0) {
            const slice = text.slice(j, i + 1).trim();
            if (slice.includes("newCareerMemories") || slice.includes("tailoredResume")) {
              candidates.push(slice);
            }
            break;
          }
        }
      }
    }

    for (let i = candidates.length - 1; i >= 0; i--) {
      try {
        const parsed = JSON.parse(candidates[i]);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
        const hasMemories = Array.isArray(parsed.newCareerMemories);
        const hasResume =
          parsed.tailoredResume !== null &&
          parsed.tailoredResume !== undefined &&
          typeof parsed.tailoredResume === "object" &&
          !Array.isArray(parsed.tailoredResume);
        if (hasMemories || hasResume) {
          return {
            rawJson: candidates[i],
            parsed: {
              assistantReply:
                typeof parsed.assistantReply === "string" ? parsed.assistantReply : null,
              newCareerMemories: hasMemories ? parsed.newCareerMemories : [],
              tailoredResume: hasResume ? parsed.tailoredResume : null,
            },
          };
        }
      } catch {
        // Ignore malformed block
      }
    }
    return null;
  }

  const selectorMap = {
    gemini: [
      "model-response pre code",
      ".response-content pre code",
      "code-block code",
      "model-response",
      ".response-content",
      "message-content",
    ],
    chatgpt: [
      '[data-message-author-role="assistant"] pre code',
      '[data-message-author-role="assistant"] .markdown',
      '[data-message-author-role="assistant"]',
      "article pre code",
    ],
    claude: [
      ".font-claude-message pre code",
      '[data-testid="assistant-message"] pre code',
      ".font-claude-message",
      '[data-testid="assistant-message"]',
      "pre code",
    ],
  };

  const selectors = [...(selectorMap[provider.id] || []), "pre code", "code"];
  const userTurnSelector =
    'user-query, .user-query, [data-message-author-role="user"], [data-testid="user-message"], [data-is-user-message="true"]';
  const seen = new Set();
  let memoryOnlyFallback = null;

  function isInsideUserMessage(node) {
    if (!node) return false;
    if (typeof node.closest === "function") {
      try {
        if (node.closest(userTurnSelector)) return true;
      } catch {
        // Ignore selector matching error
      }
    }
    return false;
  }

  for (const selector of selectors) {
    let nodes = [];
    try {
      nodes = Array.from(doc.querySelectorAll(selector));
    } catch {
      nodes = [];
    }
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (!node || seen.has(node)) continue;
      seen.add(node);
      if (isInsideUserMessage(node)) continue;
      const text = readNodeText(node);
      if (!text || (!text.includes("newCareerMemories") && !text.includes("tailoredResume"))) {
        continue;
      }
      const found = tryParse(text);
      if (found) {
        const resultPayload = {
          ok: true,
          provider: { ...provider },
          url: href,
          rawJson: found.rawJson,
          parsed: found.parsed,
          summary: {
            memoryCount: found.parsed.newCareerMemories.length,
            hasTailoredResume: Boolean(found.parsed.tailoredResume),
          },
        };
        if (found.parsed.tailoredResume) {
          return resultPayload;
        }
        if (!memoryOnlyFallback) {
          memoryOnlyFallback = resultPayload;
        }
      }
    }
  }

  if (memoryOnlyFallback) {
    return memoryOnlyFallback;
  }

  return {
    ok: false,
    provider: { ...provider },
    url: href,
    error:
      "No valid closing JSON block containing tailoredResume was found in the latest AI response yet. Finish your chat until the AI outputs the closing JSON block, then try again.",
  };
}

/**
 * Self-contained composer auto-paste helper for chrome/browser.scripting.executeScript({ func, args }).
 * Waits for the provider's chat composer to mount via bounded setTimeout polling,
 * focuses it, and pastes the prompt text cleanly.
 *
 * HARD INVARIANT (ADR-0009): NEVER clicks Send, NEVER submits a form, and NEVER
 * dispatches Enter. The candidate always reviews and presses Send themselves.
 */
export function pastePromptIntoWebAiPage(promptText, options) {
  const opts = options && typeof options === "object" ? options : {};
  const text = typeof promptText === "string" ? promptText : "";
  const providers = [
    { id: "gemini", label: "Google Gemini", host: "gemini.google.com" },
    { id: "chatgpt", label: "ChatGPT", host: "chatgpt.com" },
    { id: "claude", label: "Claude", host: "claude.ai" },
  ];

  const doc = opts.docOverride || (typeof document !== "undefined" ? document : null);
  const href = String(
    opts.urlOverride ||
      (doc && doc.location && doc.location.href) ||
      (typeof window !== "undefined" && window.location && window.location.href) ||
      ""
  );

  let host = "";
  let protocolOk = false;
  try {
    const parsedUrl = new URL(href);
    protocolOk = parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:";
    host = parsedUrl.hostname.toLowerCase();
  } catch {
    host =
      typeof window !== "undefined" && window.location && window.location.hostname
        ? String(window.location.hostname).toLowerCase()
        : "";
    protocolOk = Boolean(host);
  }

  const provider = protocolOk
    ? providers.find((p) => p.host === host) || null
    : null;

  if (!text.trim()) {
    return Promise.resolve({
      ok: false,
      pasted: false,
      provider: provider ? { ...provider } : null,
      error: "Prompt text is empty.",
    });
  }

  if (!provider) {
    return Promise.resolve({
      ok: false,
      pasted: false,
      provider: null,
      error: "Active tab is not a supported Web AI provider (Gemini, ChatGPT, or Claude).",
    });
  }

  if (!doc || typeof doc.querySelector !== "function") {
    return Promise.resolve({
      ok: false,
      pasted: false,
      provider: { ...provider },
      error: "Unable to access Web AI page document.",
    });
  }

  const composerSelectors = {
    gemini: [
      'rich-textarea [contenteditable="true"]',
      '.ql-editor[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]',
      '[contenteditable="true"][aria-label*="prompt"]',
      '[contenteditable="true"]',
      "textarea",
    ],
    chatgpt: [
      "#prompt-textarea",
      'div.ProseMirror[contenteditable="true"]',
      'textarea[data-id="root"]',
      'textarea[placeholder*="Message"]',
      'div[contenteditable="true"][role="textbox"]',
      "textarea",
    ],
    claude: [
      'div.ProseMirror[contenteditable="true"]',
      '[contenteditable="true"][aria-label*="Claude"]',
      '[contenteditable="true"][aria-label*="prompt"]',
      'fieldset [contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]',
      '[contenteditable="true"]',
      "textarea",
    ],
  };

  const selectors = composerSelectors[provider.id] || [
    'div[contenteditable="true"][role="textbox"]',
    '[contenteditable="true"]',
    "textarea",
  ];

  function isElementUsable(el) {
    if (!el) return false;
    if (el.disabled === true) return false;
    if (el.hidden === true) return false;
    if (typeof el.getAttribute === "function") {
      if (el.getAttribute("aria-disabled") === "true") return false;
      if (el.getAttribute("readonly") !== null) return false;
    }
    return true;
  }

  function findComposer() {
    for (let i = 0; i < selectors.length; i++) {
      const sel = selectors[i];
      let candidate = null;
      try {
        candidate = doc.querySelector(sel);
      } catch {
        candidate = null;
      }
      if (isElementUsable(candidate)) {
        return { element: candidate, selector: sel };
      }
    }
    return null;
  }

  function createEventSafe(type, isInputEvent) {
    if (isInputEvent && typeof InputEvent === "function") {
      try {
        return new InputEvent(type, {
          bubbles: true,
          cancelable: true,
          data: text,
          inputType: "insertText",
        });
      } catch {
        // Fall back to standard Event
      }
    }
    if (typeof Event === "function") {
      try {
        return new Event(type, { bubbles: true, cancelable: true });
      } catch {
        // Fall back to plain mock event object
      }
    }
    return { type, bubbles: true, cancelable: true };
  }

  function writePromptToComposer(el) {
    if (typeof el.focus === "function") {
      try {
        el.focus();
      } catch {
        // Ignore focus errors in background tabs
      }
    }

    const tag = String(el.tagName || "").toUpperCase();
    const isTextareaOrInput = tag === "TEXTAREA" || tag === "INPUT";

    if (isTextareaOrInput) {
      let wroteViaNativeSetter = false;
      try {
        const proto = Object.getPrototypeOf(el);
        const desc = proto ? Object.getOwnPropertyDescriptor(proto, "value") : null;
        if (desc && typeof desc.set === "function") {
          desc.set.call(el, text);
          wroteViaNativeSetter = true;
        }
      } catch {
        wroteViaNativeSetter = false;
      }
      if (!wroteViaNativeSetter) {
        el.value = text;
      }
      if (typeof el.dispatchEvent === "function") {
        el.dispatchEvent(createEventSafe("input", true));
        el.dispatchEvent(createEventSafe("change", false));
      }
      return;
    }

    // Contenteditable / ProseMirror / Quill composer
    el.textContent = text;
    if (
      typeof el.innerText === "string" &&
      el.innerText !== text &&
      (typeof window === "undefined" ||
        typeof window.HTMLElement !== "function" ||
        !(el instanceof window.HTMLElement))
    ) {
      el.innerText = text;
    }
    if (typeof el.dispatchEvent === "function") {
      el.dispatchEvent(createEventSafe("input", true));
    }
  }

  const maxWaitMs =
    typeof opts.maxWaitMs === "number" && opts.maxWaitMs >= 0
      ? opts.maxWaitMs
      : 12000;
  const pollIntervalMs =
    typeof opts.pollIntervalMs === "number" && opts.pollIntervalMs > 0
      ? opts.pollIntervalMs
      : 120;
  const startedAt = Date.now();

  return new Promise((resolve) => {
    function attempt() {
      const found = findComposer();
      if (found) {
        writePromptToComposer(found.element);
        resolve({
          ok: true,
          pasted: true,
          provider: { ...provider },
          selector: found.selector,
        });
        return;
      }

      if (Date.now() - startedAt >= maxWaitMs) {
        resolve({
          ok: false,
          pasted: false,
          provider: { ...provider },
          error:
            "Timed out waiting for the Web AI chat composer to load. Your prompt is already copied to your clipboard so you can paste it manually.",
        });
        return;
      }

      setTimeout(attempt, pollIntervalMs);
    }

    attempt();
  });
}

export function extractWebAiOutputFromDocument(doc, urlOverride) {
  return extractWebAiOutputFromPage(doc, urlOverride);
}

export function parseWebAiPayloadText(rawText) {
  const syntheticDoc = {
    location: { href: "https://gemini.google.com/app" },
    querySelectorAll(selector) {
      if (selector === "model-response") {
        return [{ innerText: String(rawText || ""), textContent: String(rawText || "") }];
      }
      return [];
    },
  };
  const extracted = extractWebAiOutputFromPage(syntheticDoc, "https://gemini.google.com/app");
  return extracted.ok ? { rawJson: extracted.rawJson, parsed: extracted.parsed } : null;
}
