"use client";

import { useEffect, useState, type RefObject } from "react";
import { motion, useScroll, useTransform, useReducedMotion } from "framer-motion";
import { BALLOON_FILL } from "@/lib/sky-theme";

const FALLBACK_START_VH = 62;
const END_TOP_VH = 50; // dead-center of the viewport at full arrival
const CLEARANCE_PX = 32; // gap kept above the hero text's actual top edge

// Positioning approach: `top` (animated, in vh) plus `left: 50%` with
// framer-motion's own `x`/`y` percentage transforms for centering — NOT
// a raw CSS `transform: translate(...)` string, which would conflict
// with framer's own transform composition for the `rotate` wobble below.
// `y: "-50%"` is what keeps the balloon's actual center on the `top`
// value regardless of its rendered height, which is what stops it from
// clipping off the top of the screen the way a `bottom`-anchored offset
// did before.
//
// The starting height isn't a guessed constant: on mount, this measures
// the hero heading's actual on-screen position (via `startAboveRef`,
// passed in from JourneyScene) and starts the balloon just above it,
// with a small pixel clearance. That's a more reliable fix for "start
// above the text" than a hardcoded vh number, since it adapts to
// whatever the text's real rendered height turns out to be.
export function Balloon({
  startAboveRef,
}: {
  startAboveRef?: RefObject<HTMLElement | null>;
}) {
  const { scrollYProgress } = useScroll();
  const prefersReducedMotion = useReducedMotion();
  const [startVh, setStartVh] = useState(FALLBACK_START_VH);

  useEffect(() => {
    function measure() {
      const el = startAboveRef?.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const clearanceVh = (CLEARANCE_PX / window.innerHeight) * 100;
      const vh = (rect.top / window.innerHeight) * 100 - clearanceVh;
      setStartVh(Math.min(92, Math.max(15, vh)));
    }
    // Defer past the initial paint so JourneyScene's own scroll-to-bottom
    // effect has already run by the time we measure.
    const id = requestAnimationFrame(() => requestAnimationFrame(measure));
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("resize", measure);
    };
  }, [startAboveRef]);

  const journeyProgress = useTransform(scrollYProgress, [0, 1], [1, 0]);
  const top = useTransform(
    journeyProgress,
    (p) => `${startVh + (END_TOP_VH - startVh) * p}vh`
  );
  const rotate = useTransform(journeyProgress, [0, 0.5, 1], [-3, 3, -2]);

  return (
    <motion.div
      className="pointer-events-none fixed z-20 w-36 md:w-52"
      style={{
        top: prefersReducedMotion ? `${startVh}vh` : top,
        left: "50%",
        x: "-50%",
        y: "-50%",
        rotate: prefersReducedMotion ? 0 : rotate,
      }}
      aria-hidden
    >
      <svg viewBox="0 0 160 220" className="w-full drop-shadow-lg">
        <path
          d="M80 6 C 30 6, 12 60, 20 100 C 26 128, 46 146, 62 152 L 60 176 L 100 176 L 98 152 C 114 146, 134 128, 140 100 C 148 60, 130 6, 80 6 Z"
          fill={BALLOON_FILL}
          stroke="#111114"
          strokeWidth="3"
        />
        <path d="M62 152 L 98 152" stroke="#111114" strokeWidth="3" />
        <path
          d="M80 6 C 68 40, 68 118, 80 152"
          stroke="#111114"
          strokeWidth="2"
          opacity="0.4"
          fill="none"
        />
        <line x1="66" y1="176" x2="50" y2="200" stroke="#111114" strokeWidth="3" />
        <line x1="94" y1="176" x2="110" y2="200" stroke="#111114" strokeWidth="3" />
        <rect x="50" y="198" width="60" height="20" rx="4" fill="#FFFFFF" stroke="#111114" strokeWidth="3" />
      </svg>
    </motion.div>
  );
}
