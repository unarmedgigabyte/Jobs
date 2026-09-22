"use client";

import { useState, useEffect, useCallback } from "react";
import {
  UserLLMSettings,
  LLMConfig,
  LLMProvider,
  DEFAULT_LLM_SETTINGS,
} from "./types";

export const STORAGE_KEY = "flowfru_byok_llm_settings_v1";
export const SETTINGS_CHANGE_EVENT = "flowfru:llm-settings-change";

/**
 * Loads LLM settings from browser localStorage safely.
 * Returns default settings when running on the server or if uninitialized.
 */
export function loadLLMSettings(): UserLLMSettings {
  if (typeof window === "undefined") {
    return DEFAULT_LLM_SETTINGS;
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_LLM_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      activeProvider: parsed.activeProvider || DEFAULT_LLM_SETTINGS.activeProvider,
      anthropic: {
        apiKey: parsed.anthropic?.apiKey || "",
        model: parsed.anthropic?.model || DEFAULT_LLM_SETTINGS.anthropic.model,
      },
      openai: {
        apiKey: parsed.openai?.apiKey || "",
        model: parsed.openai?.model || DEFAULT_LLM_SETTINGS.openai.model,
      },
      gemini: {
        apiKey: parsed.gemini?.apiKey || "",
        model: parsed.gemini?.model || DEFAULT_LLM_SETTINGS.gemini.model,
      },
      manual: {
        preferredWebPlatform:
          parsed.manual?.preferredWebPlatform ||
          DEFAULT_LLM_SETTINGS.manual.preferredWebPlatform,
      },
    };
  } catch (err) {
    console.error("Failed to read BYOK LLM settings from localStorage:", err);
    return DEFAULT_LLM_SETTINGS;
  }
}

/**
 * Persists LLM settings to browser localStorage and dispatches
 * a window event to keep all listening components synchronized.
 */
export function saveLLMSettings(settings: UserLLMSettings): void {
  if (typeof window === "undefined") return;

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent(SETTINGS_CHANGE_EVENT, { detail: settings }));
  } catch (err) {
    console.error("Failed to save BYOK LLM settings to localStorage:", err);
  }
}

/**
 * Extracts the currently active LLMConfig based on user settings.
 */
export function getActiveLLMConfig(settings?: UserLLMSettings): LLMConfig {
  const current = settings || loadLLMSettings();
  const provider = current.activeProvider;

  if (provider === "manual") {
    return {
      provider: "manual",
      model: "manual-copy",
    };
  }

  const providerSettings = current[provider];
  return {
    provider,
    model: providerSettings.model,
    apiKey: providerSettings.apiKey,
  };
}

/**
 * Checks if the specified or active provider has an API key configured.
 */
export function hasConfiguredKey(provider?: LLMProvider, settings?: UserLLMSettings): boolean {
  const current = settings || loadLLMSettings();
  const targetProvider = provider || current.activeProvider;
  if (targetProvider === "manual") return true;
  return Boolean(current[targetProvider]?.apiKey?.trim());
}

/**
 * Masks an API key for safe UI display (e.g. "sk-ant-...4a9f").
 */
export function maskApiKey(key: string): string {
  if (!key) return "";
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "••••••••";
  const prefix = trimmed.slice(0, 7);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••••••••••${suffix}`;
}

/**
 * Wipes all stored BYOK API keys and resets to manual mode.
 */
export function clearAllLLMKeys(): void {
  saveLLMSettings(DEFAULT_LLM_SETTINGS);
}

/**
 * React hook for accessing and updating BYOK LLM configuration.
 */
export function useLLMSettings() {
  const [settings, setSettings] = useState<UserLLMSettings>(DEFAULT_LLM_SETTINGS);
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    setSettings(loadLLMSettings());
    setIsHydrated(true);

    const handleUpdate = (e: Event) => {
      const custom = e as CustomEvent<UserLLMSettings>;
      if (custom.detail) {
        setSettings(custom.detail);
      } else {
        setSettings(loadLLMSettings());
      }
    };

    window.addEventListener(SETTINGS_CHANGE_EVENT, handleUpdate);
    window.addEventListener("storage", handleUpdate);
    return () => {
      window.removeEventListener(SETTINGS_CHANGE_EVENT, handleUpdate);
      window.removeEventListener("storage", handleUpdate);
    };
  }, []);

  const updateSettings = useCallback((newSettings: UserLLMSettings) => {
    setSettings(newSettings);
    saveLLMSettings(newSettings);
  }, []);

  const setActiveProvider = useCallback((provider: LLMProvider) => {
    setSettings((prev) => {
      const updated = { ...prev, activeProvider: provider };
      saveLLMSettings(updated);
      return updated;
    });
  }, []);

  const updateProviderConfig = useCallback(
    (provider: Exclude<LLMProvider, "manual">, updates: { apiKey?: string; model?: string }) => {
      setSettings((prev) => {
        const updated = {
          ...prev,
          [provider]: {
            ...prev[provider],
            ...(updates.apiKey !== undefined ? { apiKey: updates.apiKey.trim() } : {}),
            ...(updates.model !== undefined ? { model: updates.model } : {}),
          },
        };
        saveLLMSettings(updated);
        return updated;
      });
    },
    []
  );

  const activeConfig = getActiveLLMConfig(settings);
  const isKeyConfigured = hasConfiguredKey(settings.activeProvider, settings);

  return {
    settings,
    activeConfig,
    isHydrated,
    isKeyConfigured,
    updateSettings,
    setActiveProvider,
    updateProviderConfig,
    clearAllLLMKeys,
  };
}
