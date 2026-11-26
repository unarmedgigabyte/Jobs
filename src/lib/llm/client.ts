import type {
  LLMCompletionRequest,
  LLMCompletionResponse,
  LLMProvider,
} from "./types";

export class LlmClientError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "LlmClientError";
    this.status = status;
  }
}

/**
 * Unified client utility to call the authenticated server-side BYOK LLM proxy.
 * Plaintext API keys are NEVER sent from the browser — the server decrypts
 * the user's saved key from Supabase `users.byok_credentials_encrypted`.
 */
export async function callLLM(
  request: LLMCompletionRequest,
  fetchImpl: typeof fetch = fetch
): Promise<LLMCompletionResponse> {
  const payload: LLMCompletionRequest = {
    ...(request.provider ? { provider: request.provider } : {}),
    ...(request.model ? { model: request.model } : {}),
    messages: request.messages,
    systemPrompt: request.systemPrompt,
    temperature: request.temperature ?? 0.4,
    maxTokens: request.maxTokens ?? 4096,
    testOnly: request.testOnly,
  };

  const response = await fetchImpl("/api/llm/generate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  let data: Record<string, unknown> = {};
  try {
    const parsed = await response.json();
    if (parsed && typeof parsed === "object") {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = {};
  }

  if (!response.ok) {
    const message =
      typeof data.error === "string" && data.error.trim()
        ? data.error
        : `LLM request failed with status ${response.status}.`;
    throw new LlmClientError(message, response.status);
  }

  return data as unknown as LLMCompletionResponse;
}

/**
 * Tests the currently saved server-side encrypted BYOK Key for a provider/model.
 */
export async function testLLMConnection(
  options: { provider?: LLMProvider; model?: string } = {},
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; message: string; model?: string }> {
  try {
    const res = await callLLM(
      {
        provider: options.provider,
        model: options.model,
        messages: [{ role: "user", content: "ping" }],
        testOnly: true,
      },
      fetchImpl
    );

    return {
      ok: true,
      message: `Connected successfully to ${res.model}!`,
      model: res.model,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? err.message
          : "Failed to connect to LLM provider.",
    };
  }
}
