import { NextRequest, NextResponse } from "next/server";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import {
  revokeAutoConnectedExtensionTokens,
  type ExtensionTokensSupabaseClient,
} from "@/lib/extension-tokens-handler";

export interface AccountProviderInfo {
  email: string;
  provider: string;
  providerLabel: string;
  hasPasswordAuth: boolean;
}

export interface AccountUserLike {
  id?: string;
  email?: string | null;
  app_metadata?: Record<string, unknown>;
  identities?: Array<{ provider?: string }>;
}

const PROVIDER_LABELS: Record<string, string> = {
  email: "Email & Password",
  google: "Google",
  github: "GitHub",
};

/**
 * Formats the candidate's auth provider and email for display in Account & Security.
 */
export function resolveAccountProviderInfo(
  user: AccountUserLike
): AccountProviderInfo {
  const rawProvider =
    typeof user.app_metadata?.provider === "string" && user.app_metadata.provider.trim()
      ? user.app_metadata.provider.trim().toLowerCase()
      : user.identities?.[0]?.provider?.trim().toLowerCase() || "email";

  const providersList = Array.isArray(user.app_metadata?.providers)
    ? user.app_metadata.providers.filter((p): p is string => typeof p === "string")
    : [];

  const hasPasswordAuth =
    rawProvider === "email" ||
    providersList.includes("email") ||
    Boolean(user.identities?.some((id) => id.provider === "email"));

  const providerLabel =
    PROVIDER_LABELS[rawProvider] ??
    `${rawProvider.charAt(0).toUpperCase()}${rawProvider.slice(1)}`;

  return {
    email: user.email ?? "",
    provider: rawProvider,
    providerLabel,
    hasPasswordAuth,
  };
}

export interface AccountPasswordSupabaseClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string; email?: string | null } | null };
      error: { message: string } | null;
    }>;
    updateUser: (attributes: { password?: string }) => Promise<{
      data: { user: unknown };
      error: { message: string } | null;
    }>;
    resetPasswordForEmail?: (
      email: string,
      options?: { redirectTo?: string }
    ) => Promise<{
      data?: unknown;
      error: { message: string } | null;
    }>;
  };
}

export interface AccountSignOutSupabaseClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string; email?: string | null } | null };
      error: { message: string } | null;
    }>;
    signOut: (options?: {
      scope?: "global" | "local" | "others";
    }) => Promise<{ error: { message: string } | null }>;
  };
}

/**
 * Handles password update (`mode: "change"`) and password reset email (`mode: "reset"`).
 */
export async function handleAccountPassword(
  request: NextRequest,
  deps?: { supabase?: AccountPasswordSupabaseClient }
): Promise<NextResponse> {
  const supabase =
    deps?.supabase ?? ((await createClient()) as unknown as AccountPasswordSupabaseClient);
  const {
    data: { user },
    error: authError,
  } = await getRequestAuthUser(supabase);

  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { mode?: unknown; password?: unknown; confirmPassword?: unknown };
  try {
    body = (await request.json()) as {
      mode?: unknown;
      password?: unknown;
      confirmPassword?: unknown;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (body.mode === "change") {
    const password = typeof body.password === "string" ? body.password : "";
    const confirmPassword =
      typeof body.confirmPassword === "string" ? body.confirmPassword : "";

    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters long." },
        { status: 400 }
      );
    }
    if (password !== confirmPassword) {
      return NextResponse.json(
        { error: "Passwords do not match." },
        { status: 400 }
      );
    }

    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      return NextResponse.json(
        { error: error.message || "Failed to update password." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      updated: true,
      message: "Password updated successfully.",
    });
  }

  if (body.mode === "reset") {
    if (!user.email) {
      return NextResponse.json(
        { error: "No account email is available for password reset." },
        { status: 400 }
      );
    }
    if (!supabase.auth.resetPasswordForEmail) {
      return NextResponse.json(
        { error: "Password reset is unavailable." },
        { status: 500 }
      );
    }

    const redirectTo = `${request.nextUrl.origin}/auth/callback?next=/settings`;
    const { error } = await supabase.auth.resetPasswordForEmail(user.email, {
      redirectTo,
    });
    if (error) {
      return NextResponse.json(
        { error: error.message || "Failed to send password reset email." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      sent: true,
      message: `Password reset email sent to ${user.email}.`,
    });
  }

  return NextResponse.json(
    { error: "Unsupported password action mode." },
    { status: 400 }
  );
}

/**
 * Signs the candidate out across all active sessions/devices using global scope.
 */
export async function handleSignOutAllDevices(
  _request: NextRequest,
  deps?: { supabase?: AccountSignOutSupabaseClient }
): Promise<NextResponse> {
  const supabase =
    deps?.supabase ?? ((await createClient()) as unknown as AccountSignOutSupabaseClient);
  const {
    data: { user },
    error: authError,
  } = await getRequestAuthUser(supabase);

  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await revokeAutoConnectedExtensionTokens(
    supabase as unknown as ExtensionTokensSupabaseClient,
    user.id
  ).catch(() => null);

  const { error } = await supabase.auth.signOut({ scope: "global" });
  if (error) {
    return NextResponse.json(
      { error: error.message || "Failed to sign out of all devices." },
      { status: 500 }
    );
  }

  return NextResponse.json({ signedOut: true });
}
