"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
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
  redirect(result.redirectTo);
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}
