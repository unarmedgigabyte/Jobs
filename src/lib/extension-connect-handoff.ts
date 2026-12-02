export const EXTENSION_CONNECT_MESSAGE_TYPE = "FLOWFRU_EXTENSION_CONNECT" as const;
export const EXTENSION_CONNECT_ACK_TYPE = "FLOWFRU_EXTENSION_CONNECT_ACK" as const;
export const EXTENSION_CONNECT_EVENT_NAME = "flowfru:extension-connect" as const;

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
