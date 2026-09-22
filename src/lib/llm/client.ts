import {
  LLMCompletionRequest,
  LLMCompletionResponse,
  LLMConfig,
  TailoringPromptParams,
} from "./types";
import { getActiveLLMConfig, loadLLMSettings } from "./storage";
import { generateTailoringPrompt } from "./prompt-generator";
import type { CvDiffEntry } from "@/lib/types";

/**
 * Unified client utility to call the BYOK LLM proxy.
 */
export async function callLLM(
  request: Partial<LLMCompletionRequest> & { messages: LLMCompletionRequest["messages"] },
  overrideConfig?: LLMConfig
): Promise<LLMCompletionResponse> {
  const active = overrideConfig || getActiveLLMConfig();

  const provider = request.provider || active.provider;
  const model = request.model || active.model;
  const apiKey = request.apiKey || active.apiKey;

  if (provider === "manual") {
    throw new Error(
      "Manual Fallback Mode is active. Use the 1-Click Copy Prompt button to paste into ChatGPT, Claude, or Gemini web apps for free."
    );
  }

  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      `No API key configured for ${provider}. Please open AI Settings to enter your key.`
    );
  }

  const payload: LLMCompletionRequest = {
    provider,
    model,
    apiKey,
    messages: request.messages,
    systemPrompt: request.systemPrompt,
    temperature: request.temperature ?? active.temperature ?? 0.7,
    maxTokens: request.maxTokens ?? active.maxTokens ?? 4096,
    testOnly: request.testOnly,
  };

  const response = await fetch("/api/llm/generate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || `LLM request failed with status ${response.status}`);
  }

  return data as LLMCompletionResponse;
}

/**
 * Verifies that a user's API key and model selection can connect successfully.
 */
export async function testLLMConnection(
  config: LLMConfig
): Promise<{ ok: boolean; message: string; model?: string }> {
  if (config.provider === "manual") {
    return {
      ok: true,
      message: "Manual mode is always available (no API key required).",
      model: "Zero-Cost Copy",
    };
  }

  if (!config.apiKey || !config.apiKey.trim()) {
    return {
      ok: false,
      message: `Please enter an API key for ${config.provider}.`,
    };
  }

  try {
    const res = await callLLM(
      {
        messages: [{ role: "user", content: "ping" }],
        testOnly: true,
      },
      config
    );

    return {
      ok: true,
      message: `Connected successfully to ${config.model}!`,
      model: res.model,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: err.message || "Failed to connect to LLM provider.",
    };
  }
}

/**
 * Executes a full resume tailoring request using the configured BYOK LLM,
 * and parses structured before/after diff entries from the LLM's response.
 */
export async function tailorResumeWithBYOK(
  params: TailoringPromptParams,
  configOverride?: LLMConfig
): Promise<{
  diffEntries: CvDiffEntry[];
  rawText: string;
  summary?: string;
}> {
  const prompt = generateTailoringPrompt(params);

  const response = await callLLM(
    {
      messages: [{ role: "user", content: prompt }],
      systemPrompt:
        "You are an expert resume tailoring assistant. Follow the requested format strictly and include the JSON diff array.",
    },
    configOverride
  );

  const rawText = response.content;
  const diffEntries = extractDiffEntriesFromText(rawText);

  return {
    diffEntries,
    rawText,
  };
}

/**
 * Extracts structured JSON diff entries from raw markdown or LLM response.
 */
export function extractDiffEntriesFromText(text: string): CvDiffEntry[] {
  try {
    // Look for ```json [...] ``` codeblocks
    const jsonBlockRegex = /```(?:json)?\s*([\s\S]*?)\s*```/g;
    let match;
    while ((match = jsonBlockRegex.exec(text)) !== null) {
      const codeContent = match[1].trim();
      if (codeContent.startsWith("[") && codeContent.endsWith("]")) {
        const parsed = JSON.parse(codeContent);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].original) {
          return parsed.map((item, idx) => ({
            id: `diff_${idx + 1}_${Date.now()}`,
            section: item.section || "Experience",
            original: item.original || "",
            rewritten: item.rewritten || "",
            reason: item.reason || "Optimized for keyword alignment and impact.",
          }));
        }
      }
    }

    // Direct JSON array search in text
    const directArrayMatch = text.match(/\[\s*\{[\s\S]*\}\s*\]/);
    if (directArrayMatch) {
      const parsed = JSON.parse(directArrayMatch[0]);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].original) {
        return parsed.map((item, idx) => ({
          id: `diff_${idx + 1}_${Date.now()}`,
          section: item.section || "Experience",
          original: item.original || "",
          rewritten: item.rewritten || "",
          reason: item.reason || "Optimized for keyword alignment and impact.",
        }));
      }
    }
  } catch (err) {
    console.warn("Could not parse JSON diff block from LLM output:", err);
  }

  return [];
}
