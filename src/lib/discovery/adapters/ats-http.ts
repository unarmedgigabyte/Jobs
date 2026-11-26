// Shared HTTP guardrails for direct ATS Adapters (Company Watchlist, Layer 4).

/** Hard ceiling for a single outbound ATS request. */
export const ATS_FETCH_TIMEOUT_MS = 15_000;
/** Maximum number of parallel per-posting detail requests. */
export const ATS_MAX_CONCURRENCY = 5;
/** Safety cap on paginated listing requests per company. */
export const ATS_MAX_PAGES = 50;

/** fetch() with the standard 15s timeout signal attached. */
export function atsFetch(
  fetchImpl: typeof fetch | undefined,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = ATS_FETCH_TIMEOUT_MS
): Promise<Response> {
  const doFetch = fetchImpl ?? fetch;
  return doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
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
