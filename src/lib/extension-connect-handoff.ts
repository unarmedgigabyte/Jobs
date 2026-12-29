import {
  getWebAiProviderById,
  type WebAiPromptDepth,
  type WebAiProviderId,
} from "./web-ai-prompt";

export const EXTENSION_CONNECT_MESSAGE_TYPE = "FLOWFRU_EXTENSION_CONNECT" as const;
export const EXTENSION_CONNECT_ACK_TYPE = "FLOWFRU_EXTENSION_CONNECT_ACK" as const;
export const EXTENSION_CONNECT_EVENT_NAME = "flowfru:extension-connect" as const;

export const EXTENSION_WEB_AI_LAUNCH_MESSAGE_TYPE =
  "FLOWFRU_EXTENSION_WEB_AI_LAUNCH" as const;
export const EXTENSION_WEB_AI_LAUNCH_ACK_TYPE =
  "FLOWFRU_EXTENSION_WEB_AI_LAUNCH_ACK" as const;
export const EXTENSION_WEB_AI_LAUNCH_EVENT_NAME =
  "flowfru:extension-web-ai-launch" as const;
export const DEFAULT_LAUNCH_ACK_TIMEOUT_MS = 1500;

export interface ExtensionConnectPayload {
  token: string;
  tokenPrefix: string;
  label: string;
  appBaseUrl?: string;
}

export interface ExtensionConnectMessage {
  type: typeof EXTENSION_CONNECT_MESSAGE_TYPE;
  version: 1;
  token: string;
  appBaseUrl: string;
  tokenPrefix: string;
  label: string;
}

export interface HandoffWindowLike {
  location: { origin: string };
  postMessage(message: unknown, targetOrigin: string): void;
  dispatchEvent(event: Event): boolean;
}

/**
 * Dispatches a strictly same-origin postMessage AND CustomEvent accepted by the
 * MV3 Browser Extension's `/profile` connect bridge (never uses wildcard "*").
 */
export function dispatchExtensionConnectHandoff(
  targetWindow: HandoffWindowLike,
  payload: ExtensionConnectPayload
): ExtensionConnectMessage {
  const origin = targetWindow.location.origin;
  const appBaseUrl = payload.appBaseUrl || origin;
  const detail = {
    version: 1 as const,
    token: payload.token,
    appBaseUrl,
    tokenPrefix: payload.tokenPrefix,
    label: payload.label,
  };
  const message: ExtensionConnectMessage = {
    type: EXTENSION_CONNECT_MESSAGE_TYPE,
    ...detail,
  };

  targetWindow.postMessage(message, origin);

  if (typeof CustomEvent === "function") {
    targetWindow.dispatchEvent(
      new CustomEvent(EXTENSION_CONNECT_EVENT_NAME, { detail })
    );
  }

  return message;
}

export function isExtensionConnectAckEvent(
  event: { origin: string; data: unknown },
  expectedOrigin: string
): boolean {
  if (!expectedOrigin || event.origin !== expectedOrigin) return false;
  if (!event.data || typeof event.data !== "object") return false;
  const data = event.data as Record<string, unknown>;
  return data.type === EXTENSION_CONNECT_ACK_TYPE;
}

export function formatExtensionTokenLastUsed(lastUsedAt: string | null): string {
  if (!lastUsedAt) return "Never used";
  const parsed = new Date(lastUsedAt);
  if (Number.isNaN(parsed.getTime())) return "Never used";
  return parsed.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export interface ExtensionWebAiLaunchPayload {
  version: 1;
  requestId: string;
  provider: WebAiProviderId;
  providerUrl: string;
  prompt: string;
  depth: WebAiPromptDepth;
  baseProfileId?: string;
  selectedKeywords?: string[];
  job?: {
    id?: string;
    title?: string;
    company?: string;
    url?: string;
  };
}

function sanitizeSelectedKeywords(keywords?: readonly string[]): string[] {
  if (!Array.isArray(keywords)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of keywords) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed.slice(0, 80));
    if (out.length >= 60) break;
  }
  return out;
}

export interface WebAiLaunchWindowLike extends HandoffWindowLike {
  addEventListener(
    type: string,
    listener: (event: { origin: string; data: unknown }) => void
  ): void;
  removeEventListener(
    type: string,
    listener: (event: { origin: string; data: unknown }) => void
  ): void;
  open?: (url: string, target?: string, features?: string) => unknown;
}

export interface WebAiClipboardLike {
  writeText(text: string): Promise<void>;
}

export function isExtensionWebAiLaunchAckEvent(
  event: { origin: string; data: unknown },
  expectedOrigin: string,
  expectedRequestId: string
): boolean {
  if (!expectedOrigin || event.origin !== expectedOrigin) return false;
  if (!event.data || typeof event.data !== "object") return false;
  const data = event.data as Record<string, unknown>;
  return (
    data.type === EXTENSION_WEB_AI_LAUNCH_ACK_TYPE &&
    data.requestId === expectedRequestId &&
    data.handled === true
  );
}

/**
 * Dispatches a strictly same-origin Web AI launch request to the Browser Extension
 * bridge (if present) and waits briefly for an acknowledgement.
 */
export function dispatchExtensionWebAiLaunch(
  targetWindow: WebAiLaunchWindowLike,
  payload: Omit<ExtensionWebAiLaunchPayload, "version" | "requestId"> & {
    requestId?: string;
  },
  options: { ackTimeoutMs?: number; timeoutMs?: number } = {}
): Promise<{ handledByExtension: boolean; requestId: string }> {
  const origin = targetWindow.location.origin;
  const requestId =
    payload.requestId ||
    `webai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const rawTimeout = options.ackTimeoutMs ?? options.timeoutMs;
  const timeoutMs =
    typeof rawTimeout === "number" && rawTimeout >= 0
      ? rawTimeout
      : DEFAULT_LAUNCH_ACK_TIMEOUT_MS;

  const sanitizedKeywords = sanitizeSelectedKeywords(payload.selectedKeywords);

  const detail: ExtensionWebAiLaunchPayload = {
    version: 1,
    requestId,
    provider: payload.provider,
    providerUrl: payload.providerUrl,
    prompt: payload.prompt,
    depth: payload.depth,
    ...(payload.baseProfileId ? { baseProfileId: payload.baseProfileId } : {}),
    ...(sanitizedKeywords.length > 0 ? { selectedKeywords: sanitizedKeywords } : {}),
    ...(payload.job ? { job: payload.job } : {}),
  };

  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (handledByExtension: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      targetWindow.removeEventListener("message", onMessage);
      resolve({ handledByExtension, requestId });
    };

    const onMessage = (event: { origin: string; data: unknown }) => {
      if (isExtensionWebAiLaunchAckEvent(event, origin, requestId)) {
        finish(true);
        return;
      }
      if (
        origin &&
        event.origin === origin &&
        event.data &&
        typeof event.data === "object"
      ) {
        const data = event.data as Record<string, unknown>;
        if (
          data.type === EXTENSION_WEB_AI_LAUNCH_ACK_TYPE &&
          data.requestId === requestId &&
          data.handled === false
        ) {
          finish(false);
        }
      }
    };

    targetWindow.addEventListener("message", onMessage);
    timer = setTimeout(() => finish(false), timeoutMs);

    targetWindow.postMessage(
      {
        type: EXTENSION_WEB_AI_LAUNCH_MESSAGE_TYPE,
        ...detail,
      },
      origin
    );

    if (typeof CustomEvent === "function") {
      targetWindow.dispatchEvent(
        new CustomEvent(EXTENSION_WEB_AI_LAUNCH_EVENT_NAME, { detail })
      );
    }
  });
}

export interface LaunchWebAiPromptOptions {
  targetWindow: WebAiLaunchWindowLike;
  clipboard?: WebAiClipboardLike | null;
  providerId: WebAiProviderId;
  prompt: string;
  depth: WebAiPromptDepth;
  baseProfileId?: string;
  selectedKeywords?: string[];
  job?: {
    id?: string;
    title?: string;
    company?: string;
    url?: string;
  };
  ackTimeoutMs?: number;
  timeoutMs?: number;
}

export interface LaunchWebAiPromptResult {
  copied: boolean;
  handledByExtension: boolean;
  openedFallbackTab: boolean;
  showInlinePasteFallback: boolean;
  providerUrl: string;
}

/**
 * Copies the generated Web AI prompt to the clipboard, dispatches the Browser
 * Extension launch hook, and falls back to opening the provider URL in a new
 * tab + revealing the inline JSON paste box when no extension responds.
 */
export async function launchWebAiPrompt(
  options: LaunchWebAiPromptOptions
): Promise<LaunchWebAiPromptResult> {
  const provider = getWebAiProviderById(options.providerId);
  let copied = false;

  const clipboard =
    options.clipboard !== undefined
      ? options.clipboard
      : typeof navigator !== "undefined" && navigator.clipboard
        ? navigator.clipboard
        : null;

  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(options.prompt);
      copied = true;
    } catch {
      copied = false;
    }
  }

  const { handledByExtension } = await dispatchExtensionWebAiLaunch(
    options.targetWindow,
    {
      provider: provider.id,
      providerUrl: provider.url,
      prompt: options.prompt,
      depth: options.depth,
      baseProfileId: options.baseProfileId,
      selectedKeywords: options.selectedKeywords,
      job: options.job,
    },
    {
      ackTimeoutMs: options.ackTimeoutMs,
      timeoutMs: options.timeoutMs,
    }
  );

  if (handledByExtension) {
    return {
      copied,
      handledByExtension: true,
      openedFallbackTab: false,
      showInlinePasteFallback: false,
      providerUrl: provider.url,
    };
  }

  let openedFallbackTab = false;
  if (typeof options.targetWindow.open === "function") {
    options.targetWindow.open(provider.url, "_blank", "noopener,noreferrer");
    openedFallbackTab = true;
  }

  return {
    copied,
    handledByExtension: false,
    openedFallbackTab,
    showInlinePasteFallback: true,
    providerUrl: provider.url,
  };
}
