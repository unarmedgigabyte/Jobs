import type { CvDiffEntry } from "@/lib/types";

const LEADING_BULLET_RE = /^\s*[-*•]\s*/;

/**
 * Normalizes a resume line or bullet diff entry by stripping any leading bullet
 * marker (`-`, `*`, `•`) and collapsing whitespace so markdown bullets match
 * tailored diff strings reliably.
 */
export function normalizeResumeLineForDiffMatch(line: string): string {
  return line.replace(LEADING_BULLET_RE, "").trim().replace(/\s+/g, " ");
}

export function buildDiffHighlightSet(
  diffEntries: readonly Pick<CvDiffEntry, "original" | "rewritten">[]
): Set<string> {
  const set = new Set<string>();
  for (const diff of diffEntries) {
    const orig = normalizeResumeLineForDiffMatch(diff.original);
    const rewr = normalizeResumeLineForDiffMatch(diff.rewritten);
    if (orig) set.add(orig);
    if (rewr) set.add(rewr);
  }
  return set;
}

export function isResumeLineHighlighted(
  line: string,
  highlightSet: ReadonlySet<string>
): boolean {
  const normalized = normalizeResumeLineForDiffMatch(line);
  return normalized.length > 0 && highlightSet.has(normalized);
}
