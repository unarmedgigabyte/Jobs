"use client";

import React, { useState } from "react";
import Link from "next/link";
import type { AccountProviderInfo } from "@/lib/account-settings";
import type { ExtensionTokenSummary } from "@/lib/extension-auth";
import { resetByokStatusCache } from "@/lib/llm/byok-client";
import { FIELD, LABEL } from "@/lib/field-styles";
import { AiConnectionPanel } from "@/components/llm/LLMSettingsModal";

export interface SettingsWorkspaceProps {
  account: AccountProviderInfo;
  initialExtensionTokens: ExtensionTokenSummary[];
}

export function SettingsWorkspace({
  account,
  initialExtensionTokens,
}: SettingsWorkspaceProps) {
  // Password change / reset state
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Sign out all devices state
  const [signingOutAll, setSigningOutAll] = useState(false);
  const [signOutAllError, setSignOutAllError] = useState<string | null>(null);

  // Privacy & Data state
  const [extensionTokens, setExtensionTokens] = useState<ExtensionTokenSummary[]>(
    initialExtensionTokens
  );
  const [revokingExtension, setRevokingExtension] = useState(false);
  const [extensionFeedback, setExtensionFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [clearingEeo, setClearingEeo] = useState(false);
  const [eeoFeedback, setEeoFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const activeExtensionTokens = extensionTokens.filter((t) => !t.revokedAt);

  // Delete account state
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);
    setPasswordBusy(true);
    try {
      const res = await fetch("/api/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "change",
          password,
          confirmPassword,
        }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setPasswordFeedback({
          type: "error",
          message: data.error || "Failed to update password.",
        });
        return;
      }
      setPassword("");
      setConfirmPassword("");
      setPasswordFeedback({
        type: "success",
        message: data.message || "Password updated successfully.",
      });
    } catch {
      setPasswordFeedback({
        type: "error",
        message: "Network error while updating password.",
      });
    } finally {
      setPasswordBusy(false);
    }
  };

  const handlePasswordResetEmail = async () => {
    setPasswordFeedback(null);
    setPasswordBusy(true);
    try {
      const res = await fetch("/api/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "reset" }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setPasswordFeedback({
          type: "error",
          message: data.error || "Failed to send password reset email.",
        });
        return;
      }
      setPasswordFeedback({
        type: "success",
        message: data.message || "Password reset email sent.",
      });
    } catch {
      setPasswordFeedback({
        type: "error",
        message: "Network error while sending password reset email.",
      });
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleSignOutAllDevices = async () => {
    setSignOutAllError(null);
    setSigningOutAll(true);
    try {
      const res = await fetch("/api/account/sign-out-all", { method: "POST" });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setSignOutAllError(data.error || "Failed to sign out of all devices.");
        return;
      }
      resetByokStatusCache();
      window.location.assign("/login");
    } catch {
      setSignOutAllError("Network error while signing out of all devices.");
    } finally {
      setSigningOutAll(false);
    }
  };

  const handleRevokeExtensionAccess = async () => {
    if (activeExtensionTokens.length === 0) return;
    setExtensionFeedback(null);
    setRevokingExtension(true);
    try {
      const results = await Promise.all(
        activeExtensionTokens.map(async (token) => {
          const res = await fetch(
            `/api/extension/tokens/${encodeURIComponent(token.id)}`,
            { method: "DELETE" }
          );
          const data = (await res.json().catch(() => ({}))) as {
            tokenRecord?: ExtensionTokenSummary;
            error?: string;
          };
          return { id: token.id, ok: res.ok, tokenRecord: data.tokenRecord, error: data.error };
        })
      );

      const revokedById = new Map<string, ExtensionTokenSummary>();
      let failedMessage: string | null = null;
      for (const result of results) {
        if (result.ok) {
          if (result.tokenRecord) {
            revokedById.set(result.id, result.tokenRecord);
          } else {
            const existing = extensionTokens.find((t) => t.id === result.id);
            if (existing) {
              revokedById.set(result.id, {
                ...existing,
                revokedAt: new Date().toISOString(),
              });
            }
          }
        } else if (!failedMessage) {
          failedMessage = result.error || "Failed to revoke Browser Extension access.";
        }
      }

      if (revokedById.size > 0) {
        setExtensionTokens((prev) =>
          prev.map((item) => revokedById.get(item.id) ?? item)
        );
      }

      if (failedMessage) {
        setExtensionFeedback({ type: "error", message: failedMessage });
      } else {
        setExtensionFeedback({
          type: "success",
          message: "Browser Extension access revoked.",
        });
      }
    } catch {
      setExtensionFeedback({
        type: "error",
        message: "Network error while revoking Browser Extension access.",
      });
    } finally {
      setRevokingExtension(false);
    }
  };

  const handleClearEeo = async () => {
    setEeoFeedback(null);
    setClearingEeo(true);
    try {
      const res = await fetch("/api/account/clear-eeo", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setEeoFeedback({
          type: "error",
          message: data.error || "Failed to clear Voluntary EEO Responses.",
        });
        return;
      }
      setEeoFeedback({
        type: "success",
        message: "Voluntary EEO Responses permanently cleared.",
      });
    } catch {
      setEeoFeedback({
        type: "error",
        message: "Network error while clearing Voluntary EEO Responses.",
      });
    } finally {
      setClearingEeo(false);
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteConfirmation !== "DELETE") return;
    setDeleteError(null);
    setDeletingAccount(true);
    try {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: deleteConfirmation }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setDeleteError(data.error || "Failed to delete account.");
        return;
      }
      resetByokStatusCache();
      window.location.assign("/");
    } catch {
      setDeleteError("Network error while deleting account.");
    } finally {
      setDeletingAccount(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-16">
      <div>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-ink">
          Settings
        </h1>
        <p className="mt-1 text-sm text-slate">
          Manage your account security, AI Connection, and privacy &amp; data controls.
        </p>
      </div>

      {/* Section 1: Account & Security */}
      <section
        id="account-security"
        className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7"
      >
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Account &amp; Security
            </h2>
            <p className="mt-0.5 text-xs text-slate">
              Your login identity, password management, and active device sessions.
            </p>
          </div>
          <span className="inline-flex items-center rounded-full border border-sky-deep/20 bg-sky-soft/60 px-2.5 py-1 text-[11px] font-semibold text-sky-deep">
            {account.providerLabel}
          </span>
        </div>

        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-raised/40 px-4 py-3">
          <div>
            <div className="text-xs font-medium text-slate">Account email</div>
            <div className="text-sm font-semibold text-ink">
              {account.email || "No email on file"}
            </div>
          </div>
          <span className="rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-slate">
            Signed in via {account.providerLabel}
          </span>
        </div>

        {passwordFeedback && (
          <div
            role={passwordFeedback.type === "error" ? "alert" : "status"}
            className={`mb-4 rounded-2xl border px-4 py-3 text-xs font-medium ${
              passwordFeedback.type === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : "border-emerald-200 bg-emerald-50 text-emerald-800"
            }`}
          >
            {passwordFeedback.message}
          </div>
        )}

        <form onSubmit={handlePasswordChange} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="settings-new-password" className={LABEL}>
                New password
              </label>
              <input
                id="settings-new-password"
                type="password"
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className={FIELD}
              />
            </div>
            <div>
              <label htmlFor="settings-confirm-password" className={LABEL}>
                Confirm new password
              </label>
              <input
                id="settings-confirm-password"
                type="password"
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className={FIELD}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={passwordBusy || !password || !confirmPassword}
              className="rounded-full bg-sky-deep px-5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-sky-deep/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {passwordBusy ? "Updating…" : "Update password"}
            </button>
            {account.email && (
              <button
                type="button"
                disabled={passwordBusy}
                onClick={handlePasswordResetEmail}
                className="rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink transition-colors hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-60"
              >
                Send password reset email
              </button>
            )}
          </div>
        </form>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          <div>
            <div className="text-sm font-semibold text-ink">
              Active sessions
            </div>
            <p className="text-xs text-slate">
              Revoke all active browser sessions and require sign-in everywhere.
            </p>
          </div>
          <button
            type="button"
            disabled={signingOutAll}
            onClick={handleSignOutAllDevices}
            className="rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {signingOutAll ? "Signing out…" : "Sign Out of All Devices"}
          </button>
        </div>

        {signOutAllError && (
          <div
            role="alert"
            className="mt-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
          >
            {signOutAllError}
          </div>
        )}
      </section>

      {/* Section 2: AI Connection */}
      <section
        id="ai-connection"
        className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7"
      >
        <div className="mb-5 border-b border-line pb-4">
          <h2 className="text-base font-semibold text-ink">AI Connection</h2>
          <p className="mt-0.5 text-xs text-slate">
            Paste a direct Google Gemini, Anthropic, or OpenAI API key. FlowFRU auto-detects your provider, discovers live models, and encrypts your key server-side.
          </p>
        </div>
        <AiConnectionPanel returnTo="/settings" />
      </section>

      {/* Section 3: Privacy & Data */}
      <section
        id="privacy-data"
        className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7"
      >
        <div className="mb-5 border-b border-line pb-4">
          <h2 className="text-base font-semibold text-ink">
            Privacy &amp; Data
          </h2>
          <p className="mt-0.5 text-xs text-slate">
            Inspect our privacy guarantees, export your data in JSON, clear Voluntary EEO Responses, or permanently delete your account.
          </p>
        </div>

        <div className="space-y-5">
          {/* Privacy Policy */}
          <div className="rounded-2xl border border-line bg-surface-raised/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Privacy Policy
                </h3>
                <p className="text-xs text-slate">
                  How FlowFRU encrypts credentials, isolates EEO Responses, and protects your career data.
                </p>
              </div>
              <Link
                href="/privacy"
                className="rounded-full border border-line bg-white px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-raised"
              >
                Read Privacy Policy
              </Link>
            </div>
          </div>

          {/* Export My Data & Clear Voluntary EEO */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface-raised/30 p-4">
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Export My Data
                </h3>
                <p className="mt-1 text-xs text-slate">
                  Download a JSON archive of your Candidate Profile, Resume Profiles, Career Memory, External Jobs, and job states.
                </p>
              </div>
              <div className="mt-4">
                <a
                  href="/api/account/export"
                  download="flowfru-data-export.json"
                  className="inline-flex items-center justify-center rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink transition-colors hover:bg-surface-raised"
                >
                  Export My Data (JSON)
                </a>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface-raised/30 p-4">
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Voluntary EEO Responses
                </h3>
                <p className="mt-1 text-xs text-slate">
                  Permanently wipe your stored demographic self-identification fields without affecting your Candidate Profile.
                </p>
              </div>
              <div className="mt-4 space-y-2">
                <button
                  type="button"
                  disabled={clearingEeo}
                  onClick={handleClearEeo}
                  className="rounded-full border border-line bg-white px-4 py-2 text-xs font-semibold text-ink transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {clearingEeo ? "Clearing…" : "Clear Voluntary EEO"}
                </button>
                {eeoFeedback && (
                  <p
                    role={eeoFeedback.type === "error" ? "alert" : "status"}
                    className={`text-xs font-medium ${
                      eeoFeedback.type === "error"
                        ? "text-rose-700"
                        : "text-emerald-700"
                    }`}
                  >
                    {eeoFeedback.message}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Discreet Browser Extension token revoke link (only shown when connected) */}
          {(activeExtensionTokens.length > 0 || extensionFeedback) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 text-xs text-slate">
              {activeExtensionTokens.length > 0 ? (
                <>
                  <span>
                    {activeExtensionTokens.length === 1
                      ? "1 active Browser Extension connection"
                      : `${activeExtensionTokens.length} active Browser Extension connections`}
                  </span>
                  <button
                    type="button"
                    disabled={revokingExtension}
                    onClick={handleRevokeExtensionAccess}
                    className="font-medium text-slate underline decoration-line underline-offset-4 transition-colors hover:text-rose-700 hover:decoration-rose-300 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {revokingExtension
                      ? "Revoking access…"
                      : activeExtensionTokens.length === 1
                        ? "Revoke Browser Extension access"
                        : "Revoke all Browser Extension access"}
                  </button>
                </>
              ) : null}
              {extensionFeedback && (
                <p
                  role={extensionFeedback.type === "error" ? "alert" : "status"}
                  className={`w-full text-xs font-medium ${
                    extensionFeedback.type === "error"
                      ? "text-rose-700"
                      : "text-emerald-700"
                  }`}
                >
                  {extensionFeedback.message}
                </p>
              )}
            </div>
          )}

          {/* Delete Account */}
          <form
            onSubmit={handleDeleteAccount}
            className="rounded-2xl border border-rose-200 bg-rose-50/50 p-5"
          >
            <h3 className="text-sm font-semibold text-rose-900">
              Delete Account
            </h3>
            <p className="mt-1 text-xs text-rose-800">
              Permanently deletes your Supabase Auth account, all database records (Candidate Profile, Resume Profiles, Career Memory, External Jobs, Extension Tokens), and Storage files. This action cannot be undone.
            </p>

            {deleteError && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs font-medium text-rose-800"
              >
                {deleteError}
              </div>
            )}

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label
                  htmlFor="delete-account-confirmation"
                  className="mb-1 block text-xs font-semibold text-rose-900"
                >
                  Type <code>DELETE</code> to confirm
                </label>
                <input
                  id="delete-account-confirmation"
                  type="text"
                  value={deleteConfirmation}
                  onChange={(e) => setDeleteConfirmation(e.target.value)}
                  placeholder="DELETE"
                  autoComplete="off"
                  className="w-full rounded-xl border border-rose-200 bg-white px-3.5 py-2 text-sm text-ink focus:border-rose-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={deletingAccount || deleteConfirmation !== "DELETE"}
                className="rounded-full bg-rose-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingAccount ? "Deleting…" : "Delete Account"}
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
