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
import { MAX_RESUME_PROFILES } from "@/lib/resume-profiles-client";
import type { CloudResumeProfile } from "@/lib/types";
import { CvSlotReplacementModal } from "./CvSlotReplacementModal";

export interface PendingTailoredCvPromptProps {
  initialPending?: PendingTailoredCvRecord | null;
  initialProfiles?: CloudResumeProfile[] | null;
  initialActiveProfileId?: string | null;
  disableAutoDetect?: boolean;
  pollIntervalMs?: number;
  onNavigateReview?: (reviewUrl: string) => void;
}

function pickDefaultSlotId(
  profiles: readonly CloudResumeProfile[] | null | undefined,
  activeProfileId: string | null | undefined
): string {
  if (!profiles || profiles.length === 0) return "";
  const nonActive = profiles.find(
    (p) => p.id !== activeProfileId && !p.isActive
  );
  return nonActive?.id ?? profiles[0].id;
}

/**
 * 5-slot overwrite prompt for Browser Extension Web AI uploads (ADR-0009, Ticket #122).
 *
 * Replaces the legacy main-page Yes/No confirmation banner:
 * - Uploads with < 5 Resume Profile slots save directly on the server without
 *   creating a pending record.
 * - ONLY when all 5 Resume Profile slots are full does a pending record exist,
 *   and this component opens `CvSlotReplacementModal` directly so the candidate
 *   can choose which slot to overwrite before transitioning to PDF Review & Apply.
 */
export function PendingTailoredCvPrompt({
  initialPending = null,
  initialProfiles = null,
  initialActiveProfileId = null,
  disableAutoDetect = false,
  pollIntervalMs = PENDING_TAILORED_CV_POLL_INTERVAL_MS,
  onNavigateReview,
}: PendingTailoredCvPromptProps) {
  const [pending, setPending] = useState<PendingTailoredCvRecord | null>(
    initialPending
  );
  const [slotModalProfiles, setSlotModalProfiles] = useState<
    CloudResumeProfile[] | null
  >(() =>
    initialPending &&
    initialProfiles &&
    initialProfiles.length >= MAX_RESUME_PROFILES
      ? initialProfiles
      : null
  );
  const [slotModalActiveId, setSlotModalActiveId] = useState<string | null>(
    initialActiveProfileId ?? null
  );
  const [selectedSlotId, setSelectedSlotId] = useState<string>(() =>
    pickDefaultSlotId(initialProfiles, initialActiveProfileId)
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isPausedRef = useRef(false);
  isPausedRef.current = isSubmitting || slotModalProfiles !== null;

  const autoAcceptAttemptedIdRef = useRef<string | null>(null);
  const detectorRef = useRef<ReturnType<
    typeof createPendingTailoredCvDetector
  > | null>(null);

  const navigateToReview = useCallback(
    (reviewUrl?: string) => {
      if (!reviewUrl) return;
      if (onNavigateReview) {
        onNavigateReview(reviewUrl);
        return;
      }
      if (typeof window !== "undefined") {
        window.location.assign(reviewUrl);
      }
    },
    [onNavigateReview]
  );

  const handleFinalize = useCallback(
    async (targetPending: PendingTailoredCvRecord, overrideProfileId?: string) => {
      if (isSubmitting) return;
      setIsSubmitting(true);
      setError(null);
      try {
        const result = await acceptPendingTailoredCvClient(targetPending.id, {
          ...(overrideProfileId ? { overrideProfileId } : {}),
        });
        setSlotModalProfiles(null);
        setSlotModalActiveId(null);
        setSelectedSlotId("");
        setPending(null);
        autoAcceptAttemptedIdRef.current = null;
        void detectorRef.current?.refreshNow();
        navigateToReview(result.reviewUrl);
      } catch (err) {
        if (
          err instanceof PendingTailoredCvApiError &&
          err.status === 409 &&
          err.code === "RESUME_PROFILE_LIMIT_REACHED" &&
          err.profiles &&
          err.profiles.length > 0
        ) {
          setSlotModalProfiles(err.profiles);
          setSlotModalActiveId(err.activeProfileId ?? null);
          setSelectedSlotId(
            pickDefaultSlotId(err.profiles, err.activeProfileId)
          );
          setError(null);
        } else {
          setError(
            err instanceof Error
              ? err.message
              : "Could not save the tailored CV. Please try again."
          );
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    [isSubmitting, navigateToReview]
  );

  useEffect(() => {
    if (disableAutoDetect) return;
    const detector = createPendingTailoredCvDetector({
      intervalMs: pollIntervalMs,
      isPaused: () => isPausedRef.current,
      onPending: (latest, _count, meta) => {
        if (!latest) {
          setPending(null);
          setSlotModalProfiles(null);
          return;
        }
        setPending((prev) =>
          prev?.id === latest.id && prev.updatedAt === latest.updatedAt
            ? prev
            : latest
        );
        if (meta?.profiles && meta.profiles.length >= MAX_RESUME_PROFILES) {
          setSlotModalProfiles(meta.profiles);
          setSlotModalActiveId(meta.activeProfileId ?? null);
          setSelectedSlotId((prev) =>
            prev && meta.profiles?.some((p) => p.id === prev)
              ? prev
              : pickDefaultSlotId(meta.profiles, meta.activeProfileId)
          );
        } else {
          setSlotModalProfiles(null);
        }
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

  // If a pending record is detected while fewer than 5 slots are used (e.g. user deleted
  // a slot in another tab), finalize directly without showing any Yes/No confirmation banner.
  useEffect(() => {
    if (disableAutoDetect) return;
    if (!pending || slotModalProfiles || isSubmitting) return;
    if (autoAcceptAttemptedIdRef.current === pending.id) return;
    autoAcceptAttemptedIdRef.current = pending.id;
    void handleFinalize(pending);
  }, [disableAutoDetect, pending, slotModalProfiles, isSubmitting, handleFinalize]);

  const handleDismiss = useCallback(async () => {
    if (!pending || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await dismissPendingTailoredCvClient(pending.id);
      setSlotModalProfiles(null);
      setPending(null);
      autoAcceptAttemptedIdRef.current = null;
      void detectorRef.current?.refreshNow();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not cancel slot replacement. Please try again."
      );
    } finally {
      setIsSubmitting(false);
    }
  }, [pending, isSubmitting]);

  if (!pending || !slotModalProfiles || slotModalProfiles.length < MAX_RESUME_PROFILES) {
    return null;
  }

  return (
    <CvSlotReplacementModal
      profiles={slotModalProfiles}
      activeProfileId={slotModalActiveId}
      pendingTitle={pending.suggestedName}
      selectedSlotId={selectedSlotId}
      isSubmitting={isSubmitting}
      error={error}
      onSelectSlot={setSelectedSlotId}
      onConfirm={() => void handleFinalize(pending, selectedSlotId)}
      onCancel={() => void handleDismiss()}
    />
  );
}
