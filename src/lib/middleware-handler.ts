import { NextRequest, NextResponse } from "next/server";
import { sanitizeNextPath } from "@/lib/redirect-next";
import type { SessionAuthSupabaseClient } from "@/lib/api-auth";

const PROTECTED_PREFIXES = [
  "/dashboard/",
  "/cv-customizer",
  "/memory",
  "/onboarding",
  "/profile",
  "/settings",
];
const AUTH_PAGES = ["/", "/login", "/signup"];

function isProtectedWorkspacePath(pathname: string): boolean {
  // `/dashboard` exact is accessible in Guest Preview mode; sub-routes like `/dashboard/add-job` remain protected.
  if (pathname === "/dashboard") return false;
  return PROTECTED_PREFIXES.some((prefix) =>
    prefix.endsWith("/")
      ? pathname.startsWith(prefix)
      : pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function buildLegacyJobsRedirectUrl(request: NextRequest): URL | null {
  const pathname = request.nextUrl.pathname;
  if (pathname !== "/jobs" && !pathname.startsWith("/jobs/")) {
    return null;
  }

  const targetUrl = request.nextUrl.clone();
  targetUrl.pathname = "/dashboard";

  if (pathname.startsWith("/jobs/")) {
    const rawSegment = pathname.slice("/jobs/".length).split("/")[0]?.trim();
    if (rawSegment && !targetUrl.searchParams.has("jobId")) {
      try {
        targetUrl.searchParams.set("jobId", decodeURIComponent(rawSegment));
      } catch {
        targetUrl.searchParams.set("jobId", rawSegment);
      }
    }
  }

  return targetUrl;
}

export async function handleMiddleware(
  request: NextRequest,
  supabase: SessionAuthSupabaseClient,
  baseResponse?: NextResponse
): Promise<NextResponse> {
  const legacyRedirect = buildLegacyJobsRedirectUrl(request);
  if (legacyRedirect) {
    return NextResponse.redirect(legacyRedirect);
  }

  const response = baseResponse ?? NextResponse.next({ request });
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const pathname = request.nextUrl.pathname;
  const isProtected = isProtectedWorkspacePath(pathname);

  if (isProtected && !user) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    loginUrl.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(loginUrl);
  }

  if (user && AUTH_PAGES.includes(pathname)) {
    const safeNext =
      pathname === "/login" || pathname === "/signup"
        ? sanitizeNextPath(request.nextUrl.searchParams.get("next"))
        : undefined;
    const target = safeNext ?? "/dashboard";
    return NextResponse.redirect(new URL(target, request.url));
  }

  return response;
}
