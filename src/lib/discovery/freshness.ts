import type { FreshnessVerdict } from "@/lib/db-types";

export const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Maximum age (days from posted_at ?? first_seen_at) for a non-restamped posting to be Fresh. */
export const FRESH_MAX_AGE_DAYS = 7;

/** Age threshold (days from posted_at ?? first_seen_at) above which an active posting is Stale. */
export const STALE_MIN_AGE_DAYS = 21;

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
 * for DB persistence from posted_at ?? first_seen_at, last_seen_at, repost drift, and age thresholds.
 */
export function computeFreshnessVerdict(
  input: FreshnessVerdictInput
): FreshnessVerdict {
  const nowMs = (input.now ?? new Date()).getTime();
  const firstSeenMs = toTimestampMs(input.firstSeenAt);
  const postedMs = toTimestampMs(input.postedAt);
  const previousPostedMs = toTimestampMs(input.previousPostedAt);
  const lastSeenMs = toTimestampMs(input.lastSeenAt);

  const baselineMs = postedMs ?? firstSeenMs ?? nowMs;
  const ageDays = Math.max(0, (nowMs - baselineMs) / MS_PER_DAY);
  const firstSeenAgeDays =
    firstSeenMs !== null ? Math.max(0, (nowMs - firstSeenMs) / MS_PER_DAY) : 0;
  const unseenDays =
    lastSeenMs !== null ? Math.max(0, (nowMs - lastSeenMs) / MS_PER_DAY) : 0;

  if (
    input.upstreamVerdict === "ghost" ||
    Math.max(ageDays, firstSeenAgeDays) >= GHOST_MIN_AGE_DAYS
  ) {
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
    ageDays > STALE_MIN_AGE_DAYS ||
    unseenDays >= UNSEEN_STALE_DAYS
  ) {
    return "stale";
  }

  return "fresh";
}

/**
 * Computes read-time Freshness Verdict dynamically from posted_at ?? first_seen_at:
 * - <= 7 days: "fresh"
 * - 8-21 days (and not ghost/restamped/unseen >= 14d): undefined (no badge)
 * - > 21 days or unseen >= 14 days: "stale"
 * - Re-stamped and Ghost preserved.
 */
export function computeReadTimeFreshnessVerdict(
  input: FreshnessVerdictInput
): FreshnessVerdict | undefined {
  const verdict = computeFreshnessVerdict(input);
  if (verdict === "ghost" || verdict === "restamped" || verdict === "stale") {
    return verdict;
  }

  const nowMs = (input.now ?? new Date()).getTime();
  const firstSeenMs = toTimestampMs(input.firstSeenAt);
  const postedMs = toTimestampMs(input.postedAt);
  const baselineMs = postedMs ?? firstSeenMs ?? nowMs;
  const ageDays = Math.max(0, (nowMs - baselineMs) / MS_PER_DAY);

  return ageDays <= FRESH_MAX_AGE_DAYS ? "fresh" : undefined;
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
