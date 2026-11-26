const TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "referrer",
  "gh_src",
  "lever-origin",
  "lever-source",
  "trk",
  "trkinfo",
  "trackingid",
  "_ga",
  "_gl",
  "s_cid",
  "icid",
  "yclid",
  "igshid",
  "si",
  "src",
]);

function isTrackingParam(paramName: string): boolean {
  const lower = paramName.trim().toLowerCase();
  return lower.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(lower);
}

/**
 * Normalizes a Job Posting source URL into its canonical deduplication key:
 * - lowercases protocol & hostname
 * - drops default ports (:80 / :443) and hash fragments
 * - strips marketing/ATS tracking parameters (utm_*, fbclid, gclid, gh_src, lever-source, etc.)
 *   while preserving job-identifying query parameters (e.g. gh_jid, ashby_jid, id, jobId)
 * - sorts remaining query parameters deterministically
 * - strips trailing slashes on paths while preserving path case
 */
export function canonicalizeSourceUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed.replace(/#.*$/, "").replace(/\/+$/, "");
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();
  const port =
    (protocol === "http:" && parsed.port === "80") ||
    (protocol === "https:" && parsed.port === "443")
      ? ""
      : parsed.port;

  const keptParams: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    if (!isTrackingParam(key)) {
      keptParams.push([key, value]);
    }
  }
  keptParams.sort(([aKey, aVal], [bKey, bVal]) => {
    const keyCmp = aKey.localeCompare(bKey);
    return keyCmp !== 0 ? keyCmp : aVal.localeCompare(bVal);
  });

  const searchParams = new URLSearchParams();
  for (const [key, value] of keptParams) {
    searchParams.append(key, value);
  }
  const query = searchParams.toString();

  const normalizedPath = parsed.pathname
    .replace(/\/{2,}/g, "/")
    .replace(/\/+$/, "");

  const hostWithPort = port ? `${hostname}:${port}` : hostname;
  return `${protocol}//${hostWithPort}${normalizedPath}${query ? `?${query}` : ""}`;
}
