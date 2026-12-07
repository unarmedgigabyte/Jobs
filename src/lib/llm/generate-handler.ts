import { NextRequest, NextResponse } from "next/server";
import { EncryptionConfigError } from "@/lib/encryption";
import {
  type LLMCompletionResponse,
  type LLMMessage,
  type LLMProvider,
} from "@/lib/llm/types";
import {
  ByokAuthError,
  ByokNotConfiguredError,
  ByokPersistenceError,
  ByokValidationError,
  requireByokUser,
  resolveAuthorizedByokProvider,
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

export function resolveFastNonReasoningModel(
  provider: LLMProvider,
  model: string
): string {
  const trimmed = model.trim();
  switch (provider) {
    case "openai":
      if (
        trimmed.startsWith("o1") ||
        trimmed.startsWith("o3") ||
        trimmed.startsWith("o4") ||
        trimmed.includes("reasoning")
      ) {
        return "gpt-4o-mini";
      }
      return trimmed;
    case "anthropic":
      if (trimmed.includes("thinking")) {
        return "claude-3-5-haiku-20241022";
      }
      return trimmed;
    case "gemini":
      if (trimmed.includes("2.5-pro") || trimmed.includes("thinking")) {
        return "gemini-2.5-flash";
      }
      return trimmed;
    case "openrouter":
      if (/deepseek-r1|qwq|\bo1\b|\bo3\b|\bo4\b|thinking|reasoning/i.test(trimmed)) {
        return "openrouter/free";
      }
      return trimmed;
    case "custom_openai":
      return trimmed;
  }
}

export async function invokeProviderCompletion(params: {
  provider: LLMProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
  messages: LLMMessage[];
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
  cacheSystemPrompt?: boolean;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
}): Promise<ProviderCallResult> {
  switch (params.provider) {
    case "openrouter":
      return callOpenRouterRaw(params);
    case "anthropic":
      return callAnthropicRaw(params);
    case "openai":
      return callOpenAIRaw(params);
    case "gemini":
      return callGeminiRaw(params);
    case "custom_openai":
      return callCustomOpenAIRaw(params);
  }
}

export async function streamProviderCompletion(params: {
  provider: LLMProvider;
  apiKey: string;
  model: string;
  baseUrl?: string;
  messages: LLMMessage[];
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
  cacheSystemPrompt?: boolean;
  fastNonReasoning?: boolean;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
  onToken?: (delta: string) => void;
}): Promise<ProviderCallResult> {
  const effectiveModel = params.fastNonReasoning
    ? resolveFastNonReasoningModel(params.provider, params.model)
    : params.model;
  const effectiveParams = { ...params, model: effectiveModel };

  switch (params.provider) {
    case "openrouter":
      return streamOpenAICompatibleRaw({
        ...effectiveParams,
        provider: "openrouter",
        endpoint: "https://openrouter.ai/api/v1/chat/completions",
        extraHeaders: {
          "HTTP-Referer":
            process.env.NEXT_PUBLIC_SITE_URL ||
            process.env.NEXT_PUBLIC_APP_URL ||
            "https://flowfru.app",
          "X-Title": "FlowFRU",
        },
        errorLabel: "OpenRouter",
      });
    case "openai":
      return streamOpenAICompatibleRaw({
        ...effectiveParams,
        provider: "openai",
        endpoint: "https://api.openai.com/v1/chat/completions",
        errorLabel: "OpenAI",
      });
    case "custom_openai": {
      const baseUrl = params.baseUrl?.trim().replace(/\/+$/, "");
      if (!baseUrl) {
        return {
          ok: false,
          status: 400,
          error: "Custom OpenAI-Compatible gateway Base URL is required.",
        };
      }
      return streamOpenAICompatibleRaw({
        ...effectiveParams,
        provider: "custom_openai",
        endpoint: `${baseUrl}/chat/completions`,
        errorLabel: "Custom Gateway",
      });
    }
    case "anthropic":
      return streamAnthropicRaw(effectiveParams);
    case "gemini":
      return streamGeminiRaw(effectiveParams);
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

  let resolvedByok;
  try {
    resolvedByok = await resolveAuthorizedByokProvider({
      supabase,
      userId: user.id,
      requestedProvider: body.provider,
      requestedModel: body.model,
    });
  } catch (error) {
    if (error instanceof ByokValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof ByokNotConfiguredError) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    if (
      error instanceof EncryptionConfigError ||
      error instanceof ByokPersistenceError
    ) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: "Unable to load encrypted BYOK credentials." },
      { status: 500 }
    );
  }

  const { provider, model, apiKey, baseUrl } = resolvedByok;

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
      apiKey,
      model,
      baseUrl,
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
  baseUrl?: string;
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

async function callOpenAICompatibleRaw(
  params: ProviderCallParams & {
    provider: "openai" | "openrouter" | "custom_openai";
    endpoint: string;
    extraHeaders?: Record<string, string>;
    errorLabel: string;
  }
): Promise<ProviderCallResult> {
  const {
    provider,
    endpoint,
    extraHeaders,
    errorLabel,
    apiKey,
    model,
    messages,
    systemPrompt,
    temperature,
    maxTokens,
    fetchImpl,
    signal,
  } = params;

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

  const isReasoningModel =
    provider === "openai" && isOpenAiReasoningOrGpt5Model("openai", model);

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

  const trimmedKey = apiKey.trim();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(trimmedKey ? { Authorization: `Bearer ${trimmedKey}` } : {}),
    ...(extraHeaders ?? {}),
  };

  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(requestBody),
    signal,
  });

  const data = await safeParseJson(res);

  if (!res.ok) {
    const errObj = data.error as { message?: string } | undefined;
    const errorMsg = errObj?.message || `${errorLabel} API error (${res.status})`;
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
    provider,
    model,
    usage: {
      promptTokens: usage?.prompt_tokens,
      completionTokens: usage?.completion_tokens,
      totalTokens: usage?.total_tokens,
    },
  };

  return { ok: true, status: 200, payload: responsePayload };
}

async function callOpenAIRaw(params: ProviderCallParams): Promise<ProviderCallResult> {
  return callOpenAICompatibleRaw({
    ...params,
    provider: "openai",
    endpoint: "https://api.openai.com/v1/chat/completions",
    errorLabel: "OpenAI",
  });
}

async function callCustomOpenAIRaw(params: ProviderCallParams): Promise<ProviderCallResult> {
  const baseUrl = params.baseUrl?.trim().replace(/\/+$/, "");
  if (!baseUrl) {
    return {
      ok: false,
      status: 400,
      error: "Custom OpenAI-Compatible gateway Base URL is required.",
    };
  }
  return callOpenAICompatibleRaw({
    ...params,
    provider: "custom_openai",
    endpoint: `${baseUrl}/chat/completions`,
    errorLabel: "Custom Gateway",
  });
}

async function callOpenRouterRaw(params: ProviderCallParams): Promise<ProviderCallResult> {
  const referer =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://flowfru.app";
  return callOpenAICompatibleRaw({
    ...params,
    provider: "openrouter",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    extraHeaders: {
      "HTTP-Referer": referer,
      "X-Title": "FlowFRU",
    },
    errorLabel: "OpenRouter",
  });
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

async function consumeSseLines(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: string | null, data: string) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent: string | null = null;
  let dataLines: string[] = [];

  const flushEvent = () => {
    if (dataLines.length > 0) {
      onEvent(currentEvent, dataLines.join("\n"));
    }
    currentEvent = null;
    dataLines = [];
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line === "") {
        flushEvent();
      } else if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
  }
  if (buffer.startsWith("data:")) {
    dataLines.push(buffer.slice(5).trim());
  }
  flushEvent();
}

async function streamOpenAICompatibleRaw(
  params: ProviderCallParams & {
    provider: "openai" | "openrouter" | "custom_openai";
    endpoint: string;
    extraHeaders?: Record<string, string>;
    errorLabel: string;
    onToken?: (delta: string) => void;
  }
): Promise<ProviderCallResult> {
  const {
    provider,
    endpoint,
    extraHeaders,
    errorLabel,
    apiKey,
    model,
    messages,
    systemPrompt,
    temperature,
    maxTokens,
    fetchImpl,
    signal,
    onToken,
  } = params;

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

  const isReasoningModel =
    provider === "openai" && isOpenAiReasoningOrGpt5Model("openai", model);

  const requestBody: Record<string, unknown> = {
    model,
    messages: formattedMessages,
    stream: true,
  };
  if (provider === "openai" || provider === "openrouter") {
    requestBody.stream_options = { include_usage: true };
  }
  if (isReasoningModel) {
    requestBody.max_completion_tokens = maxTokens;
  } else {
    requestBody.max_tokens = maxTokens;
    requestBody.temperature = temperature;
  }

  const trimmedKey = apiKey.trim();
  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(trimmedKey ? { Authorization: `Bearer ${trimmedKey}` } : {}),
      ...(extraHeaders ?? {}),
    },
    body: JSON.stringify(requestBody),
    signal,
  });

  if (!res.ok) {
    const data = await safeParseJson(res);
    const errObj = data.error as { message?: string } | undefined;
    return {
      ok: false,
      status: res.status,
      error: errObj?.message || `${errorLabel} API error (${res.status})`,
    };
  }

  const contentType = res.headers.get("Content-Type") ?? "";
  if (!res.body || contentType.includes("application/json")) {
    const data = await safeParseJson(res);
    const choices = Array.isArray(data.choices)
      ? (data.choices as Array<{ message?: { content?: string } }>)
      : [];
    const content = choices[0]?.message?.content || "";
    if (content) onToken?.(content);
    const usage = data.usage as
      | { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
      | undefined;
    return {
      ok: true,
      status: 200,
      payload: {
        content,
        provider,
        model,
        usage: {
          promptTokens: usage?.prompt_tokens,
          completionTokens: usage?.completion_tokens,
          totalTokens: usage?.total_tokens,
        },
      },
    };
  }

  let content = "";
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;
  let totalTokens: number | undefined;

  await consumeSseLines(res.body, (_evt, rawData) => {
    if (!rawData || rawData === "[DONE]") return;
    try {
      const parsed = JSON.parse(rawData) as {
        choices?: Array<{ delta?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const delta = parsed.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta.length > 0) {
        content += delta;
        onToken?.(delta);
      }
      if (parsed.usage) {
        promptTokens = parsed.usage.prompt_tokens ?? promptTokens;
        completionTokens = parsed.usage.completion_tokens ?? completionTokens;
        totalTokens = parsed.usage.total_tokens ?? totalTokens;
      }
    } catch {
      // ignore malformed SSE chunk
    }
  });

  return {
    ok: true,
    status: 200,
    payload: {
      content,
      provider,
      model,
      usage: { promptTokens, completionTokens, totalTokens },
    },
  };
}

async function streamAnthropicRaw(
  params: ProviderCallParams & { onToken?: (delta: string) => void }
): Promise<ProviderCallResult> {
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
    onToken,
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
    stream: true,
  };
  if (anthropicSupportsTemperature(model) && Number.isFinite(temperature)) {
    requestBody.temperature = Math.max(0, Math.min(1, temperature));
  }
  if (systemPrompt) {
    requestBody.system = cacheSystemPrompt
      ? [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }]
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

  if (!res.ok) {
    const data = await safeParseJson(res);
    const errObj = data.error as { message?: string } | undefined;
    return {
      ok: false,
      status: res.status,
      error: errObj?.message || `Anthropic API error (${res.status})`,
    };
  }

  const contentType = res.headers.get("Content-Type") ?? "";
  if (!res.body || contentType.includes("application/json")) {
    const data = await safeParseJson(res);
    const contentArr = Array.isArray(data.content)
      ? (data.content as Array<{ text?: string }>)
      : [];
    const content = contentArr[0]?.text || "";
    if (content) onToken?.(content);
    const usage = data.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    return {
      ok: true,
      status: 200,
      payload: {
        content,
        provider: "anthropic",
        model,
        usage: {
          promptTokens: usage?.input_tokens,
          completionTokens: usage?.output_tokens,
          totalTokens: (usage?.input_tokens || 0) + (usage?.output_tokens || 0),
        },
      },
    };
  }

  let content = "";
  let promptTokens = 0;
  let completionTokens = 0;

  await consumeSseLines(res.body, (_evt, rawData) => {
    if (!rawData) return;
    try {
      const parsed = JSON.parse(rawData) as {
        type?: string;
        delta?: { type?: string; text?: string };
        message?: { usage?: { input_tokens?: number } };
        usage?: { output_tokens?: number };
      };
      if (parsed.type === "message_start" && parsed.message?.usage?.input_tokens) {
        promptTokens = parsed.message.usage.input_tokens;
      } else if (
        parsed.type === "content_block_delta" &&
        parsed.delta?.type === "text_delta" &&
        typeof parsed.delta.text === "string"
      ) {
        content += parsed.delta.text;
        onToken?.(parsed.delta.text);
      } else if (parsed.type === "message_delta" && parsed.usage?.output_tokens) {
        completionTokens = parsed.usage.output_tokens;
      }
    } catch {
      // ignore malformed SSE chunk
    }
  });

  return {
    ok: true,
    status: 200,
    payload: {
      content,
      provider: "anthropic",
      model,
      usage: {
        promptTokens: promptTokens || undefined,
        completionTokens: completionTokens || undefined,
        totalTokens: promptTokens + completionTokens || undefined,
      },
    },
  };
}

async function streamGeminiRaw(
  params: ProviderCallParams & {
    fastNonReasoning?: boolean;
    onToken?: (delta: string) => void;
  }
): Promise<ProviderCallResult> {
  const {
    apiKey,
    model,
    messages,
    systemPrompt,
    temperature,
    maxTokens,
    fastNonReasoning,
    fetchImpl,
    signal,
    onToken,
  } = params;

  const contents = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  if (contents.length === 0) {
    contents.push({ role: "user", parts: [{ text: "Hello" }] });
  }

  const generationConfig: Record<string, unknown> = {
    temperature,
    maxOutputTokens: maxTokens,
  };
  if (fastNonReasoning && model.startsWith("gemini-2.5-flash")) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const requestBody: Record<string, unknown> = {
    contents,
    generationConfig,
  };
  if (systemPrompt) {
    requestBody.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey.trim(),
    },
    body: JSON.stringify(requestBody),
    signal,
  });

  if (!res.ok) {
    const data = await safeParseJson(res);
    const errObj = data.error as { message?: string } | undefined;
    return {
      ok: false,
      status: res.status,
      error: errObj?.message || `Gemini API error (${res.status})`,
    };
  }

  const contentType = res.headers.get("Content-Type") ?? "";
  if (!res.body || contentType.includes("application/json")) {
    const data = await safeParseJson(res);
    const candidates = Array.isArray(data.candidates)
      ? (data.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }>)
      : [];
    const content = candidates[0]?.content?.parts?.[0]?.text || "";
    if (content) onToken?.(content);
    const usage = data.usageMetadata as
      | { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number }
      | undefined;
    return {
      ok: true,
      status: 200,
      payload: {
        content,
        provider: "gemini",
        model,
        usage: {
          promptTokens: usage?.promptTokenCount,
          completionTokens: usage?.candidatesTokenCount,
          totalTokens: usage?.totalTokenCount,
        },
      },
    };
  }

  let content = "";
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;
  let totalTokens: number | undefined;

  await consumeSseLines(res.body, (_evt, rawData) => {
    if (!rawData) return;
    try {
      const parsed = JSON.parse(rawData) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      };
      const delta = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof delta === "string" && delta.length > 0) {
        content += delta;
        onToken?.(delta);
      }
      if (parsed.usageMetadata) {
        promptTokens = parsed.usageMetadata.promptTokenCount ?? promptTokens;
        completionTokens = parsed.usageMetadata.candidatesTokenCount ?? completionTokens;
        totalTokens = parsed.usageMetadata.totalTokenCount ?? totalTokens;
      }
    } catch {
      // ignore malformed SSE chunk
    }
  });

  return {
    ok: true,
    status: 200,
    payload: {
      content,
      provider: "gemini",
      model,
      usage: { promptTokens, completionTokens, totalTokens },
    },
  };
}
