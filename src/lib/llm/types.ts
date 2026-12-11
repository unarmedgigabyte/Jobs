export const DIRECT_API_PROVIDERS = ["gemini", "anthropic", "openai"] as const;

export type DirectLLMProvider = (typeof DIRECT_API_PROVIDERS)[number];

export const ALLOWED_LLM_PROVIDERS = [
  "gemini",
  "anthropic",
  "openai",
  "custom_openai",
] as const;

export type LLMProvider = (typeof ALLOWED_LLM_PROVIDERS)[number];

export const DIRECT_PROVIDER_LABELS: Record<DirectLLMProvider, string> = {
  gemini: "Google Gemini",
  anthropic: "Anthropic",
  openai: "OpenAI",
};

export const PROVIDER_DISPLAY_LABELS: Record<LLMProvider, string> = {
  ...DIRECT_PROVIDER_LABELS,
  custom_openai: "Custom Gateway",
};

export function getProviderDisplayLabel(provider: LLMProvider): string {
  return PROVIDER_DISPLAY_LABELS[provider];
}

export function isDirectProvider(value: unknown): value is DirectLLMProvider {
  return (
    typeof value === "string" &&
    (DIRECT_API_PROVIDERS as readonly string[]).includes(value)
  );
}

export type DirectKeyDetectionErrorCode =
  | "empty"
  | "invalid_format"
  | "unsupported_openrouter"
  | "unrecognized_prefix";

export type DetectApiKeyProviderResult =
  | {
      ok: true;
      provider: DirectLLMProvider;
      providerLabel: string;
    }
  | {
      ok: false;
      code: DirectKeyDetectionErrorCode;
      error: string;
    };

/**
 * Classifies a pasted direct provider API key strictly by prefix and format.
 * Supports Google Gemini (`AIza...`), Anthropic (`sk-ant-...`), and OpenAI
 * (`sk-proj-...` / `sk-...`), while explicitly rejecting OpenRouter (`sk-or-...`)
 * and malformed or unrecognized keys with actionable errors.
 */
export function detectDirectProviderFromApiKey(
  rawApiKey: unknown
): DetectApiKeyProviderResult {
  if (typeof rawApiKey !== "string" || !rawApiKey.trim()) {
    return {
      ok: false,
      code: "empty",
      error:
        "Paste an API key from Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-... / sk-...).",
    };
  }

  const trimmed = rawApiKey.trim();

  if (/\s/.test(trimmed) || !/^[\x21-\x7e]+$/.test(trimmed)) {
    return {
      ok: false,
      code: "invalid_format",
      error:
        "API key contains invalid whitespace or characters. Paste only the raw key value.",
    };
  }

  if (/^sk-or-/i.test(trimmed)) {
    return {
      ok: false,
      code: "unsupported_openrouter",
      error:
        "OpenRouter keys (sk-or-...) are no longer supported. Paste a direct API key from Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-... / sk-...).",
    };
  }

  if (trimmed.startsWith("sk-ant-")) {
    if (trimmed.length < 12) {
      return {
        ok: false,
        code: "invalid_format",
        error:
          "That Anthropic API key looks incomplete. Paste the full sk-ant-... key from console.anthropic.com.",
      };
    }
    return {
      ok: true,
      provider: "anthropic",
      providerLabel: DIRECT_PROVIDER_LABELS.anthropic,
    };
  }

  if (trimmed.startsWith("AIza")) {
    if (trimmed.length < 12) {
      return {
        ok: false,
        code: "invalid_format",
        error:
          "That Google Gemini API key looks incomplete. Paste the full AIza... key from Google AI Studio.",
      };
    }
    return {
      ok: true,
      provider: "gemini",
      providerLabel: DIRECT_PROVIDER_LABELS.gemini,
    };
  }

  if (trimmed.startsWith("sk-")) {
    if (trimmed.length < 12 || !/^sk-[A-Za-z0-9._-]+$/.test(trimmed)) {
      return {
        ok: false,
        code: "invalid_format",
        error:
          "That OpenAI API key looks incomplete or malformed. Paste the full sk-proj-... or sk-... key from platform.openai.com.",
      };
    }
    return {
      ok: true,
      provider: "openai",
      providerLabel: DIRECT_PROVIDER_LABELS.openai,
    };
  }

  return {
    ok: false,
    code: "unrecognized_prefix",
    error:
      "Unrecognized API key format. Paste a direct key from Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-... / sk-...).",
  };
}

export interface ResolveDirectProviderInputOptions {
  provider?: unknown;
  apiKey?: string | null;
  storedActiveProvider?: LLMProvider | null;
  missingConnectionError?: string;
  missingConnectionStatus?: 400 | 422;
}

export type DirectProviderResolutionResult =
  | {
      ok: true;
      provider: LLMProvider;
      autoDetected: boolean;
    }
  | {
      ok: false;
      error: string;
      code?: DirectKeyDetectionErrorCode;
      status: 400 | 422;
    };

/**
 * Shared provider resolution cascade used across BYOK save, test, and model
 * discovery endpoints. Single-box auto-detection (no explicit `provider`)
 * strictly classifies Google Gemini, Anthropic, and OpenAI keys only; legacy
 * `custom_openai` stays gated behind an explicit `provider: "custom_openai"`.
 */
export function resolveDirectProviderInput(
  options: ResolveDirectProviderInputOptions
): DirectProviderResolutionResult {
  const trimmedKey = typeof options.apiKey === "string" ? options.apiKey.trim() : "";
  const hasExplicitProvider =
    options.provider !== undefined &&
    options.provider !== null &&
    !(typeof options.provider === "string" && !options.provider.trim());

  if (hasExplicitProvider) {
    const explicit =
      typeof options.provider === "string" ? options.provider.trim() : options.provider;
    if (explicit === "openrouter") {
      return {
        ok: false,
        status: 400,
        error:
          "OpenRouter is no longer supported. Paste a direct API key from Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-... / sk-...).",
      };
    }
    if (!isAllowedProvider(explicit)) {
      return {
        ok: false,
        status: 400,
        error: `Invalid LLM provider. Supported providers: ${ALLOWED_LLM_PROVIDERS.join(", ")}.`,
      };
    }
    if (isDirectProvider(explicit) && trimmedKey) {
      const detected = detectDirectProviderFromApiKey(trimmedKey);
      if (!detected.ok) {
        return {
          ok: false,
          status: 400,
          error: detected.error,
          code: detected.code,
        };
      }
      if (detected.provider !== explicit) {
        return {
          ok: false,
          status: 400,
          error: `This API key belongs to ${detected.providerLabel}, not ${DIRECT_PROVIDER_LABELS[explicit]}. Paste a matching key or let FlowFRU auto-detect the provider.`,
        };
      }
    }
    return { ok: true, provider: explicit, autoDetected: false };
  }

  if (trimmedKey) {
    const detected = detectDirectProviderFromApiKey(trimmedKey);
    if (!detected.ok) {
      return {
        ok: false,
        status: 400,
        error: detected.error,
        code: detected.code,
      };
    }
    return { ok: true, provider: detected.provider, autoDetected: true };
  }

  if (options.storedActiveProvider) {
    return {
      ok: true,
      provider: options.storedActiveProvider,
      autoDetected: false,
    };
  }

  return {
    ok: false,
    status: options.missingConnectionStatus ?? 400,
    error:
      options.missingConnectionError ??
      "Paste an API key from Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-... / sk-...).",
  };
}

export interface LLMModelInfo {
  id: string;
  name: string;
  provider: LLMProvider;
  description: string;
  contextWindow: string;
  recommended?: boolean;
  /** True when the model has a free tier (e.g. Google AI Studio free tier). */
  isFree?: boolean;
  /** True when discovered dynamically from the provider API rather than only curated. */
  liveDiscovered?: boolean;
}

export interface StoredProviderCredentials {
  apiKey: string;
  model: string;
  baseUrl?: string;
}

export interface StoredByokCredentials {
  activeProvider: LLMProvider;
  providers: Partial<Record<LLMProvider, StoredProviderCredentials>>;
}

export interface ByokProviderStatus {
  configured: boolean;
  model: string;
  maskedKey: string | null;
  baseUrl?: string | null;
}

export interface ByokStatusResponse {
  configured: boolean;
  activeProvider: LLMProvider | null;
  activeProviderLabel?: string | null;
  activeModel: string | null;
  maskedKey: string | null;
  providers: Record<LLMProvider, ByokProviderStatus>;
}

export interface ByokModelsResponse {
  provider: LLMProvider;
  providerLabel?: string;
  detected?: boolean;
  verified?: boolean;
  source: "live" | "fallback";
  cached: boolean;
  models: LLMModelInfo[];
  fallbackReason?: string;
}

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LLMCompletionRequest {
  provider?: LLMProvider;
  model?: string;
  messages: LLMMessage[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  /** When true, attaches provider-native prompt caching breakpoints (e.g. Anthropic ephemeral cache_control). */
  cacheSystemPrompt?: boolean;
  testOnly?: boolean;
}

export interface LLMCompletionUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
}

export interface LLMCompletionResponse {
  content: string;
  provider: LLMProvider;
  model: string;
  usage?: LLMCompletionUsage;
}

export const SUPPORTED_MODELS: Record<LLMProvider, LLMModelInfo[]> = {
  gemini: [
    {
      id: "gemini-2.5-flash",
      name: "Gemini 2.5 Flash",
      provider: "gemini",
      description:
        "Google AI Studio's fast flagship model with a generous free tier—no credit card required.",
      contextWindow: "1M tokens",
      recommended: true,
      isFree: true,
    },
    {
      id: "gemini-2.5-pro",
      name: "Gemini 2.5 Pro",
      provider: "gemini",
      description:
        "Deep-reasoning Gemini model for complex Deep Tailor restructuring and career synthesis.",
      contextWindow: "1M tokens",
      isFree: true,
    },
    {
      id: "gemini-2.5-flash-lite",
      name: "Gemini 2.5 Flash-Lite",
      provider: "gemini",
      description:
        "Ultra-fast lightweight Gemini model for snappy Quick Rewrites and tweak turns.",
      contextWindow: "1M tokens",
      isFree: true,
    },
    {
      id: "gemini-2.0-flash",
      name: "Gemini 2.0 Flash",
      provider: "gemini",
      description:
        "Reliable high-throughput Gemini Flash model supported on Google AI Studio.",
      contextWindow: "1M tokens",
      isFree: true,
    },
  ],
  anthropic: [
    {
      id: "claude-sonnet-4-5-20250929",
      name: "Claude Sonnet 4.5",
      provider: "anthropic",
      description:
        "Anthropic's balanced model for grounded resume tailoring, Career Interviews, and ATS precision.",
      contextWindow: "200k tokens",
      recommended: true,
      isFree: false,
    },
    {
      id: "claude-sonnet-4-20250514",
      name: "Claude Sonnet 4",
      provider: "anthropic",
      description:
        "High-precision Claude 4 Sonnet for structured resume rewrites and analysis.",
      contextWindow: "200k tokens",
      isFree: false,
    },
    {
      id: "claude-3-7-sonnet-20250219",
      name: "Claude 3.7 Sonnet",
      provider: "anthropic",
      description:
        "Dependable Claude Sonnet model with strong instruction following.",
      contextWindow: "200k tokens",
      isFree: false,
    },
    {
      id: "claude-3-5-haiku-20241022",
      name: "Claude 3.5 Haiku",
      provider: "anthropic",
      description:
        "Fast, cost-effective Claude model for Quick Rewrite and interactive tweak chat.",
      contextWindow: "200k tokens",
      isFree: false,
    },
  ],
  openai: [
    {
      id: "gpt-4o",
      name: "GPT-4o",
      provider: "openai",
      description:
        "OpenAI's flagship multimodal model with strong structured JSON compliance.",
      contextWindow: "128k tokens",
      recommended: true,
      isFree: false,
    },
    {
      id: "gpt-4o-mini",
      name: "GPT-4o mini",
      provider: "openai",
      description:
        "Fast, economical OpenAI model ideal for Quick Rewrite and tweak turns.",
      contextWindow: "128k tokens",
      isFree: false,
    },
    {
      id: "gpt-4.1",
      name: "GPT-4.1",
      provider: "openai",
      description:
        "High-precision OpenAI model with 1M context for complex Deep Tailor sessions.",
      contextWindow: "1M tokens",
      isFree: false,
    },
    {
      id: "gpt-4.1-mini",
      name: "GPT-4.1 mini",
      provider: "openai",
      description:
        "Balanced OpenAI model for structured extraction and bullet rewrites.",
      contextWindow: "1M tokens",
      isFree: false,
    },
    {
      id: "o3-mini",
      name: "o3-mini",
      provider: "openai",
      description:
        "OpenAI reasoning model for deep gap analysis and structured synthesis.",
      contextWindow: "200k tokens",
      isFree: false,
    },
  ],
  custom_openai: [
    {
      id: "gpt-4o",
      name: "Gateway Default (gpt-4o)",
      provider: "custom_openai",
      description:
        "Default model ID for OmniRoute, LiteLLM, or self-hosted OpenAI-compatible gateways. Refresh live models to load your gateway's exact catalog.",
      contextWindow: "Gateway default",
      recommended: true,
    },
  ],
};

export const ALLOWED_LLM_MODELS: Record<LLMProvider, readonly string[]> = {
  gemini: SUPPORTED_MODELS.gemini.map((m) => m.id),
  anthropic: SUPPORTED_MODELS.anthropic.map((m) => m.id),
  openai: SUPPORTED_MODELS.openai.map((m) => m.id),
  custom_openai: SUPPORTED_MODELS.custom_openai.map((m) => m.id),
};

/**
 * Migration map for previously stored fictional or superseded model IDs so
 * existing accounts resolve cleanly to real current provider models.
 */
export const LEGACY_MODEL_MIGRATIONS: Record<
  LLMProvider,
  Readonly<Record<string, string>>
> = {
  custom_openai: {},
  anthropic: {
    "claude-sonnet-5-5": "claude-sonnet-4-5-20250929",
    "claude-haiku-5-5": "claude-3-5-haiku-20241022",
    "claude-opus-5-5": "claude-sonnet-4-5-20250929",
    "claude-fable-5-2": "claude-sonnet-4-5-20250929",
  },
  openai: {
    "gpt-6.2-sol": "gpt-4o",
    "gpt-6.2-astra": "gpt-4.1",
    "gpt-6.1-sol": "gpt-4o",
    "gpt-6.1-terra": "gpt-4.1-mini",
    "gpt-6-luna": "gpt-4o-mini",
  },
  gemini: {
    "gemini-4-hydrogen": "gemini-2.5-flash",
    "gemini-4-neon": "gemini-2.5-pro",
    "gemini-4-carbon": "gemini-2.5-flash",
    "gemini-3.8-flash": "gemini-2.5-flash",
    "gemini-3.5-flash-lite": "gemini-2.5-flash-lite",
  },
};

const LIVE_CHAT_MODEL_PATTERNS: Record<LLMProvider, RegExp> = {
  custom_openai: /^[a-z0-9][a-z0-9._:/@-]{0,159}$/i,
  anthropic: /^claude-[a-z0-9][a-z0-9._-]{1,79}$/i,
  openai: /^(?:gpt-|o[1-9]|chatgpt-)[a-z0-9._-]{1,79}$/i,
  gemini: /^gemini-[a-z0-9][a-z0-9._-]{1,79}$/i,
};

const EXCLUDED_NON_CHAT_PATTERNS: Partial<Record<LLMProvider, RegExp>> = {
  openai: /(?:audio|realtime|image|tts|whisper|embedding|moderation|transcribe|search)/i,
  gemini: /(?:embedding|imagen|veo|aqa|tts|audio)/i,
};

export function isAllowedProvider(value: unknown): value is LLMProvider {
  return (
    typeof value === "string" &&
    (ALLOWED_LLM_PROVIDERS as readonly string[]).includes(value)
  );
}

/**
 * Provider-scoped allowlist gate accepting:
 * 1. Curated models in `ALLOWED_LLM_MODELS[provider]`, OR
 * 2. Valid live-discovered chat model IDs matching that provider's canonical
 *    safe chat-model pattern (excluding non-chat, cross-provider, and path-unsafe IDs).
 */
export function isAllowedModel(provider: LLMProvider, model: unknown): model is string {
  if (typeof model !== "string") return false;
  if (model.includes("..") || /\s/.test(model)) return false;
  if (ALLOWED_LLM_MODELS[provider].includes(model)) return true;
  if (Object.prototype.hasOwnProperty.call(LEGACY_MODEL_MIGRATIONS[provider], model)) {
    return false;
  }
  if (!LIVE_CHAT_MODEL_PATTERNS[provider].test(model)) return false;
  const excluded = EXCLUDED_NON_CHAT_PATTERNS[provider];
  if (excluded && excluded.test(model)) return false;
  return true;
}

export function getDefaultModelForProvider(provider: LLMProvider): string {
  const recommended = SUPPORTED_MODELS[provider].find((m) => m.recommended);
  return recommended?.id ?? SUPPORTED_MODELS[provider][0].id;
}

/**
 * Resolves any saved model ID for a provider to a valid current model.
 * Known legacy/fictional IDs (`LEGACY_MODEL_MIGRATIONS`) migrate cleanly to
 * real defaults, valid live-discovered allowlisted IDs are preserved verbatim,
 * and invalid/disallowed IDs fall back to the provider's recommended default.
 */
export function resolveCurrentModelId(
  provider: LLMProvider,
  savedModel: unknown
): string {
  if (typeof savedModel === "string") {
    const trimmed = savedModel.trim();
    const migrated = LEGACY_MODEL_MIGRATIONS[provider][trimmed];
    if (migrated) {
      return migrated;
    }
    if (isAllowedModel(provider, trimmed)) {
      return trimmed;
    }
  }
  return getDefaultModelForProvider(provider);
}

/**
 * Masks an API key for safe UI display (e.g. "sk-ant-••••••••••••4a9f").
 */
export function maskApiKey(key: string): string {
  if (!key) return "";
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "••••••••";
  const prefix = trimmed.slice(0, 7);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••••••••••${suffix}`;
}

export function createEmptyByokStatus(): ByokStatusResponse {
  return {
    configured: false,
    activeProvider: null,
    activeProviderLabel: null,
    activeModel: null,
    maskedKey: null,
    providers: {
      gemini: {
        configured: false,
        model: getDefaultModelForProvider("gemini"),
        maskedKey: null,
      },
      anthropic: {
        configured: false,
        model: getDefaultModelForProvider("anthropic"),
        maskedKey: null,
      },
      openai: {
        configured: false,
        model: getDefaultModelForProvider("openai"),
        maskedKey: null,
      },
      custom_openai: {
        configured: false,
        model: getDefaultModelForProvider("custom_openai"),
        maskedKey: null,
        baseUrl: null,
      },
    },
  };
}
