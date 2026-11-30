export default function OnboardingLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Onboarding"
      className="min-h-screen bg-gradient-to-b from-[#EDF6FF] via-[#F7FBFF] to-white px-4 py-8 sm:px-6 sm:py-12"
    >
      <span className="sr-only">Loading Onboarding step…</span>

      <div className="mx-auto max-w-2xl">
        {/* Brand + step progress header skeleton */}
        <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="h-8 w-32 animate-pulse rounded-xl bg-sky-soft/80" />
          <div className="flex items-center gap-2">
            {[0, 1, 2, 3].map((step) => (
              <div
                key={step}
                className="h-7 w-16 animate-pulse rounded-full bg-white/90 ring-1 ring-line"
              />
            ))}
          </div>
        </div>

        {/* Step heading skeleton */}
        <div className="mb-6 flex flex-col items-center space-y-3">
          <div className="h-6 w-40 animate-pulse rounded-full bg-sky-soft/80" />
          <div className="h-8 w-72 animate-pulse rounded-xl bg-ink/10" />
          <div className="h-4 w-96 max-w-full animate-pulse rounded-lg bg-surface-raised" />
        </div>

        {/* Main form card skeleton */}
        <div className="space-y-5 rounded-3xl border border-line/90 bg-white p-6 shadow-sm sm:p-9">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="h-12 animate-pulse rounded-xl bg-surface-raised" />
            <div className="h-12 animate-pulse rounded-xl bg-surface-raised" />
          </div>
          <div className="h-28 animate-pulse rounded-2xl bg-surface-raised" />
          <div className="h-20 animate-pulse rounded-2xl bg-surface-raised" />
          <div className="h-12 w-full animate-pulse rounded-full bg-sky-soft/80" />
        </div>
      </div>
    </div>
  );
}
