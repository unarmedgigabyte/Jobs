"use client";

import { useState } from "react";
import Link from "next/link";
import { logout } from "@/lib/auth-actions";
import { useByokStatus } from "@/lib/llm/byok-client";
import { LLMSettingsModal } from "@/components/llm/LLMSettingsModal";

export interface TopBarProps {
  userInitial: string;
  userName?: string | null;
  isGuest?: boolean;
}

function AuthenticatedTopBarControls({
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
      <div className="flex items-center gap-3 md:gap-4">
        {/* Encrypted BYOK Settings Pill Button */}
        <button
          type="button"
          onClick={() => setIsSettingsOpen(true)}
          className="flex items-center gap-1.5 rounded-full border border-sky-deep/20 bg-white px-3 py-1.5 text-xs font-medium text-ink shadow-sm transition-all hover:border-sky-deep/50 hover:bg-sky-soft/40"
          title="Configure encrypted BYOK Key & allowlisted AI models"
        >
          <span>{badge.icon}</span>
          <span className="hidden font-semibold sm:inline">{badge.label}</span>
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
            className="text-sm text-slate transition-colors hover:text-ink"
          >
            Sign out
          </button>
        </form>

        <div
          className="flex h-8 w-8 items-center justify-center rounded-full bg-sky text-sm font-semibold text-white shadow-sm"
          title={userName ?? undefined}
          aria-label={userName ? `Signed in as ${userName}` : "User profile"}
        >
          {userInitial}
        </div>
      </div>

      <LLMSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />
    </>
  );
}

export function TopBar({
  userInitial,
  userName,
  isGuest = false,
}: TopBarProps) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-ink/10 bg-white/50 px-6 py-4 backdrop-blur-sm md:px-12">
      {isGuest ? (
        <div className="flex items-center gap-2.5">
          <span className="rounded-full bg-sky-soft px-2.5 py-1 text-[11px] font-semibold text-sky-deep">
            Guest Preview
          </span>
          <p className="hidden text-sm text-slate sm:block">
            Browse live roles freely — sign up to unlock Match Scores &amp; AI
            tailoring.
          </p>
        </div>
      ) : (
        <p className="text-sm text-slate">Good to see you back.</p>
      )}

      {isGuest ? (
        <div className="flex items-center gap-2.5">
          <Link
            href="/login?next=%2Fdashboard"
            className="rounded-full border border-line bg-white px-4 py-1.5 text-sm font-semibold text-ink transition-colors hover:border-sky-deep/30 hover:bg-surface-raised"
          >
            Sign in
          </Link>
          <Link
            href="/signup?next=%2Fdashboard"
            className="rounded-full bg-sky-deep px-4 py-1.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky"
          >
            Sign up
          </Link>
        </div>
      ) : (
        <AuthenticatedTopBarControls
          userInitial={userInitial}
          userName={userName}
        />
      )}
    </div>
  );
}
