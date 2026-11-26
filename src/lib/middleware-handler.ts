import { NextRequest, NextResponse } from "next/server";
import { sanitizeNextPath } from "@/lib/redirect-next";
import type { SessionAuthSupabaseClient } from "@/lib/api-auth";

const PROTECTED_PREFIXES = ["/dashboard", "/cv-customizer", "/onboarding", "/profile"];
const AUTH_PAGES = ["/", "/login", "/signup"];

export async function handleMiddleware(
  request: NextRequest,
  supabase: SessionAuthSupabaseClient,
  baseResponse?: NextResponse
): Promise<NextResponse> {
  const response = baseResponse ?? NextResponse.next({ request });
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const pathname = request.nextUrl.pathname;
  const isProtected = PROTECTED_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix)
  );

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
