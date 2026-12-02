"use client";

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  SUPPORTED_MODELS,
  getDefaultModelForProvider,
  type LLMModelInfo,
  type LLMProvider,
} from "@/lib/llm/types";
import { fetchByokModels, useByokStatus } from "@/lib/llm/byok-client";

interface LLMSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const PROVIDER_META: Record<
  LLMProvider,
  {
    label: string;
    subtitle: string;
    keyLabel: string;
    placeholder: string;
    docsUrl: string;
    docsLabel: string;
  }
> = {
  anthropic: {
    label: "Claude",
    subtitle: "Anthropic",
    keyLabel: "Anthropic BYOK Key",
    placeholder: "sk-ant-api03-...",
    docsUrl: "https://console.anthropic.com/settings/keys",
    docsLabel: "Get Anthropic Key ↗",
  },
  openai: {
    label: "OpenAI",
    subtitle: "GPT & Reasoning API",
    keyLabel: "OpenAI BYOK Key",
    placeholder: "sk-proj-...",
    docsUrl: "https://platform.openai.com/api-keys",
    docsLabel: "Get OpenAI Key ↗",
  },
  gemini: {
    label: "Google Gemini",
    subtitle: "Google AI Studio",
    keyLabel: "Google Gemini BYOK Key",
    placeholder: "AIzaSy...",
    docsUrl: "https://aistudio.google.com/app/apikey",
    docsLabel: "Get Gemini Key ↗",
  },
};

export function LLMSettingsModal({ isOpen, onClose }: LLMSettingsModalProps) {
  const { status, isLoaded, save, clear, testConnection } = useByokStatus({
    enabled: isOpen,
  });

  const [selectedProvider, setSelectedProvider] = useState<LLMProvider>("anthropic");
  const [selectedModels, setSelectedModels] = useState<Record<LLMProvider, string>>({
    anthropic: getDefaultModelForProvider("anthropic"),
    openai: getDefaultModelForProvider("openai"),
    gemini: getDefaultModelForProvider("gemini"),
  });
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [testStatus, setTestStatus] = useState<{
    loading: boolean;
    success?: boolean;
    message?: string;
  }>({ loading: false });
  const [discoveredModels, setDiscoveredModels] = useState<
    Partial<Record<LLMProvider, { models: LLMModelInfo[]; source: "live" | "fallback"; cached: boolean }>>
  >({});
  const [isRefreshingModels, setIsRefreshingModels] = useState(false);

  // Reset form state whenever the modal opens
  useEffect(() => {
    if (!isOpen) return;
    setApiKeyDraft("");
    setShowKey(false);
    setErrorMessage(null);
    setSaveSuccess(false);
    setTestStatus({ loading: false });
  }, [isOpen]);

  // Sync active provider & allowlisted models from shared BYOK status cache
  useEffect(() => {
    if (!isOpen || !isLoaded) return;
    setSelectedProvider(status.activeProvider ?? "anthropic");
    setSelectedModels({
      anthropic: status.providers.anthropic.model,
      openai: status.providers.openai.model,
      gemini: status.providers.gemini.model,
    });
  }, [isOpen, isLoaded, status]);

  // Handle ESC key cleanly
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined") return null;

  const providerStatus = status.providers[selectedProvider];
  const providerMeta = PROVIDER_META[selectedProvider];
  const discoveryState = discoveredModels[selectedProvider];
  const currentModels =
    discoveryState?.models ?? SUPPORTED_MODELS[selectedProvider];
  const currentModelId = selectedModels[selectedProvider];
  const hasKeyAvailable = Boolean(apiKeyDraft.trim() || providerStatus.configured);

  const handleRefreshLiveModels = async () => {
    setIsRefreshingModels(true);
    try {
      const res = await fetchByokModels(selectedProvider, { refresh: true });
      setDiscoveredModels((prev) => ({
        ...prev,
        [selectedProvider]: {
          models: res.models,
          source: res.source,
          cached: res.cached,
        },
      }));
    } finally {
      setIsRefreshingModels(false);
    }
  };

  const handleProviderSelect = (provider: LLMProvider) => {
    setSelectedProvider(provider);
    setApiKeyDraft("");
    setShowKey(false);
    setErrorMessage(null);
    setSaveSuccess(false);
    setTestStatus({ loading: false });
  };

  const handleTestConnection = async () => {
    setErrorMessage(null);
    setSaveSuccess(false);
    setTestStatus({ loading: true });

    try {
      const result = await testConnection({
        provider: selectedProvider,
        model: currentModelId,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      });

      setTestStatus({
        loading: false,
        success: result.ok,
        message: result.message,
      });
    } catch (err: unknown) {
      setTestStatus({
        loading: false,
        success: false,
        message:
          err instanceof Error
            ? err.message
            : "Failed to verify LLM provider connection.",
      });
    }
  };

  /**
   * Verifies credentials against the live provider FIRST (`POST /api/byok/test`)
   * and persists encrypted credentials (`PUT /api/byok`) only after verification succeeds.
   */
  const handleVerifyAndSave = async () => {
    setErrorMessage(null);
    setSaveSuccess(false);
    setIsSaving(true);
    setTestStatus({ loading: true, message: "Verifying provider connection…" });

    try {
      const trimmedDraft = apiKeyDraft.trim();
      const verification = await testConnection({
        provider: selectedProvider,
        model: currentModelId,
        ...(trimmedDraft ? { apiKey: trimmedDraft } : {}),
      });

      if (!verification.ok) {
        setTestStatus({
          loading: false,
          success: false,
          message: verification.message,
        });
        setErrorMessage(verification.message);
        return;
      }

      setTestStatus({
        loading: false,
        success: true,
        message: verification.message,
      });

      await save({
        provider: selectedProvider,
        model: currentModelId,
        ...(trimmedDraft ? { apiKey: trimmedDraft } : {}),
      });

      setApiKeyDraft("");
      setSaveSuccess(true);
      setTimeout(() => {
        setSaveSuccess(false);
        onClose();
      }, 450);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to save encrypted BYOK Key.";
      setErrorMessage(msg);
      setTestStatus({ loading: false, success: false, message: msg });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveSelectedProvider = async () => {
    if (!providerStatus.configured) return;
    setIsClearing(true);
    setErrorMessage(null);
    setTestStatus({ loading: false });
    try {
      await clear(selectedProvider);
      setApiKeyDraft("");
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to remove provider BYOK Key."
      );
    } finally {
      setIsClearing(false);
    }
  };

  const handleClearAll = async () => {
    if (
      !confirm(
        "Remove all encrypted BYOK Keys from your account? You can add a new key at any time."
      )
    ) {
      return;
    }

    setIsClearing(true);
    setErrorMessage(null);
    setTestStatus({ loading: false });
    try {
      await clear();
      setApiKeyDraft("");
      setSelectedProvider("anthropic");
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to clear BYOK credentials."
      );
    } finally {
      setIsClearing(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-llm-modal-title"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[90vh] w-full max-w-2xl flex-col rounded-3xl bg-white shadow-2xl shadow-ink/25 ring-1 ring-ink/10"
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
              <h2
                id="connect-llm-modal-title"
                className="font-display text-xl text-ink"
              >
                Connect to your LLM
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate">
              Save one encrypted BYOK Key per provider (Claude, OpenAI, or Google Gemini) and verify connectivity before tailoring.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-slate hover:bg-surface-raised hover:text-ink transition-colors"
            aria-label="Close Connect to your LLM modal"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6">
          {errorMessage && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
            >
              {errorMessage}
            </div>
          )}

          {/* Provider Selection Tabs */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate mb-2">
              Choose AI Provider
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(["anthropic", "openai", "gemini"] as const).map((provider) => {
                const meta = PROVIDER_META[provider];
                const pStatus = status.providers[provider];
                const isSelected = selectedProvider === provider;
                const isActive = status.activeProvider === provider && pStatus.configured;

                return (
                  <button
                    key={provider}
                    type="button"
                    onClick={() => handleProviderSelect(provider)}
                    className={`flex flex-col items-center justify-center rounded-2xl border p-3.5 text-center transition-all ${
                      isSelected
                        ? "border-sky-deep bg-sky-soft/40 shadow-sm"
                        : "border-line bg-surface hover:border-slate/40"
                    }`}
                  >
                    <span className="text-base font-semibold text-ink">{meta.label}</span>
                    <span className="text-[11px] text-slate">{meta.subtitle}</span>
                    {pStatus.configured ? (
                      <span className="mt-1 inline-flex items-center text-[10px] font-medium text-emerald-700">
                        {isActive ? "● Active & Encrypted" : "● Encrypted key saved"}
                      </span>
                    ) : (
                      <span className="mt-1 text-[10px] text-slate/60">Not configured</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Provider Specific Settings */}
          <div className="space-y-5 rounded-2xl border border-line bg-surface-raised p-5">
            {/* API Key Input */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="byok-api-key-input" className="text-xs font-semibold text-ink">
                  {providerMeta.keyLabel}
                </label>
                <a
                  href={providerMeta.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] text-sky-deep hover:underline"
                >
                  {providerMeta.docsLabel}
                </a>
              </div>

              {providerStatus.configured && providerStatus.maskedKey && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
                  <span>
                    Saved encrypted key:{" "}
                    <code className="font-mono font-semibold">{providerStatus.maskedKey}</code>
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] text-emerald-700">
                      Leave blank to keep saved key
                    </span>
                    <button
                      type="button"
                      disabled={isClearing || isSaving}
                      onClick={() => void handleRemoveSelectedProvider()}
                      className="text-[11px] font-semibold text-rose-700 hover:underline disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}

              <div className="relative">
                <input
                  id="byok-api-key-input"
                  type={showKey ? "text" : "password"}
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder={
                    providerStatus.configured
                      ? "Enter a new key to rotate…"
                      : providerMeta.placeholder
                  }
                  autoComplete="off"
                  className="w-full rounded-xl border border-line bg-white px-3.5 py-2.5 pr-14 text-sm font-mono text-ink outline-none focus:border-sky-deep"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate hover:text-ink text-xs"
                  title={showKey ? "Hide key" : "Show key"}
                >
                  {showKey ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {/* Allowlisted Model Selection Dropdown + Live Discovery Refresh */}
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label htmlFor="byok-model-select" className="block text-xs font-semibold text-ink">
                    Model
                  </label>
                  {discoveryState && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        discoveryState.source === "live"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-surface text-slate"
                      }`}
                    >
                      {discoveryState.source === "live"
                        ? discoveryState.cached
                          ? "Live (cached)"
                          : "Live models"
                        : "Curated 2026 catalog"}
                    </span>
                  )}
                </div>
                {providerStatus.configured && (
                  <button
                    type="button"
                    disabled={isRefreshingModels || isSaving}
                    onClick={() => void handleRefreshLiveModels()}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-deep hover:underline disabled:opacity-50"
                  >
                    {isRefreshingModels ? "Refreshing…" : "Refresh live models"}
                  </button>
                )}
              </div>
              <select
                id="byok-model-select"
                value={currentModelId}
                onChange={(e) => {
                  setSelectedModels((prev) => ({
                    ...prev,
                    [selectedProvider]: e.target.value,
                  }));
                  setTestStatus({ loading: false });
                }}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-sky-deep"
              >
                {currentModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} {m.recommended ? "(Recommended)" : ""} — {m.contextWindow}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs text-slate">
                {currentModels.find((m) => m.id === currentModelId)?.description}
              </p>
            </div>

            {/* Test Connection Button & Status */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={testStatus.loading || isSaving || !hasKeyAvailable}
                className="inline-flex items-center gap-2 rounded-full border border-sky-deep/30 bg-white px-4 py-1.5 text-xs font-medium text-sky-deep transition-colors hover:bg-sky-soft disabled:opacity-50"
              >
                {testStatus.loading && !isSaving ? (
                  <>
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-sky-deep border-t-transparent" />
                    Testing Connection…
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
                  role="status"
                  className={`text-xs px-3 py-1 rounded-full ${
                    testStatus.loading
                      ? "bg-sky-soft text-sky-deep font-medium"
                      : testStatus.success
                        ? "bg-emerald-50 text-emerald-700 font-medium"
                        : "bg-rose-50 text-rose-700"
                  }`}
                >
                  {testStatus.message}
                </div>
              )}
            </div>
          </div>

          {/* Encrypted Cloud Security Callout */}
          <div className="rounded-2xl bg-sky-soft/30 border border-sky-deep/20 p-4">
            <div className="flex items-start gap-2.5">
              <span className="text-sky-deep font-bold text-sm" aria-hidden="true">
                🔒
              </span>
              <div className="text-xs text-slate leading-relaxed">
                <strong className="text-ink">Encrypted Server-Side Storage:</strong> You can store
                one encrypted BYOK Key per provider (Claude, OpenAI, and Google Gemini) with
                AES-256-GCM envelope encryption in your Supabase account. Switch providers anytime
                without re-pasting keys; plaintext keys are never stored in browser localStorage.
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between border-t border-line px-6 py-4 md:px-8 bg-surface-raised/60 rounded-b-3xl">
          <button
            type="button"
            disabled={isClearing || isSaving || !status.configured}
            onClick={() => void handleClearAll()}
            className="text-xs text-rose-600 hover:text-rose-800 disabled:opacity-40 transition-colors"
          >
            {isClearing ? "Clearing…" : "Clear All Keys"}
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
              disabled={isSaving || !hasKeyAvailable}
              onClick={() => void handleVerifyAndSave()}
              className="inline-flex items-center gap-2 rounded-full bg-sky-deep px-6 py-2 text-sm font-medium text-white shadow-sm hover:opacity-95 disabled:opacity-50 transition-all"
            >
              {isSaving && (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
              )}
              <span>
                {saveSuccess
                  ? "✓ Connected & Saved!"
                  : isSaving
                    ? "Testing & Saving…"
                    : "Verify & Save"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
