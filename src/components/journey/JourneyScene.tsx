"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { SkyBackground } from "./SkyBackground";
import { Balloon } from "./Balloon";
import { MountainBase } from "./MountainBase";
import { CloudMessage } from "./CloudMessage";
import { Fireworks } from "./Fireworks";
import { GlassSearchBar } from "./GlassSearchBar";
import { CTA_SOLID } from "@/lib/cta-styles";

export function JourneyScene() {
  const heroTextRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Visitors start at the bottom of the page and scroll up through the
    // journey — land them there immediately instead of at the top.
    window.scrollTo({ top: document.body.scrollHeight });
  }, []);

  return (
    <div className="relative min-h-screen">
      <SkyBackground />

      {/* Minimal floating brand wordmark — Sign in & Sign up live in the bottom glass dock. */}
      <div className="fixed left-5 top-5 z-30 md:left-9 md:top-7">
        <Link
          href="/"
          className="font-display text-2xl font-bold tracking-tight text-white drop-shadow-[0_2px_12px_rgba(11,17,48,0.28)] transition-opacity hover:opacity-90 md:text-3xl"
        >
          FlowFRU
        </Link>
      </div>

      <Balloon startAboveRef={heroTextRef} />

      {/* ---- Top of the document = end of the journey ----
          Split top/bottom (justify-between) rather than centered, so the
          balloon — which lands with its center at exactly the vertical
          middle of the viewport — has clear space instead of overlapping
          this section's text. */}
      <section className="relative flex min-h-screen flex-col items-center justify-between px-6 py-16 text-center">
        <Fireworks />

        <div className="relative z-10 flex flex-col items-center pt-4">
          <div className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-medium text-ink shadow-lg">
            <span className="h-2 w-2 rounded-full bg-green-500" />
            Hired! Product Manager @ Northwind
          </div>
          <h2 className="mt-6 max-w-xl font-display text-4xl text-white md:text-6xl">
            The feeling of a job, landed.
          </h2>
        </div>

        <div className="relative z-10 flex flex-col items-center pb-4">
          <p className="max-w-md text-white/80">
            No more copy-pasting the same form fifty times. You step out
            of the search and straight into the offer.
          </p>
          <Link href="/signup" className={`mt-6 ${CTA_SOLID}`}>
            Join for free
          </Link>
          <div className="mt-12 w-full max-w-md border-t border-white/20 pt-6 text-xs text-white/60">
            hello@4u.app · FlowFRU, built for Phase 1 ·{" "}
            <Link
              href="/privacy"
              className="underline decoration-white/40 underline-offset-4 transition-colors hover:text-white"
            >
              Privacy Policy
            </Link>
          </div>
        </div>
      </section>

      {/* ---- Who we are ---- */}
      <section className="relative flex min-h-[55vh] items-center px-6 md:px-16">
        <CloudMessage
          eyebrow="Who we are"
          title="Built for people, not portals"
          body="FlowFRU exists because job applications shouldn't feel like a second job. A matching engine that reads your CV the way a good recruiter would. A rewriting pipeline that only ever draws from what you've actually done. A tracker that remembers every application so you don't have to."
          className="ml-0 md:ml-16"
        />
      </section>

      {/* ---- Track applications ---- */}
      <section className="relative flex min-h-[50vh] items-center justify-end px-6 md:px-16">
        <CloudMessage
          eyebrow="Track applications"
          title="We help you land interviews, not just apply"
          body="Every submission — manual or extension-assisted — lands in one timeline, so nothing quietly falls through the cracks."
          align="right"
        />
      </section>

      {/* ---- Tailor your CV ---- */}
      <section className="relative flex min-h-[50vh] items-center px-6 md:px-16">
        <CloudMessage
          eyebrow="Tailor your CV"
          title="Rewritten for every role, honestly"
          body="Every rewrite is grounded in what's already on your CV, and yours to review before it's ever sent. No invented credentials, no keyword stuffing."
        />
      </section>

      {/* ---- Discover roles ---- */}
      <section className="relative flex min-h-[50vh] items-center justify-end px-6 md:px-16">
        <CloudMessage
          eyebrow="Discover roles"
          title="We handle the busywork"
          body="We search company career pages directly, not just one job board — and skip you straight past the portals, cover letters, and checkboxes."
          align="right"
        />
      </section>

      {/* ---- Bottom of the document = start of the journey ---- */}
      <section className="relative flex min-h-[65vh] flex-col justify-end px-6 pb-40 md:px-16 md:pb-36">
        <MountainBase />
        <div ref={heroTextRef} className="relative z-10 max-w-xl">
          <h1 className="font-display text-5xl font-bold leading-tight tracking-tight text-white md:text-7xl">
            Job hunting is exhausting.
            <br />
            FlowFRU carries the weight.
          </h1>
          <p className="mt-6 max-w-md text-lg text-white/85">
            Save your time for the parts that matter. We handle the
            search, the tailoring, and the tracking — you handle the
            interviews.
          </p>
          <Link href="/signup" className={`mt-8 ${CTA_SOLID}`}>
            Join for free
          </Link>
          <p className="mt-6 text-xs uppercase tracking-wide text-white/60">
            Scroll up to begin ↑
          </p>
        </div>
      </section>

      <GlassSearchBar />
    </div>
  );
}
