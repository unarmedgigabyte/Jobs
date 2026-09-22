"use client";

import { motion } from "framer-motion";
import type { ReactNode } from "react";

// An actual cloud silhouette — layered SVG circles behind a base
// ellipse — with the message content sitting inside the flattest,
// roomiest part of the shape so text stays clear of the bumpy top edge.
// `preserveAspectRatio="slice"` crops rather than stretches if the
// container ends up a different proportion than the cloud's own shape
// (e.g. a message with unusually long body text), which keeps the
// silhouette looking like a cloud instead of a distorted blob.
export function CloudMessage({
  eyebrow,
  title,
  body,
  align = "left",
  className = "",
}: {
  eyebrow?: string;
  title: string;
  body: ReactNode;
  align?: "left" | "right";
  className?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.6 }}
      transition={{ duration: 0.5, ease: "easeOut" }}
      className={`relative z-10 w-full max-w-md ${align === "right" ? "ml-auto" : ""} ${className}`}
    >
      <svg
        viewBox="0 0 420 240"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 h-full w-full drop-shadow-xl"
        aria-hidden
      >
        <ellipse cx="210" cy="165" rx="195" ry="65" fill="white" />
        <circle cx="95" cy="115" r="60" fill="white" />
        <circle cx="170" cy="85" r="72" fill="white" />
        <circle cx="255" cy="90" r="66" fill="white" />
        <circle cx="330" cy="120" r="55" fill="white" />
      </svg>
      <div className="relative px-12 pb-10 pt-16 text-center md:px-16 md:pb-12 md:pt-20">
        {eyebrow && <p className="text-xs font-medium text-sky-deep">{eyebrow}</p>}
        <h3 className="mt-1 font-display text-lg text-ink">{title}</h3>
        <p className="mt-2 text-sm text-slate">{body}</p>
      </div>
    </motion.div>
  );
}
