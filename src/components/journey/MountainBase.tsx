import { MOUNTAIN_LIGHT, MOUNTAIN_DARK } from "@/lib/sky-theme";

// Grounds the very bottom of the page — the visitor's starting point —
// before the journey up through the sky begins.
export function MountainBase() {
  return (
    <svg
      viewBox="0 0 1440 220"
      className="absolute bottom-0 left-0 -z-10 w-full"
      preserveAspectRatio="none"
      aria-hidden
    >
      <path
        d="M0 220 L0 120 L220 40 L420 130 L620 20 L860 140 L1080 60 L1260 150 L1440 90 L1440 220 Z"
        fill={MOUNTAIN_LIGHT}
      />
      <path
        d="M0 220 L0 170 L260 110 L520 180 L780 90 L1040 190 L1260 120 L1440 170 L1440 220 Z"
        fill={MOUNTAIN_DARK}
        opacity="0.85"
      />
    </svg>
  );
}
