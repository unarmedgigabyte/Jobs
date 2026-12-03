import { createServerClient } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";
import type { Database } from "@/lib/db-types";
import { getSupabaseEnv } from "@/lib/supabase/env";
import { handleMiddleware } from "@/lib/middleware-handler";

export async function middleware(request: NextRequest) {
  const { url, anonKey } = getSupabaseEnv();
  const response = NextResponse.next({ request });
  const supabase = createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value, options }) => {
          request.cookies.set(name, value);
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  return handleMiddleware(request, supabase, response);
}

export const config = {
  matcher: [
    "/",
    "/login",
    "/signup",
    "/jobs",
    "/jobs/:path*",
    "/dashboard/:path*",
    "/cv-customizer/:path*",
    "/memory/:path*",
    "/onboarding/:path*",
    "/profile/:path*",
    "/settings/:path*",
  ],
};
