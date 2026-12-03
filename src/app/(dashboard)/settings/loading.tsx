export default function SettingsLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Settings"
      className="mx-auto max-w-4xl animate-pulse space-y-6 pb-16"
    >
      <div className="space-y-2">
        <div className="h-8 w-36 rounded-xl bg-ink/10" />
        <div className="h-4 w-80 max-w-full rounded-lg bg-ink/10" />
      </div>

      {Array.from({ length: 4 }).map((_, idx) => (
        <div
          key={idx}
          className="space-y-4 rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-7"
        >
          <div className="h-5 w-44 rounded-lg bg-ink/10" />
          <div className="h-24 rounded-2xl bg-ink/5" />
        </div>
      ))}
    </div>
  );
}
