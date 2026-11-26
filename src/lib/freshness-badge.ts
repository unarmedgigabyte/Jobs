import type { FreshnessVerdict } from "@/lib/db-types";

export interface FreshnessBadgeMeta {
  verdict: FreshnessVerdict;
  label: "Fresh" | "Stale" | "Re-stamped" | "Ghost";
  className: string;
  title: string;
}

const FRESHNESS_BADGE_MAP: Record<FreshnessVerdict, FreshnessBadgeMeta> = {
  fresh: {
    verdict: "fresh",
    label: "Fresh",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
    title: "Freshness Verdict: recently observed active Job Posting",
  },
  stale: {
    verdict: "stale",
    label: "Stale",
    className: "border-amber-200 bg-amber-50 text-amber-900",
    title: "Freshness Verdict: open for an extended period",
  },
  restamped: {
    verdict: "restamped",
    label: "Re-stamped",
    className: "border-orange-200 bg-orange-50 text-orange-900",
    title: "Freshness Verdict: reposted with a newer date while remaining continuously open",
  },
  ghost: {
    verdict: "ghost",
    label: "Ghost",
    className: "border-rose-200 bg-rose-50 text-rose-800",
    title: "Freshness Verdict: very long-running posting with low response likelihood",
  },
};

export function getFreshnessBadgeMeta(
  verdict?: FreshnessVerdict | string | null
): FreshnessBadgeMeta | null {
  if (!verdict) return null;
  const key = verdict.toLowerCase() as FreshnessVerdict;
  return FRESHNESS_BADGE_MAP[key] ?? null;
}
