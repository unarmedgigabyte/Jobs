export default function ProfileLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Candidate Profile"
      className="mx-auto w-full max-w-3xl space-y-6"
    >
      <span className="sr-only">Loading Candidate Profile…</span>

      {/* Header skeleton */}
      <div className="space-y-2">
        <div className="h-9 w-56 animate-pulse rounded-xl bg-ink/10" />
        <div className="h-4 w-full max-w-lg animate-pulse rounded-lg bg-surface-raised" />
      </div>

      {/* Card 1: Personal & Contact */}
      <div className="rounded-3xl border border-line bg-white p-6 shadow-sm sm:p-7">
        <div className="mb-5 flex items-center justify-between border-b border-line pb-4">
          <div className="space-y-1.5">
            <div className="h-5 w-48 animate-pulse rounded-lg bg-ink/10" />
            <div className="h-3 w-64 animate-pulse rounded-lg bg-surface-raised" />
          </div>
          <div className="h-6 w-24 animate-pulse rounded-full bg-sky-soft/70" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="h-11 animate-pulse rounded-xl bg-surface-raised" />
          <div className="h-11 animate-pulse rounded-xl bg-surface-raised" />
          <div className="h-11 animate-pulse rounded-xl bg-surface-raised sm:col-span-2" />
          <div className="h-11 animate-pulse rounded-xl bg-surface-raised sm:col-span-2" />
        </div>
      </div>

      {/* Card 2: Career & Work Preferences */}
      <div className="rounded-3xl border border-line bg-white p-6 shadow-sm sm:p-7">
        <div className="mb-5 space-y-1.5 border-b border-line pb-4">
          <div className="h-5 w-52 animate-pulse rounded-lg bg-ink/10" />
          <div className="h-3 w-72 animate-pulse rounded-lg bg-surface-raised" />
        </div>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="h-11 animate-pulse rounded-xl bg-surface-raised" />
            <div className="h-11 animate-pulse rounded-xl bg-surface-raised" />
          </div>
          <div className="h-16 animate-pulse rounded-2xl bg-surface-raised" />
          <div className="h-16 animate-pulse rounded-2xl bg-surface-raised" />
        </div>
      </div>

      {/* Card 3: EEO Responses */}
      <div className="rounded-3xl border border-line bg-white p-6 shadow-sm sm:p-7">
        <div className="mb-5 space-y-1.5 border-b border-line pb-4">
          <div className="h-5 w-44 animate-pulse rounded-lg bg-ink/10" />
          <div className="h-3 w-80 animate-pulse rounded-lg bg-surface-raised" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="h-11 animate-pulse rounded-xl bg-surface-raised" />
          <div className="h-11 animate-pulse rounded-xl bg-surface-raised" />
          <div className="h-11 animate-pulse rounded-xl bg-surface-raised" />
          <div className="h-11 animate-pulse rounded-xl bg-surface-raised" />
        </div>
      </div>
    </div>
  );
}
