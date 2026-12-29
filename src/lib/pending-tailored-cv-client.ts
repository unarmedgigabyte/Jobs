import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import type { PendingTailoredCvRecord } from "@/lib/pending-tailored-cv";
import type { SyncedCareerSnapshot } from "@/lib/structured-resume";
import type { CloudResumeProfile } from "@/lib/types";
import {
  MAX_RESUME_PROFILES,
  notifyResumeProfilesChanged,
} from "@/lib/resume-profiles-client";

export const PENDING_TAILORED_CV_POLL_INTERVAL_MS = 15_000;
export const PENDING_TAILORED_CV_ACCEPTED_EVENT =
  "flowfru:pending-tailored-cv-accepted" as const;

export interface FetchLatestPendingTailoredCvResponse {
  pending: PendingTailoredCvRecord | null;
  pendingCount: number;
  profiles?: CloudResumeProfile[];
  activeProfileId?: string | null;
}

export interface AcceptPendingTailoredCvResponse {
  accepted: true;
  pendingId: string;
  savedProfile: CloudResumeProfile;
  overriddenProfileId?: string;
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
  maxProfiles: number;
  profileSynced: true;
  syncedCareer: SyncedCareerSnapshot;
  savedMemories: CareerMemoryRecord[];
  reviewUrl?: string;
}

export interface DismissPendingTailoredCvResponse {
  dismissed: true;
  deletedId: string;
}

export class PendingTailoredCvApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly maxProfiles?: number;
  readonly profiles?: CloudResumeProfile[];
  readonly activeProfileId?: string | null;

  constructor(
    message: string,
    status: number,
    options: {
      code?: string;
      maxProfiles?: number;
      profiles?: CloudResumeProfile[];
      activeProfileId?: string | null;
    } = {}
  ) {
    super(message);
    this.name = "PendingTailoredCvApiError";
    this.status = status;
    this.code = options.code;
    this.maxProfiles = options.maxProfiles;
    this.profiles = options.profiles;
    this.activeProfileId = options.activeProfileId;
  }
}

async function parsePendingResponse<T>(res: Response): Promise<T> {
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const obj =
      data && typeof data === "object" && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
    throw new PendingTailoredCvApiError(
      typeof obj.error === "string"
        ? obj.error
        : `Request failed with status ${res.status}.`,
      res.status,
      {
        code: typeof obj.code === "string" ? obj.code : undefined,
        maxProfiles:
          typeof obj.maxProfiles === "number" ? obj.maxProfiles : undefined,
        profiles: Array.isArray(obj.profiles)
          ? (obj.profiles as CloudResumeProfile[])
          : undefined,
        activeProfileId:
          typeof obj.activeProfileId === "string" || obj.activeProfileId === null
            ? (obj.activeProfileId as string | null)
            : undefined,
      }
    );
  }

  return data as T;
}

export async function fetchLatestPendingTailoredCv(
  fetchImpl: typeof fetch = fetch
): Promise<FetchLatestPendingTailoredCvResponse> {
  const res = await fetchImpl("/api/pending-tailored-cv", {
    method: "GET",
    cache: "no-store",
  });
  return parsePendingResponse<FetchLatestPendingTailoredCvResponse>(res);
}

export async function acceptPendingTailoredCvClient(
  id: string,
  options: {
    overrideProfileId?: string;
    name?: string;
    targetRole?: string;
  } = {},
  fetchImpl: typeof fetch = fetch
): Promise<AcceptPendingTailoredCvResponse> {
  const res = await fetchImpl(
    `/api/pending-tailored-cv/${encodeURIComponent(id)}/accept`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(options),
    }
  );
  const payload = await parsePendingResponse<AcceptPendingTailoredCvResponse>(res);

  if (Array.isArray(payload.profiles)) {
    notifyResumeProfilesChanged({
      profiles: payload.profiles,
      activeProfileId: payload.activeProfileId ?? null,
      maxProfiles: payload.maxProfiles ?? MAX_RESUME_PROFILES,
    });
  }

  if (typeof window !== "undefined" && typeof CustomEvent === "function") {
    window.dispatchEvent(
      new CustomEvent<AcceptPendingTailoredCvResponse>(
        PENDING_TAILORED_CV_ACCEPTED_EVENT,
        { detail: payload }
      )
    );
  }

  return payload;
}

export async function dismissPendingTailoredCvClient(
  id: string,
  fetchImpl: typeof fetch = fetch
): Promise<DismissPendingTailoredCvResponse> {
  const res = await fetchImpl(
    `/api/pending-tailored-cv/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    }
  );
  return parsePendingResponse<DismissPendingTailoredCvResponse>(res);
}

export interface PendingDetectorWindowLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface PendingDetectorDocumentLike {
  readonly visibilityState: string;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface CreatePendingTailoredCvDetectorOptions {
  fetchLatest?: () => Promise<FetchLatestPendingTailoredCvResponse>;
  onPending: (
    pending: PendingTailoredCvRecord | null,
    pendingCount: number,
    meta?: {
      profiles?: CloudResumeProfile[];
      activeProfileId?: string | null;
    }
  ) => void;
  onError?: (error: unknown) => void;
  targetWindow?: PendingDetectorWindowLike | null;
  targetDocument?: PendingDetectorDocumentLike | null;
  intervalMs?: number;
  isPaused?: () => boolean;
  setIntervalFn?: (
    callback: () => void,
    ms: number
  ) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (timer: ReturnType<typeof setInterval>) => void;
}

export interface PendingTailoredCvDetector {
  start(): void;
  stop(): void;
  refreshNow(): Promise<void>;
}

/**
 * Coordinates automatic pending tailored CV detection across page load,
 * browser tab focus, visibility restoration, and background refresh polling.
 */
export function createPendingTailoredCvDetector(
  options: CreatePendingTailoredCvDetectorOptions
): PendingTailoredCvDetector {
  const fetchLatest = options.fetchLatest ?? (() => fetchLatestPendingTailoredCv());
  const intervalMs = options.intervalMs ?? PENDING_TAILORED_CV_POLL_INTERVAL_MS;
  const setIntervalFn =
    options.setIntervalFn ??
    ((cb: () => void, ms: number) => globalThis.setInterval(cb, ms));
  const clearIntervalFn =
    options.clearIntervalFn ??
    ((timer: ReturnType<typeof setInterval>) => globalThis.clearInterval(timer));

  const targetWindow =
    options.targetWindow !== undefined
      ? options.targetWindow
      : typeof window !== "undefined"
        ? window
        : null;
  const targetDocument =
    options.targetDocument !== undefined
      ? options.targetDocument
      : typeof document !== "undefined"
        ? document
        : null;

  let active = false;
  let inFlight = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const refreshNow = async (): Promise<void> => {
    if (!active || inFlight) return;
    if (options.isPaused?.()) return;
    inFlight = true;
    try {
      const result = await fetchLatest();
      if (!active) return;
      options.onPending(result.pending ?? null, result.pendingCount ?? 0, {
        profiles: result.profiles,
        activeProfileId: result.activeProfileId,
      });
    } catch (err) {
      if (!active) return;
      options.onError?.(err);
    } finally {
      inFlight = false;
    }
  };

  const onWindowFocus = () => {
    void refreshNow();
  };

  const onVisibilityChange = () => {
    if (targetDocument && targetDocument.visibilityState === "visible") {
      void refreshNow();
    }
  };

  const onIntervalTick = () => {
    if (targetDocument && targetDocument.visibilityState === "hidden") {
      return;
    }
    void refreshNow();
  };

  return {
    start() {
      if (active) return;
      active = true;
      targetWindow?.addEventListener("focus", onWindowFocus);
      targetDocument?.addEventListener("visibilitychange", onVisibilityChange);
      if (intervalMs > 0) {
        timer = setIntervalFn(onIntervalTick, intervalMs);
      }
      void refreshNow();
    },
    stop() {
      if (!active) return;
      active = false;
      targetWindow?.removeEventListener("focus", onWindowFocus);
      targetDocument?.removeEventListener("visibilitychange", onVisibilityChange);
      if (timer !== null) {
        clearIntervalFn(timer);
        timer = null;
      }
    },
    refreshNow,
  };
}
