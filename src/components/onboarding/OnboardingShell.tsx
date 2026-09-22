import type { ReactNode } from "react";

const STEPS = ["Resume", "About you", "Basics", "Preferences", "A few last questions"];

export function OnboardingShell({
  step,
  title,
  description,
  children,
}: {
  step: number; // 1-indexed
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-gradient-to-b from-[#EAF6FF] to-white px-6 py-16">
      <div className="mx-auto max-w-xl">
        <div className="mb-8 flex items-center justify-center gap-2">
          {STEPS.map((label, i) => (
            <span
              key={label}
              className={`h-1.5 w-8 rounded-full ${i < step ? "bg-sky" : "bg-ink/10"}`}
              title={label}
            />
          ))}
        </div>
        <p className="text-center text-xs font-medium uppercase tracking-wide text-slate">
          Step {step} of {STEPS.length} · {STEPS[step - 1]}
        </p>
        <h1 className="mt-2 text-center font-display text-3xl text-ink">{title}</h1>
        {description && <p className="mt-2 text-center text-sm text-slate">{description}</p>}
        <div className="mt-8 rounded-3xl bg-white p-8 shadow-2xl shadow-ink/10 md:p-10">
          {children}
        </div>
      </div>
    </div>
  );
}
