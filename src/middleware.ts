import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth";

// Gates the authenticated workspace (job feed, CV customizer,
// applications) and the onboarding wizard — the latter added so a
// signed-out visitor can't jump straight to e.g. /onboarding/eeo by
// typing the URL. Everything else — the marketing page, /jobs search
// and job detail, /login, /signup — stays public. Signed-out visitors
// hitting a protected route are bounced to /login instead of seeing a
// broken/empty page.
const PROTECTED_PREFIXES = ["/dashboard", "/cv-customizer", "/applications", "/onboarding"];

export function middleware(request: NextRequest) {
  const isProtected = PROTECTED_PREFIXES.some((prefix) =>
    request.nextUrl.pathname.startsWith(prefix)
  );

  if (!isProtected) {
    return NextResponse.next();
  }

  const hasSession = request.cookies.has(SESSION_COOKIE);
  if (!hasSession) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/cv-customizer/:path*",
    "/applications/:path*",
    "/onboarding/:path*",
  ],
};
