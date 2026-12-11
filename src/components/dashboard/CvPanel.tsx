"use client";

import Link from "next/link";
import type { CloudResumeProfile } from "@/lib/types";
import { WindLines } from "./WindLines";

interface CvPanelProps {
  fullName: string | null;
  skills?: string[];
  profiles?: CloudResumeProfile[];
  activeProfile?: CloudResumeProfile | null;
  isSwitching?: boolean;
  switchError?: string | null;
  onSelectActiveProfile?: (profileId: string) => void | Promise<void>;
}

export function CvPanel({
  fullName,
  skills,
  profiles = [],
  activeProfile = null,
  isSwitching = false,
  switchError = null,
  onSelectActiveProfile,
}: CvPanelProps) {
  const effectiveSkills = activeProfile?.parsedSkills ?? skills ?? [];
  const hasCv = activeProfile !== null || fullName !== null;

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg text-ink">Active Resume</h2>
        <Link
          href="/cv-customizer"
          className="shrink-0 text-xs font-medium text-sky-deep hover:underline"
        >
          Manage ({profiles.length}/5)
        </Link>
      </div>

      <div className="mt-4 min-w-0 overflow-hidden rounded-2xl bg-white p-5 shadow-md shadow-ink/5">
        <WindLines className="mb-3 h-6 w-full text-sky" />
        {activeProfile ? (
          <>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <p
                data-testid="active-resume-name"
                title={activeProfile.name}
                className="min-w-0 flex-1 truncate font-display text-base text-ink"
              >
                {activeProfile.name}
              </p>
              <span
                data-testid="active-resume-badge"
                className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700"
              >
                Active
              </span>
            </div>
            <p
              title={activeProfile.targetRole}
              className="mt-0.5 truncate text-xs text-slate"
            >
              {activeProfile.targetRole}
            </p>

            {profiles.length > 1 && onSelectActiveProfile && (
              <div className="mt-3">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate">
                  Switch Active Resume
                </label>
                <select
                  aria-label="Active Resume"
                  value={activeProfile.id}
                  disabled={isSwitching}
                  onChange={(e) => void onSelectActiveProfile(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-line bg-white px-2.5 py-1.5 text-xs font-medium text-ink focus:border-sky-deep focus:outline-none disabled:opacity-50"
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {switchError && (
              <p role="alert" className="mt-2 text-xs text-red-600">
                {switchError}
              </p>
            )}

            {effectiveSkills.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {effectiveSkills.slice(0, 12).map((skill) => (
                  <span
                    key={skill}
                    className="rounded-full bg-sky-soft px-2 py-0.5 text-xs text-sky-deep"
                  >
                    {skill}
                  </span>
                ))}
              </div>
            )}

            <Link
              href={`/cv-customizer?profileId=${encodeURIComponent(activeProfile.id)}`}
              className="mt-4 inline-block rounded-full border border-sky-deep/40 px-4 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-soft"
            >
              Edit Resume Profile →
            </Link>
          </>
        ) : hasCv ? (
          <>
            <p className="truncate font-display text-base text-ink">{fullName}</p>
            <p className="mt-1 text-xs text-slate">
              Create or upload a Resume Profile to unlock live Match Scores.
            </p>
            <Link
              href="/cv-customizer"
              className="mt-3 inline-block rounded-full border border-sky-deep px-4 py-2 text-sm font-medium text-sky-deep transition-colors hover:bg-sky-soft"
            >
              Create Resume Profile
            </Link>
          </>
        ) : (
          <>
            <p className="font-display text-base text-ink">No Resume Profile yet</p>
            <Link
              href="/onboarding/resume"
              className="mt-3 inline-block rounded-full border border-sky-deep px-4 py-2 text-sm font-medium text-sky-deep transition-colors hover:bg-sky-soft"
            >
              Add your CV
            </Link>
          </>
        )}
      </div>

      <div className="mt-4 rounded-2xl bg-white p-5 shadow-md shadow-ink/5">
        <h3 className="text-xs font-medium uppercase tracking-wide text-slate">
          Live Match Scoring
        </h3>
        <p className="mt-2 text-sm text-slate">
          Match Scores update automatically whenever you edit or switch your Active Resume.
        </p>
      </div>

      <div className="mt-4 rounded-2xl bg-white p-5 shadow-md shadow-ink/5">
        <h3 className="text-xs font-medium uppercase tracking-wide text-slate">
          Resume Library
        </h3>
        <p className="mt-2 text-sm text-slate">
          Keep up to 5 role-specific Resume Profiles synced in your account for instant tailoring.
        </p>
      </div>
    </div>
  );
}
