/**
 * FlowFRU Browser Extension — Human-in-the-Loop Web AI Active-Tab Capture
 *
 * Strictly READ-ONLY extraction invoked ONLY when the user explicitly clicks
 * "Capture to FlowFRU" inside the extension sidebar on gemini.google.com,
 * chatgpt.com, or claude.ai.
 *
 * HARD INVARIANTS (ADR-0007):
 *  - ZERO automated Send loops or composer interaction.
 *  - ZERO background chat scraping, timers, or observers.
 *  - ZERO console logging or page Web Storage access.
 *  - Extension NEVER modifies resume_profiles directly; tailoredResume is handed
 *    off via URL fragment to FlowFRU's web review UI.
 */

export const WEB_AI_PROVIDERS = [
  { id: "gemini", label: "Google Gemini", host: "gemini.google.com" },
  { id: "chatgpt", label: "ChatGPT", host: "chatgpt.com" },
  { id: "claude", label: "Claude", host: "claude.ai" },
];

export const EXTENSION_CAPTURE_HASH_PREFIX = "#flowfru-capture=";
export const MAX_EXTENSION_CAPTURE_HASH_BYTES = 16 * 1024;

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
  const seen = new Set();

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
      const text = readNodeText(node);
      if (!text || (!text.includes("newCareerMemories") && !text.includes("tailoredResume"))) {
        continue;
      }
      const found = tryParse(text);
      if (found) {
        return {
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
      }
    }
  }

  return {
    ok: false,
    provider: { ...provider },
    url: href,
    error:
      "No FlowFRU JSON block containing newCareerMemories or tailoredResume was found in the active chat response yet.",
  };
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
