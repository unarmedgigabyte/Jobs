// Shared HTTP guardrails for direct ATS Adapters (Company Watchlist, Layer 4)
// and bounded concurrency across the Ingest Pipeline.

import { isMexicoOrLatamEligible } from "../location";

/** Hard ceiling for a single outbound ATS request. */
export const ATS_FETCH_TIMEOUT_MS = 15_000;
/** Maximum number of parallel requests / adapters. */
export const ATS_MAX_CONCURRENCY = 5;
/** Safety cap on paginated listing requests per company. */
export const ATS_MAX_PAGES = 50;

/** fetch() with the standard 15s timeout signal attached and cleaned up on settle. */
export async function atsFetch(
  fetchImpl: typeof fetch | undefined,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = ATS_FETCH_TIMEOUT_MS
): Promise<Response> {
  const doFetch = fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      new DOMException(`Request timed out after ${timeoutMs}ms`, "TimeoutError")
    );
  }, timeoutMs);
  try {
    return await doFetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Maps items with at most `limit` callbacks in flight, preserving input order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index], index);
    }
  };
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker);
  await Promise.all(workers);
  return results;
}

/** Case-insensitive location match against a posting's location text or URL. */
export function matchesLocation(
  filterLocation: string | undefined,
  locationText: string | null | undefined,
  url?: string
): boolean {
  if (!filterLocation) return true;
  const wanted = filterLocation.toLowerCase();
  return (
    (locationText ?? "").toLowerCase().includes(wanted) ||
    (url ?? "").toLowerCase().includes(wanted)
  );
}

/**
 * Layer 4 ATS location filter:
 * - When an explicit `filterLocation` is supplied, matches against it.
 * - Otherwise enforces Mexico / Mexico-LatAm / Worldwide-remote eligibility so
 *   foreign domestic roles at multinationals are skipped before pagination limits
 *   and per-job detail fetches.
 */
export function matchesAtsLocationFilter(input: {
  filterLocation?: string;
  locationText?: string | null;
  title?: string | null;
  description?: string | null;
  url?: string;
}): boolean {
  if (input.filterLocation && input.filterLocation.trim()) {
    return matchesLocation(input.filterLocation, input.locationText, input.url);
  }
  return isMexicoOrLatamEligible({
    location: input.locationText,
    title: input.title,
    description: input.description,
  }).eligible;
}
