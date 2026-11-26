"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/db";
import { ONBOARDING_COOKIE } from "@/lib/onboarding";

function readNext(formData?: FormData) {
  const next = String(formData?.get("next") ?? "");
  return next.startsWith("/") && !next.startsWith("//") ? next : undefined;
}

export async function login(formData?: FormData) {
  const email = String(formData?.get("email") ?? "").trim();
  const password = String(formData?.get("password") ?? "");
  if (!email || !password) redirect("/login?error=missing_credentials");

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) redirect(`/login?error=${encodeURIComponent(error.message)}`);
  redirect(readNext(formData) || "/dashboard");
}

export async function loginWithGoogle(formData?: FormData) {
  const supabase = await createClient();
  const origin = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  const next = readNext(formData);
  const callbackUrl = new URL("/auth/callback", origin);
  if (next) callbackUrl.searchParams.set("next", next);

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callbackUrl.toString() },
  });
  if (error || !data.url) redirect(`/login?error=${encodeURIComponent(error?.message || "oauth_failed")}`);
  redirect(data.url);
}

export async function signup(formData?: FormData) {
  const email = String(formData?.get("email") ?? "").trim();
  const password = String(formData?.get("password") ?? "");
  if (!email || password.length < 8) redirect("/signup?error=invalid_credentials");

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: String(formData?.get("name") ?? "").trim() } },
  });
  if (error) redirect(`/signup?error=${encodeURIComponent(error.message)}`);
  if (!data.user) redirect("/signup?error=signup_failed");

  await prisma.user.upsert({
    where: { id: data.user.id },
    update: {},
    create: { id: data.user.id, email },
  });

  const next = readNext(formData);
  if (next) {
    const cookieStore = await cookies();
    cookieStore.set(ONBOARDING_COOKIE, JSON.stringify({ next }), {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production",
    });
  }
  redirect("/onboarding/resume");
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}