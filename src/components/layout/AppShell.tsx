import type { ReactNode } from "react";
import { SideRail } from "./SideRail";
import { TopBar } from "./TopBar";
import { PendingTailoredCvPrompt } from "@/components/cv/PendingTailoredCvPrompt";
import { loadCurrentUserInitial } from "@/lib/auth-flow";

// A soft, pale version of the landing page's sky — not the full
// light-to-dark gradient (that's a scroll narrative, not appropriate for
// a working dashboard), just enough tint to keep the "sky" identity
// consistent across the whole app while staying legible for dense UI.
export async function AppShell({ children }: { children: ReactNode }) {
  const { initial, displayName, isAuthenticated } =
    await loadCurrentUserInitial();
  const isGuest = !isAuthenticated;

  return (
    <div className="flex min-h-screen bg-gradient-to-b from-[#EAF6FF] to-white">
      <SideRail isGuest={isGuest} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          isGuest={isGuest}
          userInitial={initial}
          userName={displayName}
        />
        <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-10 md:px-12 md:py-12">
          {children}
        </main>
        {!isGuest && <PendingTailoredCvPrompt />}
      </div>
    </div>
  );
}
