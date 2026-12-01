"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { JobPosting } from "@/lib/types";
import { ManualJobEntryForm } from "./ManualJobEntryForm";

export interface ManualJobEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onJobAdded: (job: JobPosting, meta: { duplicate: boolean }) => void;
}

export function ManualJobEntryModal({
  isOpen,
  onClose,
  onJobAdded,
}: ManualJobEntryModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || !mounted) return null;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-job-entry-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div>
            <h2
              id="manual-job-entry-modal-title"
              className="font-display text-lg font-bold text-ink"
            >
              Add Manual Job Entry
            </h2>
            <p className="mt-0.5 text-xs text-slate">
              Paste a Job Posting URL to auto-extract from public ATS APIs or job metadata, or
              enter role details directly to score against your Active Resume.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Manual Job Entry modal"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-lg text-slate transition-colors hover:bg-surface-raised hover:text-ink"
          >
            ×
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5">
          <ManualJobEntryForm
            mode="modal"
            onSuccess={onJobAdded}
            onCancel={onClose}
          />
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
