import type { ReactNode } from "react";
import { AppShellFrame } from "./AppShellFrame";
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
    <AppShellFrame
      isGuest={isGuest}
      userInitial={initial}
      userName={displayName}
      footerSlot={!isGuest ? <PendingTailoredCvPrompt /> : null}
    >
      {children}
    </AppShellFrame>
  );
}
