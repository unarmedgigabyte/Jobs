import { NextRequest, NextResponse } from "next/server";
import type { Json, TableInsert, TableRow } from "@/lib/db-types";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import { sanitizeNextPath } from "@/lib/redirect-next";

export interface AuthUserLike {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

export interface AuthFlowSupabaseClient {
  auth: {
    getUser(): Promise<{
      data: { user: AuthUserLike | null };
      error: { message: string } | null;
    }>;
    signInWithPassword(credentials: {
      email: string;
      password: string;
    }): Promise<{
      data: { user: AuthUserLike | null };
      error: { message: string } | null;
    }>;
    signInWithOAuth(options: {
      provider: "google";
      options?: { redirectTo?: string };
    }): Promise<{
      data: { url: string | null };
      error: { message: string } | null;
    }>;
    signUp(credentials: {
      email: string;
      password: string;
      options?: { data?: Record<string, unknown> };
    }): Promise<{
      data: { user: AuthUserLike | null };
      error: { message: string } | null;
    }>;
    signOut(): Promise<{ error: { message: string } | null }>;
    exchangeCodeForSession(code: string): Promise<{
      data: { user: AuthUserLike | null };
      error: { message: string } | null;
    }>;
  };
  from(table: "users"): {
    upsert(
      values: TableInsert<"users">,
      options?: { onConflict?: string }
    ): PromiseLike<{ error: { message: string } | null }>;
  };
  from(table: "profiles"): {
    select(columns?: string): {
      eq(column: "user_id", value: string): {
        maybeSingle(): PromiseLike<{
          data: Partial<TableRow<"profiles">> | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
  from(table: "onboarding_drafts"): {
    select(columns?: string): {
      eq(column: "user_id", value: string): {
        maybeSingle(): PromiseLike<{
          data: Partial<TableRow<"onboarding_drafts">> | null;
          error: { message: string } | null;
        }>;
      };
    };
    upsert(
      values: TableInsert<"onboarding_drafts">,
      options?: { onConflict?: string }
    ): PromiseLike<{ error: { message: string } | null }>;
  };
}

function buildAuthErrorRedirect(
  path: "/login" | "/signup",
  error: string,
  next?: string
): string {
  const params = new URLSearchParams();
  params.set("error", error);
  if (next) params.set("next", next);
  return `${path}?${params.toString()}`;
}

function buildOnboardingRedirect(next?: string): string {
  if (!next) return "/onboarding/resume";
  if (next.startsWith("/onboarding")) return next;
  return `/onboarding/resume?next=${encodeURIComponent(next)}`;
}

async function upsertOnboardingNext(
  supabase: AuthFlowSupabaseClient,
  userId: string,
  next: string
): Promise<void> {
  const { data: existing } = await supabase
    .from("onboarding_drafts")
    .select("draft_json")
    .eq("user_id", userId)
    .maybeSingle();

  const existingDraft =
    existing?.draft_json &&
    typeof existing.draft_json === "object" &&
    !Array.isArray(existing.draft_json)
      ? (existing.draft_json as Record<string, Json | undefined>)
      : {};

  await supabase.from("onboarding_drafts").upsert(
    {
      user_id: userId,
      draft_json: { ...existingDraft, next },
    },
    { onConflict: "user_id" }
  );
}

export async function executeLogin(
  formData: FormData | undefined,
  supabaseClient?: AuthFlowSupabaseClient
): Promise<{ redirectTo: string }> {
  const email = String(formData?.get("email") ?? "").trim();
  const password = String(formData?.get("password") ?? "");
  const safeNext = sanitizeNextPath(String(formData?.get("next") ?? ""));

  if (!email || !password) {
    return {
      redirectTo: buildAuthErrorRedirect("/login", "missing_credentials", safeNext),
    };
  }

  const supabase =
    supabaseClient ?? ((await createClient()) as unknown as AuthFlowSupabaseClient);
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    return {
      redirectTo: buildAuthErrorRedirect("/login", error.message, safeNext),
    };
  }

  return { redirectTo: safeNext ?? "/dashboard" };
}

export async function executeGoogleOAuth(
  formData: FormData | undefined,
  supabaseClient?: AuthFlowSupabaseClient,
  originOverride?: string
): Promise<{ redirectTo: string }> {
  const supabase =
    supabaseClient ?? ((await createClient()) as unknown as AuthFlowSupabaseClient);
  const origin =
    originOverride ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000";
  const safeNext = sanitizeNextPath(String(formData?.get("next") ?? ""));
  const sourcePath: "/login" | "/signup" =
    String(formData?.get("source") ?? "").trim() === "signup" ? "/signup" : "/login";
  const callbackUrl = new URL("/auth/callback", origin);
  if (safeNext) callbackUrl.searchParams.set("next", safeNext);

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callbackUrl.toString() },
  });

  if (error || !data.url) {
    return {
      redirectTo: buildAuthErrorRedirect(
        sourcePath,
        error?.message || "oauth_failed",
        safeNext
      ),
    };
  }

  return { redirectTo: data.url };
}

export async function executeSignup(
  formData: FormData | undefined,
  supabaseClient?: AuthFlowSupabaseClient
): Promise<{ redirectTo: string }> {
  const email = String(formData?.get("email") ?? "").trim();
  const password = String(formData?.get("password") ?? "");
  const fullName = String(formData?.get("name") ?? "").trim();
  const safeNext = sanitizeNextPath(String(formData?.get("next") ?? ""));

  if (!email || password.length < 8) {
    return {
      redirectTo: buildAuthErrorRedirect("/signup", "invalid_credentials", safeNext),
    };
  }

  const supabase =
    supabaseClient ?? ((await createClient()) as unknown as AuthFlowSupabaseClient);
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { full_name: fullName } },
  });
  if (error) {
    return {
      redirectTo: buildAuthErrorRedirect("/signup", error.message, safeNext),
    };
  }
  if (!data.user) {
    return {
      redirectTo: buildAuthErrorRedirect("/signup", "signup_failed", safeNext),
    };
  }

  await supabase
    .from("users")
    .upsert({ id: data.user.id, email: data.user.email ?? email }, { onConflict: "id" });

  if (safeNext) {
    await upsertOnboardingNext(supabase, data.user.id, safeNext);
  }

  return {
    redirectTo: buildOnboardingRedirect(safeNext),
  };
}

export async function executeOAuthCallback(
  searchParams: URLSearchParams,
  supabaseClient?: AuthFlowSupabaseClient
): Promise<{ redirectTo: string }> {
  const code = searchParams.get("code");
  const safeNext = sanitizeNextPath(searchParams.get("next"));
  const providerError = searchParams.get("error")?.trim();
  const providerErrorDescription = searchParams.get("error_description")?.trim();

  if (providerError) {
    return {
      redirectTo: buildAuthErrorRedirect(
        "/login",
        providerErrorDescription || providerError,
        safeNext
      ),
    };
  }

  if (!code) {
    return {
      redirectTo: buildAuthErrorRedirect("/login", "oauth_code_missing", safeNext),
    };
  }

  const supabase =
    supabaseClient ?? ((await createClient()) as unknown as AuthFlowSupabaseClient);
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return {
      redirectTo: buildAuthErrorRedirect("/login", error.message, safeNext),
    };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      redirectTo: buildAuthErrorRedirect("/login", "oauth_failed", safeNext),
    };
  }

  await supabase
    .from("users")
    .upsert({ id: user.id, email: user.email ?? "" }, { onConflict: "id" });

  const { data: profile } = await supabase
    .from("profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();

  const isOnboarded =
    user.user_metadata?.onboarding_completed === true || Boolean(profile?.id);

  if (isOnboarded) {
    return { redirectTo: safeNext ?? "/dashboard" };
  }

  if (safeNext) {
    await upsertOnboardingNext(supabase, user.id, safeNext);
  }

  return {
    redirectTo: buildOnboardingRedirect(safeNext),
  };
}

export function resolveUserInitial(input: {
  profileFullName?: string | null;
  metadataFullName?: string | null;
  email?: string | null;
}): { initial: string; displayName: string | null } {
  const candidates = [input.profileFullName, input.metadataFullName, input.email];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (!trimmed) continue;
    const firstChar = Array.from(trimmed)[0];
    if (firstChar) {
      return {
        initial: firstChar.toLocaleUpperCase(),
        displayName: trimmed,
      };
    }
  }
  return { initial: "?", displayName: null };
}

export async function loadCurrentUserInitial(
  supabaseClient?: AuthFlowSupabaseClient
): Promise<{ initial: string; displayName: string | null; isAuthenticated: boolean }> {
  const supabase =
    supabaseClient ?? ((await createClient()) as unknown as AuthFlowSupabaseClient);
  const {
    data: { user },
  } = await getRequestAuthUser(supabase);

  if (!user) {
    return { initial: "?", displayName: null, isAuthenticated: false };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("user_id", user.id)
    .maybeSingle();

  const metadataFullName =
    typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name
      : typeof user.user_metadata?.name === "string"
        ? user.user_metadata.name
        : null;

  return {
    ...resolveUserInitial({
      profileFullName: profile?.full_name ?? null,
      metadataFullName,
      email: user.email ?? null,
    }),
    isAuthenticated: true,
  };
}

export async function handleAuthCallback(
  request: NextRequest,
  supabase?: AuthFlowSupabaseClient
): Promise<NextResponse> {
  const result = await executeOAuthCallback(request.nextUrl.searchParams, supabase);
  return NextResponse.redirect(new URL(result.redirectTo, request.url));
}
