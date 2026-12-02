export const ALLOWED_LLM_PROVIDERS = ["anthropic", "openai", "gemini"] as const;

export type LLMProvider = (typeof ALLOWED_LLM_PROVIDERS)[number];

export interface LLMModelInfo {
  id: string;
  name: string;
  provider: LLMProvider;
  description: string;
  contextWindow: string;
  recommended?: boolean;
  /** True when discovered dynamically from the provider API rather than only curated. */
  liveDiscovered?: boolean;
}

export interface StoredProviderCredentials {
  apiKey: string;
  model: string;
}

export interface StoredByokCredentials {
  activeProvider: LLMProvider;
  providers: Partial<Record<LLMProvider, StoredProviderCredentials>>;
}

export interface ByokProviderStatus {
  configured: boolean;
  model: string;
  maskedKey: string | null;
}

export interface ByokStatusResponse {
  configured: boolean;
  activeProvider: LLMProvider | null;
  activeModel: string | null;
  maskedKey: string | null;
  providers: Record<LLMProvider, ByokProviderStatus>;
}

export interface ByokModelsResponse {
  provider: LLMProvider;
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
  anthropic: [
    {
      id: "claude-sonnet-5-5",
      name: "Claude Sonnet 5.5",
      provider: "anthropic",
      description:
        "Anthropic's flagship balanced model for grounded resume tailoring, Career Interviews, and ATS precision.",
      contextWindow: "200k tokens",
      recommended: true,
    },
    {
      id: "claude-haiku-5-5",
      name: "Claude Haiku 5.5",
      provider: "anthropic",
      description:
        "Ultra-fast, cost-effective Claude model ideal for Quick Rewrite and interactive tweak chat.",
      contextWindow: "200k tokens",
    },
    {
      id: "claude-opus-5-5",
      name: "Claude Opus 5.5",
      provider: "anthropic",
      description:
        "Deep executive reasoning for high-complexity career synthesis and Deep Tailor sessions.",
      contextWindow: "200k tokens",
    },
    {
      id: "claude-fable-5-2",
      name: "Claude Fable 5.2",
      provider: "anthropic",
      description:
        "High-clarity narrative specialist tuned for crisp executive summaries and career stories.",
      contextWindow: "200k tokens",
    },
  ],
  openai: [
    {
      id: "gpt-6.2-sol",
      name: "GPT-6.2 Sol",
      provider: "openai",
      description:
        "OpenAI's flagship balanced model with strong structured JSON compliance and grounded tailoring.",
      contextWindow: "1M tokens",
      recommended: true,
    },
    {
      id: "gpt-6.2-astra",
      name: "GPT-6.2 Astra",
      provider: "openai",
      description:
        "High-depth reasoning model for complex Deep Tailor gap analysis and multi-role synthesis.",
      contextWindow: "1M tokens",
    },
    {
      id: "gpt-6.1-sol",
      name: "GPT-6.1 Sol",
      provider: "openai",
      description:
        "Fast, dependable production model balancing tailoring precision and BYOK token efficiency.",
      contextWindow: "1M tokens",
    },
    {
      id: "gpt-6.1-terra",
      name: "GPT-6.1 Terra",
      provider: "openai",
      description:
        "High-throughput workhorse model built for consistent structured extraction and bullet rewrites.",
      contextWindow: "512k tokens",
    },
    {
      id: "gpt-6-luna",
      name: "GPT-6 Luna",
      provider: "openai",
      description:
        "Lightweight, economical OpenAI model ideal for snappy Quick Rewrite and tweak turns.",
      contextWindow: "256k tokens",
    },
  ],
  gemini: [
    {
      id: "gemini-4-hydrogen",
      name: "Gemini 4 Hydrogen",
      provider: "gemini",
      description:
        "Google's fast, high-value flagship model with 1M context for responsive grounded tailoring.",
      contextWindow: "1M tokens",
      recommended: true,
    },
    {
      id: "gemini-4-neon",
      name: "Gemini 4 Neon",
      provider: "gemini",
      description:
        "Deep-reasoning Gemini model tuned for thorough Deep Tailor restructuring and verification.",
      contextWindow: "1M tokens",
    },
    {
      id: "gemini-4-carbon",
      name: "Gemini 4 Carbon",
      provider: "gemini",
      description:
        "High-efficiency balanced Gemini model for structured JSON adherence and Career Interviews.",
      contextWindow: "1M tokens",
    },
    {
      id: "gemini-3.8-flash",
      name: "Gemini 3.8 Flash",
      provider: "gemini",
      description:
        "Low-latency Flash model well-suited for Quick Rewrite and iterative tweak chat.",
      contextWindow: "1M tokens",
    },
    {
      id: "gemini-3.5-flash-lite",
      name: "Gemini 3.5 Flash-Lite",
      provider: "gemini",
      description:
        "Ultra-economical lightweight Flash-Lite model for minimal BYOK token spend.",
      contextWindow: "1M tokens",
    },
  ],
};

export const ALLOWED_LLM_MODELS: Record<LLMProvider, readonly string[]> = {
  anthropic: SUPPORTED_MODELS.anthropic.map((m) => m.id),
  openai: SUPPORTED_MODELS.openai.map((m) => m.id),
  gemini: SUPPORTED_MODELS.gemini.map((m) => m.id),
};

/**
 * Explicit mapping for retired/EOL model IDs so saved legacy accounts migrate
 * cleanly to current 2026 recommended defaults without hitting upstream 404s.
 */
export const LEGACY_MODEL_MIGRATIONS: Record<
  LLMProvider,
  Readonly<Record<string, string>>
> = {
  anthropic: {
    "claude-sonnet-4-5-20250929": "claude-sonnet-5-5",
    "claude-sonnet-4-20250514": "claude-sonnet-5-5",
    "claude-opus-4-20250514": "claude-opus-5-5",
    "claude-3-7-sonnet-20250219": "claude-sonnet-5-5",
    "claude-3-5-sonnet-20241022": "claude-sonnet-5-5",
    "claude-3-5-haiku-20241022": "claude-haiku-5-5",
    "claude-3-opus-20240229": "claude-opus-5-5",
  },
  openai: {
    "gpt-5": "gpt-6.2-sol",
    "gpt-5-mini": "gpt-6.2-sol",
    "gpt-5-nano": "gpt-6.2-sol",
    "gpt-4.1": "gpt-6.2-sol",
    "gpt-4.1-mini": "gpt-6.2-sol",
    "gpt-4.1-nano": "gpt-6.2-sol",
    "gpt-4o": "gpt-6.2-sol",
    "gpt-4o-mini": "gpt-6.2-sol",
    "gpt-4-turbo": "gpt-6.2-sol",
    "gpt-4": "gpt-6.2-sol",
    "gpt-3.5-turbo": "gpt-6.2-sol",
  },
  gemini: {
    "gemini-2.5-pro": "gemini-4-hydrogen",
    "gemini-2.5-flash": "gemini-4-hydrogen",
    "gemini-2.5-flash-lite": "gemini-4-hydrogen",
    "gemini-2.0-flash": "gemini-4-hydrogen",
    "gemini-2.0-flash-lite": "gemini-4-hydrogen",
    "gemini-1.5-pro": "gemini-4-hydrogen",
    "gemini-1.5-flash": "gemini-4-hydrogen",
  },
};

const RETIRED_MODEL_PATTERNS: Record<LLMProvider, RegExp> = {
  anthropic: /^claude-(?:2|3|instant|(?:sonnet|opus|haiku)-4)(?:$|[.-])/,
  openai: /^gpt-(?:3\.5|4|5)(?:$|[.-]|o)/,
  gemini: /^gemini-(?:1\.|2\.|pro(?:$|[-]))/,
};

const LIVE_CHAT_MODEL_PATTERNS: Record<LLMProvider, RegExp> = {
  anthropic: /^claude-[a-z0-9][a-z0-9._-]{1,63}$/,
  openai: /^(?:gpt-|o[1-9]|chatgpt-)[a-z0-9._-]{1,63}$/,
  gemini: /^gemini-[a-z0-9][a-z0-9._-]{1,63}$/,
};

const EXCLUDED_NON_CHAT_PATTERNS: Partial<Record<LLMProvider, RegExp>> = {
  openai: /(?:audio|realtime|image|tts|whisper|embedding|moderation|transcribe|search)/,
  gemini: /(?:embedding|imagen|veo|aqa|tts|audio)/,
};

function isLegacyOrRetiredModel(provider: LLMProvider, model: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(LEGACY_MODEL_MIGRATIONS[provider], model) ||
    RETIRED_MODEL_PATTERNS[provider].test(model)
  );
}

export function isAllowedProvider(value: unknown): value is LLMProvider {
  return (
    typeof value === "string" &&
    (ALLOWED_LLM_PROVIDERS as readonly string[]).includes(value)
  );
}

/**
 * Provider-scoped allowlist gate accepting:
 * 1. Curated 2026 models in `ALLOWED_LLM_MODELS[provider]`, OR
 * 2. Valid live-discovered chat model IDs strictly matching that provider's
 *    canonical safe chat-model pattern (excluding non-chat, cross-provider,
 *    retired/EOL, and path-unsafe IDs).
 */
export function isAllowedModel(provider: LLMProvider, model: unknown): model is string {
  if (typeof model !== "string") return false;
  if (ALLOWED_LLM_MODELS[provider].includes(model)) return true;
  if (isLegacyOrRetiredModel(provider, model)) return false;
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
 * Resolves any saved model ID for a provider to a valid current-generation model.
 * Known retired/EOL model IDs (`LEGACY_MODEL_MIGRATIONS`) migrate cleanly to
 * current defaults, valid live-discovered allowlisted IDs are preserved verbatim,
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
    activeModel: null,
    maskedKey: null,
    providers: {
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
      gemini: {
        configured: false,
        model: getDefaultModelForProvider("gemini"),
        maskedKey: null,
      },
    },
  };
}
