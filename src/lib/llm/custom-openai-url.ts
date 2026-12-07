import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedIpAddress } from "@/lib/job-url-extractor";

export const DEFAULT_OMNIROUTE_BASE_URL = "http://localhost:20128/v1";

export type CustomOpenAiDnsLookup = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

export interface ValidateCustomOpenAiUrlOptions {
  isProduction?: boolean;
  dnsLookup?: CustomOpenAiDnsLookup;
}

export type CustomOpenAiUrlValidationResult =
  | { ok: true; baseUrl: string; isLocalhost: boolean }
  | { ok: false; error: string };

const LOCALHOST_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

export function isProductionDeployment(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return (
    env.NODE_ENV === "production" ||
    Boolean(env.VERCEL) ||
    Boolean(env.VERCEL_ENV)
  );
}

function isLocalhostHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, "");
  return LOCALHOST_HOSTNAMES.has(lower);
}

function isBlockedPrivateHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, "");
  if (!lower) return true;
  if (BLOCKED_HOSTNAMES.has(lower)) return true;
  return (
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".arpa")
  );
}

/**
 * Validates and normalizes a Custom OpenAI-Compatible gateway Base URL.
 * - Local development: allows `http://localhost:*` / `http://127.0.0.1:*` / `http://[::1]:*`
 *   and public `https://` endpoints.
 * - Hosted production: strictly enforces `https://` and rejects localhost,
 *   private/loopback/metadata IPs, and DNS records resolving to private IPs.
 */
export async function validateCustomOpenAiBaseUrl(
  rawUrl: unknown,
  options: ValidateCustomOpenAiUrlOptions = {}
): Promise<CustomOpenAiUrlValidationResult> {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return {
      ok: false,
      error: `Base URL is required (e.g. ${DEFAULT_OMNIROUTE_BASE_URL} for local OmniRoute or https://your-gateway.example.com/v1).`,
    };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > 512) {
    return { ok: false, error: "Base URL must be 512 characters or fewer." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Please enter a valid Base URL." };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Base URL must not contain embedded credentials.",
    };
  }

  if (parsed.search || parsed.hash) {
    return {
      ok: false,
      error: "Base URL must not include query parameters or URL fragments.",
    };
  }

  const isProd = options.isProduction ?? isProductionDeployment();
  const isLocalHost = isLocalhostHostname(parsed.hostname);

  if (isProd) {
    if (parsed.protocol !== "https:") {
      return {
        ok: false,
        error:
          "Hosted deployments require an HTTPS Base URL (http://localhost is only permitted in local development).",
      };
    }
    if (isLocalHost || isBlockedPrivateHostname(parsed.hostname)) {
      return {
        ok: false,
        error:
          "Localhost and private/internal hostnames are blocked in hosted deployments.",
      };
    }
  } else {
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return {
        ok: false,
        error: "Base URL must use http:// (localhost only) or https://.",
      };
    }
    if (parsed.protocol === "http:" && !isLocalHost) {
      return {
        ok: false,
        error:
          "Plain HTTP is only allowed for localhost / 127.0.0.1 in local development. Use HTTPS for remote gateways.",
      };
    }
    if (!isLocalHost && isBlockedPrivateHostname(parsed.hostname)) {
      return {
        ok: false,
        error: "Private or internal metadata hostnames are not allowed.",
      };
    }
  }

  // Enforce IP & DNS SSRF checks for any non-localhost target (and always in prod)
  if (!isLocalHost || isProd) {
    const cleanHost = parsed.hostname.replace(/^\[|\]$/g, "");
    if (isIP(cleanHost) !== 0) {
      if (isBlockedIpAddress(cleanHost)) {
        return {
          ok: false,
          error: "Private, loopback, or cloud metadata IP addresses are not allowed.",
        };
      }
    } else {
      const dnsLookup: CustomOpenAiDnsLookup =
        options.dnsLookup ??
        ((hostname) => lookup(hostname, { all: true, verbatim: true }));
      let resolved: Array<{ address: string; family: number }>;
      try {
        resolved = await dnsLookup(cleanHost);
      } catch {
        return {
          ok: false,
          error: "Could not resolve Base URL hostname.",
        };
      }
      if (!Array.isArray(resolved) || resolved.length === 0) {
        return {
          ok: false,
          error: "Base URL hostname did not resolve to any IP address.",
        };
      }
      for (const record of resolved) {
        if (isBlockedIpAddress(record.address)) {
          return {
            ok: false,
            error:
              "Base URL hostname resolves to a private, loopback, or metadata IP address.",
          };
        }
      }
    }
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  const normalizedBaseUrl = `${parsed.origin}${normalizedPath}`;
  return {
    ok: true,
    baseUrl: normalizedBaseUrl,
    isLocalhost: isLocalHost,
  };
}
