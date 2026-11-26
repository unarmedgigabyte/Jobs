"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { ONBOARDING_COOKIE } from "@/lib/onboarding";
import {
  executeGoogleOAuth,
  executeLogin,
  executeSignup,
} from "@/lib/auth-flow";

export async function login(formData?: FormData) {
  const result = await executeLogin(formData);
  redirect(result.redirectTo);
}

export async function loginWithGoogle(formData?: FormData) {
  const result = await executeGoogleOAuth(formData);
  redirect(result.redirectTo);
}

export async function signup(formData?: FormData) {
  const result = await executeSignup(formData);
  if (result.nextToPersist) {
    const cookieStore = await cookies();
    cookieStore.set(ONBOARDING_COOKIE, JSON.stringify({ next: result.nextToPersist }), {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production",
    });
  }
  redirect(result.redirectTo);
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}
