"use client";

import { useState } from "react";
import { logout } from "@/lib/auth-actions";
import { useByokStatus } from "@/lib/llm/byok-client";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";

export function TopBar({
  userInitial,
  userName,
}: {
  userInitial: string;
  userName?: string | null;
}) {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const { status, isLoaded } = useByokStatus();

  const getProviderBadge = () => {
    if (!isLoaded) {
      return { label: "BYOK Key", icon: "🔑", isConfigured: false };
    }
    if (!status.configured || !status.activeProvider) {
      return { label: "BYOK Key Settings", icon: "🔑", isConfigured: false };
    }
    switch (status.activeProvider) {
      case "anthropic":
        return { label: "Claude", icon: "🤖", isConfigured: true };
      case "openai":
        return { label: "ChatGPT", icon: "⚡", isConfigured: true };
      case "gemini":
        return { label: "Gemini", icon: "💎", isConfigured: true };
    }
  };

  const badge = getProviderBadge();

  return (
    <>
      <div className="flex items-center justify-between border-b border-ink/10 bg-white/40 px-6 py-4 backdrop-blur-sm md:px-12">
        <p className="text-sm text-slate">Good to see you back.</p>

        <div className="flex items-center gap-3 md:gap-4">
          {/* Encrypted BYOK Settings Pill Button */}
          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-sky-deep/20 bg-white px-3 py-1.5 text-xs font-medium text-ink shadow-sm transition-all hover:border-sky-deep/50 hover:bg-sky-soft/40"
            title="Configure encrypted BYOK Key & allowlisted AI models"
          >
            <span>{badge.icon}</span>
            <span className="hidden sm:inline font-semibold">{badge.label}</span>
            {badge.isConfigured ? (
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                BYOK
              </span>
            ) : (
              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                Setup
              </span>
            )}
          </button>

          <form action={logout}>
            <button
              type="submit"
              className="text-sm text-slate hover:text-ink transition-colors"
            >
              Sign out
            </button>
          </form>

          <div
            className="flex h-8 w-8 items-center justify-center rounded-full bg-sky text-sm font-medium text-ink shadow-sm"
            title={userName ?? undefined}
            aria-label={userName ? `Signed in as ${userName}` : "User profile"}
          >
            {userInitial}
          </div>
        </div>
      </div>

      <LLMSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />
    </>
  );
}
