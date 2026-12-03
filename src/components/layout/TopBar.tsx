"use client";

import Link from "next/link";
import { logout } from "@/lib/auth-actions";
import { resetByokStatusCache } from "@/lib/llm/byok-client";
import { SubmitButton } from "@/components/ui/SubmitButton";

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
  return (
    <div className="flex items-center gap-3 md:gap-4">
      <form action={logout} onSubmit={() => resetByokStatusCache()}>
        <SubmitButton
          pendingText="Signing out..."
          className="inline-flex items-center gap-1.5 text-sm text-slate transition-colors hover:text-ink"
          spinnerClassName="h-3.5 w-3.5"
        >
          Sign out
        </SubmitButton>
      </form>

      <div
        className="flex h-8 w-8 items-center justify-center rounded-full bg-sky text-sm font-semibold text-white shadow-sm"
        title={userName ?? undefined}
        aria-label={userName ? `Signed in as ${userName}` : "User profile"}
      >
        {userInitial}
      </div>
    </div>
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
