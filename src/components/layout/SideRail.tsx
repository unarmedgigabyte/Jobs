"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { getGuestGatedHref } from "@/lib/redirect-next";

export const NAV_ITEMS = [
  { href: "/dashboard", label: "Job feed", shortLabel: "Jobs", requiresAuth: false },
  { href: "/cv-customizer", label: "CV", shortLabel: "CV", requiresAuth: true },
  { href: "/memory", label: "Career Memory", shortLabel: "Mem", requiresAuth: true },
  { href: "/profile", label: "Profile", shortLabel: "Prof", requiresAuth: true },
  { href: "/settings", label: "Settings", shortLabel: "Set", requiresAuth: true },
] as const;

export interface SideRailProps {
  isGuest?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export function SideRail({
  isGuest = false,
  collapsed: controlledCollapsed,
  onToggleCollapse,
}: SideRailProps) {
  const pathname = usePathname();
  const [internalCollapsed, setInternalCollapsed] = useState(false);
  const isCollapsed =
    typeof controlledCollapsed === "boolean"
      ? controlledCollapsed
      : internalCollapsed;

  const handleToggle = () => {
    if (onToggleCollapse) {
      onToggleCollapse();
    } else {
      setInternalCollapsed((prev) => !prev);
    }
  };

  return (
    <aside
      data-collapsed={isCollapsed ? "true" : "false"}
      className={`sticky top-0 hidden h-screen shrink-0 self-start flex-col justify-between overflow-y-auto border-r border-ink/10 bg-white/60 backdrop-blur-sm transition-[width,padding] duration-150 md:flex ${
        isCollapsed ? "w-16 px-2 py-6" : "w-56 px-6 py-8"
      }`}
    >
      <div>
        <div
          className={`mb-8 flex items-center ${
            isCollapsed ? "flex-col gap-3" : "justify-between gap-2"
          }`}
        >
          <Link
            href={isGuest ? "/" : "/dashboard"}
            title="FlowFRU"
            className={`inline-block font-display font-bold tracking-tight text-ink ${
              isCollapsed ? "text-lg" : "text-2xl"
            }`}
          >
            {isCollapsed ? "FF" : "FlowFRU"}
          </Link>

          <button
            type="button"
            data-testid="siderail-toggle"
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!isCollapsed}
            title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={handleToggle}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-ink/10 bg-white/80 text-slate transition-colors hover:border-ink/25 hover:text-ink"
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              className="h-3.5 w-3.5"
              aria-hidden="true"
            >
              {isCollapsed ? (
                <path
                  d="M6 3.5 10.5 8 6 12.5"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : (
                <path
                  d="M10 3.5 5.5 8l4.5 4.5"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
            </svg>
          </button>
        </div>

        <nav className="flex flex-col gap-1" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const href = item.requiresAuth
              ? getGuestGatedHref(item.href, isGuest, "signup")
              : item.href;
            const isGated = isGuest && item.requiresAuth;
            const isActive =
              !isGated &&
              (pathname === item.href || pathname?.startsWith(`${item.href}/`));

            return (
              <Link
                key={item.href}
                href={href}
                aria-current={isActive ? "page" : undefined}
                title={
                  isGated
                    ? `Sign up to unlock ${item.label}`
                    : isCollapsed
                      ? item.label
                      : undefined
                }
                className={`flex items-center rounded-full transition-colors ${
                  isCollapsed
                    ? "justify-center px-2 py-2 text-[11px]"
                    : "justify-between px-3.5 py-2 text-sm"
                } ${
                  isActive
                    ? "bg-sky-soft/90 font-semibold text-sky-deep shadow-2xs"
                    : "font-medium text-slate hover:bg-white hover:text-ink"
                }`}
              >
                <span>{isCollapsed ? item.shortLabel : item.label}</span>
                {!isCollapsed && isGated && (
                  <svg
                    viewBox="0 0 16 16"
                    fill="none"
                    className="h-3.5 w-3.5 shrink-0 text-slate/60"
                    aria-label="Account required"
                  >
                    <rect
                      x="3.5"
                      y="7"
                      width="9"
                      height="6.5"
                      rx="1.5"
                      stroke="currentColor"
                      strokeWidth="1.4"
                    />
                    <path
                      d="M5.5 7V5.25a2.5 2.5 0 0 1 5 0V7"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </svg>
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="space-y-4">
        {!isCollapsed && isGuest && (
          <div className="rounded-2xl border border-sky-deep/15 bg-gradient-to-br from-sky-soft/60 to-white p-4 shadow-sm">
            <span className="inline-flex items-center rounded-full bg-sky-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-deep">
              Guest Preview
            </span>
            <p className="mt-2 text-xs leading-relaxed text-slate">
              Create a free account to unlock live Match Scores, saved Resume
              Profiles, and AI tailoring.
            </p>
            <div className="mt-3 flex flex-col gap-1.5">
              <Link
                href="/signup?next=%2Fdashboard"
                className="w-full rounded-full bg-sky-deep px-3 py-1.5 text-center text-xs font-semibold text-white transition-colors hover:bg-sky"
              >
                Sign up free
              </Link>
              <Link
                href="/login?next=%2Fdashboard"
                className="w-full rounded-full border border-line bg-white px-3 py-1.5 text-center text-xs font-medium text-ink transition-colors hover:bg-surface-raised"
              >
                Sign in
              </Link>
            </div>
          </div>
        )}

        <div className="border-t border-ink/10 pt-3">
          <Link
            href="/privacy"
            title={isCollapsed ? "Privacy Policy" : undefined}
            aria-current={pathname === "/privacy" ? "page" : undefined}
            className={`inline-flex items-center transition-colors ${
              isCollapsed ? "w-full justify-center px-1 py-1 text-[10px]" : "px-3.5 py-1 text-xs"
            } ${
              pathname === "/privacy"
                ? "font-semibold text-sky-deep"
                : "text-slate hover:text-ink"
            }`}
          >
            {isCollapsed ? "Priv" : "Privacy Policy"}
          </Link>
        </div>
      </div>
    </aside>
  );
}
