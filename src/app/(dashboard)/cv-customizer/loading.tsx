export default function CvCustomizerLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Resume Profiles"
      className="space-y-6"
    >
      <span className="sr-only">Loading Resume Profiles…</span>

      {/* PageHeader skeleton */}
      <div className="space-y-2.5">
        <div className="h-9 w-36 animate-pulse rounded-xl bg-ink/10" />
        <div className="h-4 w-full max-w-xl animate-pulse rounded-lg bg-surface-raised" />
      </div>

      {/* Resume Profiles toolbar + table skeleton */}
      <div className="rounded-3xl border border-line bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
          <div className="h-6 w-48 animate-pulse rounded-lg bg-ink/10" />
          <div className="flex gap-2">
            <div className="h-9 w-32 animate-pulse rounded-full bg-surface-raised" />
            <div className="h-9 w-36 animate-pulse rounded-full bg-sky-soft/80" />
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {[0, 1, 2].map((row) => (
            <div
              key={row}
              className="flex items-center justify-between gap-4 rounded-2xl border border-line/70 p-4"
            >
              <div className="space-y-2">
                <div className="h-4 w-52 animate-pulse rounded-lg bg-ink/10" />
                <div className="h-3 w-36 animate-pulse rounded-lg bg-surface-raised" />
              </div>
              <div className="flex items-center gap-2">
                <div className="h-7 w-24 animate-pulse rounded-full bg-sky-soft/70" />
                <div className="h-8 w-8 animate-pulse rounded-lg bg-surface-raised" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Split editor + PDF preview skeleton */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-3xl border border-line bg-white p-6 shadow-sm">
          <div className="h-5 w-40 animate-pulse rounded-lg bg-ink/10" />
          <div className="h-24 w-full animate-pulse rounded-2xl bg-surface-raised" />
          <div className="h-32 w-full animate-pulse rounded-2xl bg-surface-raised" />
        </div>
        <div className="rounded-3xl border border-line bg-white p-6 shadow-sm">
          <div className="h-5 w-44 animate-pulse rounded-lg bg-ink/10" />
          <div className="mt-4 h-72 w-full animate-pulse rounded-2xl bg-surface-raised" />
        </div>
      </div>
    </div>
  );
}
