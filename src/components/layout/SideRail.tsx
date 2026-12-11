"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { getGuestGatedHref } from "@/lib/redirect-next";

export const NAV_ITEMS = [
  { href: "/dashboard", label: "Job feed", requiresAuth: false },
  { href: "/cv-customizer", label: "CV", requiresAuth: true },
  { href: "/memory", label: "Career Memory", requiresAuth: true },
  { href: "/profile", label: "Profile", requiresAuth: true },
  { href: "/settings", label: "Settings", requiresAuth: true },
] as const;

export interface SideRailProps {
  isGuest?: boolean;
}

export function SideRail({ isGuest = false }: SideRailProps) {
  const pathname = usePathname();

  return (
    <aside className="sticky top-0 hidden h-screen w-56 shrink-0 self-start flex-col justify-between overflow-y-auto border-r border-ink/10 bg-white/60 px-6 py-8 backdrop-blur-sm md:flex">
      <div>
        <Link
          href={isGuest ? "/" : "/dashboard"}
          className="mb-10 inline-block font-display text-2xl font-bold tracking-tight text-ink"
        >
          FlowFRU
        </Link>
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
                    : undefined
                }
                className={`flex items-center justify-between rounded-full px-3.5 py-2 text-sm transition-colors ${
                  isActive
                    ? "bg-sky-soft/90 font-semibold text-sky-deep shadow-2xs"
                    : "font-medium text-slate hover:bg-white hover:text-ink"
                }`}
              >
                <span>{item.label}</span>
                {isGated && (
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
        {isGuest && (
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
            aria-current={pathname === "/privacy" ? "page" : undefined}
            className={`inline-flex items-center px-3.5 py-1 text-xs transition-colors ${
              pathname === "/privacy"
                ? "font-semibold text-sky-deep"
                : "text-slate hover:text-ink"
            }`}
          >
            Privacy Policy
          </Link>
        </div>
      </div>
    </aside>
  );
}
