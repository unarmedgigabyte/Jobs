import { NextRequest, NextResponse } from "next/server";
import { EncryptionConfigError } from "@/lib/encryption";
import {
  ALLOWED_LLM_PROVIDERS,
  SUPPORTED_MODELS,
  isAllowedModel,
  isAllowedProvider,
  type ByokModelsResponse,
  type LLMModelInfo,
  type LLMProvider,
} from "./types";
import {
  ByokAuthError,
  ByokPersistenceError,
  loadDecryptedByokCredentialsForUser,
  requireByokUser,
  resolveByokSupabase,
  type ByokServiceDeps,
} from "./byok-service";
import { validateCustomOpenAiBaseUrl } from "./custom-openai-url";

export const BYOK_MODELS_TIMEOUT_MS = 10_000;
export const BYOK_MODELS_CACHE_TTL_MS = 5 * 60 * 1000;

export interface GetByokModelsDeps extends ByokServiceDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

interface CachedModelsEntry {
  models: LLMModelInfo[];
  expiresAt: number;
}

interface DiscoveredModelItem {
  id: string;
  name?: string;
  description?: string;
  contextWindow?: string;
  isFree?: boolean;
}

const liveModelsCache = new Map<string, CachedModelsEntry>();

export function resetByokModelsCacheForTests(): void {
  liveModelsCache.clear();
}

function buildCacheKey(
  userId: string,
  provider: LLMProvider,
  baseUrl?: string
): string {
  return baseUrl ? `${userId}:${provider}:${baseUrl}` : `${userId}:${provider}`;
}

function formatContextLength(contextLength: unknown): string {
  if (typeof contextLength !== "number" || !Number.isFinite(contextLength) || contextLength <= 0) {
    return "Provider default";
  }
  if (contextLength >= 1_000_000) {
    const millions = contextLength / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M tokens`;
  }
  if (contextLength >= 1_000) {
    return `${Math.round(contextLength / 1_000)}k tokens`;
  }
  return `${contextLength} tokens`;
}

function isZeroPrice(value: unknown): boolean {
  if (value === 0 || value === "0") return true;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed === 0;
  }
  return false;
}

function mergeDiscoveredWithCurated(
  provider: LLMProvider,
  discovered: DiscoveredModelItem[]
): LLMModelInfo[] {
  const curated = SUPPORTED_MODELS[provider];
  const curatedMap = new Map(curated.map((m) => [m.id, m]));
  const seen = new Set<string>();
  const merged: LLMModelInfo[] = [];
  const maxModels =
    provider === "openrouter" ? 60 : provider === "custom_openai" ? 100 : 25;

  const allowlistedDiscovered = discovered.filter((d) =>
    isAllowedModel(provider, d.id)
  );
  const discoveredMap = new Map(allowlistedDiscovered.map((d) => [d.id, d]));

  // For custom_openai, prefer the live gateway's exact discovered catalog over placeholder default
  if (provider === "custom_openai" && allowlistedDiscovered.length > 0) {
    return allowlistedDiscovered.slice(0, maxModels).map((item) => ({
      id: item.id,
      name: item.name?.trim() || item.id,
      provider,
      description:
        item.description?.trim() ||
        "Available live from your Custom OpenAI-Compatible gateway.",
      contextWindow: item.contextWindow ?? "Gateway model",
      liveDiscovered: true,
    }));
  }

  // Keep curated models that appear in live response first (preserving curated ordering & descriptions)
  for (const model of curated) {
    const liveItem = discoveredMap.get(model.id);
    if (liveItem) {
      seen.add(model.id);
      merged.push({
        ...model,
        ...(liveItem.isFree !== undefined ? { isFree: liveItem.isFree } : {}),
        liveDiscovered: true,
      });
    }
  }

  // For OpenRouter, prioritize :free models before paid long-tail models
  const remaining = allowlistedDiscovered.filter((item) => !seen.has(item.id));
  if (provider === "openrouter") {
    remaining.sort((a, b) => Number(Boolean(b.isFree)) - Number(Boolean(a.isFree)));
  }

  for (const item of remaining) {
    if (merged.length >= maxModels) break;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const curatedMeta = curatedMap.get(item.id);
    if (curatedMeta) {
      merged.push({ ...curatedMeta, liveDiscovered: true });
    } else {
      merged.push({
        id: item.id,
        name: item.name?.trim() || item.id,
        provider,
        description:
          item.description?.trim() ||
          `Available live from your ${provider} account.`,
        contextWindow: item.contextWindow ?? "Provider default",
        ...(item.isFree !== undefined
          ? { isFree: item.isFree }
          : provider === "gemini"
            ? { isFree: true }
            : {}),
        liveDiscovered: true,
      });
    }
  }

  if (merged.length === 0) {
    return curated.map((m) => ({ ...m }));
  }

  return merged;
}

async function fetchLiveProviderModels(params: {
  provider: LLMProvider;
  apiKey?: string;
  baseUrl?: string;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
}): Promise<LLMModelInfo[]> {
  const { provider, apiKey, baseUrl, fetchImpl, signal } = params;

  if (provider === "openrouter") {
    const headers: Record<string, string> = {};
    if (apiKey?.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    const res = await fetchImpl("https://openrouter.ai/api/v1/models", {
      method: "GET",
      headers,
      signal,
    });
    if (!res.ok) {
      throw new Error(`OpenRouter models API error (${res.status})`);
    }
    const json = (await res.json()) as {
      data?: Array<{
        id?: unknown;
        name?: unknown;
        description?: unknown;
        context_length?: unknown;
        pricing?: { prompt?: unknown; completion?: unknown };
      }>;
    };
    const raw = Array.isArray(json.data) ? json.data : [];
    const discovered: DiscoveredModelItem[] = raw
      .filter((item) => isAllowedModel("openrouter", item?.id))
      .map((item) => {
        const id = String(item.id);
        const isFree =
          id === "openrouter/free" ||
          id.endsWith(":free") ||
          (isZeroPrice(item.pricing?.prompt) && isZeroPrice(item.pricing?.completion));
        return {
          id,
          name: typeof item.name === "string" ? item.name : undefined,
          description:
            typeof item.description === "string"
              ? item.description.slice(0, 180)
              : undefined,
          contextWindow: formatContextLength(item.context_length),
          isFree,
        };
      });
    return mergeDiscoveredWithCurated("openrouter", discovered);
  }

  const trimmedKey = apiKey?.trim() ?? "";

  if (provider === "anthropic") {
    const res = await fetchImpl("https://api.anthropic.com/v1/models", {
      method: "GET",
      headers: {
        "x-api-key": trimmedKey,
        "anthropic-version": "2023-06-01",
      },
      signal,
    });
    if (!res.ok) {
      throw new Error(`Anthropic models API error (${res.status})`);
    }
    const json = (await res.json()) as {
      data?: Array<{ id?: unknown; display_name?: unknown }>;
    };
    const raw = Array.isArray(json.data) ? json.data : [];
    const discovered = raw
      .filter((item) => isAllowedModel("anthropic", item?.id))
      .map((item) => ({
        id: String(item.id),
        name:
          typeof item.display_name === "string" ? item.display_name : undefined,
      }));
    return mergeDiscoveredWithCurated("anthropic", discovered);
  }

  if (provider === "openai") {
    const res = await fetchImpl("https://api.openai.com/v1/models", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${trimmedKey}`,
      },
      signal,
    });
    if (!res.ok) {
      throw new Error(`OpenAI models API error (${res.status})`);
    }
    const json = (await res.json()) as {
      data?: Array<{ id?: unknown }>;
    };
    const raw = Array.isArray(json.data) ? json.data : [];
    const discovered = raw
      .filter((item) => isAllowedModel("openai", item?.id))
      .map((item) => ({ id: String(item.id) }));
    return mergeDiscoveredWithCurated("openai", discovered);
  }

  if (provider === "custom_openai") {
    const cleanBase = baseUrl?.trim().replace(/\/+$/, "");
    if (!cleanBase) {
      throw new Error("Custom OpenAI-Compatible Base URL is required.");
    }
    const headers: Record<string, string> = {};
    if (trimmedKey) {
      headers.Authorization = `Bearer ${trimmedKey}`;
    }
    const res = await fetchImpl(`${cleanBase}/models`, {
      method: "GET",
      headers,
      signal,
    });
    if (!res.ok) {
      throw new Error(`Custom Gateway models API error (${res.status})`);
    }
    const json = (await res.json()) as {
      data?: Array<{ id?: unknown; name?: unknown; context_length?: unknown }>;
      models?: Array<{ id?: unknown; name?: unknown; context_length?: unknown }>;
    };
    const raw = Array.isArray(json.data)
      ? json.data
      : Array.isArray(json.models)
        ? json.models
        : [];
    const discovered: DiscoveredModelItem[] = raw
      .filter((item) => isAllowedModel("custom_openai", item?.id))
      .map((item) => ({
        id: String(item.id),
        name: typeof item.name === "string" ? item.name : undefined,
        ...(typeof item.context_length === "number"
          ? { contextWindow: formatContextLength(item.context_length) }
          : {}),
      }));
    return mergeDiscoveredWithCurated("custom_openai", discovered);
  }

  // Gemini: strictly pass key in x-goog-api-key header (NEVER ?key= query string)
  const res = await fetchImpl(
    "https://generativelanguage.googleapis.com/v1beta/models",
    {
      method: "GET",
      headers: {
        "x-goog-api-key": trimmedKey,
      },
      signal,
    }
  );
  if (!res.ok) {
    throw new Error(`Gemini models API error (${res.status})`);
  }
  const json = (await res.json()) as {
    models?: Array<{
      name?: unknown;
      displayName?: unknown;
      supportedGenerationMethods?: unknown;
    }>;
  };
  const raw = Array.isArray(json.models) ? json.models : [];
  const discovered = raw
    .filter((item) => {
      if (typeof item?.name !== "string") return false;
      const methods = Array.isArray(item.supportedGenerationMethods)
        ? item.supportedGenerationMethods
        : [];
      return methods.length === 0 || methods.includes("generateContent");
    })
    .map((item) => {
      const strippedId = String(item.name).replace(/^models\//, "");
      return {
        id: strippedId,
        name:
          typeof item.displayName === "string" ? item.displayName : undefined,
        isFree: true,
      };
    })
    .filter((item) => isAllowedModel("gemini", item.id));

  return mergeDiscoveredWithCurated("gemini", discovered);
}

async function discoverModelsResponse(params: {
  providerRaw: unknown;
  candidateApiKey?: string;
  candidateBaseUrl?: string;
  forceRefresh: boolean;
  deps: GetByokModelsDeps;
}): Promise<NextResponse> {
  const {
    providerRaw,
    candidateApiKey,
    candidateBaseUrl,
    forceRefresh,
    deps,
  } = params;
  const supabase = await resolveByokSupabase(deps);
  const user = await requireByokUser(supabase);

  let stored = null;
  try {
    stored = await loadDecryptedByokCredentialsForUser(supabase, user.id);
  } catch (error) {
    if (error instanceof EncryptionConfigError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (error instanceof ByokPersistenceError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    stored = null;
  }

  const effectiveProviderRaw =
    typeof providerRaw === "string" && providerRaw.trim()
      ? providerRaw.trim()
      : stored?.activeProvider ?? "openrouter";

  if (!isAllowedProvider(effectiveProviderRaw)) {
    return NextResponse.json(
      {
        error: `Invalid LLM provider. Supported providers: ${ALLOWED_LLM_PROVIDERS.join(", ")}.`,
      },
      { status: 400 }
    );
  }

  const provider: LLMProvider = effectiveProviderRaw;
  const curatedFallback = SUPPORTED_MODELS[provider].map((m) => ({ ...m }));

  const trimmedCandidate = candidateApiKey?.trim() || "";
  const trimmedCandidateBaseUrl = candidateBaseUrl?.trim() || "";
  const savedKey = stored?.providers[provider]?.apiKey || "";
  const savedBaseUrl = stored?.providers[provider]?.baseUrl || "";
  const effectiveKey = trimmedCandidate || savedKey;

  let validatedBaseUrl: string | undefined;
  if (provider === "custom_openai") {
    const effectiveBaseUrl = trimmedCandidateBaseUrl || savedBaseUrl;
    if (!effectiveBaseUrl) {
      const payload: ByokModelsResponse = {
        provider,
        source: "fallback",
        cached: false,
        models: curatedFallback,
        fallbackReason: "Enter a Base URL to discover models from your gateway.",
      };
      return NextResponse.json(payload, { status: 200 });
    }
    const urlCheck = await validateCustomOpenAiBaseUrl(effectiveBaseUrl, {
      isProduction: deps.isProduction,
      dnsLookup: deps.dnsLookup,
    });
    if (!urlCheck.ok) {
      return NextResponse.json({ error: urlCheck.error }, { status: 400 });
    }
    validatedBaseUrl = urlCheck.baseUrl;
  }

  // OpenRouter's /api/v1/models catalog is public; custom_openai can be keyless; other providers require an API key.
  if (!effectiveKey && provider !== "openrouter" && provider !== "custom_openai") {
    const payload: ByokModelsResponse = {
      provider,
      source: "fallback",
      cached: false,
      models: curatedFallback,
      fallbackReason: `No encrypted ${provider} AI Connection key configured yet.`,
    };
    return NextResponse.json(payload, { status: 200 });
  }

  const now = deps.now ?? Date.now;
  const cacheKey = buildCacheKey(user.id, provider, validatedBaseUrl);
  const shouldUseCache =
    !trimmedCandidate && !trimmedCandidateBaseUrl && !forceRefresh;
  const cached = liveModelsCache.get(cacheKey);
  if (shouldUseCache && cached && cached.expiresAt > now()) {
    const payload: ByokModelsResponse = {
      provider,
      source: "live",
      cached: true,
      models: cached.models,
    };
    return NextResponse.json(payload, { status: 200 });
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? BYOK_MODELS_TIMEOUT_MS;

  try {
    const signal = AbortSignal.timeout(timeoutMs);
    const liveModels = await fetchLiveProviderModels({
      provider,
      apiKey: effectiveKey || undefined,
      baseUrl: validatedBaseUrl,
      fetchImpl,
      signal,
    });

    if (!trimmedCandidate && !trimmedCandidateBaseUrl) {
      liveModelsCache.set(cacheKey, {
        models: liveModels,
        expiresAt: now() + BYOK_MODELS_CACHE_TTL_MS,
      });
    }

    const payload: ByokModelsResponse = {
      provider,
      source: "live",
      cached: false,
      models: liveModels,
    };
    return NextResponse.json(payload, { status: 200 });
  } catch {
    const payload: ByokModelsResponse = {
      provider,
      source: "fallback",
      cached: false,
      models: curatedFallback,
      fallbackReason: `Could not refresh live ${provider} models; showing curated catalog.`,
    };
    return NextResponse.json(payload, { status: 200 });
  }
}

/**
 * Authenticated live model discovery (`GET /api/byok/models?provider=...&refresh=1`).
 * Uses the user's server-side encrypted key (or OpenRouter's public catalog)
 * with TTL caching and graceful fallback.
 */
export async function handleGetByokModels(
  request: NextRequest,
  deps: GetByokModelsDeps = {}
): Promise<NextResponse> {
  try {
    const providerParam = request.nextUrl?.searchParams?.get("provider");
    const baseUrlParam = request.nextUrl?.searchParams?.get("baseUrl");
    const refreshParam = request.nextUrl?.searchParams?.get("refresh");
    const forceRefresh = refreshParam === "1" || refreshParam === "true";

    return await discoverModelsResponse({
      providerRaw: providerParam,
      candidateBaseUrl: baseUrlParam ?? undefined,
      forceRefresh,
      deps,
    });
  } catch (error) {
    if (error instanceof ByokAuthError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: "Failed to load provider models." },
      { status: 500 }
    );
  }
}

/**
 * Pre-save live model discovery (`POST /api/byok/models`) accepting a candidate
 * `apiKey` in the JSON body so candidates can discover real models before saving.
 */
export async function handlePostByokModels(
  request: NextRequest,
  deps: GetByokModelsDeps = {}
): Promise<NextResponse> {
  try {
    let parsed: unknown;
    try {
      parsed = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Request body must be valid JSON." },
        { status: 400 }
      );
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { error: "Request body must be a JSON object." },
        { status: 400 }
      );
    }

    const body = parsed as Record<string, unknown>;
    return await discoverModelsResponse({
      providerRaw: body.provider,
      candidateApiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
      candidateBaseUrl: typeof body.baseUrl === "string" ? body.baseUrl : undefined,
      forceRefresh: Boolean(body.refresh),
      deps,
    });
  } catch (error) {
    if (error instanceof ByokAuthError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: "Failed to load provider models." },
      { status: 500 }
    );
  }
}
