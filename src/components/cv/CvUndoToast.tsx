"use client";

import type { CvUndoEntry } from "@/lib/cv-editor-state";

export interface CvUndoToastProps {
  entry: CvUndoEntry | null;
  onUndo: () => void;
  onDismiss: () => void;
}

export function CvUndoToast({ entry, onUndo, onDismiss }: CvUndoToastProps) {
  if (!entry) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="cv-undo-toast"
      className="no-print fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-ink/15 bg-ink px-4 py-2.5 text-xs text-white shadow-xl shadow-ink/25"
    >
      <span className="max-w-xs truncate font-medium sm:max-w-md">
        {entry.label}
      </span>
      <button
        type="button"
        data-testid="cv-undo-button"
        onClick={onUndo}
        className="shrink-0 rounded-full bg-sky-soft px-3 py-1 text-xs font-semibold text-sky-deep transition-colors hover:bg-white"
      >
        Undo
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss undo notice"
        className="shrink-0 rounded-full p-1 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
      >
        ✕
      </button>
    </div>
  );
}
