"use client";

import { useEffect, useCallback, useSyncExternalStore } from "react";
import {
  SUPPORTED_MODELS,
  createEmptyByokStatus,
  getProviderDisplayLabel,
  type ByokModelsResponse,
  type ByokStatusResponse,
  type LLMModelInfo,
  type LLMProvider,
} from "./types";

export const BYOK_STATUS_CHANGED_EVENT = "flowfru:byok-status-changed";

export class ByokApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ByokApiError";
    this.status = status;
  }
}

export interface ByokStatusCacheSnapshot {
  status: ByokStatusResponse;
  isLoaded: boolean;
}

export interface TestByokConnectionResult {
  ok: boolean;
  message: string;
  provider?: LLMProvider;
  providerLabel?: string;
  model?: string;
  latencyMs?: number;
}

export interface DetectByokModelsResult {
  ok: boolean;
  provider?: LLMProvider;
  providerLabel?: string;
  source?: "live" | "fallback";
  cached?: boolean;
  models: LLMModelInfo[];
  error?: string;
}

const INITIAL_SNAPSHOT: ByokStatusCacheSnapshot = {
  status: createEmptyByokStatus(),
  isLoaded: false,
};

let currentSnapshot: ByokStatusCacheSnapshot = INITIAL_SNAPSHOT;
let inflightFetch: Promise<ByokStatusResponse> | null = null;
const listeners = new Set<() => void>();

function emitSnapshot(next: ByokStatusCacheSnapshot): void {
  currentSnapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribeByokStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getByokStatusSnapshot(): ByokStatusCacheSnapshot {
  return currentSnapshot;
}

function getServerByokStatusSnapshot(): ByokStatusCacheSnapshot {
  return INITIAL_SNAPSHOT;
}

export function resetByokStatusCache(): void {
  inflightFetch = null;
  emitSnapshot({
    status: createEmptyByokStatus(),
    isLoaded: false,
  });
}

export function resetByokStatusCacheForTests(): void {
  inflightFetch = null;
  currentSnapshot = {
    status: createEmptyByokStatus(),
    isLoaded: false,
  };
  listeners.clear();
}

function notifyByokStatusChanged(status: ByokStatusResponse): void {
  emitSnapshot({ status, isLoaded: true });
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ByokStatusResponse>(BYOK_STATUS_CHANGED_EVENT, {
      detail: status,
    })
  );
}

async function parseByokResponse(res: Response): Promise<ByokStatusResponse> {
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errObj =
      data && typeof data === "object" ? (data as { error?: string }) : {};
    throw new ByokApiError(
      errObj.error || `BYOK request failed with status ${res.status}.`,
      res.status
    );
  }

  return data as ByokStatusResponse;
}

export async function fetchByokStatus(
  fetchImpl: typeof fetch = fetch
): Promise<ByokStatusResponse> {
  const res = await fetchImpl("/api/byok", {
    method: "GET",
    cache: "no-store",
  });
  return parseByokResponse(res);
}

/**
 * Loads BYOK Key status through a shared module-level cache so concurrent
 * mounts coalesce into a single `GET /api/byok` network request.
 */
export async function ensureByokStatusLoaded(
  fetchImpl: typeof fetch = fetch
): Promise<ByokStatusResponse> {
  if (currentSnapshot.isLoaded) {
    return currentSnapshot.status;
  }
  return refreshByokStatus(fetchImpl);
}

/**
 * Forces a fresh `GET /api/byok` fetch while coalescing any concurrent calls.
 */
export async function refreshByokStatus(
  fetchImpl: typeof fetch = fetch
): Promise<ByokStatusResponse> {
  if (inflightFetch) {
    return inflightFetch;
  }

  inflightFetch = fetchByokStatus(fetchImpl)
    .then((next) => {
      emitSnapshot({ status: next, isLoaded: true });
      return next;
    })
    .catch((err) => {
      throw err;
    })
    .finally(() => {
      inflightFetch = null;
    });

  return inflightFetch;
}

export async function saveByokConfig(
  input: {
    provider?: LLMProvider;
    model?: string;
    apiKey?: string;
    baseUrl?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<ByokStatusResponse> {
  const res = await fetchImpl("/api/byok", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const status = await parseByokResponse(res);
  notifyByokStatusChanged(status);
  return status;
}

export async function clearByokConfig(
  provider?: LLMProvider,
  fetchImpl: typeof fetch = fetch
): Promise<ByokStatusResponse> {
  const url = provider
    ? `/api/byok?provider=${encodeURIComponent(provider)}`
    : "/api/byok";
  const res = await fetchImpl(url, {
    method: "DELETE",
  });
  const status = await parseByokResponse(res);
  notifyByokStatusChanged(status);
  return status;
}

/**
 * Runs a live authenticated provider connection check via `POST /api/byok/test`.
 * When `apiKey` is provided, tests the candidate key before persisting; when
 * omitted, tests the encrypted key stored server-side for `provider`.
 */
export async function testByokConnection(
  input: {
    provider?: LLMProvider;
    model?: string;
    apiKey?: string;
    baseUrl?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<TestByokConnectionResult> {
  try {
    const res = await fetchImpl("/api/byok/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(input.provider ? { provider: input.provider } : {}),
        ...(input.model ? { model: input.model } : {}),
        ...(input.apiKey?.trim() ? { apiKey: input.apiKey.trim() } : {}),
        ...(input.baseUrl?.trim() ? { baseUrl: input.baseUrl.trim() } : {}),
      }),
    });

    let data: Record<string, unknown> = {};
    try {
      const parsed = await res.json();
      if (parsed && typeof parsed === "object") {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      data = {};
    }

    const resolvedProvider =
      typeof data.provider === "string"
        ? (data.provider as LLMProvider)
        : input.provider;
    const resolvedProviderLabel =
      typeof data.providerLabel === "string"
        ? data.providerLabel
        : resolvedProvider
          ? getProviderDisplayLabel(resolvedProvider)
          : undefined;

    if (!res.ok || data.ok === false) {
      return {
        ok: false,
        provider: resolvedProvider,
        providerLabel: resolvedProviderLabel,
        model: typeof data.model === "string" ? data.model : input.model,
        message:
          typeof data.error === "string" && data.error.trim()
            ? data.error
            : `Connection test failed with status ${res.status}.`,
      };
    }

    return {
      ok: true,
      provider: resolvedProvider,
      providerLabel: resolvedProviderLabel,
      model: typeof data.model === "string" ? data.model : input.model,
      latencyMs: typeof data.latencyMs === "number" ? data.latencyMs : undefined,
      message:
        typeof data.message === "string" && data.message.trim()
          ? data.message
          : `Connected successfully to ${input.model ?? resolvedProviderLabel ?? "AI provider"}.`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      provider: input.provider,
      model: input.model,
      message:
        err instanceof Error
          ? err.message
          : "Failed to verify AI Connection.",
    };
  }
}

/**
 * Server-side auto-detection & live model discovery for the unified API key box.
 * Sends the candidate key to `POST /api/byok/models` (or queries the saved
 * encrypted connection via `GET /api/byok/models`) and surfaces actionable
 * 400/422 errors without throwing unhandled rejections.
 */
export async function detectAndFetchByokModels(
  input: {
    apiKey?: string;
    provider?: LLMProvider;
    refresh?: boolean;
  } = {},
  fetchImpl: typeof fetch = fetch
): Promise<DetectByokModelsResult> {
  const candidateKey = input.apiKey?.trim();
  try {
    const res = candidateKey
      ? await fetchImpl("/api/byok/models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            ...(input.provider ? { provider: input.provider } : {}),
            apiKey: candidateKey,
            refresh: Boolean(input.refresh),
          }),
        })
      : await (() => {
          const params = new URLSearchParams();
          if (input.provider) params.set("provider", input.provider);
          if (input.refresh) params.set("refresh", "1");
          const qs = params.toString();
          return fetchImpl(qs ? `/api/byok/models?${qs}` : "/api/byok/models", {
            method: "GET",
            cache: "no-store",
          });
        })();

    let data: Record<string, unknown> = {};
    try {
      const parsed = await res.json();
      if (parsed && typeof parsed === "object") {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      data = {};
    }

    if (!res.ok) {
      return {
        ok: false,
        provider:
          typeof data.provider === "string"
            ? (data.provider as LLMProvider)
            : input.provider,
        providerLabel:
          typeof data.providerLabel === "string" ? data.providerLabel : undefined,
        models: [],
        error:
          typeof data.error === "string" && data.error.trim()
            ? data.error
            : `Failed to verify key and load models (status ${res.status}).`,
      };
    }

    const provider =
      typeof data.provider === "string"
        ? (data.provider as LLMProvider)
        : input.provider;
    const models = Array.isArray(data.models)
      ? (data.models as LLMModelInfo[])
      : provider
        ? SUPPORTED_MODELS[provider].map((m) => ({ ...m }))
        : [];

    return {
      ok: true,
      provider,
      providerLabel:
        typeof data.providerLabel === "string"
          ? data.providerLabel
          : provider
            ? getProviderDisplayLabel(provider)
            : undefined,
      source: data.source === "live" ? "live" : "fallback",
      cached: Boolean(data.cached),
      models,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      provider: input.provider,
      models: [],
      error:
        err instanceof Error
          ? err.message
          : "Could not reach model discovery endpoint.",
    };
  }
}

export async function fetchByokModels(
  provider: LLMProvider,
  options: { refresh?: boolean; apiKey?: string; baseUrl?: string } = {},
  fetchImpl: typeof fetch = fetch
): Promise<ByokModelsResponse> {
  const candidateKey = options.apiKey?.trim();
  const candidateBaseUrl = options.baseUrl?.trim();
  try {
    const res =
      candidateKey || candidateBaseUrl
        ? await fetchImpl("/api/byok/models", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({
              provider,
              ...(candidateKey ? { apiKey: candidateKey } : {}),
              ...(candidateBaseUrl ? { baseUrl: candidateBaseUrl } : {}),
              refresh: Boolean(options.refresh),
            }),
          })
        : await (() => {
            const params = new URLSearchParams({ provider });
            if (options.refresh) {
              params.set("refresh", "1");
            }
            return fetchImpl(`/api/byok/models?${params.toString()}`, {
              method: "GET",
              cache: "no-store",
            });
          })();
    if (!res.ok) {
      return {
        provider,
        source: "fallback",
        cached: false,
        models: SUPPORTED_MODELS[provider].map((m) => ({ ...m })),
        fallbackReason: `Model discovery unavailable (${res.status}).`,
      };
    }
    const data = (await res.json()) as ByokModelsResponse;
    if (!Array.isArray(data.models) || data.models.length === 0) {
      return {
        provider,
        source: "fallback",
        cached: false,
        models: SUPPORTED_MODELS[provider].map((m) => ({ ...m })),
      };
    }
    return data;
  } catch {
    return {
      provider,
      source: "fallback",
      cached: false,
      models: SUPPORTED_MODELS[provider].map((m) => ({ ...m })),
      fallbackReason: "Could not reach model discovery endpoint.",
    };
  }
}

export interface UseByokStatusOptions {
  enabled?: boolean;
}

/**
 * React hook backed by a single shared client cache for server-side encrypted
 * BYOK Key status. Plaintext API keys are never stored in browser localStorage.
 */
export function useByokStatus(options: UseByokStatusOptions = {}) {
  const { enabled = true } = options;
  const snapshot = useSyncExternalStore(
    subscribeByokStatus,
    getByokStatusSnapshot,
    getServerByokStatusSnapshot
  );

  const refresh = useCallback(async () => {
    try {
      return await refreshByokStatus();
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;

    if (!currentSnapshot.isLoaded) {
      void ensureByokStatusLoaded().catch(() => {
        // Error state already resolves isLoaded=true inside refreshByokStatus
      });
    }

    const handleExternalChange = (event: Event) => {
      const custom = event as CustomEvent<ByokStatusResponse>;
      if (custom.detail && custom.detail !== currentSnapshot.status) {
        emitSnapshot({ status: custom.detail, isLoaded: true });
      }
    };

    window.addEventListener(BYOK_STATUS_CHANGED_EVENT, handleExternalChange);
    return () => {
      window.removeEventListener(BYOK_STATUS_CHANGED_EVENT, handleExternalChange);
    };
  }, [enabled]);

  const save = useCallback(
    async (input: {
      provider?: LLMProvider;
      model?: string;
      apiKey?: string;
      baseUrl?: string;
    }) => {
      return saveByokConfig(input);
    },
    []
  );

  const clear = useCallback(async (provider?: LLMProvider) => {
    return clearByokConfig(provider);
  }, []);

  const testConnection = useCallback(
    async (input: {
      provider?: LLMProvider;
      model?: string;
      apiKey?: string;
      baseUrl?: string;
    }) => {
      return testByokConnection(input);
    },
    []
  );

  return {
    status: snapshot.status,
    isLoaded: snapshot.isLoaded,
    isConfigured: snapshot.status.configured,
    refresh,
    save,
    clear,
    testConnection,
  };
}
