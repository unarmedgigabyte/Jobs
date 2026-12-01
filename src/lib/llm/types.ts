export const ALLOWED_LLM_PROVIDERS = ["anthropic", "openai", "gemini"] as const;

export type LLMProvider = (typeof ALLOWED_LLM_PROVIDERS)[number];

export interface LLMModelInfo {
  id: string;
  name: string;
  provider: LLMProvider;
  description: string;
  contextWindow: string;
  recommended?: boolean;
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
  testOnly?: boolean;
}

export interface LLMCompletionResponse {
  content: string;
  provider: LLMProvider;
  model: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export const SUPPORTED_MODELS: Record<LLMProvider, LLMModelInfo[]> = {
  anthropic: [
    {
      id: "claude-sonnet-4-5-20250929",
      name: "Claude Sonnet 4.5",
      provider: "anthropic",
      description:
        "Anthropic's flagship balanced model for nuanced resume tailoring and ATS precision.",
      contextWindow: "200k tokens",
      recommended: true,
    },
    {
      id: "claude-haiku-4-5-20251001",
      name: "Claude Haiku 4.5",
      provider: "anthropic",
      description:
        "Ultra-fast, cost-effective model for snappy iterative tailoring and tweak chat.",
      contextWindow: "200k tokens",
    },
    {
      id: "claude-opus-4-1-20250805",
      name: "Claude Opus 4.1",
      provider: "anthropic",
      description:
        "Deep executive reasoning and high-complexity career narrative synthesis.",
      contextWindow: "200k tokens",
    },
    {
      id: "claude-3-7-sonnet-20250219",
      name: "Claude 3.7 Sonnet",
      provider: "anthropic",
      description:
        "Hybrid reasoning Sonnet generation retained for existing configurations.",
      contextWindow: "200k tokens",
    },
  ],
  openai: [
    {
      id: "gpt-4.1",
      name: "GPT-4.1",
      provider: "openai",
      description:
        "High-precision instruction following and structured JSON reliability with 1M context.",
      contextWindow: "1M tokens",
      recommended: true,
    },
    {
      id: "gpt-4.1-mini",
      name: "GPT-4.1 Mini",
      provider: "openai",
      description:
        "Fast, budget-friendly model ideal for quick resume iterations and tweak chat.",
      contextWindow: "1M tokens",
    },
    {
      id: "gpt-5",
      name: "GPT-5",
      provider: "openai",
      description:
        "OpenAI's flagship reasoning model for deep qualification-to-requirement mapping.",
      contextWindow: "400k tokens",
    },
    {
      id: "gpt-5-mini",
      name: "GPT-5 Mini",
      provider: "openai",
      description:
        "Compact GPT-5 model balancing reasoning quality, speed, and cost.",
      contextWindow: "400k tokens",
    },
    {
      id: "o4-mini",
      name: "o4-mini",
      provider: "openai",
      description:
        "Fast reasoning model tuned for structured analysis and precise edits.",
      contextWindow: "200k tokens",
    },
    {
      id: "gpt-4o",
      name: "GPT-4o",
      provider: "openai",
      description:
        "Balanced omni model retained for existing configurations.",
      contextWindow: "128k tokens",
    },
    {
      id: "gpt-4o-mini",
      name: "GPT-4o Mini",
      provider: "openai",
      description:
        "Lightweight omni model for low-cost tailoring iterations.",
      contextWindow: "128k tokens",
    },
  ],
  gemini: [
    {
      id: "gemini-2.5-flash",
      name: "Gemini 2.5 Flash",
      provider: "gemini",
      description:
        "Google's fast, high-value reasoning model with 1M context for instant tailoring.",
      contextWindow: "1M tokens",
      recommended: true,
    },
    {
      id: "gemini-2.5-pro",
      name: "Gemini 2.5 Pro",
      provider: "gemini",
      description:
        "Top-tier Gemini model for complex role alignment and deep resume synthesis.",
      contextWindow: "1M tokens",
    },
    {
      id: "gemini-2.5-flash-lite",
      name: "Gemini 2.5 Flash-Lite",
      provider: "gemini",
      description:
        "Ultra-low-latency, economical model for rapid tailoring tweaks.",
      contextWindow: "1M tokens",
    },
    {
      id: "gemini-2.0-flash",
      name: "Gemini 2.0 Flash",
      provider: "gemini",
      description:
        "Previous-gen Flash model retained for existing configurations.",
      contextWindow: "1M tokens",
    },
  ],
};

export const ALLOWED_LLM_MODELS: Record<LLMProvider, readonly string[]> = {
  anthropic: SUPPORTED_MODELS.anthropic.map((m) => m.id),
  openai: SUPPORTED_MODELS.openai.map((m) => m.id),
  gemini: SUPPORTED_MODELS.gemini.map((m) => m.id),
};

export function isAllowedProvider(value: unknown): value is LLMProvider {
  return (
    typeof value === "string" &&
    (ALLOWED_LLM_PROVIDERS as readonly string[]).includes(value)
  );
}

export function isAllowedModel(provider: LLMProvider, model: unknown): model is string {
  return typeof model === "string" && ALLOWED_LLM_MODELS[provider].includes(model);
}

export function getDefaultModelForProvider(provider: LLMProvider): string {
  const recommended = SUPPORTED_MODELS[provider].find((m) => m.recommended);
  return recommended?.id ?? SUPPORTED_MODELS[provider][0].id;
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
