const DUMMY_ORIGIN = "https://flowfru.local";
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const DISALLOWED_NEXT_PREFIXES = ["/login", "/signup", "/auth/"];

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  missing_credentials: "Please enter both your email and password.",
  invalid_credentials:
    "Please enter a valid email and a password of at least 8 characters.",
  oauth_code_missing: "Google sign-in did not complete. Please try again.",
  oauth_failed: "Unable to start Google sign-in. Please try again.",
  signup_failed: "Could not create your account. Please try again.",
  session_expired: "Your session expired. Please sign in again.",
};

/**
 * Validates that a requested post-auth `next` path is a safe internal relative URL.
 * Rejects protocol-relative URLs, external origins, backslashes, control characters,
 * bare IDs, and auth routes that could cause redirect loops.
 */
export function sanitizeNextPath(raw?: string | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return undefined;
  if (trimmed.includes("\\") || CONTROL_CHAR_RE.test(trimmed)) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed, DUMMY_ORIGIN);
  } catch {
    return undefined;
  }

  if (parsed.origin !== DUMMY_ORIGIN) return undefined;
  const normalizedPathname = parsed.pathname;
  if (
    DISALLOWED_NEXT_PREFIXES.some(
      (prefix) =>
        normalizedPathname === prefix ||
        (prefix.endsWith("/")
          ? normalizedPathname.startsWith(prefix)
          : normalizedPathname.startsWith(`${prefix}/`))
    )
  ) {
    return undefined;
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function buildJobTailorPath(jobId: string): string {
  return `/cv-customizer?jobId=${encodeURIComponent(jobId)}`;
}

export function getPublicJobTailorHref(jobId: string, isSignedIn: boolean): string {
  const targetPath = buildJobTailorPath(jobId);
  if (isSignedIn) return targetPath;
  return `/signup?next=${encodeURIComponent(targetPath)}`;
}

export function formatAuthErrorMessage(rawError?: string | null): string | null {
  if (typeof rawError !== "string") return null;
  const trimmed = rawError.trim();
  if (!trimmed) return null;
  return AUTH_ERROR_MESSAGES[trimmed] ?? trimmed;
}
