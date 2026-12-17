"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PendingTailoredCvRecord } from "@/lib/pending-tailored-cv";
import {
  acceptPendingTailoredCvClient,
  createPendingTailoredCvDetector,
  dismissPendingTailoredCvClient,
  PENDING_TAILORED_CV_POLL_INTERVAL_MS,
  PendingTailoredCvApiError,
} from "@/lib/pending-tailored-cv-client";
import { getWebAiProviderById } from "@/lib/web-ai-prompt";
import type { CloudResumeProfile } from "@/lib/types";
import { CvSlotReplacementModal } from "./CvSlotReplacementModal";

export interface PendingTailoredCvPromptProps {
  initialPending?: PendingTailoredCvRecord | null;
  disableAutoDetect?: boolean;
  pollIntervalMs?: number;
}

export function PendingTailoredCvPrompt({
  initialPending = null,
  disableAutoDetect = false,
  pollIntervalMs = PENDING_TAILORED_CV_POLL_INTERVAL_MS,
}: PendingTailoredCvPromptProps) {
  const [pending, setPending] = useState<PendingTailoredCvRecord | null>(
    initialPending
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // 5-slot replacement modal state (shown when 5/5 Resume Profile slots are full)
  const [slotModalProfiles, setSlotModalProfiles] = useState<
    CloudResumeProfile[] | null
  >(null);
  const [slotModalActiveId, setSlotModalActiveId] = useState<string | null>(
    null
  );
  const [selectedSlotId, setSelectedSlotId] = useState<string>("");

  const isPausedRef = useRef(false);
  isPausedRef.current = isSubmitting || slotModalProfiles !== null;

  const detectorRef = useRef<ReturnType<
    typeof createPendingTailoredCvDetector
  > | null>(null);

  useEffect(() => {
    if (disableAutoDetect) return;
    const detector = createPendingTailoredCvDetector({
      intervalMs: pollIntervalMs,
      isPaused: () => isPausedRef.current,
      onPending: (latest) => {
        setPending((prev) => {
          if (!latest) return null;
          if (prev?.id === latest.id && prev.updatedAt === latest.updatedAt) {
            return prev;
          }
          return latest;
        });
      },
      onError: () => {
        // Ignore transient network/auth errors during background polling
      },
    });
    detectorRef.current = detector;
    detector.start();
    return () => {
      detector.stop();
      detectorRef.current = null;
    };
  }, [disableAutoDetect, pollIntervalMs]);

  useEffect(() => {
    if (!successMessage) return;
    const timer = setTimeout(() => setSuccessMessage(null), 5000);
    return () => clearTimeout(timer);
  }, [successMessage]);

  const handleAccept = useCallback(
    async (overrideProfileId?: string) => {
      if (!pending || isSubmitting) return;
      setIsSubmitting(true);
      setError(null);
      try {
        const result = await acceptPendingTailoredCvClient(pending.id, {
          ...(overrideProfileId ? { overrideProfileId } : {}),
        });
        setSlotModalProfiles(null);
        setSlotModalActiveId(null);
        setSelectedSlotId("");
        setPending(null);
        const memCount = result.savedMemories.length;
        setSuccessMessage(
          memCount > 0
            ? `Activated "${result.savedProfile.name}", synced Candidate Profile, and verified ${memCount} Career Memory ${memCount === 1 ? "card" : "cards"}.`
            : `Activated "${result.savedProfile.name}" and synced your Candidate Profile.`
        );
        void detectorRef.current?.refreshNow();
      } catch (err) {
        if (
          err instanceof PendingTailoredCvApiError &&
          err.status === 409 &&
          err.code === "RESUME_PROFILE_LIMIT_REACHED" &&
          err.profiles &&
          err.profiles.length > 0
        ) {
          const nonActive = err.profiles.find(
            (p) => p.id !== err.activeProfileId && !p.isActive
          );
          setSlotModalProfiles(err.profiles);
          setSlotModalActiveId(err.activeProfileId ?? null);
          setSelectedSlotId(nonActive?.id ?? err.profiles[0].id);
          setError(null);
        } else {
          setError(
            err instanceof Error
              ? err.message
              : "Could not activate the tailored CV. Please try again."
          );
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    [pending, isSubmitting]
  );

  const handleDismiss = useCallback(async () => {
    if (!pending || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await dismissPendingTailoredCvClient(pending.id);
      setSlotModalProfiles(null);
      setPending(null);
      void detectorRef.current?.refreshNow();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not dismiss the pending CV. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [pending, isSubmitting]);

  if (!pending && !successMessage) {
    return null;
  }

  if (!pending && successMessage) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-5 right-5 z-40 max-w-md rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 shadow-lg"
      >
        {successMessage}
      </div>
    );
  }

  if (!pending) return null;

  const providerLabel = pending.sourceProvider
    ? getWebAiProviderById(pending.sourceProvider).name
    : "Web AI";
  const memoryCount = pending.newCareerMemories.length;

  return (
    <>
      {slotModalProfiles ? (
        <CvSlotReplacementModal
          profiles={slotModalProfiles}
          activeProfileId={slotModalActiveId}
          pendingTitle={pending.suggestedName}
          selectedSlotId={selectedSlotId}
          isSubmitting={isSubmitting}
          error={error}
          onSelectSlot={setSelectedSlotId}
          onConfirm={() => void handleAccept(selectedSlotId)}
          onCancel={() => {
            setSlotModalProfiles(null);
            setError(null);
          }}
        />
      ) : (
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby="pending-tailored-cv-title"
          className="fixed bottom-5 right-5 z-50 w-[min(26rem,calc(100vw-2rem))] rounded-3xl border border-sky-deep/20 bg-white p-5 shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center rounded-full bg-sky-soft px-2.5 py-0.5 text-[11px] font-semibold text-sky-deep">
              Tailored CV from {providerLabel}
            </span>
            {memoryCount > 0 && (
              <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                +{memoryCount} Career Memory {memoryCount === 1 ? "card" : "cards"}
              </span>
            )}
          </div>

          <h3
            id="pending-tailored-cv-title"
            className="mt-2.5 font-display text-base font-semibold text-ink"
          >
            {pending.suggestedName}
          </h3>

          <p className="mt-1.5 text-xs leading-relaxed text-slate">
            Make this your <strong className="font-semibold text-ink">Active Resume</strong> and
            update your <strong className="font-semibold text-ink">Candidate Profile</strong> info?
            {memoryCount > 0
              ? ` Includes ${memoryCount} Career Memory ${memoryCount === 1 ? "card" : "cards"} saved as verified.`
              : ""}
          </p>

          {error && (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
            >
              {error}
            </div>
          )}

          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => void handleDismiss()}
              className="rounded-full border border-line bg-white px-4 py-1.5 text-xs font-semibold text-slate transition-colors hover:bg-surface-raised hover:text-ink disabled:opacity-50"
            >
              No
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => void handleAccept()}
              className="rounded-full bg-sky-deep px-5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-sky disabled:opacity-50"
            >
              {isSubmitting ? "Activating…" : "Yes"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
