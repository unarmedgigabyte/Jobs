"use client";

import React, { useState, useEffect } from "react";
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

export interface AiConnectionPanelProps {
  onClose?: () => void;
  returnTo?: string;
  isActive?: boolean;
}

const PROVIDER_META: Record<
  LLMProvider,
  {
    label: string;
    subtitle: string;
    keyLabel: string;
    placeholder: string;
    docsUrl?: string;
    docsLabel?: string;
  }
> = {
  openrouter: {
    label: "OpenRouter",
    subtitle: "Free & Paid Multi-Model Router",
    keyLabel: "OpenRouter Key (connected via OAuth or paste manually)",
    placeholder: "sk-or-v1-...",
    docsUrl: "https://openrouter.ai/keys",
    docsLabel: "OpenRouter Keys ↗",
  },
  gemini: {
    label: "Google AI Studio",
    subtitle: "Free Gemini Tier · No Credit Card",
    keyLabel: "Google AI Studio Gemini Key",
    placeholder: "AIzaSy...",
    docsUrl: "https://aistudio.google.com/app/apikey",
    docsLabel: "Get Free Gemini Key ↗",
  },
  custom_openai: {
    label: "Custom OpenAI-Compatible",
    subtitle: "OmniRoute / Gateway",
    keyLabel: "Gateway API Key (optional for local gateways)",
    placeholder: "Optional (leave blank for keyless local gateways)",
  },
  anthropic: {
    label: "Claude (Direct)",
    subtitle: "Anthropic API",
    keyLabel: "Anthropic API Key",
    placeholder: "sk-ant-api03-...",
    docsUrl: "https://console.anthropic.com/settings/keys",
    docsLabel: "Get Anthropic Key ↗",
  },
  openai: {
    label: "OpenAI (Direct)",
    subtitle: "GPT & Reasoning API",
    keyLabel: "OpenAI API Key",
    placeholder: "sk-proj-...",
    docsUrl: "https://platform.openai.com/api-keys",
    docsLabel: "Get OpenAI Key ↗",
  },
};

function formatModelOptionLabel(model: LLMModelInfo): string {
  const tierTag =
    model.isFree === true ? "[Free]" : model.isFree === false ? "[Paid]" : "";
  const recTag = model.recommended ? " (Recommended)" : "";
  return `${tierTag ? `${tierTag} ` : ""}${model.name}${recTag} — ${model.contextWindow}`;
}

export function AiConnectionPanel({
  onClose,
  returnTo,
  isActive = true,
}: AiConnectionPanelProps) {
  const { status, isLoaded, save, clear, testConnection } = useByokStatus({
    enabled: isActive,
  });

  const [selectedProvider, setSelectedProvider] = useState<LLMProvider>("openrouter");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [selectedModels, setSelectedModels] = useState<Record<LLMProvider, string>>({
    openrouter: getDefaultModelForProvider("openrouter"),
    gemini: getDefaultModelForProvider("gemini"),
    custom_openai: getDefaultModelForProvider("custom_openai"),
    anthropic: getDefaultModelForProvider("anthropic"),
    openai: getDefaultModelForProvider("openai"),
  });
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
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
    Partial<
      Record<
        LLMProvider,
        { models: LLMModelInfo[]; source: "live" | "fallback"; cached: boolean }
      >
    >
  >({});
  const [isRefreshingModels, setIsRefreshingModels] = useState(false);

  const effectiveReturnTo =
    returnTo ??
    (typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}`
      : "/dashboard");
  const openRouterStartHref = `/api/byok/openrouter/start?returnTo=${encodeURIComponent(
    effectiveReturnTo
  )}`;

  useEffect(() => {
    if (!isActive) return;
    setApiKeyDraft("");
    setShowKey(false);
    setErrorMessage(null);
    setSaveSuccess(false);
    setTestStatus({ loading: false });
  }, [isActive]);

  useEffect(() => {
    if (!isActive || !isLoaded) return;
    const active = status.activeProvider ?? "openrouter";
    setSelectedProvider(active);
    if (active === "anthropic" || active === "openai") {
      setShowAdvanced(true);
    }
    setSelectedModels({
      openrouter: status.providers.openrouter.model,
      gemini: status.providers.gemini.model,
      custom_openai: status.providers.custom_openai.model,
      anthropic: status.providers.anthropic.model,
      openai: status.providers.openai.model,
    });
    setBaseUrlDraft(status.providers.custom_openai.baseUrl ?? "");
  }, [isActive, isLoaded, status]);

  // Automatically load OpenRouter's public live model catalog when OpenRouter is active/selected
  useEffect(() => {
    if (!isActive || selectedProvider !== "openrouter") return;
    if (discoveredModels.openrouter) return;

    let cancelled = false;
    setIsRefreshingModels(true);
    void fetchByokModels("openrouter")
      .then((res) => {
        if (cancelled) return;
        setDiscoveredModels((prev) => ({
          ...prev,
          openrouter: {
            models: res.models,
            source: res.source,
            cached: res.cached,
          },
        }));
      })
      .finally(() => {
        if (!cancelled) setIsRefreshingModels(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isActive, selectedProvider, discoveredModels.openrouter]);

  const providerStatus = status.providers[selectedProvider];
  const providerMeta = PROVIDER_META[selectedProvider];
  const discoveryState = discoveredModels[selectedProvider];
  const currentModels =
    discoveryState?.models ?? SUPPORTED_MODELS[selectedProvider];
  const currentModelId = selectedModels[selectedProvider];
  const currentModelInfo = currentModels.find((m) => m.id === currentModelId);
  const effectiveBaseUrl =
    baseUrlDraft.trim() || status.providers.custom_openai.baseUrl || "";
  const canTestOrSave =
    selectedProvider === "custom_openai"
      ? Boolean(effectiveBaseUrl)
      : Boolean(apiKeyDraft.trim() || providerStatus.configured);
  const canDiscoverLive =
    selectedProvider === "openrouter" ||
    (selectedProvider === "custom_openai"
      ? Boolean(effectiveBaseUrl)
      : providerStatus.configured || Boolean(apiKeyDraft.trim()));

  const handleRefreshLiveModels = async () => {
    setIsRefreshingModels(true);
    try {
      const res = await fetchByokModels(selectedProvider, {
        refresh: true,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
        ...(selectedProvider === "custom_openai" && effectiveBaseUrl
          ? { baseUrl: effectiveBaseUrl }
          : {}),
      });
      setDiscoveredModels((prev) => ({
        ...prev,
        [selectedProvider]: {
          models: res.models,
          source: res.source,
          cached: res.cached,
        },
      }));
      if (
        res.models.length > 0 &&
        !res.models.some((m) => m.id === selectedModels[selectedProvider])
      ) {
        setSelectedModels((prev) => ({
          ...prev,
          [selectedProvider]: res.models[0].id,
        }));
      }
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
        ...(selectedProvider === "custom_openai" && effectiveBaseUrl
          ? { baseUrl: effectiveBaseUrl }
          : {}),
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
            : "Failed to verify AI Connection.",
      });
    }
  };

  const handleVerifyAndSave = async () => {
    setErrorMessage(null);
    setSaveSuccess(false);
    setIsSaving(true);
    setTestStatus({ loading: true, message: "Verifying AI Connection…" });

    try {
      const trimmedDraft = apiKeyDraft.trim();
      const verification = await testConnection({
        provider: selectedProvider,
        model: currentModelId,
        ...(trimmedDraft ? { apiKey: trimmedDraft } : {}),
        ...(selectedProvider === "custom_openai" && effectiveBaseUrl
          ? { baseUrl: effectiveBaseUrl }
          : {}),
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
        ...(selectedProvider === "custom_openai" && effectiveBaseUrl
          ? { baseUrl: effectiveBaseUrl }
          : {}),
      });

      setApiKeyDraft("");
      setSaveSuccess(true);
      if (onClose) {
        setTimeout(() => {
          setSaveSuccess(false);
          onClose();
        }, 450);
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to save encrypted AI Connection.";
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
        err instanceof Error ? err.message : "Failed to remove AI Connection."
      );
    } finally {
      setIsClearing(false);
    }
  };

  const handleClearAll = async () => {
    if (
      !confirm(
        "Remove all encrypted AI Connection credentials from your account? You can reconnect at any time."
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
      setSelectedProvider("openrouter");
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to clear AI Connections."
      );
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <div className="space-y-6">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          {errorMessage}
        </div>
      )}

      {/* Primary One-Click OpenRouter OAuth Card */}
      <div className="rounded-2xl border border-sky-deep/25 bg-gradient-to-br from-sky-soft/50 via-white to-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-sky-deep px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">
                Recommended
              </span>
              <h3 className="text-sm font-semibold text-ink">
                One-Click OpenRouter AI Connection
              </h3>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate">
              Sign in with OpenRouter in one click—no credit card required for free{" "}
              <code className="font-mono text-[11px] text-ink">openrouter/free</code>{" "}
              and <code className="font-mono text-[11px] text-ink">:free</code> models, or
              access Claude, GPT, and Gemini with OpenRouter credits.
            </p>
          </div>
          <a
            href={openRouterStartHref}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-sky-deep px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-all hover:opacity-95"
          >
            <span>Connect with OpenRouter</span>
            <span aria-hidden="true">→</span>
          </a>
        </div>
      </div>

      {/* Primary Provider Tabs: OpenRouter + Google AI Studio */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate">
            AI Connection Provider
          </label>
          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            aria-expanded={showAdvanced}
            className="text-xs font-medium text-sky-deep hover:underline"
          >
            {showAdvanced
              ? "Hide Advanced (Anthropic & OpenAI)"
              : "Advanced: Direct Anthropic & OpenAI keys"}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(["openrouter", "gemini", "custom_openai"] as const).map((provider) => {
            const meta = PROVIDER_META[provider];
            const pStatus = status.providers[provider];
            const isSelected = selectedProvider === provider;
            const isProviderActive =
              status.activeProvider === provider && pStatus.configured;

            return (
              <button
                key={provider}
                type="button"
                onClick={() => handleProviderSelect(provider)}
                className={`flex flex-col items-start rounded-2xl border p-3.5 text-left transition-all ${
                  isSelected
                    ? "border-sky-deep bg-sky-soft/40 shadow-sm"
                    : "border-line bg-surface hover:border-slate/40"
                }`}
              >
                <span className="text-sm font-semibold text-ink">{meta.label}</span>
                <span className="text-[11px] text-slate">{meta.subtitle}</span>
                {pStatus.configured ? (
                  <span className="mt-1 inline-flex items-center text-[10px] font-medium text-emerald-700">
                    {isProviderActive ? "● Active & Encrypted" : "● Encrypted key saved"}
                  </span>
                ) : (
                  <span className="mt-1 text-[10px] text-slate/60">Not configured</span>
                )}
              </button>
            );
          })}
        </div>

        {/* Advanced Direct Keys (Anthropic & OpenAI) */}
        {showAdvanced && (
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(["anthropic", "openai"] as const).map((provider) => {
              const meta = PROVIDER_META[provider];
              const pStatus = status.providers[provider];
              const isSelected = selectedProvider === provider;
              const isProviderActive =
                status.activeProvider === provider && pStatus.configured;

              return (
                <button
                  key={provider}
                  type="button"
                  onClick={() => handleProviderSelect(provider)}
                  className={`flex flex-col items-start rounded-2xl border p-3.5 text-left transition-all ${
                    isSelected
                      ? "border-sky-deep bg-sky-soft/40 shadow-sm"
                      : "border-line bg-surface hover:border-slate/40"
                  }`}
                >
                  <span className="text-sm font-semibold text-ink">{meta.label}</span>
                  <span className="text-[11px] text-slate">{meta.subtitle}</span>
                  {pStatus.configured ? (
                    <span className="mt-1 inline-flex items-center text-[10px] font-medium text-emerald-700">
                      {isProviderActive ? "● Active & Encrypted" : "● Encrypted key saved"}
                    </span>
                  ) : (
                    <span className="mt-1 text-[10px] text-slate/60">Not configured</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Provider Configuration */}
      <div className="space-y-5 rounded-2xl border border-line bg-surface-raised p-5">
        {selectedProvider === "gemini" && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900">
            <strong className="font-semibold">No credit card needed:</strong>{" "}
            Sign into{" "}
            <a
              href={PROVIDER_META.gemini.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold underline"
            >
              Google AI Studio
            </a>
            , click <em>Create API key</em>, and paste it below to use Gemini free tier.
          </div>
        )}

        {selectedProvider === "custom_openai" && (
          <div className="space-y-3">
            <div className="rounded-xl border border-sky-deep/20 bg-sky-soft/30 px-3.5 py-2.5 text-xs text-ink">
              <strong className="font-semibold">OmniRoute / Gateway:</strong>{" "}
              Connect a local gateway like{" "}
              <code className="font-mono text-[11px]">http://localhost:20128/v1</code>{" "}
              (OmniRoute), Ollama, or LM Studio in local dev, or any self-hosted{" "}
              <code className="font-mono text-[11px]">https://</code> OpenAI-compatible
              endpoint in production.
            </div>
            <div>
              <label
                htmlFor="ai-connection-base-url-input"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Gateway Base URL
              </label>
              <input
                id="ai-connection-base-url-input"
                type="url"
                value={baseUrlDraft}
                onChange={(e) => setBaseUrlDraft(e.target.value)}
                placeholder="http://localhost:20128/v1"
                autoComplete="off"
                className="w-full rounded-xl border border-line bg-white px-3.5 py-2.5 font-mono text-sm text-ink outline-none focus:border-sky-deep"
              />
            </div>
          </div>
        )}

        {/* API Key Input */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="ai-connection-key-input" className="text-xs font-semibold text-ink">
              {providerMeta.keyLabel}
            </label>
            {providerMeta.docsUrl && providerMeta.docsLabel && (
              <a
                href={providerMeta.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] text-sky-deep hover:underline"
              >
                {providerMeta.docsLabel}
              </a>
            )}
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
              id="ai-connection-key-input"
              type={showKey ? "text" : "password"}
              value={apiKeyDraft}
              onChange={(e) => setApiKeyDraft(e.target.value)}
              placeholder={
                providerStatus.configured
                  ? "Enter a new key to rotate…"
                  : providerMeta.placeholder
              }
              autoComplete="off"
              className="w-full rounded-xl border border-line bg-white px-3.5 py-2.5 pr-14 font-mono text-sm text-ink outline-none focus:border-sky-deep"
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate hover:text-ink"
              title={showKey ? "Hide key" : "Show key"}
            >
              {showKey ? "Hide" : "Show"}
            </button>
          </div>
        </div>

        {/* Dynamic Model Selection + Free/Paid Tags */}
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <label htmlFor="ai-connection-model-select" className="block text-xs font-semibold text-ink">
                Model
              </label>
              {currentModelInfo?.isFree !== undefined && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    currentModelInfo.isFree
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-amber-50 text-amber-800"
                  }`}
                >
                  {currentModelInfo.isFree ? "Free" : "Paid"}
                </span>
              )}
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
                    : "Fallback catalog"}
                </span>
              )}
            </div>
            {canDiscoverLive && (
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
            id="ai-connection-model-select"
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
                {formatModelOptionLabel(m)}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs text-slate">
            {currentModelInfo?.description}
          </p>
        </div>

        {/* Test Connection & Save Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={() => void handleTestConnection()}
            disabled={testStatus.loading || isSaving || !canTestOrSave}
            className="inline-flex items-center gap-2 rounded-full border border-sky-deep/30 bg-white px-4 py-1.5 text-xs font-medium text-sky-deep transition-colors hover:bg-sky-soft disabled:opacity-50"
          >
            {testStatus.loading && !isSaving ? (
              <>
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-sky-deep border-t-transparent" />
                Testing Connection…
              </>
            ) : (
              "Test Connection"
            )}
          </button>

          {testStatus.message && (
            <div
              role="status"
              className={`rounded-full px-3 py-1 text-xs ${
                testStatus.loading
                  ? "bg-sky-soft font-medium text-sky-deep"
                  : testStatus.success
                    ? "bg-emerald-50 font-medium text-emerald-700"
                    : "bg-rose-50 text-rose-700"
              }`}
            >
              {testStatus.message}
            </div>
          )}
        </div>
      </div>

      {/* Encrypted Cloud Security Callout */}
      <div className="rounded-2xl border border-sky-deep/20 bg-sky-soft/30 p-4">
        <div className="flex items-start gap-2.5">
          <span className="text-sm font-bold text-sky-deep" aria-hidden="true">
            🔒
          </span>
          <div className="text-xs leading-relaxed text-slate">
            <strong className="text-ink">Encrypted Server-Side Storage:</strong> Your{" "}
            <strong className="text-ink">AI Connection</strong> credentials are stored
            with AES-256-GCM envelope encryption in your account and never placed in
            browser localStorage.
          </div>
        </div>
      </div>

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <button
          type="button"
          disabled={isClearing || isSaving || !status.configured}
          onClick={() => void handleClearAll()}
          className="text-xs text-rose-600 transition-colors hover:text-rose-800 disabled:opacity-40"
        >
          {isClearing ? "Clearing…" : "Clear All Connections"}
        </button>

        <div className="flex items-center gap-3">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-line bg-white px-5 py-2 text-sm text-slate transition-colors hover:bg-surface-raised hover:text-ink"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={isSaving || !canTestOrSave}
            onClick={() => void handleVerifyAndSave()}
            className="inline-flex items-center gap-2 rounded-full bg-sky-deep px-6 py-2 text-sm font-medium text-white shadow-sm transition-all hover:opacity-95 disabled:opacity-50"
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
  );
}

export function LLMSettingsModal({ isOpen, onClose }: LLMSettingsModalProps) {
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

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-ai-modal-title"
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
                id="connect-ai-modal-title"
                className="font-display text-xl text-ink"
              >
                AI Connection
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate">
              Connect via one-click OpenRouter OAuth (free &amp; paid models), a free Google AI Studio key, or direct provider keys.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-slate transition-colors hover:bg-surface-raised hover:text-ink"
            aria-label="Close AI Connection modal"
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
        <div className="flex-1 overflow-y-auto p-6 md:p-8">
          <AiConnectionPanel onClose={onClose} isActive={isOpen} />
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
