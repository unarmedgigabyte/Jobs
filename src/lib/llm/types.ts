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
      id: "claude-3-7-sonnet-20250219",
      name: "Claude 3.7 Sonnet",
      provider: "anthropic",
      description:
        "Anthropic's most intelligent hybrid model with deep reasoning & synthesis.",
      contextWindow: "200k tokens",
      recommended: true,
    },
    {
      id: "claude-3-5-sonnet-20241022",
      name: "Claude 3.5 Sonnet",
      provider: "anthropic",
      description:
        "Industry benchmark for nuance, tone calibration, and ATS accuracy.",
      contextWindow: "200k tokens",
    },
    {
      id: "claude-3-5-haiku-20241022",
      name: "Claude 3.5 Haiku",
      provider: "anthropic",
      description:
        "Ultra-fast, cost-effective model for quick tailoring iterations.",
      contextWindow: "200k tokens",
    },
    {
      id: "claude-3-opus-20240229",
      name: "Claude 3 Opus",
      provider: "anthropic",
      description: "High-complexity narrative writing and executive career coaching.",
      contextWindow: "200k tokens",
    },
  ],
  openai: [
    {
      id: "gpt-4o",
      name: "GPT-4o",
      provider: "openai",
      description:
        "OpenAI's flagship omni model — fast, intelligent, and balanced.",
      contextWindow: "128k tokens",
      recommended: true,
    },
    {
      id: "gpt-4o-mini",
      name: "GPT-4o Mini",
      provider: "openai",
      description:
        "Lightweight and ultra-low cost for quick resume tailoring iterations.",
      contextWindow: "128k tokens",
    },
    {
      id: "o3-mini",
      name: "o3-mini",
      provider: "openai",
      description:
        "Next-gen reasoning model for deep qualification-to-requirement mapping.",
      contextWindow: "200k tokens",
    },
    {
      id: "gpt-4-turbo",
      name: "GPT-4 Turbo",
      provider: "openai",
      description:
        "High-capacity GPT-4 model with strong structured output support.",
      contextWindow: "128k tokens",
    },
  ],
  gemini: [
    {
      id: "gemini-2.0-flash",
      name: "Gemini 2.0 Flash",
      provider: "gemini",
      description:
        "Next-gen multimodal speed with near-instant tailoring response.",
      contextWindow: "1M tokens",
      recommended: true,
    },
    {
      id: "gemini-1.5-pro",
      name: "Gemini 1.5 Pro",
      provider: "gemini",
      description:
        "Massive 2M context window for cross-referencing entire career histories.",
      contextWindow: "2M tokens",
    },
    {
      id: "gemini-1.5-flash",
      name: "Gemini 1.5 Flash",
      provider: "gemini",
      description: "High-speed and budget-friendly workhorse model.",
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
