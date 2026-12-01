export default function DashboardLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Dashboard"
      className="space-y-6"
    >
      <span className="sr-only">Loading Job Postings and Match Scores…</span>

      {/* Top filter & search bar skeleton */}
      <div className="rounded-3xl border border-line bg-white/90 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="h-8 w-56 animate-pulse rounded-xl bg-sky-soft/70" />
          <div className="flex items-center gap-2">
            <div className="h-9 w-28 animate-pulse rounded-full bg-surface-raised" />
            <div className="h-9 w-28 animate-pulse rounded-full bg-sky-soft/80" />
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2.5">
          <div className="h-10 w-64 animate-pulse rounded-full bg-surface-raised" />
          <div className="h-10 w-40 animate-pulse rounded-full bg-surface-raised" />
          <div className="h-10 w-36 animate-pulse rounded-full bg-surface-raised" />
          <div className="h-10 w-32 animate-pulse rounded-full bg-surface-raised" />
        </div>
      </div>

      {/* Split feed + detail skeleton */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          {[0, 1, 2, 3].map((item) => (
            <div
              key={item}
              className="rounded-2xl border border-line bg-white p-5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 animate-pulse rounded-xl bg-sky-soft/70" />
                  <div className="space-y-2">
                    <div className="h-4 w-44 animate-pulse rounded-lg bg-ink/10" />
                    <div className="h-3 w-32 animate-pulse rounded-lg bg-surface-raised" />
                  </div>
                </div>
                <div className="h-10 w-10 animate-pulse rounded-full bg-sky-soft/70" />
              </div>
              <div className="mt-4 flex gap-2">
                <div className="h-6 w-20 animate-pulse rounded-full bg-surface-raised" />
                <div className="h-6 w-24 animate-pulse rounded-full bg-surface-raised" />
                <div className="h-6 w-16 animate-pulse rounded-full bg-surface-raised" />
              </div>
            </div>
          ))}
        </div>

        <div className="hidden rounded-3xl border border-line bg-white p-7 shadow-sm lg:col-span-7 lg:block">
          <div className="flex items-start justify-between gap-4 border-b border-line pb-5">
            <div className="space-y-2.5">
              <div className="h-6 w-72 animate-pulse rounded-xl bg-ink/10" />
              <div className="h-4 w-48 animate-pulse rounded-lg bg-surface-raised" />
              <div className="flex gap-2 pt-1">
                <div className="h-6 w-24 animate-pulse rounded-full bg-sky-soft/70" />
                <div className="h-6 w-28 animate-pulse rounded-full bg-surface-raised" />
              </div>
            </div>
            <div className="h-10 w-36 animate-pulse rounded-full bg-sky-soft/80" />
          </div>
          <div className="mt-6 space-y-3">
            <div className="h-4 w-full animate-pulse rounded-lg bg-surface-raised" />
            <div className="h-4 w-11/12 animate-pulse rounded-lg bg-surface-raised" />
            <div className="h-4 w-5/6 animate-pulse rounded-lg bg-surface-raised" />
            <div className="h-4 w-4/5 animate-pulse rounded-lg bg-surface-raised" />
            <div className="h-4 w-full animate-pulse rounded-lg bg-surface-raised" />
            <div className="h-4 w-3/4 animate-pulse rounded-lg bg-surface-raised" />
          </div>
        </div>
      </div>
    </div>
  );
}
