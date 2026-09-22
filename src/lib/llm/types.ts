export type LLMProvider = "anthropic" | "openai" | "gemini" | "manual";

export type WebPlatform = "chatgpt" | "claude" | "gemini";

export interface LLMModelInfo {
  id: string;
  name: string;
  provider: LLMProvider;
  description: string;
  contextWindow: string;
  recommended?: boolean;
}

export interface LLMConfig {
  provider: LLMProvider;
  model: string;
  apiKey?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface ProviderKeySettings {
  apiKey: string;
  model: string;
}

export interface UserLLMSettings {
  activeProvider: LLMProvider;
  anthropic: ProviderKeySettings;
  openai: ProviderKeySettings;
  gemini: ProviderKeySettings;
  manual: {
    preferredWebPlatform: WebPlatform;
  };
}

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LLMCompletionRequest {
  provider: LLMProvider;
  model: string;
  apiKey?: string;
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

export interface TailoringPromptParams {
  resumeText: string;
  jobTitle: string;
  company: string;
  jobDescription?: string;
  location?: string;
  keySkillsMatched?: string[];
  keySkillsMissing?: string[];
  additionalNotes?: string;
}

export const SUPPORTED_MODELS: Record<Exclude<LLMProvider, "manual">, LLMModelInfo[]> = {
  anthropic: [
    {
      id: "claude-3-7-sonnet-20250219",
      name: "Claude 3.7 Sonnet",
      provider: "anthropic",
      description: "Anthropic's most intelligent hybrid model with deep reasoning & synthesis.",
      contextWindow: "200k tokens",
      recommended: true,
    },
    {
      id: "claude-3-5-sonnet-20241022",
      name: "Claude 3.5 Sonnet",
      provider: "anthropic",
      description: "Industry benchmark for nuance, tone calibration, and ATS accuracy.",
      contextWindow: "200k tokens",
    },
    {
      id: "claude-3-5-haiku-20241022",
      name: "Claude 3.5 Haiku",
      provider: "anthropic",
      description: "Ultra-fast, cost-effective model for instant keyword extraction.",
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
      description: "OpenAI's flagship omni model — fast, intelligent, and balanced.",
      contextWindow: "128k tokens",
      recommended: true,
    },
    {
      id: "gpt-4o-mini",
      name: "GPT-4o Mini",
      provider: "openai",
      description: "Lightweight and ultra-low cost for quick resume tailoring iterations.",
      contextWindow: "128k tokens",
    },
    {
      id: "o3-mini",
      name: "o3-mini",
      provider: "openai",
      description: "Next-gen reasoning model for deep qualification-to-requirement mapping.",
      contextWindow: "200k tokens",
    },
    {
      id: "gpt-4-turbo",
      name: "GPT-4 Turbo",
      provider: "openai",
      description: "High-capacity legacy GPT-4 model with strong structured output support.",
      contextWindow: "128k tokens",
    },
  ],
  gemini: [
    {
      id: "gemini-2.0-flash",
      name: "Gemini 2.0 Flash",
      provider: "gemini",
      description: "Next-gen multimodal speed with near-instant tailoring response.",
      contextWindow: "1M tokens",
      recommended: true,
    },
    {
      id: "gemini-1.5-pro",
      name: "Gemini 1.5 Pro",
      provider: "gemini",
      description: "Massive 2M context window for cross-referencing entire career histories.",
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

export const DEFAULT_LLM_SETTINGS: UserLLMSettings = {
  activeProvider: "manual",
  anthropic: {
    apiKey: "",
    model: "claude-3-7-sonnet-20250219",
  },
  openai: {
    apiKey: "",
    model: "gpt-4o",
  },
  gemini: {
    apiKey: "",
    model: "gemini-2.0-flash",
  },
  manual: {
    preferredWebPlatform: "chatgpt",
  },
};
