import { NextRequest, NextResponse } from "next/server";
import { EncryptionConfigError } from "@/lib/encryption";
import {
  ALLOWED_LLM_MODELS,
  ALLOWED_LLM_PROVIDERS,
  isAllowedModel,
  isAllowedProvider,
  type LLMCompletionResponse,
  type LLMMessage,
  type LLMProvider,
} from "@/lib/llm/types";
import {
  ByokAuthError,
  ByokPersistenceError,
  loadDecryptedByokCredentialsForUser,
  requireByokUser,
  resolveByokSupabase,
  type ByokSupabaseClient,
} from "@/lib/llm/byok-service";

export const LLM_REQUEST_TIMEOUT_MS = 60_000;

export interface GenerateLlmDeps {
  supabase?: ByokSupabaseClient;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function isSupabaseClient(
  candidate: ByokSupabaseClient | GenerateLlmDeps | undefined
): candidate is ByokSupabaseClient {
  return Boolean(
    candidate &&
      typeof candidate === "object" &&
      "auth" in candidate &&
      typeof candidate.auth?.getUser === "function"
  );
}

export function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

export interface ProviderCallResult {
  ok: boolean;
  status: number;
  payload?: LLMCompletionResponse;
  error?: string;
}

export async function invokeProviderCompletion(params: {
  provider: LLMProvider;
  apiKey: string;
  model: string;
  messages: LLMMessage[];
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
  cacheSystemPrompt?: boolean;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
}): Promise<ProviderCallResult> {
  switch (params.provider) {
    case "anthropic":
      return callAnthropicRaw(params);
    case "openai":
      return callOpenAIRaw(params);
    case "gemini":
      return callGeminiRaw(params);
  }
}

async function safeParseJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await response.json();
    if (parsed && typeof parsed === "object") {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export async function handleGenerateLlm(
  request: NextRequest,
  supabaseOrDeps?: ByokSupabaseClient | GenerateLlmDeps
): Promise<NextResponse> {
  const deps: GenerateLlmDeps = isSupabaseClient(supabaseOrDeps)
    ? { supabase: supabaseOrDeps }
    : supabaseOrDeps ?? {};

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS;

  let supabase: ByokSupabaseClient;
  let user: { id: string; email: string };
  try {
    supabase = await resolveByokSupabase({ supabase: deps.supabase });
    user = await requireByokUser(supabase);
  } catch (error) {
    if (error instanceof ByokAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { error: "Request body must be a JSON object." },
        { status: 400 }
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  // Validate explicit provider early if caller provided one (never accept "manual" or unknown providers)
  const requestedProviderRaw = body.provider;
  if (
    requestedProviderRaw !== undefined &&
    requestedProviderRaw !== null &&
    requestedProviderRaw !== "" &&
    !isAllowedProvider(requestedProviderRaw)
  ) {
    return NextResponse.json(
      {
        error: `Unsupported LLM provider. Allowed providers: ${ALLOWED_LLM_PROVIDERS.join(", ")}.`,
      },
      { status: 400 }
    );
  }

  const requestedProvider: LLMProvider | undefined = isAllowedProvider(
    requestedProviderRaw
  )
    ? requestedProviderRaw
    : undefined;

  const requestedModelRaw = body.model;
  if (
    requestedProvider &&
    requestedModelRaw !== undefined &&
    requestedModelRaw !== null &&
    requestedModelRaw !== "" &&
    !isAllowedModel(requestedProvider, requestedModelRaw)
  ) {
    return NextResponse.json(
      {
        error: `Model is not in the allowlist for ${requestedProvider}. Allowed models: ${ALLOWED_LLM_MODELS[requestedProvider].join(", ")}.`,
      },
      { status: 400 }
    );
  }

  // Strictly decrypt the user's server-stored BYOK Key — NEVER trust plaintext apiKey from request body
  let stored;
  try {
    stored = await loadDecryptedByokCredentialsForUser(supabase, user.id);
  } catch (error) {
    if (error instanceof EncryptionConfigError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (error instanceof ByokPersistenceError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: "Unable to load encrypted BYOK credentials." },
      { status: 500 }
    );
  }

  if (!stored) {
    return NextResponse.json(
      {
        error:
          "No BYOK Key configured on your account. Click Connect to your LLM inside Customize Resume to save an encrypted Anthropic, OpenAI, or Google Gemini API key.",
      },
      { status: 422 }
    );
  }

  const provider: LLMProvider = requestedProvider ?? stored.activeProvider;
  const providerCreds = stored.providers[provider];

  if (!providerCreds?.apiKey) {
    return NextResponse.json(
      {
        error: `No BYOK Key configured for ${provider}. Click Connect to your LLM inside Customize Resume to save your encrypted ${provider} API key.`,
      },
      { status: 422 }
    );
  }

  const model =
    requestedModelRaw !== undefined &&
    requestedModelRaw !== null &&
    requestedModelRaw !== ""
      ? requestedModelRaw
      : providerCreds.model;

  if (!isAllowedModel(provider, model)) {
    return NextResponse.json(
      {
        error: `Model is not in the allowlist for ${provider}. Allowed models: ${ALLOWED_LLM_MODELS[provider].join(", ")}.`,
      },
      { status: 400 }
    );
  }

  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages: LLMMessage[] = rawMessages
    .filter(
      (m): m is LLMMessage =>
        Boolean(m) &&
        typeof m === "object" &&
        typeof (m as { content?: unknown }).content === "string" &&
        ["system", "user", "assistant"].includes(
          String((m as { role?: unknown }).role)
        )
    )
    .map((m) => ({ role: m.role, content: m.content }));

  const systemPrompt =
    typeof body.systemPrompt === "string" ? body.systemPrompt : undefined;
  const temperature =
    typeof body.temperature === "number" && Number.isFinite(body.temperature)
      ? Math.max(0, Math.min(2, body.temperature))
      : 0.4;
  const maxTokens =
    typeof body.maxTokens === "number" && Number.isFinite(body.maxTokens)
      ? Math.max(16, Math.min(8192, Math.round(body.maxTokens)))
      : 4096;
  const cacheSystemPrompt = Boolean(body.cacheSystemPrompt);
  const testOnly = Boolean(body.testOnly);

  const payloadMessages: LLMMessage[] = testOnly
    ? [{ role: "user", content: "Respond strictly with the single word: OK" }]
    : messages;

  try {
    const signal = AbortSignal.timeout(timeoutMs);
    const effectiveMaxTokens = testOnly
      ? isOpenAiReasoningOrGpt5Model(provider, model)
        ? 128
        : 20
      : maxTokens;

    const result = await invokeProviderCompletion({
      provider,
      apiKey: providerCreds.apiKey,
      model,
      messages: payloadMessages,
      systemPrompt,
      temperature,
      maxTokens: effectiveMaxTokens,
      cacheSystemPrompt: testOnly ? false : cacheSystemPrompt,
      fetchImpl,
      signal,
    });

    if (!result.ok || !result.payload) {
      return NextResponse.json(
        { error: result.error || `LLM provider error (${result.status})` },
        { status: result.status }
      );
    }

    return NextResponse.json(result.payload);
  } catch (error: unknown) {
    if (isTimeoutError(error)) {
      return NextResponse.json(
        {
          error: `LLM provider request timed out after ${Math.round(timeoutMs / 1000)} seconds. Please try again.`,
        },
        { status: 504 }
      );
    }
    console.error("BYOK Proxy error:", error);
    return NextResponse.json(
      {
        error: "Failed to communicate with the selected LLM provider.",
      },
      { status: 502 }
    );
  }
}

export function isOpenAiReasoningOrGpt5Model(
  provider: LLMProvider,
  model: string
): boolean {
  if (provider !== "openai") return false;
  return (
    model.startsWith("o1") ||
    model.startsWith("o3") ||
    model.startsWith("o4") ||
    model.startsWith("gpt-5") ||
    model.startsWith("gpt-6")
  );
}

function anthropicSupportsTemperature(model: string): boolean {
  // Newer Anthropic 5.x models accept temperature cleanly when sent alone (never paired with top_p/top_k),
  // while specialized reasoning/narrative variants omit temperature if unsupported.
  return !model.includes("thinking");
}

interface ProviderCallParams {
  apiKey: string;
  model: string;
  messages: LLMMessage[];
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
  cacheSystemPrompt?: boolean;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
}

async function callAnthropicRaw(params: ProviderCallParams): Promise<ProviderCallResult> {
  const {
    apiKey,
    model,
    messages,
    systemPrompt,
    temperature,
    maxTokens,
    cacheSystemPrompt,
    fetchImpl,
    signal,
  } = params;

  const formattedMessages = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

  if (formattedMessages.length === 0) {
    formattedMessages.push({ role: "user", content: "Hello" });
  }

  const requestBody: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    messages: formattedMessages,
  };

  if (anthropicSupportsTemperature(model) && Number.isFinite(temperature)) {
    requestBody.temperature = Math.max(0, Math.min(1, temperature));
  }

  if (systemPrompt) {
    requestBody.system = cacheSystemPrompt
      ? [
          {
            type: "text",
            text: systemPrompt,
            cache_control: { type: "ephemeral" },
          },
        ]
      : systemPrompt;
  }

  const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey.trim(),
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(requestBody),
    signal,
  });

  const data = await safeParseJson(res);

  if (!res.ok) {
    const errObj = data.error as { message?: string } | undefined;
    const errorMsg = errObj?.message || `Anthropic API error (${res.status})`;
    return { ok: false, status: res.status, error: errorMsg };
  }

  const contentArr = Array.isArray(data.content)
    ? (data.content as Array<{ text?: string }>)
    : [];
  const usage = data.usage as
    | {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
      }
    | undefined;

  const responsePayload: LLMCompletionResponse = {
    content: contentArr[0]?.text || "",
    provider: "anthropic",
    model,
    usage: {
      promptTokens: usage?.input_tokens,
      completionTokens: usage?.output_tokens,
      totalTokens: (usage?.input_tokens || 0) + (usage?.output_tokens || 0),
      ...(typeof usage?.cache_read_input_tokens === "number"
        ? { cacheReadTokens: usage.cache_read_input_tokens }
        : {}),
      ...(typeof usage?.cache_creation_input_tokens === "number"
        ? { cacheCreationTokens: usage.cache_creation_input_tokens }
        : {}),
    },
  };

  return { ok: true, status: 200, payload: responsePayload };
}

async function callOpenAIRaw(params: ProviderCallParams): Promise<ProviderCallResult> {
  const { apiKey, model, messages, systemPrompt, temperature, maxTokens, fetchImpl, signal } =
    params;

  const formattedMessages: { role: string; content: string }[] = [];
  if (systemPrompt) {
    formattedMessages.push({ role: "system", content: systemPrompt });
  }
  for (const m of messages) {
    formattedMessages.push({ role: m.role, content: m.content });
  }

  if (formattedMessages.length === 0) {
    formattedMessages.push({ role: "user", content: "Hello" });
  }

  const isReasoningModel = isOpenAiReasoningOrGpt5Model("openai", model);

  const requestBody: Record<string, unknown> = {
    model,
    messages: formattedMessages,
  };

  if (isReasoningModel) {
    requestBody.max_completion_tokens = maxTokens;
  } else {
    requestBody.max_tokens = maxTokens;
    requestBody.temperature = temperature;
  }

  const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify(requestBody),
    signal,
  });

  const data = await safeParseJson(res);

  if (!res.ok) {
    const errObj = data.error as { message?: string } | undefined;
    const errorMsg = errObj?.message || `OpenAI API error (${res.status})`;
    return { ok: false, status: res.status, error: errorMsg };
  }

  const choices = Array.isArray(data.choices)
    ? (data.choices as Array<{ message?: { content?: string } }>)
    : [];
  const usage = data.usage as
    | { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
    | undefined;

  const responsePayload: LLMCompletionResponse = {
    content: choices[0]?.message?.content || "",
    provider: "openai",
    model,
    usage: {
      promptTokens: usage?.prompt_tokens,
      completionTokens: usage?.completion_tokens,
      totalTokens: usage?.total_tokens,
    },
  };

  return { ok: true, status: 200, payload: responsePayload };
}

async function callGeminiRaw(params: ProviderCallParams): Promise<ProviderCallResult> {
  const { apiKey, model, messages, systemPrompt, temperature, maxTokens, fetchImpl, signal } =
    params;

  const contents = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  if (contents.length === 0) {
    contents.push({ role: "user", parts: [{ text: "Hello" }] });
  }

  const requestBody: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
    },
  };

  if (systemPrompt) {
    requestBody.systemInstruction = {
      parts: [{ text: systemPrompt }],
    };
  }

  // Strictly pass Gemini API key in HTTP header (NEVER ?key=... query string)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey.trim(),
    },
    body: JSON.stringify(requestBody),
    signal,
  });

  const data = await safeParseJson(res);

  if (!res.ok) {
    const errObj = data.error as { message?: string } | undefined;
    const errorMsg = errObj?.message || `Gemini API error (${res.status})`;
    return { ok: false, status: res.status, error: errorMsg };
  }

  const candidates = Array.isArray(data.candidates)
    ? (data.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }>)
    : [];
  const usage = data.usageMetadata as
    | {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      }
    | undefined;

  const responsePayload: LLMCompletionResponse = {
    content: candidates[0]?.content?.parts?.[0]?.text || "",
    provider: "gemini",
    model,
    usage: {
      promptTokens: usage?.promptTokenCount,
      completionTokens: usage?.candidatesTokenCount,
      totalTokens: usage?.totalTokenCount,
    },
  };

  return { ok: true, status: 200, payload: responsePayload };
}
