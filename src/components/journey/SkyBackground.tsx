import { SKY_LIGHT, SKY_MID, SKY_DARK } from "@/lib/sky-theme";

// One continuous CSS gradient spanning the full scroll height of the
// journey — as the visitor scrolls up through the page, the viewport
// naturally reveals a darker slice of the same gradient. No scroll-linked
// color math needed for this part; the height of the page does the work.
export function SkyBackground() {
  return (
    <div
      className="absolute inset-0 -z-10"
      style={{
        background: `linear-gradient(to top, ${SKY_LIGHT} 0%, ${SKY_MID} 55%, ${SKY_DARK} 100%)`,
      }}
      aria-hidden
    />
  );
}
