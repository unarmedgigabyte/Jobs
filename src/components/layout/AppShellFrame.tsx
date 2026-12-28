"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { SideRail } from "./SideRail";
import { TopBar } from "./TopBar";

export interface AppShellFrameProps {
  isGuest: boolean;
  userInitial: string;
  userName?: string | null;
  pathnameOverride?: string;
  initialCollapsed?: boolean;
  footerSlot?: ReactNode;
  children?: ReactNode;
}

export function isFullWidthWorkspaceRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === "/cv-customizer" || pathname.startsWith("/cv-customizer/");
}

export function AppShellFrame({
  isGuest,
  userInitial,
  userName,
  pathnameOverride,
  initialCollapsed = false,
  footerSlot,
  children,
}: AppShellFrameProps) {
  const routerPathname = usePathname();
  const pathname = pathnameOverride ?? routerPathname;
  const fullWidth = isFullWidthWorkspaceRoute(pathname);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(initialCollapsed);

  return (
    <div className="flex min-h-screen bg-gradient-to-b from-[#EAF6FF] to-white">
      <SideRail
        isGuest={isGuest}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          isGuest={isGuest}
          userInitial={userInitial}
          userName={userName}
        />
        <main
          data-full-width={fullWidth ? "true" : "false"}
          className={
            fullWidth
              ? "w-full max-w-none flex-1 px-3 py-5 md:px-5 md:py-6"
              : "mx-auto w-full max-w-7xl flex-1 px-6 py-10 md:px-12 md:py-12"
          }
        >
          {children}
        </main>
        {footerSlot}
      </div>
    </div>
  );
}
