"use client";

import { useState, useEffect, useCallback } from "react";
import {
  createEmptyByokStatus,
  type ByokStatusResponse,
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

function notifyByokStatusChanged(status: ByokStatusResponse): void {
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

export async function fetchByokStatus(): Promise<ByokStatusResponse> {
  const res = await fetch("/api/byok", {
    method: "GET",
    cache: "no-store",
  });
  return parseByokResponse(res);
}

export async function saveByokConfig(input: {
  provider: LLMProvider;
  model: string;
  apiKey?: string;
}): Promise<ByokStatusResponse> {
  const res = await fetch("/api/byok", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const status = await parseByokResponse(res);
  notifyByokStatusChanged(status);
  return status;
}

export async function clearByokConfig(
  provider?: LLMProvider
): Promise<ByokStatusResponse> {
  const url = provider
    ? `/api/byok?provider=${encodeURIComponent(provider)}`
    : "/api/byok";
  const res = await fetch(url, {
    method: "DELETE",
  });
  const status = await parseByokResponse(res);
  notifyByokStatusChanged(status);
  return status;
}

/**
 * React hook for reading and mutating encrypted server-side BYOK status.
 * Plaintext API keys are never stored in browser localStorage or returned by GET /api/byok.
 */
export function useByokStatus() {
  const [status, setStatus] = useState<ByokStatusResponse>(createEmptyByokStatus);
  const [isLoaded, setIsLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchByokStatus();
      setStatus(next);
      return next;
    } catch {
      return null;
    } finally {
      setIsLoaded(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchByokStatus()
      .then((next) => {
        if (!cancelled) {
          setStatus(next);
          setIsLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsLoaded(true);
        }
      });

    const handleChange = (event: Event) => {
      const custom = event as CustomEvent<ByokStatusResponse>;
      if (custom.detail) {
        setStatus(custom.detail);
        setIsLoaded(true);
      }
    };

    window.addEventListener(BYOK_STATUS_CHANGED_EVENT, handleChange);
    return () => {
      cancelled = true;
      window.removeEventListener(BYOK_STATUS_CHANGED_EVENT, handleChange);
    };
  }, []);

  const save = useCallback(
    async (input: { provider: LLMProvider; model: string; apiKey?: string }) => {
      const updated = await saveByokConfig(input);
      setStatus(updated);
      return updated;
    },
    []
  );

  const clear = useCallback(async (provider?: LLMProvider) => {
    const updated = await clearByokConfig(provider);
    setStatus(updated);
    return updated;
  }, []);

  return {
    status,
    isLoaded,
    isConfigured: status.configured,
    refresh,
    save,
    clear,
  };
}
