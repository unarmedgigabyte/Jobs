// A typographic stand-in for a company logo — no logo pipeline exists
// yet, and a generic building/briefcase icon would read as filler.
// Deterministic color per company (hashed from the name) so the same
// company always gets the same shade across a session, without
// needing an actual logo asset.
const SHADES = ["#1D5FA3", "#2E8FE0", "#5BA8EA", "#0F4A84"];

function shadeFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i);
    hash |= 0;
  }
  return SHADES[Math.abs(hash) % SHADES.length];
}

export function CompanyBadge({ company }: { company: string }) {
  const initials = company
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");

  return (
    <div
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display text-sm text-white"
      style={{ backgroundColor: shadeFor(company) }}
      aria-hidden
    >
      {initials || "?"}
    </div>
  );
}
