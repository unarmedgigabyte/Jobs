import type { FreshnessVerdict } from "@/lib/db-types";

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Maximum age (days from first_seen_at) for a non-restamped posting to remain Fresh. */
export const FRESH_MAX_AGE_DAYS = 30;

/** Days unseen before an active posting is flagged Stale. */
export const UNSEEN_STALE_DAYS = 14;

/** Minimum forward timestamp jump (days) indicating a posting was re-stamped/reposted. */
export const RESTAMP_DRIFT_DAYS = 2;

/** Age threshold (days from first_seen_at) after which an open posting is classified as Ghost. */
export const GHOST_MIN_AGE_DAYS = 180;

/** Number of days unseen before active postings automatically transition to status = "closed". */
export const STALE_CLOSE_AFTER_DAYS = 30;

export interface FreshnessVerdictInput {
  firstSeenAt?: string | Date | null;
  lastSeenAt?: string | Date | null;
  postedAt?: string | Date | null;
  previousPostedAt?: string | Date | null;
  now?: Date;
  upstreamVerdict?: FreshnessVerdict | null;
  isReposted?: boolean;
}

function toTimestampMs(value?: string | Date | null): number | null {
  if (!value) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Computes canonical Freshness Verdict ("fresh" | "stale" | "restamped" | "ghost")
 * from first_seen_at, last_seen_at, posted_at / repost drift, and age thresholds.
 */
export function computeFreshnessVerdict(
  input: FreshnessVerdictInput
): FreshnessVerdict {
  const nowMs = (input.now ?? new Date()).getTime();
  const firstSeenMs = toTimestampMs(input.firstSeenAt);
  const postedMs = toTimestampMs(input.postedAt);
  const previousPostedMs = toTimestampMs(input.previousPostedAt);
  const lastSeenMs = toTimestampMs(input.lastSeenAt);

  const baselineMs = firstSeenMs ?? postedMs ?? nowMs;
  const ageDays = Math.max(0, (nowMs - baselineMs) / MS_PER_DAY);
  const unseenDays =
    lastSeenMs !== null ? Math.max(0, (nowMs - lastSeenMs) / MS_PER_DAY) : 0;

  if (input.upstreamVerdict === "ghost" || ageDays >= GHOST_MIN_AGE_DAYS) {
    return "ghost";
  }

  const restampThresholdMs = RESTAMP_DRIFT_DAYS * MS_PER_DAY;
  const publishedAfterFirstSeen =
    firstSeenMs !== null &&
    postedMs !== null &&
    postedMs - firstSeenMs >= restampThresholdMs;
  const postedMovedForward =
    previousPostedMs !== null &&
    postedMs !== null &&
    postedMs - previousPostedMs >= restampThresholdMs;

  if (
    input.upstreamVerdict === "restamped" ||
    input.isReposted === true ||
    publishedAfterFirstSeen ||
    postedMovedForward
  ) {
    return "restamped";
  }

  if (
    input.upstreamVerdict === "stale" ||
    ageDays > FRESH_MAX_AGE_DAYS ||
    unseenDays >= UNSEEN_STALE_DAYS
  ) {
    return "stale";
  }

  return "fresh";
}

/**
 * Returns true when an active Job Posting has been unseen for `maxUnseenDays` (default 30) or more.
 */
export function isStaleForClosure(
  lastSeenAt: string | Date,
  now: Date = new Date(),
  maxUnseenDays = STALE_CLOSE_AFTER_DAYS
): boolean {
  const lastSeenMs = toTimestampMs(lastSeenAt);
  if (lastSeenMs === null) return false;
  return now.getTime() - lastSeenMs >= maxUnseenDays * MS_PER_DAY;
}
