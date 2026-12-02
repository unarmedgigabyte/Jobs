import { NextRequest, NextResponse } from "next/server";
import { EncryptionConfigError } from "@/lib/encryption";
import {
  ALLOWED_LLM_PROVIDERS,
  SUPPORTED_MODELS,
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

const liveModelsCache = new Map<string, CachedModelsEntry>();

export function resetByokModelsCacheForTests(): void {
  liveModelsCache.clear();
}

function buildCacheKey(userId: string, provider: LLMProvider): string {
  return `${userId}:${provider}`;
}

function isSafeModelId(id: string): boolean {
  return /^[a-zA-Z0-9._:-]{2,100}$/.test(id);
}

function isExcludedOpenAiModel(id: string): boolean {
  const lower = id.toLowerCase();
  return (
    lower.includes("embedding") ||
    lower.includes("whisper") ||
    lower.includes("tts") ||
    lower.includes("dall-e") ||
    lower.includes("moderation") ||
    lower.includes("audio") ||
    lower.includes("realtime") ||
    lower.includes("image") ||
    lower.includes("transcribe") ||
    lower.includes("search") ||
    lower.startsWith("babbage") ||
    lower.startsWith("davinci")
  );
}

function mergeDiscoveredWithCurated(
  provider: LLMProvider,
  discovered: Array<{ id: string; name?: string }>
): LLMModelInfo[] {
  const curated = SUPPORTED_MODELS[provider];
  const curatedMap = new Map(curated.map((m) => [m.id, m]));
  const seen = new Set<string>();
  const merged: LLMModelInfo[] = [];

  // Keep curated models that appear in live response first (preserving curated ordering & descriptions)
  const discoveredIds = new Set(discovered.map((d) => d.id));
  for (const model of curated) {
    if (discoveredIds.has(model.id)) {
      seen.add(model.id);
      merged.push({ ...model, liveDiscovered: true });
    }
  }

  // Append any additional allowlisted or newly discovered provider models
  for (const item of discovered) {
    if (!isSafeModelId(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    const curatedMeta = curatedMap.get(item.id);
    if (curatedMeta) {
      merged.push({ ...curatedMeta, liveDiscovered: true });
    } else {
      merged.push({
        id: item.id,
        name: item.name?.trim() || item.id,
        provider,
        description: `Available live from your ${provider} account.`,
        contextWindow: "Provider default",
        liveDiscovered: true,
      });
    }
    if (merged.length >= 25) break;
  }

  // Always retain curated catalog entries at the end if live list returned empty
  if (merged.length === 0) {
    return curated.map((m) => ({ ...m }));
  }

  return merged;
}

async function fetchLiveProviderModels(params: {
  provider: LLMProvider;
  apiKey: string;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
}): Promise<LLMModelInfo[]> {
  const { provider, apiKey, fetchImpl, signal } = params;

  if (provider === "anthropic") {
    const res = await fetchImpl("https://api.anthropic.com/v1/models", {
      method: "GET",
      headers: {
        "x-api-key": apiKey.trim(),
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
      .filter((item) => typeof item?.id === "string" && isSafeModelId(item.id))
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
        Authorization: `Bearer ${apiKey.trim()}`,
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
      .filter(
        (item) =>
          typeof item?.id === "string" &&
          isSafeModelId(item.id) &&
          !isExcludedOpenAiModel(item.id)
      )
      .map((item) => ({ id: String(item.id) }));
    return mergeDiscoveredWithCurated("openai", discovered);
  }

  // Gemini: strictly pass key in x-goog-api-key header (NEVER ?key= query string)
  const res = await fetchImpl(
    "https://generativelanguage.googleapis.com/v1beta/models",
    {
      method: "GET",
      headers: {
        "x-goog-api-key": apiKey.trim(),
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
      };
    })
    .filter((item) => isSafeModelId(item.id));

  return mergeDiscoveredWithCurated("gemini", discovered);
}

/**
 * Authenticated live model discovery (`GET /api/byok/models?provider=...&refresh=1`).
 * Uses the user's server-side encrypted BYOK Key to query the selected provider's
 * model catalog with TTL caching and graceful fallback to curated 2026 models.
 */
export async function handleGetByokModels(
  request: NextRequest,
  deps: GetByokModelsDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveByokSupabase(deps);
    const user = await requireByokUser(supabase);

    const providerParam = request.nextUrl?.searchParams?.get("provider");
    const refreshParam = request.nextUrl?.searchParams?.get("refresh");
    const forceRefresh = refreshParam === "1" || refreshParam === "true";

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
      providerParam && providerParam.trim()
        ? providerParam.trim()
        : stored?.activeProvider ?? "anthropic";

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

    const providerCreds = stored?.providers[provider];
    if (!providerCreds?.apiKey) {
      const payload: ByokModelsResponse = {
        provider,
        source: "fallback",
        cached: false,
        models: curatedFallback,
        fallbackReason: `No encrypted ${provider} BYOK Key configured yet.`,
      };
      return NextResponse.json(payload, { status: 200 });
    }

    const now = deps.now ?? Date.now;
    const cacheKey = buildCacheKey(user.id, provider);
    const cached = liveModelsCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > now()) {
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
        apiKey: providerCreds.apiKey,
        fetchImpl,
        signal,
      });

      liveModelsCache.set(cacheKey, {
        models: liveModels,
        expiresAt: now() + BYOK_MODELS_CACHE_TTL_MS,
      });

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
