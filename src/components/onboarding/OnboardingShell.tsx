"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";

export const ONBOARDING_STEPS = [
  { number: 1, label: "Resume", href: "/onboarding/resume" },
  { number: 2, label: "Contact & Location", href: "/onboarding/name" },
  { number: 3, label: "Career & Preferences", href: "/onboarding/career" },
  { number: 4, label: "Voluntary EEO", href: "/onboarding/eeo" },
] as const;

export function OnboardingShell({
  step,
  title,
  description,
  wide = false,
  children,
}: {
  step: 1 | 2 | 3 | 4;
  title: string;
  description?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  const currentMeta = ONBOARDING_STEPS[step - 1];
  const cardRef = useRef<HTMLDivElement>(null);
  const [navigatingTo, setNavigatingTo] = useState<number | null>(null);

  function handleStepClick(targetStep: number, targetHref: string) {
    const form = cardRef.current?.querySelector("form");
    if (!form) {
      window.location.assign(targetHref);
      return;
    }

    setNavigatingTo(targetStep);
    let redirectInput = form.querySelector<HTMLInputElement>('input[name="redirectTo"]');
    if (!redirectInput) {
      redirectInput = document.createElement("input");
      redirectInput.type = "hidden";
      redirectInput.name = "redirectTo";
      form.appendChild(redirectInput);
    }
    redirectInput.value = targetHref;

    const prevNoValidate = form.noValidate;
    form.noValidate = true;
    try {
      if (typeof form.requestSubmit === "function") {
        form.requestSubmit();
      } else {
        form.submit();
      }
    } finally {
      form.noValidate = prevNoValidate;
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#EDF6FF] via-[#F7FBFF] to-white px-4 py-8 sm:px-6 sm:py-12">
      <div className={`mx-auto ${wide ? "max-w-3xl" : "max-w-2xl"}`}>
        {/* Top Brand + Step Progress Header */}
        <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 self-start text-lg font-extrabold tracking-tight text-ink transition-opacity hover:opacity-80"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky text-white shadow-sm shadow-sky/30">
              <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4" aria-hidden="true">
                <path
                  d="M4 13.5 9.5 4l3 5.5 3.5-2-5.5 8.5-3-5-3.5 2.5Z"
                  fill="currentColor"
                />
              </svg>
            </span>
            <span className="font-display text-xl tracking-tight text-ink">FlowFRU</span>
          </Link>

          <nav aria-label="Onboarding progress" className="w-full sm:w-auto">
            <ol className="flex items-center gap-1.5 sm:gap-2">
              {ONBOARDING_STEPS.map((item, idx) => {
                const isCompleted = item.number < step;
                const isCurrent = item.number === step;

                const pillContent = (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                      isCurrent
                        ? "border-sky-deep/30 bg-sky-soft/90 text-sky-deep shadow-2xs"
                        : isCompleted
                          ? "border-emerald-200 bg-emerald-50/80 text-emerald-700 hover:bg-emerald-100/70"
                          : "border-line bg-white/80 text-slate/80 hover:border-sky-deep/35 hover:bg-sky-soft/50 hover:text-sky-deep"
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold ${
                        isCurrent
                          ? "bg-sky text-white"
                          : isCompleted
                            ? "bg-emerald-500 text-white"
                            : "bg-line/80 text-slate"
                      }`}
                    >
                      {isCompleted ? (
                        <svg
                          viewBox="0 0 12 12"
                          fill="none"
                          className="h-2.5 w-2.5"
                          aria-hidden="true"
                        >
                          <path
                            d="m2.5 6.2 2.2 2.2 4.8-4.8"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : (
                        item.number
                      )}
                    </span>
                    <span className="hidden md:inline">{item.label}</span>
                  </span>
                );

                return (
                  <li key={item.number} className="flex items-center gap-1.5 sm:gap-2">
                    {isCurrent ? (
                      <span aria-current="step">{pillContent}</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStepClick(item.number, item.href)}
                        disabled={navigatingTo !== null}
                        data-step-nav={item.number}
                        title={
                          isCompleted
                            ? `Save & go back to ${item.label}`
                            : `Save & continue to ${item.label}`
                        }
                        aria-label={
                          isCompleted
                            ? `Go back to step ${item.number}: ${item.label}`
                            : `Go to step ${item.number}: ${item.label}`
                        }
                        className="cursor-pointer disabled:cursor-wait disabled:opacity-70"
                      >
                        {pillContent}
                      </button>
                    )}
                    {idx < ONBOARDING_STEPS.length - 1 && (
                      <span
                        aria-hidden="true"
                        className={`h-0.5 w-3 rounded-full sm:w-4 ${
                          item.number < step ? "bg-emerald-400" : "bg-line"
                        }`}
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        </div>

        {/* Step Heading */}
        <div className="mb-6 text-center">
          <p className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/15 bg-white/90 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-sky-deep shadow-2xs">
            <span>
              Step {step} of {ONBOARDING_STEPS.length}
            </span>
            <span aria-hidden="true">·</span>
            <span>{currentMeta.label}</span>
          </p>
          <h1 className="mt-3 font-display text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {title}
          </h1>
          {description && (
            <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-slate">
              {description}
            </p>
          )}
        </div>

        {/* Main Jobright-styled Card */}
        <div
          ref={cardRef}
          className="rounded-3xl border border-line/90 bg-white p-6 shadow-[0_20px_50px_-24px_rgba(16,24,38,0.14)] sm:p-9"
        >
          {children}
        </div>
      </div>
    </div>
  );
}
