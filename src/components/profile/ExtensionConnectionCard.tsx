"use client";

import React, { useEffect, useState } from "react";
import type { ExtensionTokenSummary } from "@/lib/extension-auth";
import {
  dispatchExtensionConnectHandoff,
  formatExtensionTokenLastUsed,
  isExtensionConnectAckEvent,
} from "@/lib/extension-connect-handoff";
import { FIELD, LABEL } from "@/lib/field-styles";

export interface ExtensionConnectionCardProps {
  initialTokens?: ExtensionTokenSummary[];
}

export function ExtensionConnectionCard({
  initialTokens,
}: ExtensionConnectionCardProps) {
  const [tokens, setTokens] = useState<ExtensionTokenSummary[]>(
    initialTokens ?? []
  );
  const [isLoadingTokens, setIsLoadingTokens] = useState(
    initialTokens === undefined
  );
  const [label, setLabel] = useState("Browser Extension");
  const [isCreating, setIsCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oneTimeToken, setOneTimeToken] = useState<{
    token: string;
    tokenPrefix: string;
    label: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [extensionAcked, setExtensionAcked] = useState(false);

  useEffect(() => {
    if (initialTokens !== undefined) return;
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/extension/tokens", {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { tokens?: ExtensionTokenSummary[] };
        if (!cancelled && Array.isArray(data.tokens)) {
          setTokens(data.tokens);
        }
      } catch {
        // Non-fatal: user can still generate or retry
      } finally {
        if (!cancelled) setIsLoadingTokens(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [initialTokens]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    function handleMessage(event: MessageEvent) {
      if (isExtensionConnectAckEvent(event, window.location.origin)) {
        setExtensionAcked(true);
      }
    }
    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, []);

  const handleConnectExtension = async () => {
    setError(null);
    setCopied(false);
    setExtensionAcked(false);
    setIsCreating(true);
    try {
      const res = await fetch("/api/extension/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: label.trim() || "Browser Extension",
        }),
      });
      const data = (await res.json()) as {
        token?: string;
        tokenRecord?: ExtensionTokenSummary;
        error?: string;
      };
      if (!res.ok || !data.token || !data.tokenRecord) {
        setError(data.error || "Failed to generate Extension Token.");
        return;
      }

      const createdRecord = data.tokenRecord;
      setTokens((prev) => [createdRecord, ...prev]);
      setOneTimeToken({
        token: data.token,
        tokenPrefix: createdRecord.tokenPrefix,
        label: createdRecord.label,
      });

      if (typeof window !== "undefined") {
        dispatchExtensionConnectHandoff(window, {
          token: data.token,
          tokenPrefix: createdRecord.tokenPrefix,
          label: createdRecord.label,
        });
      }
    } catch {
      setError("Network error while creating Extension Token.");
    } finally {
      setIsCreating(false);
    }
  };

  const handleCopyToken = async () => {
    if (!oneTimeToken || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(oneTimeToken.token);
      setCopied(true);
    } catch {
      setError("Could not copy automatically. Select and copy the token manually.");
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    setError(null);
    setRevokingId(tokenId);
    try {
      const res = await fetch(
        `/api/extension/tokens/${encodeURIComponent(tokenId)}`,
        { method: "DELETE" }
      );
      const data = (await res.json()) as {
        revoked?: boolean;
        tokenRecord?: ExtensionTokenSummary;
        error?: string;
      };
      if (!res.ok || !data.tokenRecord) {
        setError(data.error || "Failed to revoke Extension Token.");
        return;
      }
      const updated = data.tokenRecord;
      setTokens((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      if (oneTimeToken?.tokenPrefix === updated.tokenPrefix) {
        setOneTimeToken(null);
      }
    } catch {
      setError("Network error while revoking Extension Token.");
    } finally {
      setRevokingId(null);
    }
  };

  const activeCount = tokens.filter((t) => !t.revokedAt).length;

  return (
    <section
      id="extension-connection"
      className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-ink">
              Browser Extension
            </h2>
            {activeCount > 0 ? (
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                Connected · {activeCount} active {activeCount === 1 ? "token" : "tokens"}
              </span>
            ) : (
              <span className="rounded-full border border-line bg-surface-raised px-2.5 py-0.5 text-[11px] font-semibold text-slate">
                Not connected
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate">
            Connect the Chrome and Firefox Browser Extension for Job Posting capture, Application Autofill, and Web AI handoff. Tokens are stored hashed (SHA-256), EEO Responses stay zero-cache opt-in, and AI Connection keys remain strictly server-side.
          </p>
        </div>
        <span className="inline-flex items-center rounded-full border border-sky-deep/20 bg-sky-soft/60 px-2.5 py-1 text-[11px] font-semibold text-sky-deep">
          Extension Connection
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          {error}
        </div>
      )}

      {/* 1-Click Connect Form */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label htmlFor="extension-token-label" className={LABEL}>
            Connection label
          </label>
          <input
            id="extension-token-label"
            type="text"
            value={label}
            maxLength={80}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Work Chrome"
            className={FIELD}
          />
        </div>
        <button
          type="button"
          onClick={handleConnectExtension}
          disabled={isCreating}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-sky-deep px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-sky-deep/90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isCreating ? "Connecting…" : "Connect Extension"}
        </button>
      </div>

      {/* One-time token handoff & manual copy fallback */}
      {oneTimeToken && (
        <div
          role="status"
          className="mt-4 space-y-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-emerald-900">
              {extensionAcked
                ? "Extension connected automatically!"
                : "Extension Token ready — handoff dispatched"}
            </div>
            <button
              type="button"
              onClick={() => setOneTimeToken(null)}
              className="text-xs font-medium text-emerald-800 underline hover:text-emerald-950"
            >
              Dismiss
            </button>
          </div>
          <p className="text-xs text-emerald-800">
            {extensionAcked
              ? "Your Browser Extension confirmed the connection. You can dismiss this token now — it will not be shown again."
              : "If the Browser Extension did not connect automatically, copy this token once and paste it into the extension popup. It will not be shown again."}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="flex-1 overflow-x-auto rounded-xl border border-emerald-200 bg-white px-3 py-2 font-mono text-xs text-ink select-all">
              {oneTimeToken.token}
            </code>
            <button
              type="button"
              onClick={handleCopyToken}
              className="inline-flex shrink-0 items-center justify-center rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100"
            >
              {copied ? "Copied!" : "Copy token"}
            </button>
          </div>
        </div>
      )}

      {/* Token List */}
      <div className="mt-5 space-y-2.5">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate">
          Extension Tokens
        </div>

        {isLoadingTokens ? (
          <p className="text-xs text-slate">Loading Extension Tokens…</p>
        ) : tokens.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-surface-raised/40 px-4 py-5 text-center text-xs text-slate">
            No Extension Tokens created yet. Click <strong>Connect Extension</strong> above to pair or reconnect your Chrome or Firefox browser.
          </div>
        ) : (
          <ul className="space-y-2">
            {tokens.map((item) => {
              const isRevoked = Boolean(item.revokedAt);
              return (
                <li
                  key={item.id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${
                    isRevoked
                      ? "border-line/70 bg-surface-raised/30 opacity-70"
                      : "border-line bg-surface-raised/40"
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink">
                        {item.label}
                      </span>
                      <code className="rounded-md border border-line bg-white px-2 py-0.5 font-mono text-[11px] text-slate">
                        {item.tokenPrefix}…
                      </code>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          isRevoked
                            ? "border border-line bg-white text-slate"
                            : "border border-emerald-200 bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {isRevoked ? "Revoked" : "Active"}
                      </span>
                    </div>
                    <div className="text-xs text-slate">
                      Last used: {formatExtensionTokenLastUsed(item.lastUsedAt)}
                    </div>
                  </div>

                  {!isRevoked && (
                    <button
                      type="button"
                      disabled={revokingId === item.id}
                      onClick={() => handleRevokeToken(item.id)}
                      className="rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {revokingId === item.id ? "Revoking…" : "Revoke"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
