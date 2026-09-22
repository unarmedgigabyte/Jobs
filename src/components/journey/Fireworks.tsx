"use client";

import { motion } from "framer-motion";

const BURSTS = [
  { x: "16%", y: "18%", delay: 0, size: 64, color: "#FFFFFF" },
  { x: "74%", y: "12%", delay: 0.35, size: 52, color: "#8FD0FF" },
  { x: "46%", y: "30%", delay: 0.7, size: 72, color: "#FFFFFF" },
  { x: "86%", y: "38%", delay: 0.15, size: 48, color: "#8FD0FF" },
  { x: "8%", y: "42%", delay: 0.5, size: 56, color: "#FFFFFF" },
  { x: "58%", y: "10%", delay: 0.9, size: 44, color: "#8FD0FF" },
];

function Burst({ delay, size, color }: { delay: number; size: number; color: string }) {
  const points = Array.from({ length: 10 });
  return (
    <motion.svg
      viewBox="0 0 60 60"
      style={{ width: size, height: size, color }}
      initial={{ opacity: 0, scale: 0.3 }}
      whileInView={{ opacity: [0, 1, 0], scale: [0.3, 1, 1.25] }}
      viewport={{ once: true }}
      transition={{ duration: 1.8, delay, repeat: Infinity, repeatDelay: 1.6 }}
    >
      {points.map((_, i) => {
        const angle = (i / points.length) * Math.PI * 2;
        const x2 = 30 + Math.cos(angle) * 24;
        const y2 = 30 + Math.sin(angle) * 24;
        return (
          <g key={i}>
            <line x1="30" y1="30" x2={x2} y2={y2} stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <circle cx={x2} cy={y2} r="2" fill="currentColor" />
          </g>
        );
      })}
      <circle cx="30" cy="30" r="3" fill="currentColor" />
    </motion.svg>
  );
}

// A denser, more varied fireworks moment — mixed sizes, white and sky
// bursts, spark dots at each line's tip — marking the "hired" beat at
// the very top of the journey.
export function Fireworks() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {BURSTS.map((b, i) => (
        <div key={i} className="absolute" style={{ left: b.x, top: b.y }}>
          <Burst delay={b.delay} size={b.size} color={b.color} />
        </div>
      ))}
    </div>
  );
}
