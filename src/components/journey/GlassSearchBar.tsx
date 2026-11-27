"use client";

import { useState, useRef, useEffect, useId, useCallback } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { LocationSearchInput } from "@/components/geo";
import type { LocationOption } from "@/lib/location-types";
import {
  EXPERIENCE_TIERS,
  buildLandingDashboardUrl,
  getExperienceTierOption,
  suggestRoles,
  type ExperienceTierId,
} from "@/lib/landing-search";

interface ExpansionState {
  targetUrl: string;
  label: string;
  surface: "dashboard" | "auth";
  rect: {
    top: number;
    left: number;
    width: number;
    height: number;
  };
}

export function GlassSearchBar() {
  const router = useRouter();
  const dockRef = useRef<HTMLDivElement>(null);
  const roleContainerRef = useRef<HTMLDivElement>(null);
  const expContainerRef = useRef<HTMLDivElement>(null);
  const hasNavigatedRef = useRef(false);

  const roleInputId = useId();
  const roleListboxId = `${roleInputId}-listbox`;
  const expListboxId = useId();

  const [role, setRole] = useState("");
  const [roleOpen, setRoleOpen] = useState(false);
  const [roleHighlight, setRoleHighlight] = useState(0);

  const [location, setLocation] = useState("");
  const [selectedLocation, setSelectedLocation] =
    useState<LocationOption | null>(null);

  const [experience, setExperience] = useState<ExperienceTierId | "">("");
  const [expOpen, setExpOpen] = useState(false);
  const [expHighlight, setExpHighlight] = useState(0);

  const [expansion, setExpansion] = useState<ExpansionState | null>(null);

  const roleSuggestions = suggestRoles(role, 7);
  const activeExpOption = getExperienceTierOption(experience);

  // Prefetch primary landing destinations so upward expansion lands instantaneously
  useEffect(() => {
    router.prefetch("/dashboard");
    router.prefetch("/login");
    router.prefetch("/signup");
  }, [router]);

  // Dismiss Role & Experience dropdowns on outside click
  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (
        roleContainerRef.current &&
        !roleContainerRef.current.contains(target)
      ) {
        setRoleOpen(false);
      }
      if (
        expContainerRef.current &&
        !expContainerRef.current.contains(target)
      ) {
        setExpOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const triggerUpwardNavigation = useCallback(
    (targetUrl: string, label: string, surface: "dashboard" | "auth") => {
      if (expansion) return;
      setRoleOpen(false);
      setExpOpen(false);

      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (prefersReducedMotion || typeof window === "undefined") {
        router.push(targetUrl);
        return;
      }

      const rawRect = dockRef.current?.getBoundingClientRect();
      const rect = rawRect
        ? {
            top: rawRect.top,
            left: rawRect.left,
            width: rawRect.width,
            height: rawRect.height,
          }
        : {
            top: Math.max(0, window.innerHeight - 96),
            left: 16,
            width: Math.max(320, window.innerWidth - 32),
            height: 80,
          };

      hasNavigatedRef.current = false;
      setExpansion({ targetUrl, label, surface, rect });

      // Safety fallback in case Framer Motion's completion callback is skipped
      window.setTimeout(() => {
        if (!hasNavigatedRef.current) {
          hasNavigatedRef.current = true;
          router.push(targetUrl);
        }
      }, 520);
    },
    [expansion, router]
  );

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const targetUrl = buildLandingDashboardUrl({
      role,
      location,
      experience,
    });
    triggerUpwardNavigation(targetUrl, "Opening Job Feed...", "dashboard");
  };

  const handleRoleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!roleOpen && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      setRoleOpen(true);
      return;
    }
    if (!roleOpen) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setRoleHighlight((i) =>
        roleSuggestions.length > 0 ? (i + 1) % roleSuggestions.length : 0
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setRoleHighlight((i) =>
        roleSuggestions.length > 0
          ? (i - 1 + roleSuggestions.length) % roleSuggestions.length
          : 0
      );
    } else if (event.key === "Enter" && roleSuggestions[roleHighlight]) {
      event.preventDefault();
      setRole(roleSuggestions[roleHighlight]);
      setRoleOpen(false);
    } else if (event.key === "Escape") {
      setRoleOpen(false);
    }
  };

  const handleExpKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!expOpen) {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Enter" ||
        event.key === " "
      ) {
        event.preventDefault();
        const currentIdx = Math.max(
          0,
          EXPERIENCE_TIERS.findIndex((t) => t.id === experience)
        );
        setExpHighlight(currentIdx);
        setExpOpen(true);
      }
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setExpHighlight((i) => (i + 1) % EXPERIENCE_TIERS.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setExpHighlight(
        (i) => (i - 1 + EXPERIENCE_TIERS.length) % EXPERIENCE_TIERS.length
      );
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const chosen = EXPERIENCE_TIERS[expHighlight];
      if (chosen) {
        setExperience(chosen.id);
      }
      setExpOpen(false);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setExpOpen(false);
    }
  };

  return (
    <>
      <div className="fixed inset-x-3 bottom-3 z-30 md:inset-x-6 md:bottom-5">
        <div
          ref={dockRef}
          className={`mx-auto max-w-6xl rounded-3xl border border-white/75 bg-white/85 px-4 py-3 shadow-[0_18px_50px_rgba(11,17,48,0.22)] ring-1 ring-sky-deep/10 backdrop-blur-2xl transition-opacity duration-150 md:px-5 md:py-3.5 ${
            expansion ? "pointer-events-none opacity-0" : "opacity-100"
          }`}
        >
          <form
            action="/dashboard"
            method="GET"
            onSubmit={handleSubmit}
            className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-4"
          >
            {/* 1. Role autosuggest */}
            <div ref={roleContainerRef} className="relative min-w-0 flex-[1.15]">
              <label
                htmlFor={roleInputId}
                className="block text-[10px] font-semibold uppercase tracking-wider text-ink/55"
              >
                Role
              </label>
              <div className="mt-0.5 flex items-center gap-2">
                <svg
                  viewBox="0 0 20 20"
                  fill="none"
                  className="h-4 w-4 shrink-0 text-slate/70"
                  aria-hidden="true"
                >
                  <circle
                    cx="9"
                    cy="9"
                    r="5.5"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                  <path
                    d="m13.2 13.2 3.3 3.3"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
                <input
                  id={roleInputId}
                  type="text"
                  name="role"
                  role="combobox"
                  aria-expanded={roleOpen}
                  aria-controls={roleListboxId}
                  aria-autocomplete="list"
                  autoComplete="off"
                  value={role}
                  onChange={(e) => {
                    setRole(e.target.value);
                    setRoleHighlight(0);
                    setRoleOpen(true);
                  }}
                  onFocus={() => setRoleOpen(true)}
                  onKeyDown={handleRoleKeyDown}
                  placeholder="Data Analyst, Software Engineer..."
                  className="w-full bg-transparent text-sm font-medium text-ink placeholder:font-normal placeholder:text-slate/70 focus:outline-none"
                />
                {role && (
                  <button
                    type="button"
                    onClick={() => setRole("")}
                    aria-label="Clear role"
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-slate/70 transition-colors hover:bg-ink/5 hover:text-ink"
                  >
                    <svg
                      viewBox="0 0 16 16"
                      fill="none"
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    >
                      <path
                        d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                )}
              </div>

              <AnimatePresence>
                {roleOpen && roleSuggestions.length > 0 && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute bottom-full left-0 right-0 z-50 mb-3 overflow-hidden rounded-2xl border border-line bg-white shadow-2xl shadow-ink/15"
                  >
                    <div className="border-b border-line/70 px-3.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-slate">
                      Suggested Roles
                    </div>
                    <ul
                      id={roleListboxId}
                      role="listbox"
                      className="max-h-60 overflow-y-auto py-1"
                    >
                      {roleSuggestions.map((suggestion, idx) => {
                        const isHighlighted = idx === roleHighlight;
                        return (
                          <li
                            key={suggestion}
                            role="option"
                            aria-selected={isHighlighted}
                            onMouseEnter={() => setRoleHighlight(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setRole(suggestion);
                              setRoleOpen(false);
                            }}
                            className={`flex cursor-pointer items-center justify-between px-3.5 py-2 text-sm transition-colors ${
                              isHighlighted
                                ? "bg-sky-soft/80 font-semibold text-sky-deep"
                                : "text-ink hover:bg-surface-raised"
                            }`}
                          >
                            <span className="truncate">{suggestion}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="hidden h-9 w-px shrink-0 bg-ink/10 lg:block" />

            {/* 2. Flagged worldwide Where to autocomplete */}
            <div className="min-w-0 flex-[1.2]">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink/55">
                Where to
              </span>
              <LocationSearchInput
                name="location"
                variant="glass"
                dropdownDirection="up"
                includeWorldwide
                includeRemote
                value={location}
                selectedOption={selectedLocation}
                onChange={(val) => {
                  setLocation(val);
                  if (!val) setSelectedLocation(null);
                }}
                onSelect={(opt) => {
                  setLocation(opt.label);
                  setSelectedLocation(opt);
                }}
                onClear={() => {
                  setLocation("");
                  setSelectedLocation(null);
                }}
                placeholder="Mexico City, Remote, Worldwide..."
                className="mt-0.5"
              />
            </div>

            <div className="hidden h-9 w-px shrink-0 bg-ink/10 lg:block" />

            {/* 3. Smooth animated Experience dropdown */}
            <div ref={expContainerRef} className="relative min-w-0 flex-[0.95]">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink/55">
                Experience
              </span>
              <input type="hidden" name="experience" value={experience} />
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={expOpen}
                aria-controls={expListboxId}
                onClick={() => {
                  const currentIdx = Math.max(
                    0,
                    EXPERIENCE_TIERS.findIndex((t) => t.id === experience)
                  );
                  setExpHighlight(currentIdx);
                  setExpOpen((open) => !open);
                }}
                onKeyDown={handleExpKeyDown}
                className="mt-0.5 flex w-full items-center justify-between gap-2 text-left text-sm font-medium text-ink focus:outline-none"
              >
                <span className="truncate">
                  {activeExpOption.id ? (
                    <>
                      <span>{activeExpOption.shortLabel}</span>
                      <span className="ml-1.5 text-xs font-normal text-slate">
                        ({activeExpOption.yearsRange})
                      </span>
                    </>
                  ) : (
                    <span className="font-normal text-slate/85">
                      {activeExpOption.label}
                    </span>
                  )}
                </span>
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  className={`h-4 w-4 shrink-0 text-slate transition-transform duration-200 ${
                    expOpen ? "rotate-180 text-sky-deep" : ""
                  }`}
                  aria-hidden="true"
                >
                  <path
                    d="m4 6 4 4 4-4"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>

              <AnimatePresence>
                {expOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 10, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute bottom-full left-0 z-50 mb-3 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-line bg-white shadow-2xl shadow-ink/15 lg:right-0 lg:left-auto"
                  >
                    <div className="border-b border-line/70 px-3.5 py-2 text-[10px] font-semibold uppercase tracking-wider text-slate">
                      Experience Level
                    </div>
                    <ul
                      id={expListboxId}
                      role="listbox"
                      className="py-1.5"
                    >
                      {EXPERIENCE_TIERS.map((tier, idx) => {
                        const isSelected = tier.id === experience;
                        const isHighlighted = idx === expHighlight;
                        return (
                          <li
                            key={tier.id || "any"}
                            role="option"
                            aria-selected={isSelected}
                            onMouseEnter={() => setExpHighlight(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setExperience(tier.id);
                              setExpOpen(false);
                            }}
                            className={`flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-sm transition-colors ${
                              isHighlighted
                                ? "bg-sky-soft/80 text-ink"
                                : "text-ink hover:bg-surface-raised"
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={
                                  isSelected
                                    ? "font-semibold text-sky-deep"
                                    : "font-medium text-ink"
                                }
                              >
                                {tier.shortLabel}
                              </span>
                              {tier.yearsRange && (
                                <span className="rounded-md bg-surface-raised px-1.5 py-0.5 text-[11px] font-medium text-slate">
                                  {tier.yearsRange}
                                </span>
                              )}
                            </div>
                            {isSelected && (
                              <svg
                                viewBox="0 0 16 16"
                                fill="none"
                                className="h-4 w-4 shrink-0 text-sky-deep"
                                aria-hidden="true"
                              >
                                <path
                                  d="m3.5 8.5 3 3 6-7"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* 4. Actions: Find & Apply + Sign in + Sign up */}
            <div className="flex flex-wrap items-center gap-2 pt-1 lg:flex-nowrap lg:pt-0">
              <button
                type="submit"
                className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-sky-deep px-5 py-2.5 font-display text-sm font-semibold tracking-tight text-white shadow-[0_8px_22px_rgba(29,95,163,0.34)] transition-all hover:-translate-y-0.5 hover:bg-sky hover:shadow-[0_12px_26px_rgba(29,95,163,0.42)] active:translate-y-0 lg:flex-none"
              >
                <span>Find &amp; Apply</span>
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  className="h-3.5 w-3.5"
                  aria-hidden="true"
                >
                  <path
                    d="M3.5 8h9m0 0-3.5-3.5M12.5 8 9 11.5"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>

              <div className="hidden h-7 w-px shrink-0 bg-ink/10 lg:block" />

              <button
                type="button"
                onClick={() =>
                  triggerUpwardNavigation("/login", "Opening Sign in...", "auth")
                }
                className="whitespace-nowrap rounded-full border border-ink/15 bg-white/80 px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:border-sky-deep/35 hover:bg-white"
              >
                Sign in
              </button>

              <button
                type="button"
                onClick={() =>
                  triggerUpwardNavigation(
                    "/signup",
                    "Opening Sign up...",
                    "auth"
                  )
                }
                className="whitespace-nowrap rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-ink/90"
              >
                Sign up
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Shared upward bar-to-fullscreen expansion overlay */}
      <AnimatePresence>
        {expansion && (
          <motion.div
            key="dock-upward-expansion"
            aria-hidden="true"
            initial={{
              top: expansion.rect.top,
              left: expansion.rect.left,
              width: expansion.rect.width,
              height: expansion.rect.height,
              borderRadius: 24,
              opacity: 0.96,
            }}
            animate={{
              top: 0,
              left: 0,
              width: "100vw",
              height: "100vh",
              borderRadius: 0,
              opacity: 1,
            }}
            transition={{
              duration: 0.38,
              ease: [0.22, 1, 0.36, 1],
            }}
            onAnimationComplete={() => {
              if (!hasNavigatedRef.current) {
                hasNavigatedRef.current = true;
                router.push(expansion.targetUrl);
              }
            }}
            className={`fixed z-50 flex flex-col items-center justify-center overflow-hidden shadow-2xl ${
              expansion.surface === "dashboard"
                ? "bg-gradient-to-b from-[#EAF6FF] to-white"
                : "bg-gradient-to-b from-[#8FD0FF] to-[#EAF6FF]"
            }`}
          >
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1, duration: 0.22 }}
              className="flex flex-col items-center gap-2 text-center"
            >
              <span className="font-display text-3xl font-bold tracking-tight text-ink">
                FlowFRU
              </span>
              <span className="text-sm font-medium text-slate">
                {expansion.label}
              </span>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
