import { CTA_COMPACT } from "@/lib/cta-styles";

// Fixed to the bottom of the viewport for the entire journey. A real GET
// form to /jobs — no client JS needed, and it's bookmarkable/shareable
// as a plain URL. Stronger blur and higher white opacity than a typical
// "frosted" pattern, plus an upward-cast shadow using the sky's own dark
// tone rather than a generic grey, so it reads as an elevated glass
// panel rather than a flat bar.
export function GlassSearchBar() {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/50 bg-white/80 px-4 py-4 shadow-[0_-12px_32px_rgba(11,17,48,0.18)] backdrop-blur-xl md:px-8">
      <form
        action="/jobs"
        method="GET"
        className="mx-auto flex max-w-5xl flex-col gap-4 md:flex-row md:items-center md:gap-6"
      >
        <div className="flex-1">
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-ink/50">
            Role
          </label>
          <input
            type="text"
            name="role"
            placeholder="Product Designer"
            className="w-full bg-transparent text-sm font-medium text-ink placeholder:font-normal placeholder:text-slate/70 focus:outline-none"
          />
        </div>
        <div className="hidden h-9 w-px bg-ink/10 md:block" />
        <div className="flex-1">
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-ink/50">
            Where to
          </label>
          <input
            type="text"
            name="location"
            placeholder="Remote / Amsterdam"
            className="w-full bg-transparent text-sm font-medium text-ink placeholder:font-normal placeholder:text-slate/70 focus:outline-none"
          />
        </div>
        <div className="hidden h-9 w-px bg-ink/10 md:block" />
        <div className="flex-1">
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-ink/50">
            Level
          </label>
          <select
            name="level"
            defaultValue=""
            className="w-full appearance-none bg-transparent text-sm font-medium text-ink focus:outline-none"
          >
            <option value="">Any level</option>
            <option value="senior">Senior (5+ yrs)</option>
            <option value="mid">Mid-level</option>
            <option value="entry">Entry-level</option>
          </select>
        </div>
        <button type="submit" className={CTA_COMPACT}>
          Find &amp; apply
        </button>
      </form>
    </div>
  );
}
