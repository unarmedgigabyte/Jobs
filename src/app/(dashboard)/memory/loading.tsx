export default function MemoryLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Career Memory"
      className="mx-auto w-full max-w-5xl space-y-6"
    >
      <span className="sr-only">Loading Career Memory…</span>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <div className="h-9 w-56 animate-pulse rounded-xl bg-ink/10" />
          <div className="h-4 w-full max-w-lg animate-pulse rounded-lg bg-surface-raised" />
        </div>
        <div className="flex gap-2">
          <div className="h-10 w-36 animate-pulse rounded-full bg-sky-soft/70" />
          <div className="h-10 w-32 animate-pulse rounded-full bg-ink/10" />
        </div>
      </div>

      <div className="rounded-3xl border border-line bg-white p-5 shadow-sm">
        <div className="flex flex-wrap gap-3">
          <div className="h-9 w-64 animate-pulse rounded-full bg-surface-raised" />
          <div className="h-9 w-52 animate-pulse rounded-full bg-surface-raised" />
          <div className="h-9 flex-1 min-w-[200px] animate-pulse rounded-xl bg-surface-raised" />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="rounded-3xl border border-line bg-white p-6 shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="h-5 w-28 animate-pulse rounded-full bg-sky-soft/70" />
              <div className="h-5 w-20 animate-pulse rounded-full bg-surface-raised" />
            </div>
            <div className="h-6 w-3/4 animate-pulse rounded-lg bg-ink/10" />
            <div className="space-y-2">
              <div className="h-4 w-full animate-pulse rounded-lg bg-surface-raised" />
              <div className="h-4 w-5/6 animate-pulse rounded-lg bg-surface-raised" />
            </div>
            <div className="flex gap-2 pt-2">
              <div className="h-6 w-16 animate-pulse rounded-full bg-surface-raised" />
              <div className="h-6 w-20 animate-pulse rounded-full bg-surface-raised" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
