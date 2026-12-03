"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  executeGoogleOAuth,
  executeLogin,
  executeSignup,
} from "@/lib/auth-flow";
import {
  revokeAutoConnectedExtensionTokens,
  type ExtensionTokensSupabaseClient,
} from "@/lib/extension-tokens-handler";

async function resolveRequestOrigin(): Promise<string | undefined> {
  if (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL) {
    return undefined;
  }
  try {
    const reqHeaders = await headers();
    const originHeader = reqHeaders.get("origin");
    if (originHeader) return originHeader;
    const host = reqHeaders.get("x-forwarded-host") ?? reqHeaders.get("host");
    if (!host) return undefined;
    const proto = reqHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
    return `${proto}://${host}`;
  } catch {
    return undefined;
  }
}

export async function login(formData?: FormData) {
  const result = await executeLogin(formData);
  redirect(result.redirectTo);
}

export async function loginWithGoogle(formData?: FormData) {
  const originOverride = await resolveRequestOrigin();
  const result = await executeGoogleOAuth(formData, undefined, originOverride);
  redirect(result.redirectTo);
}

export async function signup(formData?: FormData) {
  const result = await executeSignup(formData);
  redirect(result.redirectTo);
}

export async function logout() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
  if (user?.id) {
    await revokeAutoConnectedExtensionTokens(
      supabase as unknown as ExtensionTokensSupabaseClient,
      user.id
    ).catch(() => null);
  }
  await supabase.auth.signOut();
  redirect("/");
}
