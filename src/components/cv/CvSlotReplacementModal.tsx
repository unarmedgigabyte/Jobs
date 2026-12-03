"use client";

import type { CloudResumeProfile } from "@/lib/types";
import { MAX_RESUME_PROFILES } from "@/lib/resume-profiles-client";

export interface CvSlotReplacementModalProps {
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
  pendingTitle: string;
  selectedSlotId: string;
  isSubmitting: boolean;
  error?: string | null;
  onSelectSlot: (id: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export function CvSlotReplacementModal({
  profiles,
  activeProfileId,
  pendingTitle,
  selectedSlotId,
  isSubmitting,
  error,
  onSelectSlot,
  onConfirm,
  onCancel,
}: CvSlotReplacementModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="replace-cv-slot-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-3xl border border-line bg-white p-6 shadow-2xl">
        <h3 id="replace-cv-slot-title" className="font-display text-xl font-semibold text-ink">
          Replace an Existing Resume Profile
        </h3>
        <p className="mt-1 text-xs text-slate leading-relaxed">
          All {MAX_RESUME_PROFILES} Resume Profile slots are currently full. Choose which existing CV to replace with{" "}
          <span className="font-semibold text-ink">&ldquo;{pendingTitle}&rdquo;</span>.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

        <div className="mt-4 max-h-72 space-y-2 overflow-y-auto pr-1">
          {profiles.map((profile) => {
            const isSelected = selectedSlotId === profile.id;
            const isActiveResume =
              activeProfileId !== null
                ? profile.id === activeProfileId
                : Boolean(profile.isActive);

            return (
              <label
                key={profile.id}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition-colors ${
                  isSelected
                    ? "border-sky-deep bg-sky-soft/45"
                    : "border-line bg-white hover:bg-surface-raised/60"
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <input
                    type="radio"
                    name="replace-cv-slot"
                    value={profile.id}
                    checked={isSelected}
                    onChange={() => onSelectSlot(profile.id)}
                    className="h-4 w-4 accent-sky-deep"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-ink">
                        {profile.name}
                      </span>
                      {isActiveResume && (
                        <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          Active Resume
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-slate">{profile.targetRole}</p>
                  </div>
                </div>
              </label>
            );
          })}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            className="rounded-full border border-line px-4 py-2 text-xs font-semibold text-slate transition-colors hover:bg-surface-raised hover:text-ink disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isSubmitting || !selectedSlotId}
            onClick={onConfirm}
            className="rounded-full bg-sky-deep px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-deep/90 disabled:opacity-50"
          >
            {isSubmitting ? "Replacing…" : "Replace Selected CV"}
          </button>
        </div>
      </div>
    </div>
  );
}
