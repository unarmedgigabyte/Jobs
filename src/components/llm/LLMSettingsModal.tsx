"use client";

import { useState, useEffect } from "react";
import {
  LLMProvider,
  SUPPORTED_MODELS,
  WebPlatform,
} from "@/lib/llm/types";
import { useLLMSettings, maskApiKey } from "@/lib/llm/storage";
import { testLLMConnection } from "@/lib/llm/client";

interface LLMSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function LLMSettingsModal({ isOpen, onClose }: LLMSettingsModalProps) {
  const {
    settings,
    activeConfig,
    isHydrated,
    updateSettings,
    clearAllLLMKeys,
  } = useLLMSettings();

  const [selectedProvider, setSelectedProvider] = useState<LLMProvider>("manual");
  const [formData, setFormData] = useState(settings);
  const [showKey, setShowKey] = useState<Record<string, boolean>>({});
  const [testStatus, setTestStatus] = useState<{
    loading: boolean;
    success?: boolean;
    message?: string;
  }>({ loading: false });
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Sync state when settings hydrate or modal opens
  useEffect(() => {
    if (isOpen && isHydrated) {
      setFormData(settings);
      setSelectedProvider(settings.activeProvider);
      setTestStatus({ loading: false });
      setSaveSuccess(false);
    }
  }, [isOpen, isHydrated, settings]);

  // Handle ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSave = () => {
    const updated = {
      ...formData,
      activeProvider: selectedProvider,
    };
    updateSettings(updated);
    setSaveSuccess(true);
    setTimeout(() => {
      setSaveSuccess(false);
      onClose();
    }, 600);
  };

  const handleTest = async () => {
    if (selectedProvider === "manual") {
      setTestStatus({
        loading: false,
        success: true,
        message: "Manual mode is active. No API key required!",
      });
      return;
    }

    const providerSettings = formData[selectedProvider];
    setTestStatus({ loading: true });

    const result = await testLLMConnection({
      provider: selectedProvider,
      model: providerSettings.model,
      apiKey: providerSettings.apiKey,
    });

    setTestStatus({
      loading: false,
      success: result.ok,
      message: result.message,
    });
  };

  const handleClearAll = () => {
    if (confirm("Remove all saved API keys from this browser?")) {
      clearAllLLMKeys();
      setFormData({
        activeProvider: "manual",
        anthropic: { apiKey: "", model: "claude-3-7-sonnet-20250219" },
        openai: { apiKey: "", model: "gpt-4o" },
        gemini: { apiKey: "", model: "gemini-2.0-flash" },
        manual: { preferredWebPlatform: "chatgpt" },
      });
      setSelectedProvider("manual");
      setTestStatus({ loading: false });
    }
  };

  const currentModels =
    selectedProvider !== "manual" ? SUPPORTED_MODELS[selectedProvider] : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        className="relative flex max-h-[90vh] w-full max-w-2xl flex-col rounded-3xl bg-white shadow-2xl shadow-ink/20"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line px-6 py-5 md:px-8">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-soft text-sky-deep">
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13 10V3L4 14h7v7l9-11h-7z"
                  />
                </svg>
              </span>
              <h2 className="font-display text-xl text-ink">AI Settings &amp; BYOK</h2>
            </div>
            <p className="mt-1 text-xs text-slate">
              Bring Your Own Key for direct tailoring, or use Zero-Cost Prompt Copying.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-full p-2 text-slate hover:bg-surface-raised hover:text-ink transition-colors"
            aria-label="Close modal"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6">
          {/* Provider Selection Tabs */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate mb-2">
              Choose Provider / Mode
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button
                type="button"
                onClick={() => {
                  setSelectedProvider("anthropic");
                  setTestStatus({ loading: false });
                }}
                className={`flex flex-col items-center justify-center rounded-2xl border p-3 text-center transition-all ${
                  selectedProvider === "anthropic"
                    ? "border-sky-deep bg-sky-soft/40 shadow-sm"
                    : "border-line bg-surface hover:border-slate/40"
                }`}
              >
                <span className="text-base font-semibold text-ink">Claude</span>
                <span className="text-[11px] text-slate">Anthropic API</span>
                {formData.anthropic.apiKey ? (
                  <span className="mt-1 inline-flex items-center text-[10px] font-medium text-emerald-600">
                    ● Key set
                  </span>
                ) : (
                  <span className="mt-1 text-[10px] text-slate/60">No key</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedProvider("openai");
                  setTestStatus({ loading: false });
                }}
                className={`flex flex-col items-center justify-center rounded-2xl border p-3 text-center transition-all ${
                  selectedProvider === "openai"
                    ? "border-sky-deep bg-sky-soft/40 shadow-sm"
                    : "border-line bg-surface hover:border-slate/40"
                }`}
              >
                <span className="text-base font-semibold text-ink">ChatGPT</span>
                <span className="text-[11px] text-slate">OpenAI API</span>
                {formData.openai.apiKey ? (
                  <span className="mt-1 inline-flex items-center text-[10px] font-medium text-emerald-600">
                    ● Key set
                  </span>
                ) : (
                  <span className="mt-1 text-[10px] text-slate/60">No key</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedProvider("gemini");
                  setTestStatus({ loading: false });
                }}
                className={`flex flex-col items-center justify-center rounded-2xl border p-3 text-center transition-all ${
                  selectedProvider === "gemini"
                    ? "border-sky-deep bg-sky-soft/40 shadow-sm"
                    : "border-line bg-surface hover:border-slate/40"
                }`}
              >
                <span className="text-base font-semibold text-ink">Gemini</span>
                <span className="text-[11px] text-slate">Google API</span>
                {formData.gemini.apiKey ? (
                  <span className="mt-1 inline-flex items-center text-[10px] font-medium text-emerald-600">
                    ● Key set
                  </span>
                ) : (
                  <span className="mt-1 text-[10px] text-slate/60">No key</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedProvider("manual");
                  setTestStatus({ loading: false });
                }}
                className={`flex flex-col items-center justify-center rounded-2xl border p-3 text-center transition-all ${
                  selectedProvider === "manual"
                    ? "border-sky-deep bg-sky-soft/40 shadow-sm"
                    : "border-line bg-surface hover:border-slate/40"
                }`}
              >
                <span className="text-base font-semibold text-ink">Zero-Cost</span>
                <span className="text-[11px] text-slate">1-Click Copy</span>
                <span className="mt-1 inline-flex items-center text-[10px] font-medium text-sky-deep">
                  Free Forever
                </span>
              </button>
            </div>
          </div>

          {/* Provider Specific Settings */}
          {selectedProvider === "manual" ? (
            <div className="rounded-2xl border border-sky/20 bg-sky-soft/30 p-5 space-y-4">
              <div className="flex items-start gap-3">
                <span className="text-xl">📋</span>
                <div>
                  <h3 className="font-display text-base text-ink">1-Click Prompt Copier (100% Free)</h3>
                  <p className="mt-1 text-xs text-slate leading-relaxed">
                    No API keys needed. FlowFRU generates a comprehensive, ATS-optimized prompt
                    incorporating your resume and the target job description. Simply click copy, open
                    your favorite web LLM, and paste for instant free tailoring.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">
                  Preferred Web LLM for 1-Click Launch:
                </label>
                <select
                  value={formData.manual.preferredWebPlatform}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      manual: { preferredWebPlatform: e.target.value as WebPlatform },
                    })
                  }
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-sky-deep"
                >
                  <option value="chatgpt">ChatGPT (chatgpt.com)</option>
                  <option value="claude">Claude (claude.ai)</option>
                  <option value="gemini">Google Gemini (gemini.google.com)</option>
                </select>
              </div>
            </div>
          ) : (
            <div className="space-y-5 rounded-2xl border border-line bg-surface-raised p-5">
              {/* API Key Input */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-ink">
                    {selectedProvider === "anthropic" && "Anthropic API Key"}
                    {selectedProvider === "openai" && "OpenAI API Key"}
                    {selectedProvider === "gemini" && "Google Gemini API Key"}
                  </label>
                  {selectedProvider === "anthropic" && (
                    <a
                      href="https://console.anthropic.com/settings/keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] text-sky-deep hover:underline"
                    >
                      Get Anthropic Key ↗
                    </a>
                  )}
                  {selectedProvider === "openai" && (
                    <a
                      href="https://platform.openai.com/api-keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] text-sky-deep hover:underline"
                    >
                      Get OpenAI Key ↗
                    </a>
                  )}
                  {selectedProvider === "gemini" && (
                    <a
                      href="https://aistudio.google.com/app/apikey"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] text-sky-deep hover:underline"
                    >
                      Get Gemini Key ↗
                    </a>
                  )}
                </div>

                <div className="relative">
                  <input
                    type={showKey[selectedProvider] ? "text" : "password"}
                    value={formData[selectedProvider].apiKey}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        [selectedProvider]: {
                          ...formData[selectedProvider],
                          apiKey: e.target.value,
                        },
                      })
                    }
                    placeholder={
                      selectedProvider === "anthropic"
                        ? "sk-ant-api03-..."
                        : selectedProvider === "openai"
                        ? "sk-proj-..."
                        : "AIzaSy..."
                    }
                    className="w-full rounded-xl border border-line bg-white px-3.5 py-2.5 pr-10 text-sm font-mono text-ink outline-none focus:border-sky-deep"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setShowKey((prev) => ({
                        ...prev,
                        [selectedProvider]: !prev[selectedProvider],
                      }))
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate hover:text-ink text-xs"
                    title={showKey[selectedProvider] ? "Hide key" : "Show key"}
                  >
                    {showKey[selectedProvider] ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {/* Model Selection Dropdown */}
              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">
                  Select Model
                </label>
                <select
                  value={formData[selectedProvider].model}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      [selectedProvider]: {
                        ...formData[selectedProvider],
                        model: e.target.value,
                      },
                    })
                  }
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-sky-deep"
                >
                  {currentModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} {m.recommended ? "(Recommended)" : ""} — {m.contextWindow}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 text-xs text-slate">
                  {
                    currentModels.find((m) => m.id === formData[selectedProvider].model)
                      ?.description
                  }
                </p>
              </div>

              {/* Test Connection Button & Status */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={testStatus.loading || !formData[selectedProvider].apiKey}
                  className="inline-flex items-center gap-2 rounded-full border border-sky-deep/30 bg-white px-4 py-1.5 text-xs font-medium text-sky-deep transition-colors hover:bg-sky-soft disabled:opacity-50"
                >
                  {testStatus.loading ? (
                    <>
                      <span className="h-3 w-3 animate-spin rounded-full border-2 border-sky-deep border-t-transparent" />
                      Testing API Key…
                    </>
                  ) : (
                    <>
                      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                        />
                      </svg>
                      Test Connection
                    </>
                  )}
                </button>

                {testStatus.message && (
                  <div
                    className={`text-xs px-3 py-1 rounded-full ${
                      testStatus.success
                        ? "bg-emerald-50 text-emerald-700 font-medium"
                        : "bg-rose-50 text-rose-700"
                    }`}
                  >
                    {testStatus.message}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Privacy & Security Callout */}
          <div className="rounded-2xl bg-amber-500/10 border border-amber-500/20 p-4">
            <div className="flex items-start gap-2.5">
              <span className="text-amber-700 font-bold text-sm">🔒</span>
              <div className="text-xs text-slate leading-relaxed">
                <strong className="text-ink">Client-Side Privacy Guarantee:</strong> Your API keys
                are stored exclusively in your browser&apos;s local storage. They are sent directly to
                the LLM provider and are never saved to our database or logged on any server.
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between border-t border-line px-6 py-4 md:px-8 bg-surface-raised/60 rounded-b-3xl">
          <button
            type="button"
            onClick={handleClearAll}
            className="text-xs text-rose-600 hover:text-rose-800 transition-colors"
          >
            Clear Stored Keys
          </button>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-line bg-white px-5 py-2 text-sm text-slate hover:bg-surface-raised hover:text-ink transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-full bg-sky px-6 py-2 text-sm font-medium text-white shadow-sm hover:opacity-95 transition-all"
            >
              {saveSuccess ? "✓ Saved!" : "Save Settings"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
