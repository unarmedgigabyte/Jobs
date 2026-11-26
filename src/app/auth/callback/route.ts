import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/db";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const next = request.nextUrl.searchParams.get("next");
  const safeNext = next?.startsWith("/") && !next.startsWith("//") ? next : "/onboarding/resume";
  if (!code) return NextResponse.redirect(new URL("/login?error=oauth_code_missing", request.url));

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(error.message)}`, request.url));

  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      await prisma.user.upsert({
        where: { id: user.id },
        update: { email: user.email ?? "" },
        create: { id: user.id, email: user.email ?? "" },
      });
    }
  } catch (dbErr) {
    console.error("Prisma user sync error in oauth callback:", dbErr);
  }

  return NextResponse.redirect(new URL(safeNext, request.url));
}
