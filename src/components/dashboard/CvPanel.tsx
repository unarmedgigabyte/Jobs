"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { WindLines } from "./WindLines";
import { getResumeProfiles, getActiveProfileId, SAMPLE_PROFILES } from "@/lib/resume-storage";
import type { ResumeProfile } from "@/lib/types";

export function CvPanel() {
  const [activeProfile, setActiveProfile] = useState<ResumeProfile>(SAMPLE_PROFILES[0]);
  const [profilesCount, setProfilesCount] = useState<number>(SAMPLE_PROFILES.length);

  useEffect(() => {
    const profiles = getResumeProfiles();
    const activeId = getActiveProfileId();
    const found = profiles.find((p) => p.id === activeId) || profiles[0] || SAMPLE_PROFILES[0];
    setActiveProfile(found);
    setProfilesCount(profiles.length);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-lg text-ink">Your CV Profile</h2>
        <span className="text-xs text-slate">{profilesCount} profiles stored</span>
      </div>

      <div className="mt-4 rounded-2xl bg-white p-5 shadow-md shadow-ink/5">
        <WindLines className="mb-3 h-6 w-full text-sky" />
        <p className="font-display text-base font-semibold text-ink">{activeProfile.name}</p>
        <p className="mt-1 text-xs text-slate">Target: {activeProfile.targetRole}</p>

        <div className="mt-4 rounded-xl bg-surface-raised p-3">
          <p className="line-clamp-3 font-mono text-[11px] leading-relaxed text-slate">
            {activeProfile.content.replace(/[#*`_]/g, "").slice(0, 150)}...
          </p>
        </div>

        <Link
          href="/cv-customizer"
          className="mt-5 block w-full rounded-full border border-sky-deep px-4 py-2 text-center text-sm font-medium text-sky-deep transition-colors hover:bg-sky-soft"
        >
          Open Markdown Editor
        </Link>
      </div>

      <div className="mt-4 rounded-2xl bg-white p-5 shadow-md shadow-ink/5">
        <h3 className="text-xs font-medium uppercase tracking-wide text-slate">
          Multi-Role Management
        </h3>
        <p className="mt-2 text-sm text-slate">
          Switch between your specialized profiles (e.g. Operations, Mechanical Engineering) or
          create new ones tailored for target industries.
        </p>
        <Link
          href="/cv-customizer"
          className="mt-3 inline-block text-xs font-medium text-sky-deep hover:underline"
        >
          Manage profiles &rarr;
        </Link>
      </div>

      <div className="mt-4 rounded-2xl bg-white p-5 shadow-md shadow-ink/5">
        <h3 className="text-xs font-medium uppercase tracking-wide text-slate">
          Export &amp; Print
        </h3>
        <p className="mt-2 text-sm text-slate">
          Export formatted .md files or generate clean, print-friendly PDFs directly from your browser.
        </p>
      </div>
    </div>
  );
}
