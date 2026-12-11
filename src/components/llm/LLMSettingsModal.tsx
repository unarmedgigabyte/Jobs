"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import {
  SUPPORTED_MODELS,
  detectDirectProviderFromApiKey,
  getDefaultModelForProvider,
  getProviderDisplayLabel,
  type ByokStatusResponse,
  type LLMModelInfo,
  type LLMProvider,
} from "@/lib/llm/types";
import {
  detectAndFetchByokModels,
  useByokStatus,
} from "@/lib/llm/byok-client";

interface LLMSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export interface AiConnectionPanelProps {
  onClose?: () => void;
  returnTo?: string;
  isActive?: boolean;
  initialStatus?: ByokStatusResponse;
}

const PROVIDER_KEY_LINKS = [
  {
    label: "Google Gemini (AIza...)",
    href: "https://aistudio.google.com/app/apikey",
  },
  {
    label: "Anthropic (sk-ant-...)",
    href: "https://console.anthropic.com/settings/keys",
  },
  {
    label: "OpenAI (sk-proj-...)",
    href: "https://platform.openai.com/api-keys",
  },
] as const;

function formatModelOptionLabel(model: LLMModelInfo): string {
  const tierTag = model.isFree === true ? "[Free Tier] " : "";
  const recTag = model.recommended ? " (Recommended)" : "";
  return `${tierTag}${model.name}${recTag} — ${model.contextWindow}`;
}

export function AiConnectionPanel({
  onClose,
  isActive = true,
  initialStatus,
}: AiConnectionPanelProps) {
  const { status: liveStatus, isLoaded, save, clear, testConnection } =
    useByokStatus({
      enabled: isActive,
    });

  const effectiveStatus = isLoaded ? liveStatus : initialStatus ?? liveStatus;

  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [showKey, setShowKey] = useState(false);

  const [detectedProvider, setDetectedProvider] = useState<LLMProvider | null>(
    effectiveStatus.configured ? effectiveStatus.activeProvider : null
  );
  const [detectedProviderLabel, setDetectedProviderLabel] = useState<
    string | null
  >(
    effectiveStatus.configured && effectiveStatus.activeProvider
      ? effectiveStatus.activeProviderLabel ??
          getProviderDisplayLabel(effectiveStatus.activeProvider)
      : null
  );
  const [selectedModel, setSelectedModel] = useState<string>(
    effectiveStatus.configured && effectiveStatus.activeModel
      ? effectiveStatus.activeModel
      : ""
  );
  const [modelsState, setModelsState] = useState<{
    models: LLMModelInfo[];
    source: "live" | "fallback";
    cached: boolean;
  } | null>(
    effectiveStatus.configured && effectiveStatus.activeProvider
      ? {
          models: SUPPORTED_MODELS[effectiveStatus.activeProvider],
          source: "fallback",
          cached: false,
        }
      : null
  );

  const [isDiscovering, setIsDiscovering] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [testStatus, setTestStatus] = useState<{
    loading: boolean;
    success?: boolean;
    message?: string;
  }>({ loading: false });

  const lastDiscoveredKeyRef = useRef<string>("");

  // Reset transient feedback when modal re-opens
  useEffect(() => {
    if (!isActive) return;
    setApiKeyDraft("");
    setShowKey(false);
    setErrorMessage(null);
    setSaveSuccess(false);
    setTestStatus({ loading: false });
    lastDiscoveredKeyRef.current = "";
  }, [isActive]);

  // Hydrate saved provider & model from server status when no draft key is active
  useEffect(() => {
    if (!isActive || !isLoaded) return;
    if (apiKeyDraft.trim()) return;

    if (liveStatus.configured && liveStatus.activeProvider) {
      const provider = liveStatus.activeProvider;
      setDetectedProvider(provider);
      setDetectedProviderLabel(
        liveStatus.activeProviderLabel ?? getProviderDisplayLabel(provider)
      );
      setSelectedModel(
        liveStatus.activeModel || getDefaultModelForProvider(provider)
      );
      setModelsState((prev) =>
        prev && prev.models[0]?.provider === provider
          ? prev
          : {
              models: SUPPORTED_MODELS[provider],
              source: "fallback",
              cached: false,
            }
      );
    } else {
      setDetectedProvider(null);
      setDetectedProviderLabel(null);
      setSelectedModel("");
      setModelsState(null);
    }
  }, [isActive, isLoaded, liveStatus, apiKeyDraft]);

  const runLiveDiscovery = useCallback(
    async (options: { apiKey?: string; refresh?: boolean } = {}) => {
      const trimmedKey = options.apiKey?.trim() ?? "";
      setIsDiscovering(true);
      setErrorMessage(null);

      try {
        const result = await detectAndFetchByokModels({
          ...(trimmedKey ? { apiKey: trimmedKey } : {}),
          refresh: Boolean(options.refresh),
        });

        if (!result.ok || !result.provider) {
          if (trimmedKey) {
            setDetectedProvider(null);
            setDetectedProviderLabel(null);
            setModelsState(null);
            setSelectedModel("");
          }
          setErrorMessage(
            result.error ||
              "Could not verify this API key. Paste a valid Google Gemini, Anthropic, or OpenAI key."
          );
          return null;
        }

        const provider = result.provider;
        const label =
          result.providerLabel ?? getProviderDisplayLabel(provider);
        setDetectedProvider(provider);
        setDetectedProviderLabel(label);
        setModelsState({
          models: result.models,
          source: result.source ?? "live",
          cached: Boolean(result.cached),
        });
        setSelectedModel((prev) => {
          if (prev && result.models.some((m) => m.id === prev)) {
            return prev;
          }
          const savedForProvider = effectiveStatus.providers[provider]?.model;
          if (
            savedForProvider &&
            result.models.some((m) => m.id === savedForProvider)
          ) {
            return savedForProvider;
          }
          const recommended = result.models.find((m) => m.recommended);
          return (
            recommended?.id ??
            result.models[0]?.id ??
            getDefaultModelForProvider(provider)
          );
        });
        return result;
      } finally {
        setIsDiscovering(false);
      }
    },
    [effectiveStatus.providers]
  );

  // Auto-load live models for an already-configured encrypted connection
  useEffect(() => {
    if (!isActive || !isLoaded || apiKeyDraft.trim()) return;
    if (!liveStatus.configured || !liveStatus.activeProvider) return;
    if (modelsState?.source === "live") return;

    void runLiveDiscovery({ refresh: false });
  }, [
    isActive,
    isLoaded,
    apiKeyDraft,
    liveStatus.configured,
    liveStatus.activeProvider,
    modelsState?.source,
    runLiveDiscovery,
  ]);

  // Debounced server-side detection + live model discovery when pasting a key
  useEffect(() => {
    if (!isActive) return;
    const trimmed = apiKeyDraft.trim();
    if (!trimmed) {
      lastDiscoveredKeyRef.current = "";
      return;
    }

    const preview = detectDirectProviderFromApiKey(trimmed);
    if (!preview.ok) {
      if (preview.code === "unsupported_openrouter") {
        setErrorMessage(preview.error);
        setDetectedProvider(null);
        setDetectedProviderLabel(null);
        setModelsState(null);
      }
      return;
    }

    // Show immediate provider preview while server verification & model discovery runs
    setErrorMessage(null);
    setDetectedProvider(preview.provider);
    setDetectedProviderLabel(preview.providerLabel);

    if (lastDiscoveredKeyRef.current === trimmed) return;

    const timer = setTimeout(() => {
      lastDiscoveredKeyRef.current = trimmed;
      void runLiveDiscovery({ apiKey: trimmed, refresh: true });
    }, 350);

    return () => clearTimeout(timer);
  }, [isActive, apiKeyDraft, runLiveDiscovery]);

  const activeProvider =
    detectedProvider ??
    (effectiveStatus.configured ? effectiveStatus.activeProvider : null);
  const activeProviderLabel =
    detectedProviderLabel ??
    (activeProvider
      ? effectiveStatus.activeProviderLabel ??
        getProviderDisplayLabel(activeProvider)
      : null);

  const currentModels: LLMModelInfo[] =
    modelsState?.models ??
    (activeProvider ? SUPPORTED_MODELS[activeProvider] : []);
  const currentModelId =
    selectedModel ||
    (activeProvider
      ? effectiveStatus.providers[activeProvider]?.model ||
        getDefaultModelForProvider(activeProvider)
      : "");
  const currentModelInfo = currentModels.find((m) => m.id === currentModelId);
  const canTestOrSave = Boolean(
    apiKeyDraft.trim() || effectiveStatus.configured
  );

  const handleTestConnection = async () => {
    setErrorMessage(null);
    setSaveSuccess(false);
    setTestStatus({ loading: true });

    try {
      const trimmedDraft = apiKeyDraft.trim();
      const result = await testConnection({
        ...(trimmedDraft ? { apiKey: trimmedDraft } : {}),
        ...(currentModelId ? { model: currentModelId } : {}),
      });

      if (result.provider) {
        setDetectedProvider(result.provider);
        setDetectedProviderLabel(
          result.providerLabel ?? getProviderDisplayLabel(result.provider)
        );
      }

      setTestStatus({
        loading: false,
        success: result.ok,
        message: result.message,
      });
      if (!result.ok) {
        setErrorMessage(result.message);
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to verify AI Connection.";
      setErrorMessage(message);
      setTestStatus({
        loading: false,
        success: false,
        message,
      });
    }
  };

  const handleVerifyAndSave = async () => {
    setErrorMessage(null);
    setSaveSuccess(false);
    setIsSaving(true);
    setTestStatus({ loading: true, message: "Detecting & verifying API key…" });

    try {
      const trimmedDraft = apiKeyDraft.trim();
      let modelToSave = currentModelId;

      if (trimmedDraft && lastDiscoveredKeyRef.current !== trimmedDraft) {
        const discovered = await runLiveDiscovery({
          apiKey: trimmedDraft,
          refresh: true,
        });
        if (!discovered || !discovered.ok || !discovered.provider) {
          setTestStatus({
            loading: false,
            success: false,
            message:
              discovered?.error ||
              "API key verification failed. Check the key and try again.",
          });
          return;
        }
        lastDiscoveredKeyRef.current = trimmedDraft;
        if (
          !modelToSave ||
          !discovered.models.some((m) => m.id === modelToSave)
        ) {
          const recommended = discovered.models.find((m) => m.recommended);
          modelToSave =
            recommended?.id ??
            discovered.models[0]?.id ??
            getDefaultModelForProvider(discovered.provider);
        }
      }

      const verification = await testConnection({
        ...(trimmedDraft ? { apiKey: trimmedDraft } : {}),
        ...(modelToSave ? { model: modelToSave } : {}),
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
        ...(trimmedDraft ? { apiKey: trimmedDraft } : {}),
        ...(verification.model || modelToSave
          ? { model: verification.model || modelToSave }
          : {}),
      });

      setApiKeyDraft("");
      lastDiscoveredKeyRef.current = "";
      setSaveSuccess(true);
      if (onClose) {
        setTimeout(() => {
          setSaveSuccess(false);
          onClose();
        }, 450);
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to save encrypted AI Connection.";
      setErrorMessage(msg);
      setTestStatus({ loading: false, success: false, message: msg });
    } finally {
      setIsSaving(false);
    }
  };

  const handleDisconnect = async () => {
    if (
      typeof confirm === "function" &&
      !confirm(
        "Remove your encrypted AI Connection API key from FlowFRU? You can reconnect at any time."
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
      lastDiscoveredKeyRef.current = "";
      setDetectedProvider(null);
      setDetectedProviderLabel(null);
      setSelectedModel("");
      setModelsState(null);
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to remove AI Connection."
      );
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <div className="space-y-5">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          {errorMessage}
        </div>
      )}

      {/* Single Unified Direct API Key Card */}
      <div className="space-y-5 rounded-2xl border border-line bg-surface-raised p-5">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <label
                htmlFor="ai-connection-key-input"
                className="text-xs font-semibold text-ink"
              >
                API Key
              </label>
              {activeProviderLabel && (
                <span
                  data-testid="detected-provider-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                    aria-hidden="true"
                  />
                  {apiKeyDraft.trim()
                    ? `Detected: ${activeProviderLabel}`
                    : `Connected: ${activeProviderLabel}`}
                </span>
              )}
            </div>

            {isDiscovering && (
              <span className="text-[11px] font-medium text-sky-deep">
                Detecting provider &amp; loading live models…
              </span>
            )}
          </div>

          {effectiveStatus.configured && effectiveStatus.maskedKey && (
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
              <span>
                Saved encrypted key:{" "}
                <code className="font-mono font-semibold">
                  {effectiveStatus.maskedKey}
                </code>
              </span>
              <span className="text-[11px] text-emerald-700">
                Leave blank to keep saved key
              </span>
            </div>
          )}

          <div className="relative">
            <input
              id="ai-connection-key-input"
              type={showKey ? "text" : "password"}
              value={apiKeyDraft}
              onChange={(e) => {
                setApiKeyDraft(e.target.value);
                setSaveSuccess(false);
                setTestStatus({ loading: false });
              }}
              placeholder={
                effectiveStatus.configured
                  ? "Paste a new API key to switch provider or rotate…"
                  : "Paste Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-...) key"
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

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate">
            <span>Auto-detects direct keys from:</span>
            {PROVIDER_KEY_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-sky-deep hover:underline"
              >
                {item.label} ↗
              </a>
            ))}
          </div>
        </div>

        {/* Live-Discovered Model Selector */}
        {activeProvider && currentModels.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="ai-connection-model-select"
                  className="block text-xs font-semibold text-ink"
                >
                  Model
                </label>
                {modelsState && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      modelsState.source === "live"
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-surface text-slate"
                    }`}
                  >
                    {modelsState.source === "live"
                      ? modelsState.cached
                        ? "Live (cached)"
                        : "Live models"
                      : "Curated catalog"}
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={isDiscovering || isSaving}
                onClick={() =>
                  void runLiveDiscovery({
                    apiKey: apiKeyDraft.trim() || undefined,
                    refresh: true,
                  })
                }
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-deep hover:underline disabled:opacity-50"
              >
                {isDiscovering ? "Refreshing…" : "Refresh live models"}
              </button>
            </div>

            <select
              id="ai-connection-model-select"
              value={currentModelId}
              onChange={(e) => {
                setSelectedModel(e.target.value);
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

            {currentModelInfo?.description && (
              <p className="mt-1.5 text-xs text-slate">
                {currentModelInfo.description}
              </p>
            )}
          </div>
        )}

        {/* Test Connection & Status */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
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

            {apiKeyDraft.trim() && (
              <button
                type="button"
                disabled={isDiscovering || isSaving}
                onClick={() =>
                  void runLiveDiscovery({
                    apiKey: apiKeyDraft.trim(),
                    refresh: true,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface disabled:opacity-50"
              >
                {isDiscovering ? "Loading Models…" : "Detect & Load Models"}
              </button>
            )}
          </div>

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

      {/* Encrypted Server-Side Security Callout */}
      <div className="rounded-2xl border border-sky-deep/20 bg-sky-soft/30 p-4">
        <div className="flex items-start gap-2.5">
          <span className="text-sm font-bold text-sky-deep" aria-hidden="true">
            🔒
          </span>
          <div className="text-xs leading-relaxed text-slate">
            <strong className="text-ink">Encrypted Server-Side Storage:</strong>{" "}
            Your <strong className="text-ink">AI Connection</strong> API key is
            encrypted with AES-256-GCM envelope encryption on the server, never
            stored in browser localStorage, and never returned in plaintext
            after saving.
          </div>
        </div>
      </div>

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <button
          type="button"
          disabled={isClearing || isSaving || !effectiveStatus.configured}
          onClick={() => void handleDisconnect()}
          className="text-xs text-rose-600 transition-colors hover:text-rose-800 disabled:opacity-40"
        >
          {isClearing ? "Removing…" : "Disconnect AI Connection"}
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
                  ? "Verifying & Saving…"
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
                <svg
                  className="h-4 w-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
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
              Paste a direct Google Gemini, Anthropic, or OpenAI API
              key—auto-detected, verified live, and encrypted server-side.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-slate transition-colors hover:bg-surface-raised hover:text-ink"
            aria-label="Close AI Connection modal"
          >
            <svg
              className="h-5 w-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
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
