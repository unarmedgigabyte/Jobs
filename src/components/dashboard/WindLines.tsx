// A restrained "wind" accent — a few flowing curved lines, not a busy
// texture. Used sparingly (empty states, panel headers), never as a
// full background, so it reads as a design detail rather than filler.
export function WindLines({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 200 60"
      className={className}
      fill="none"
      aria-hidden
    >
      <path
        d="M4 20 C 50 4, 90 34, 140 18 S 190 8, 196 20"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.5"
      />
      <path
        d="M4 40 C 60 28, 100 52, 150 36 S 188 30, 196 40"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.3"
      />
    </svg>
  );
}
