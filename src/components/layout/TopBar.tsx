"use client";

import { useState } from "react";
import { logout } from "@/lib/auth-actions";
import { useLLMSettings } from "@/lib/llm/storage";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";

export function TopBar({
  userInitial,
  userName,
}: {
  userInitial: string;
  userName?: string | null;
}) {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const { settings, isHydrated } = useLLMSettings();

  const getProviderBadge = () => {
    if (!isHydrated) {
      return { label: "AI Settings", icon: "✨", isByok: false };
    }
    switch (settings.activeProvider) {
      case "anthropic":
        return {
          label: "Claude",
          icon: "🤖",
          isByok: Boolean(settings.anthropic.apiKey),
        };
      case "openai":
        return {
          label: "ChatGPT",
          icon: "⚡",
          isByok: Boolean(settings.openai.apiKey),
        };
      case "gemini":
        return {
          label: "Gemini",
          icon: "💎",
          isByok: Boolean(settings.gemini.apiKey),
        };
      case "manual":
      default:
        return { label: "Free Prompt Mode", icon: "📋", isByok: false };
    }
  };

  const badge = getProviderBadge();

  return (
    <>
      <div className="flex items-center justify-between border-b border-ink/10 bg-white/40 px-6 py-4 backdrop-blur-sm md:px-12">
        <p className="text-sm text-slate">Good to see you back.</p>

        <div className="flex items-center gap-3 md:gap-4">
          {/* BYOK / AI Settings Pill Button */}
          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-sky-deep/20 bg-white px-3 py-1.5 text-xs font-medium text-ink shadow-sm transition-all hover:border-sky-deep/50 hover:bg-sky-soft/40"
            title="Configure BYOK API keys & AI models"
          >
            <span>{badge.icon}</span>
            <span className="hidden sm:inline font-semibold">{badge.label}</span>
            {badge.isByok ? (
              <span className="rounded bg-sky-soft px-1.5 py-0.2 text-[10px] font-semibold text-sky-deep">
                BYOK
              </span>
            ) : (
              <span className="rounded bg-slate/10 px-1.5 py-0.2 text-[10px] text-slate">
                Zero-Cost
              </span>
            )}
          </button>

          <form action={logout}>
            <button type="submit" className="text-sm text-slate hover:text-ink transition-colors">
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
