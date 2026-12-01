import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { parsePostedDateToIso } from "@/lib/discovery/normalize";
import { sanitizeJobDescription } from "@/lib/job-description";

export const DEFAULT_EXTRACTOR_TIMEOUT_MS = 8_000;
export const DEFAULT_EXTRACTOR_MAX_BYTES = 1024 * 1024; // 1 MB
export const DEFAULT_EXTRACTOR_MAX_REDIRECTS = 5;
const MAX_URL_LENGTH = 2048;

export interface DnsAddressRecord {
  address: string;
  family?: number;
}

export type DnsResolver = (hostname: string) => Promise<DnsAddressRecord[]>;

export type ExtractedSourceKind =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "workable"
  | "smartrecruiters"
  | "workday"
  | "jsonld"
  | "opengraph";

export interface ExtractedJobData {
  title: string;
  company: string;
  location: string;
  url: string;
  postedAt: string | null;
  description: string;
  sourceKind: ExtractedSourceKind;
}

export type UrlExtractionResult =
  | {
      status: "extracted";
      job: ExtractedJobData;
    }
  | {
      status: "blocked";
      reason: string;
      url: string;
    }
  | {
      status:
        | "invalid_url"
        | "ssrf_blocked"
        | "timeout"
        | "too_large"
        | "fetch_failed"
        | "no_job_data";
      reason: string;
      url?: string;
    };

export interface ExtractJobFromUrlOptions {
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsResolver;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  now?: Date;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
]);

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function defaultDnsResolver(hostname: string): Promise<DnsAddressRecord[]> {
  return lookup(hostname, { all: true, verbatim: true });
}

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = (value * 256) + octet;
  }
  return value >>> 0;
}

function isBlockedIpv4(ip: string): boolean {
  const num = parseIpv4ToUint32(ip);
  if (num === null) return true;

  const first = (num >>> 24) & 0xff;
  const second = (num >>> 16) & 0xff;
  const third = (num >>> 8) & 0xff;

  if (first === 0) return true; // 0.0.0.0/8 (unspecified / current network)
  if (first === 10) return true; // 10.0.0.0/8 (RFC 1918 private)
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 (CGNAT / cloud metadata)
  if (first === 127) return true; // 127.0.0.0/8 (loopback)
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 (link-local & AWS/GCP/Azure metadata)
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12 (RFC 1918 private)
  if (first === 192 && second === 0 && third === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (first === 192 && second === 0 && third === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (first === 192 && second === 168) return true; // 192.168.0.0/16 (RFC 1918 private)
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (first === 198 && second === 51 && third === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (first === 203 && second === 0 && third === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (first >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved & broadcast

  return false;
}

function expandIpv6ToHextets(rawIp: string): number[] | null {
  const ip = rawIp.split("%")[0].toLowerCase();
  const doubleColonParts = ip.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(":");
    const hextets: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.includes(".")) {
        // Dotted-quad IPv4 suffix (only valid as final token)
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4ToUint32(token);
        if (v4 === null) return null;
        hextets.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        hextets.push(Number.parseInt(token, 16));
      }
    }
    return hextets;
  };

  const left = parseSide(doubleColonParts[0]);
  if (!left) return null;

  if (doubleColonParts.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSide(doubleColonParts[1]);
  if (!right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(ip: string): boolean {
  const hextets = expandIpv6ToHextets(ip);
  if (!hextets) return true;

  const allZeroPrefix =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0;

  // ::/96 (deprecated IPv4-compatible IPv6; includes ::/128, ::1/128, ::127.0.0.1, ::169.254.169.254)
  if (allZeroPrefix && hextets[5] === 0) {
    return true;
  }

  // ::ffff:0:0:0/96 (RFC 2765 IPv4-translated IPv6)
  if (
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0xffff &&
    hextets[5] === 0
  ) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (allZeroPrefix && hextets[5] === 0xffff) {
    const v4 = `${(hextets[6] >>> 8) & 0xff}.${hextets[6] & 0xff}.${(hextets[7] >>> 8) & 0xff}.${hextets[7] & 0xff}`;
    return isBlockedIpv4(v4);
  }

  // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64)
  if (hextets[0] === 0x0064 && hextets[1] === 0xff9b) {
    return true;
  }

  // 100::/64 (discard-only)
  if (hextets[0] === 0x0100 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0) {
    return true;
  }

  // 2001::/32 (Teredo) and 2001:db8::/32 (documentation)
  if (hextets[0] === 0x2001 && (hextets[1] === 0x0000 || hextets[1] === 0x0db8)) {
    return true;
  }

  // 2002::/16 (6to4 tunneling)
  if (hextets[0] === 0x2002) {
    return true;
  }

  // fc00::/7 (Unique Local / private IPv6: fc00:: - fdff::)
  if ((hextets[0] & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 (link-local) and fec0::/10 (deprecated site-local)
  if ((hextets[0] & 0xffc0) === 0xfe80 || (hextets[0] & 0xffc0) === 0xfec0) {
    return true;
  }

  // ff00::/8 (multicast)
  if ((hextets[0] & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, "");
  const version = isIP(cleaned);
  if (version === 4) return isBlockedIpv4(cleaned);
  if (version === 6) return isBlockedIpv6(cleaned);
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, "");
  if (!lower) return true;
  if (BLOCKED_HOSTNAMES.has(lower)) return true;
  if (
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".arpa")
  ) {
    return true;
  }
  return false;
}

type ValidatedUrlResult =
  | { ok: true; url: URL }
  | { ok: false; status: "invalid_url" | "ssrf_blocked"; reason: string };

/**
 * Validates that a candidate URL uses HTTPS on port 443 with no embedded credentials
 * and resolves exclusively to publicly routable IP addresses.
 *
 * Security boundary note (DNS rebinding): this check resolves the hostname immediately
 * prior to `fetchImpl`, while `fetchImpl` (Node `fetch` / injected seam) performs its
 * own connection-time DNS resolution to preserve TLS SNI and certificate verification.
 * Network egress firewalling at the deployment boundary provides defense-in-depth
 * against sub-second DNS rebinding between pre-check and socket connect.
 */
async function validatePublicHttpsUrl(
  rawUrl: string,
  dnsLookup: DnsResolver
): Promise<ValidatedUrlResult> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) {
    return { ok: false, status: "invalid_url", reason: "Please enter a valid HTTPS job posting URL." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, status: "invalid_url", reason: "Please enter a valid HTTPS job posting URL." };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      status: "invalid_url",
      reason: "Only HTTPS job posting URLs are supported for auto-extraction.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      status: "invalid_url",
      reason: "Job posting URLs must not contain embedded credentials.",
    };
  }

  if (parsed.port && parsed.port !== "443") {
    return {
      ok: false,
      status: "invalid_url",
      reason: "Non-standard ports are not allowed for URL extraction.",
    };
  }

  const rawHost = parsed.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHostname(rawHost)) {
    return {
      ok: false,
      status: "ssrf_blocked",
      reason: "Private or local network URLs cannot be fetched.",
    };
  }

  // Raw IP literal check before DNS lookup
  const literalVersion = isIP(rawHost);
  if (literalVersion !== 0) {
    if (isBlockedIpAddress(rawHost)) {
      return {
        ok: false,
        status: "ssrf_blocked",
        reason: "Private, loopback, or metadata IP addresses cannot be fetched.",
      };
    }
    return { ok: true, url: parsed };
  }

  // Resolve hostname and verify every returned IP is publicly routable
  let records: DnsAddressRecord[];
  try {
    records = await dnsLookup(rawHost);
  } catch {
    return {
      ok: false,
      status: "ssrf_blocked",
      reason: "Could not safely resolve the destination host.",
    };
  }

  if (!Array.isArray(records) || records.length === 0) {
    return {
      ok: false,
      status: "ssrf_blocked",
      reason: "Could not safely resolve the destination host.",
    };
  }

  for (const record of records) {
    if (!record?.address || isBlockedIpAddress(record.address)) {
      return {
        ok: false,
        status: "ssrf_blocked",
        reason: "Destination host resolves to a restricted private or metadata IP address.",
      };
    }
  }

  return { ok: true, url: parsed };
}

type SafeFetchResult =
  | {
      ok: true;
      finalUrl: string;
      status: number;
      headers: Headers;
      text: string;
    }
  | {
      ok: false;
      status: "invalid_url" | "ssrf_blocked" | "blocked" | "timeout" | "too_large" | "fetch_failed";
      reason: string;
    };

async function readResponseTextWithCap(
  response: Response,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false; status: "too_large" | "fetch_failed"; reason: string }> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore cancel error
      }
      return {
        ok: false,
        status: "too_large",
        reason: "The job posting page exceeded the 1 MB extraction limit.",
      };
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      return {
        ok: false,
        status: "too_large",
        reason: "The job posting page exceeded the 1 MB extraction limit.",
      };
    }
    return { ok: true, text };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancel error
        }
        return {
          ok: false,
          status: "too_large",
          reason: "The job posting page exceeded the 1 MB extraction limit.",
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder("utf-8").decode(merged) };
}

async function safeFetchText(
  initialUrl: string,
  options: {
    fetchImpl: typeof fetch;
    dnsLookup: DnsResolver;
    timeoutMs: number;
    maxBytes: number;
    maxRedirects: number;
    accept?: string;
  }
): Promise<SafeFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    let currentUrl = initialUrl;

    for (let hop = 0; hop <= options.maxRedirects; hop += 1) {
      const check = await validatePublicHttpsUrl(currentUrl, options.dnsLookup);
      if (!check.ok) {
        return { ok: false, status: check.status, reason: check.reason };
      }

      const redirectedBlockedPortal = detectBlockedPortal(check.url.hostname);
      if (redirectedBlockedPortal) {
        return {
          ok: false,
          status: "blocked",
          reason: `${redirectedBlockedPortal} blocks automated fetching. Your link is pre-filled below—paste the title, company, and description to save this Manual Job Entry.`,
        };
      }

      const response = await options.fetchImpl(check.url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          accept: options.accept ?? "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
          "user-agent": "FlowFRU-JobExtractor/1.0 (+https://flowfru.app)",
        },
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        if (!location) {
          return {
            ok: false,
            status: "fetch_failed",
            reason: "The job posting returned an incomplete redirect.",
          };
        }
        if (hop === options.maxRedirects) {
          return {
            ok: false,
            status: "fetch_failed",
            reason: "Too many redirects while loading the job posting.",
          };
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, check.url);
        } catch {
          return {
            ok: false,
            status: "invalid_url",
            reason: "The job posting redirected to an invalid URL.",
          };
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      const bodyResult = await readResponseTextWithCap(response, options.maxBytes);
      if (!bodyResult.ok) {
        return { ok: false, status: bodyResult.status, reason: bodyResult.reason };
      }

      return {
        ok: true,
        finalUrl: check.url.toString(),
        status: response.status,
        headers: response.headers,
        text: bodyResult.text,
      };
    }

    return {
      ok: false,
      status: "fetch_failed",
      reason: "Too many redirects while loading the job posting.",
    };
  } catch (err) {
    if (err instanceof Error && (err.name === "AbortError" || controller.signal.aborted)) {
      return {
        ok: false,
        status: "timeout",
        reason: "Timed out while fetching the job posting. You can still paste the details below.",
      };
    }
    return {
      ok: false,
      status: "fetch_failed",
      reason: "Could not reach this job posting URL. You can still paste the details below.",
    };
  } finally {
    clearTimeout(timer);
  }
}

function humanizeSlug(slug: string): string {
  const decoded = decodeURIComponent(slug).replace(/[-_]+/g, " ").trim();
  if (!decoded) return "";
  return decoded
    .split(/\s+/)
    .map((word) => (word.length <= 2 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
    .join(" ");
}

function decodeEncodedHtmlMarkup(raw: string): string {
  if (!raw.includes("&lt;") && !raw.includes("&#60;")) return raw;
  return raw
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&");
}

function normalizeExtractedDescription(raw?: string | null): string {
  if (!raw) return "";
  return sanitizeJobDescription(decodeEncodedHtmlMarkup(raw));
}

type MatchedAtsTarget =
  | { kind: "greenhouse"; board: string; jobId: string }
  | { kind: "lever"; site: string; postingId: string; eu: boolean }
  | { kind: "ashby"; board: string; postingId: string }
  | { kind: "workable"; account: string; shortcode: string }
  | { kind: "smartrecruiters"; companyId: string; postingId: string }
  | { kind: "workday"; tenant: string; dataCenter: string; site: string; jobPath: string };

const WORKDAY_HOST_RE = /^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/i;

function matchAtsUrl(url: URL): MatchedAtsTarget | null {
  const host = url.hostname.toLowerCase();
  const segments = url.pathname
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

  // Greenhouse: boards.greenhouse.io/{board}/jobs/{id} or job-boards(.eu).greenhouse.io/{board}/jobs/{id}
  if (
    host === "boards.greenhouse.io" ||
    host === "job-boards.greenhouse.io" ||
    host === "boards.eu.greenhouse.io" ||
    host === "job-boards.eu.greenhouse.io"
  ) {
    if (segments[0] === "embed" && segments[1] === "job_app") {
      const board = url.searchParams.get("for")?.trim();
      const jobId = url.searchParams.get("token")?.trim();
      if (board && jobId) return { kind: "greenhouse", board, jobId };
    }
    const jobsIndex = segments.findIndex((s) => s.toLowerCase() === "jobs");
    if (jobsIndex >= 1 && segments[jobsIndex + 1]) {
      return {
        kind: "greenhouse",
        board: segments[jobsIndex - 1],
        jobId: segments[jobsIndex + 1],
      };
    }
    return null;
  }

  // Lever: jobs.lever.co/{site}/{postingId} or jobs.eu.lever.co/{site}/{postingId}
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    if (segments.length >= 2) {
      return {
        kind: "lever",
        site: segments[0],
        postingId: segments[1],
        eu: host === "jobs.eu.lever.co",
      };
    }
    return null;
  }

  // Ashby: jobs.ashbyhq.com/{board}/{postingId}
  if (host === "jobs.ashbyhq.com") {
    if (segments.length >= 2) {
      return {
        kind: "ashby",
        board: segments[0],
        postingId: segments[1],
      };
    }
    return null;
  }

  // Workable: apply.workable.com/{account}/j/{shortcode}
  if (host === "apply.workable.com") {
    if (segments.length >= 3 && segments[1].toLowerCase() === "j") {
      return {
        kind: "workable",
        account: segments[0],
        shortcode: segments[2],
      };
    }
    return null;
  }

  // SmartRecruiters: jobs.smartrecruiters.com/{companyId}/{postingId}(-slug)
  if (host === "jobs.smartrecruiters.com") {
    if (segments.length >= 2) {
      const rawId = segments[1];
      const numericPrefix = rawId.match(/^(\d+)(?:-|$)/);
      return {
        kind: "smartrecruiters",
        companyId: segments[0],
        postingId: numericPrefix ? numericPrefix[1] : rawId,
      };
    }
    return null;
  }

  // Workday: {tenant}.{wdN}.myworkdayjobs.com/(locale/)?{site}/job/...
  const wdHost = host.match(WORKDAY_HOST_RE);
  if (wdHost) {
    const jobIdx = segments.findIndex((s) => s.toLowerCase() === "job");
    if (jobIdx >= 1 && jobIdx < segments.length - 1) {
      const site = segments[jobIdx - 1];
      const jobPath = segments.slice(jobIdx).join("/");
      if (site && jobPath) {
        return {
          kind: "workday",
          tenant: wdHost[1],
          dataCenter: wdHost[2].toLowerCase(),
          site,
          jobPath,
        };
      }
    }
  }

  return null;
}

async function extractFromAtsApi(
  target: MatchedAtsTarget,
  originalUrl: string,
  fetchOpts: {
    fetchImpl: typeof fetch;
    dnsLookup: DnsResolver;
    timeoutMs: number;
    maxBytes: number;
    maxRedirects: number;
    now: Date;
  }
): Promise<UrlExtractionResult> {
  const safeJsonFetch = async (apiUrl: string) => {
    const res = await safeFetchText(apiUrl, {
      ...fetchOpts,
      accept: "application/json",
    });
    if (!res.ok) return { ok: false as const, error: res };
    if (res.status < 200 || res.status >= 300) {
      return {
        ok: false as const,
        error: {
          ok: false as const,
          status: "fetch_failed" as const,
          reason: `ATS API returned HTTP ${res.status}.`,
        },
      };
    }
    try {
      return { ok: true as const, data: JSON.parse(res.text) as Record<string, unknown> };
    } catch {
      return {
        ok: false as const,
        error: {
          ok: false as const,
          status: "fetch_failed" as const,
          reason: "ATS API returned invalid JSON.",
        },
      };
    }
  };

  if (target.kind === "greenhouse") {
    const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(target.board)}/jobs/${encodeURIComponent(target.jobId)}`;
    const res = await safeJsonFetch(apiUrl);
    if (!res.ok) return { status: res.error.status, reason: res.error.reason, url: originalUrl };

    const d = res.data;
    const title = typeof d.title === "string" ? d.title.trim() : "";
    const description = normalizeExtractedDescription(typeof d.content === "string" ? d.content : "");
    if (!title || !description) {
      return { status: "no_job_data", reason: "Greenhouse response lacked job title or description.", url: originalUrl };
    }
    const locationObj = d.location as { name?: string } | null | undefined;
    return {
      status: "extracted",
      job: {
        title,
        company:
          typeof d.company_name === "string" && d.company_name.trim()
            ? d.company_name.trim()
            : humanizeSlug(target.board),
        location: typeof locationObj?.name === "string" ? locationObj.name.trim() : "",
        url: typeof d.absolute_url === "string" && d.absolute_url.trim() ? d.absolute_url.trim() : originalUrl,
        postedAt: parsePostedDateToIso(
          (typeof d.first_published === "string" ? d.first_published : null) ??
            (typeof d.updated_at === "string" ? d.updated_at : null),
          fetchOpts.now
        ),
        description,
        sourceKind: "greenhouse",
      },
    };
  }

  if (target.kind === "lever") {
    const apiHost = target.eu ? "api.eu.lever.co" : "api.lever.co";
    const apiUrl = `https://${apiHost}/v0/postings/${encodeURIComponent(target.site)}/${encodeURIComponent(target.postingId)}`;
    const res = await safeJsonFetch(apiUrl);
    if (!res.ok) return { status: res.error.status, reason: res.error.reason, url: originalUrl };

    const d = res.data as {
      text?: string;
      hostedUrl?: string;
      createdAt?: number;
      categories?: { location?: string; allLocations?: string[] };
      description?: string;
      descriptionBody?: string;
      additional?: string;
      lists?: Array<{ text?: string; content?: string }>;
    };
    const title = typeof d.text === "string" ? d.text.trim() : "";
    const parts: string[] = [];
    if (d.description) parts.push(d.description);
    else if (d.descriptionBody) parts.push(d.descriptionBody);
    for (const list of d.lists ?? []) {
      if (list.text || list.content) {
        parts.push(`${list.text ? `<h3>${list.text}</h3>` : ""}<ul>${list.content ?? ""}</ul>`);
      }
    }
    if (d.additional) parts.push(d.additional);
    const description = normalizeExtractedDescription(parts.join("\n"));
    if (!title || !description) {
      return { status: "no_job_data", reason: "Lever response lacked job title or description.", url: originalUrl };
    }
    const cats = d.categories ?? {};
    const location = cats.allLocations?.length ? cats.allLocations.join("; ") : (cats.location ?? "");
    const postedAt =
      typeof d.createdAt === "number" && Number.isFinite(d.createdAt)
        ? new Date(d.createdAt).toISOString()
        : null;

    return {
      status: "extracted",
      job: {
        title,
        company: humanizeSlug(target.site),
        location: location.trim(),
        url: d.hostedUrl?.trim() || originalUrl,
        postedAt,
        description,
        sourceKind: "lever",
      },
    };
  }

  if (target.kind === "ashby") {
    const apiUrl = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(target.board)}?includeCompensation=false`;
    const res = await safeJsonFetch(apiUrl);
    if (!res.ok) return { status: res.error.status, reason: res.error.reason, url: originalUrl };

    const d = res.data as {
      organizationName?: string;
      jobs?: Array<{
        id?: string;
        title?: string;
        location?: string | null;
        publishedAt?: string | null;
        jobUrl?: string | null;
        applyUrl?: string | null;
        descriptionHtml?: string | null;
        descriptionPlain?: string | null;
      }>;
    };
    const jobs = Array.isArray(d.jobs) ? d.jobs : [];
    const match = jobs.find(
      (j) =>
        j.id === target.postingId ||
        (typeof j.jobUrl === "string" && j.jobUrl.includes(target.postingId))
    );
    if (!match) {
      return { status: "no_job_data", reason: "Could not find this Ashby job posting on the public board.", url: originalUrl };
    }
    const title = typeof match.title === "string" ? match.title.trim() : "";
    const description = normalizeExtractedDescription(match.descriptionHtml ?? match.descriptionPlain ?? "");
    if (!title || !description) {
      return { status: "no_job_data", reason: "Ashby response lacked job title or description.", url: originalUrl };
    }
    return {
      status: "extracted",
      job: {
        title,
        company: d.organizationName?.trim() || humanizeSlug(target.board),
        location: match.location?.trim() || "",
        url: match.jobUrl?.trim() || match.applyUrl?.trim() || originalUrl,
        postedAt: parsePostedDateToIso(match.publishedAt ?? null, fetchOpts.now),
        description,
        sourceKind: "ashby",
      },
    };
  }

  if (target.kind === "workable") {
    const apiUrl = `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(target.account)}?details=true`;
    const res = await safeJsonFetch(apiUrl);
    if (!res.ok) return { status: res.error.status, reason: res.error.reason, url: originalUrl };

    const d = res.data as {
      name?: string;
      jobs?: Array<{
        title?: string;
        shortcode?: string;
        published_on?: string;
        created_at?: string;
        url?: string;
        city?: string;
        state?: string;
        country?: string;
        telecommuting?: boolean;
        locations?: Array<{ city?: string; region?: string; country?: string; hidden?: boolean }>;
        description?: string;
      }>;
    };
    const jobs = Array.isArray(d.jobs) ? d.jobs : [];
    const match = jobs.find(
      (j) => typeof j.shortcode === "string" && j.shortcode.toLowerCase() === target.shortcode.toLowerCase()
    );
    if (!match) {
      return { status: "no_job_data", reason: "Could not find this Workable job posting.", url: originalUrl };
    }
    const title = typeof match.title === "string" ? match.title.trim() : "";
    const description = normalizeExtractedDescription(match.description ?? "");
    if (!title || !description) {
      return { status: "no_job_data", reason: "Workable response lacked job title or description.", url: originalUrl };
    }
    const visibleLocs = (match.locations ?? [])
      .filter((loc) => !loc.hidden)
      .map((loc) => [loc.city, loc.region, loc.country].filter(Boolean).join(", "))
      .filter(Boolean);
    const primaryLoc = [match.city, match.state, match.country].filter(Boolean).join(", ");
    const location =
      visibleLocs.length > 0
        ? visibleLocs.join("; ")
        : primaryLoc || (match.telecommuting ? "Remote" : "");

    return {
      status: "extracted",
      job: {
        title,
        company: d.name?.trim() || humanizeSlug(target.account),
        location,
        url: match.url?.trim() || originalUrl,
        postedAt: parsePostedDateToIso(match.published_on ?? match.created_at ?? null, fetchOpts.now),
        description,
        sourceKind: "workable",
      },
    };
  }

  if (target.kind === "smartrecruiters") {
    const apiUrl = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(target.companyId)}/postings/${encodeURIComponent(target.postingId)}`;
    const res = await safeJsonFetch(apiUrl);
    if (!res.ok) return { status: res.error.status, reason: res.error.reason, url: originalUrl };

    const d = res.data as {
      name?: string;
      postingUrl?: string;
      releasedDate?: string | null;
      company?: { name?: string };
      location?: { fullLocation?: string; city?: string; region?: string; country?: string; remote?: boolean };
      jobAd?: { sections?: Record<string, { title?: string; text?: string }> };
    };
    const title = typeof d.name === "string" ? d.name.trim() : "";
    const sections = d.jobAd?.sections ?? {};
    const html = Object.values(sections)
      .filter((s) => Boolean(s?.text))
      .map((s) => (s.title ? `<h3>${s.title}</h3>\n${s.text}` : String(s.text)))
      .join("\n");
    const description = normalizeExtractedDescription(html);
    if (!title || !description) {
      return { status: "no_job_data", reason: "SmartRecruiters response lacked job title or description.", url: originalUrl };
    }
    const loc = d.location;
    const location =
      loc?.fullLocation?.trim() ||
      [loc?.city, loc?.region, loc?.country?.toUpperCase()].filter(Boolean).join(", ") ||
      (loc?.remote ? "Remote" : "");

    return {
      status: "extracted",
      job: {
        title,
        company: d.company?.name?.trim() || humanizeSlug(target.companyId),
        location,
        url: d.postingUrl?.trim() || originalUrl,
        postedAt: parsePostedDateToIso(d.releasedDate ?? null, fetchOpts.now),
        description,
        sourceKind: "smartrecruiters",
      },
    };
  }

  // Workday public CXS detail API
  const apiUrl = `https://${target.tenant}.${target.dataCenter}.myworkdayjobs.com/wday/cxs/${encodeURIComponent(target.tenant)}/${encodeURIComponent(target.site)}/${target.jobPath}`;
  const res = await safeJsonFetch(apiUrl);
  if (!res.ok) return { status: res.error.status, reason: res.error.reason, url: originalUrl };

  const info = (res.data as {
    hiringOrganization?: { name?: string };
    jobPostingInfo?: {
      title?: string;
      location?: string;
      additionalLocations?: string[];
      startDate?: string | null;
      postedOn?: string | null;
      externalUrl?: string | null;
      jobDescription?: string | null;
    };
  }).jobPostingInfo;
  const hiringOrg = (res.data as { hiringOrganization?: { name?: string } }).hiringOrganization;
  const title = info?.title?.trim() ?? "";
  const description = normalizeExtractedDescription(info?.jobDescription ?? "");
  if (!title || !description) {
    return { status: "no_job_data", reason: "Workday response lacked job title or description.", url: originalUrl };
  }
  const location =
    info?.location?.trim() ||
    (Array.isArray(info?.additionalLocations) ? info.additionalLocations.join("; ") : "");

  return {
    status: "extracted",
    job: {
      title,
      company: hiringOrg?.name?.trim() || humanizeSlug(target.tenant),
      location,
      url: info?.externalUrl?.trim() || originalUrl,
      postedAt:
        parsePostedDateToIso(info?.startDate ?? null, fetchOpts.now) ??
        parsePostedDateToIso(info?.postedOn ?? null, fetchOpts.now),
      description,
      sourceKind: "workday",
    },
  };
}

const BOT_BLOCKED_PORTALS: Array<{ suffix: string; label: string }> = [
  { suffix: "linkedin.com", label: "LinkedIn" },
  { suffix: "indeed.com", label: "Indeed" },
  { suffix: "indeed.mx", label: "Indeed" },
  { suffix: "glassdoor.com", label: "Glassdoor" },
  { suffix: "glassdoor.com.mx", label: "Glassdoor" },
  { suffix: "ziprecruiter.com", label: "ZipRecruiter" },
  { suffix: "occ.com.mx", label: "OCCMundial" },
  { suffix: "computrabajo.com", label: "Computrabajo" },
  { suffix: "computrabajo.com.mx", label: "Computrabajo" },
];

function detectBlockedPortal(hostname: string): string | null {
  const lower = hostname.toLowerCase().replace(/\.$/, "");
  for (const portal of BOT_BLOCKED_PORTALS) {
    if (lower === portal.suffix || lower.endsWith(`.${portal.suffix}`)) {
      return portal.label;
    }
  }
  return null;
}

function isBotChallengeResponse(status: number, headers: Headers, body: string): boolean {
  if (status === 401 || status === 403 || status === 429) {
    return true;
  }
  const cfMitigated = (headers.get("cf-mitigated") ?? "").toLowerCase();
  if (cfMitigated.includes("challenge")) return true;

  if (status === 503 || status === 200) {
    const sample = body.slice(0, 8000).toLowerCase();
    if (
      sample.includes("just a moment...") ||
      sample.includes("attention required! | cloudflare") ||
      sample.includes("enable javascript and cookies to continue") ||
      sample.includes("cf-browser-verification") ||
      sample.includes("checking your browser before accessing") ||
      sample.includes("ddos-guard") ||
      sample.includes("datadome") ||
      sample.includes("perimeterx")
    ) {
      return true;
    }
  }
  return false;
}

function decodeHtmlAttributeEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .trim();
}

function hasJobPostingType(typeField: unknown): boolean {
  if (typeof typeField === "string") {
    return typeField.toLowerCase().replace(/^schema:/, "") === "jobposting";
  }
  if (Array.isArray(typeField)) {
    return typeField.some((entry) => hasJobPostingType(entry));
  }
  return false;
}

function findJobPostingNode(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findJobPostingNode(item);
      if (found) return found;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  if (hasJobPostingType(record["@type"])) {
    return record;
  }

  if (Array.isArray(record["@graph"])) {
    const found = findJobPostingNode(record["@graph"]);
    if (found) return found;
  }

  return null;
}

function formatSchemaAddress(loc: unknown): string {
  if (!loc) return "";
  if (typeof loc === "string") return loc.trim();
  if (Array.isArray(loc)) {
    const formatted = loc.map(formatSchemaAddress).filter(Boolean);
    return Array.from(new Set(formatted)).join("; ");
  }
  if (typeof loc !== "object") return "";
  const obj = loc as Record<string, unknown>;
  if (obj.address) {
    return formatSchemaAddress(obj.address);
  }
  const locality = typeof obj.addressLocality === "string" ? obj.addressLocality.trim() : "";
  const region = typeof obj.addressRegion === "string" ? obj.addressRegion.trim() : "";
  const countryRaw = obj.addressCountry;
  const country =
    typeof countryRaw === "string"
      ? countryRaw.trim()
      : countryRaw && typeof countryRaw === "object" && typeof (countryRaw as { name?: unknown }).name === "string"
        ? String((countryRaw as { name: string }).name).trim()
        : "";
  const parts = [locality, region, country].filter(Boolean);
  if (parts.length > 0) return parts.join(", ");
  return typeof obj.name === "string" ? obj.name.trim() : "";
}

function extractJobPostingFromJsonLd(
  html: string,
  pageUrl: string,
  now: Date
): ExtractedJobData | null {
  const scriptRe = /<script\b[^>]*type\s*=\s*(?:"application\/ld\+json[^"]*"|'application\/ld\+json[^']*'|application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  while ((match = scriptRe.exec(html)) !== null) {
    const rawJson = match[1].trim();
    if (!rawJson) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      continue;
    }

    const node = findJobPostingNode(parsed);
    if (!node) continue;

    const title =
      typeof node.title === "string"
        ? node.title.trim()
        : typeof node.name === "string"
          ? node.name.trim()
          : "";
    const rawDescription = typeof node.description === "string" ? node.description : "";
    const description = normalizeExtractedDescription(rawDescription);
    if (!title || !description) continue;

    const org = node.hiringOrganization;
    let company = "";
    if (typeof org === "string") {
      company = org.trim();
    } else if (org && typeof org === "object" && typeof (org as { name?: unknown }).name === "string") {
      company = String((org as { name: string }).name).trim();
    }

    const baseLocation =
      formatSchemaAddress(node.jobLocation) ||
      formatSchemaAddress(node.applicantLocationRequirements);
    const isRemote =
      typeof node.jobLocationType === "string" &&
      node.jobLocationType.toUpperCase() === "TELECOMMUTE";
    const location =
      isRemote && baseLocation && !/remote/i.test(baseLocation)
        ? `${baseLocation} (Remote)`
        : baseLocation || (isRemote ? "Remote" : "");

    const datePosted = typeof node.datePosted === "string" ? node.datePosted : null;

    return {
      title: decodeHtmlAttributeEntities(title),
      company: decodeHtmlAttributeEntities(company),
      location: decodeHtmlAttributeEntities(location),
      url: typeof node.url === "string" && node.url.startsWith("https://") ? node.url.trim() : pageUrl,
      postedAt: parsePostedDateToIso(datePosted, now),
      description,
      sourceKind: "jsonld",
    };
  }

  return null;
}

function readMetaContent(html: string, attrName: "property" | "name", attrValue: string): string {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(
      `<meta\\b[^>]*${attrName}\\s*=\\s*["']${escaped}["'][^>]*content\\s*=\\s*["']([^"']*)["'][^>]*>`,
      "i"
    ),
    new RegExp(
      `<meta\\b[^>]*content\\s*=\\s*["']([^"']*)["'][^>]*${attrName}\\s*=\\s*["']${escaped}["'][^>]*>`,
      "i"
    ),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) return decodeHtmlAttributeEntities(m[1]);
  }
  return "";
}

function extractJobFromOpenGraph(html: string, pageUrl: string): ExtractedJobData | null {
  const ogTitle =
    readMetaContent(html, "property", "og:title") ||
    readMetaContent(html, "name", "twitter:title");
  const titleTagMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = ogTitle || (titleTagMatch?.[1] ? decodeHtmlAttributeEntities(titleTagMatch[1]) : "");

  const description =
    readMetaContent(html, "property", "og:description") ||
    readMetaContent(html, "name", "description") ||
    readMetaContent(html, "name", "twitter:description");

  if (!title || !description) return null;

  const company = readMetaContent(html, "property", "og:site_name");

  return {
    title,
    company,
    location: "",
    url: pageUrl,
    postedAt: null,
    description: normalizeExtractedDescription(description),
    sourceKind: "opengraph",
  };
}

export async function extractJobFromUrl(
  rawUrl: string,
  options: ExtractJobFromUrlOptions = {}
): Promise<UrlExtractionResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const dnsLookup = options.dnsLookup ?? defaultDnsResolver;
  const timeoutMs = options.timeoutMs ?? DEFAULT_EXTRACTOR_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_EXTRACTOR_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_EXTRACTOR_MAX_REDIRECTS;
  const now = options.now ?? new Date();

  if (typeof rawUrl !== "string") {
    return { status: "invalid_url", reason: "Please enter a valid HTTPS job posting URL." };
  }

  const initialCheck = await validatePublicHttpsUrl(rawUrl, dnsLookup);
  if (!initialCheck.ok) {
    return { status: initialCheck.status, reason: initialCheck.reason };
  }

  const normalizedUrl = initialCheck.url.toString();

  // Fast graceful fallback for portals known to block server-side fetches
  const blockedPortal = detectBlockedPortal(initialCheck.url.hostname);
  if (blockedPortal) {
    return {
      status: "blocked",
      url: normalizedUrl,
      reason: `${blockedPortal} blocks automated fetching. Your link is pre-filled below—paste the title, company, and description to save this Manual Job Entry.`,
    };
  }

  // 1. Official public ATS JSON APIs first
  const atsTarget = matchAtsUrl(initialCheck.url);
  if (atsTarget) {
    return extractFromAtsApi(atsTarget, normalizedUrl, {
      fetchImpl,
      dnsLookup,
      timeoutMs,
      maxBytes,
      maxRedirects,
      now,
    });
  }

  // 2. SSRF-hardened HTML fetch -> JSON-LD schema.org/JobPosting -> OpenGraph fallback
  const fetched = await safeFetchText(normalizedUrl, {
    fetchImpl,
    dnsLookup,
    timeoutMs,
    maxBytes,
    maxRedirects,
  });

  if (!fetched.ok) {
    return { status: fetched.status, reason: fetched.reason, url: normalizedUrl };
  }

  // Check if a redirect landed on a known bot-blocked portal
  try {
    const finalParsed = new URL(fetched.finalUrl);
    const redirectedBlocked = detectBlockedPortal(finalParsed.hostname);
    if (redirectedBlocked) {
      return {
        status: "blocked",
        url: normalizedUrl,
        reason: `${redirectedBlocked} blocks automated fetching. Your link is pre-filled below—paste the title, company, and description to save this Manual Job Entry.`,
      };
    }
  } catch {
    // ignore
  }

  if (isBotChallengeResponse(fetched.status, fetched.headers, fetched.text)) {
    return {
      status: "blocked",
      url: normalizedUrl,
      reason:
        "This employer page blocks automated fetching (bot protection or sign-in required). Your link is pre-filled below—paste the job details to save this Manual Job Entry.",
    };
  }

  if (fetched.status < 200 || fetched.status >= 300) {
    return {
      status: "fetch_failed",
      url: normalizedUrl,
      reason: `Could not read this page (HTTP ${fetched.status}). Your link is pre-filled below for manual paste.`,
    };
  }

  const fromJsonLd = extractJobPostingFromJsonLd(fetched.text, fetched.finalUrl, now);
  if (fromJsonLd) {
    return { status: "extracted", job: fromJsonLd };
  }

  const fromOg = extractJobFromOpenGraph(fetched.text, fetched.finalUrl);
  if (fromOg) {
    return { status: "extracted", job: fromOg };
  }

  return {
    status: "no_job_data",
    reason:
      "We couldn't find structured Job Posting metadata on this page. Your link is pre-filled below—paste the job details to save it.",
    url: fetched.finalUrl,
  };
}
