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
 */

export const WEB_AI_PROVIDERS = [
  { id: "gemini", label: "Google Gemini", host: "gemini.google.com" },
  { id: "chatgpt", label: "ChatGPT", host: "chatgpt.com" },
  { id: "claude", label: "Claude", host: "claude.ai" },
];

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

function readNodeText(node) {
  if (!node) return "";
  if (typeof node.fullText === "string" && node.fullText.trim()) {
    return node.fullText.trim();
  }
  return String(node.innerText || node.textContent || "").trim();
}

function tryParseFlowFruPayload(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return null;

  const candidates = [];

  // 1. Fenced ```json ... ``` blocks (prefer latest block in message)
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRegex.exec(text)) !== null) {
    if (match[1] && match[1].trim()) {
      candidates.push(match[1].trim());
    }
  }

  // 2. Raw text itself if it looks like a JSON object
  if (text.startsWith("{") && text.endsWith("}")) {
    candidates.push(text);
  }

  // 3. Balanced top-level JSON object slices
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

  // Evaluate from last candidate to first so latest response wins
  for (let idx = candidates.length - 1; idx >= 0; idx--) {
    const candidate = candidates[idx];
    try {
      const parsed = JSON.parse(candidate);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const hasMemories = Array.isArray(parsed.newCareerMemories);
      const hasResume =
        parsed.tailoredResume !== null &&
        parsed.tailoredResume !== undefined &&
        typeof parsed.tailoredResume === "object" &&
        !Array.isArray(parsed.tailoredResume);
      if (hasMemories || hasResume) {
        return {
          rawJson: candidate,
          parsed: {
            assistantReply:
              typeof parsed.assistantReply === "string" ? parsed.assistantReply : null,
            newCareerMemories: hasMemories ? parsed.newCareerMemories : [],
            tailoredResume: hasResume ? parsed.tailoredResume : null,
          },
        };
      }
    } catch {
      // Try next candidate block
    }
  }

  return null;
}

export function parseWebAiPayloadText(rawText) {
  return tryParseFlowFruPayload(rawText);
}

export function extractWebAiOutputFromDocument(doc, urlOverride) {
  const effectiveUrl =
    urlOverride || (doc && doc.location && doc.location.href) || "";
  const provider = detectWebAiProvider(effectiveUrl);

  if (!provider) {
    return {
      ok: false,
      provider: null,
      url: effectiveUrl,
      error: "Open a Gemini, ChatGPT, or Claude chat tab to capture FlowFRU output.",
    };
  }

  if (!doc || typeof doc.querySelectorAll !== "function") {
    return {
      ok: false,
      provider,
      url: effectiveUrl,
      error: "Unable to read the active Web AI tab.",
    };
  }

  const providerSelectors = {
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

  const selectors = [
    ...(providerSelectors[provider.id] || []),
    "pre code",
    "code",
  ];

  const seen = new Set();
  for (const selector of selectors) {
    let nodes = [];
    try {
      nodes = Array.from(doc.querySelectorAll(selector));
    } catch {
      nodes = [];
    }
    // Inspect from latest response backwards
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (!node || seen.has(node)) continue;
      seen.add(node);
      const text = readNodeText(node);
      if (!text || (!text.includes("newCareerMemories") && !text.includes("tailoredResume"))) {
        continue;
      }
      const found = tryParseFlowFruPayload(text);
      if (found) {
        return {
          ok: true,
          provider,
          url: effectiveUrl,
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
    provider,
    url: effectiveUrl,
    error:
      "No FlowFRU JSON block containing newCareerMemories or tailoredResume was found in the active chat response yet.",
  };
}

/**
 * Self-contained read-only page extractor for scripting.executeScript({ func }).
 * Must remain 100% self-contained with zero external closures and zero DOM writes.
 */
export function extractWebAiOutputFromPage() {
  const providers = [
    { id: "gemini", label: "Google Gemini", host: "gemini.google.com" },
    { id: "chatgpt", label: "ChatGPT", host: "chatgpt.com" },
    { id: "claude", label: "Claude", host: "claude.ai" },
  ];

  const href = String(window.location?.href || "");
  const host = String(window.location?.hostname || "").toLowerCase();
  const provider = providers.find((p) => p.host === host) || null;

  if (!provider) {
    return {
      ok: false,
      provider: null,
      url: href,
      error: "Open a Gemini, ChatGPT, or Claude chat tab to capture FlowFRU output.",
    };
  }

  function tryParse(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return null;
    const candidates = [];
    const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    let m;
    while ((m = fenceRegex.exec(text)) !== null) {
      if (m[1] && m[1].trim()) candidates.push(m[1].trim());
    }
    if (text.startsWith("{") && text.endsWith("}")) {
      candidates.push(text);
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
      nodes = Array.from(document.querySelectorAll(selector));
    } catch {
      nodes = [];
    }
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (!node || seen.has(node)) continue;
      seen.add(node);
      const text = String(node.innerText || node.textContent || "").trim();
      if (!text || (!text.includes("newCareerMemories") && !text.includes("tailoredResume"))) {
        continue;
      }
      const found = tryParse(text);
      if (found) {
        return {
          ok: true,
          provider,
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
    provider,
    url: href,
    error:
      "No FlowFRU JSON block containing newCareerMemories or tailoredResume was found in the active chat response yet.",
  };
}
