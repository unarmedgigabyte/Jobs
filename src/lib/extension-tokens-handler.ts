import { NextRequest, NextResponse } from "next/server";
import {
  getAuthenticatedUser,
  type SessionAuthSupabaseClient,
} from "@/lib/api-auth";
import type { TableInsert, TableRow } from "@/lib/db-types";
import {
  extensionJson,
  generateExtensionToken,
  mapExtensionTokenRow,
  maskEmailAddress,
  type ExtensionTokenSummary,
} from "@/lib/extension-auth";
import { createClient } from "@/lib/supabase/server";
import { runWithMissingUserRowFallback } from "@/lib/supabase/user-row-fallback";

const MAX_TOKEN_LABEL_LENGTH = 80;
const DEFAULT_TOKEN_LABEL = "Browser Extension";
export const AUTO_CONNECT_TOKEN_LABEL = "Browser Extension (Auto-Connect)";

interface DbResult<T> {
  data: T | null;
  error: { code?: string; message: string } | null;
}

interface ExtensionTokensQueryBuilder
  extends PromiseLike<DbResult<TableRow<"extension_tokens">[]>> {
  eq(column: string, value: unknown): ExtensionTokensQueryBuilder;
  is(column: string, value: null): ExtensionTokensQueryBuilder;
  order(
    column: string,
    options?: { ascending?: boolean; nullsFirst?: boolean }
  ): ExtensionTokensQueryBuilder;
  select(columns?: string): ExtensionTokensQueryBuilder;
  single(): PromiseLike<DbResult<TableRow<"extension_tokens">>>;
  maybeSingle(): PromiseLike<DbResult<TableRow<"extension_tokens">>>;
}

export interface ExtensionTokensSupabaseClient extends SessionAuthSupabaseClient {
  from(table: "users"): {
    upsert(
      values: TableInsert<"users">,
      options?: { onConflict?: string }
    ): PromiseLike<{ error: { code?: string; message: string } | null }>;
  };
  from(table: "extension_tokens"): {
    select(columns?: string): ExtensionTokensQueryBuilder;
    insert(values: TableInsert<"extension_tokens">): {
      select(columns?: string): {
        single(): PromiseLike<DbResult<TableRow<"extension_tokens">>>;
      };
    };
    update(values: Partial<TableRow<"extension_tokens">>): ExtensionTokensQueryBuilder;
  };
}

export interface ExtensionTokensDeps {
  supabase?: ExtensionTokensSupabaseClient;
  now?: () => Date;
}

async function resolveSessionSupabase(
  deps: ExtensionTokensDeps = {}
): Promise<ExtensionTokensSupabaseClient> {
  if (deps.supabase) return deps.supabase;
  return (await createClient()) as unknown as ExtensionTokensSupabaseClient;
}

function noStoreJson(body: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function sanitizeTokenLabel(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") {
    return DEFAULT_TOKEN_LABEL;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return DEFAULT_TOKEN_LABEL;
  if (trimmed.length > MAX_TOKEN_LABEL_LENGTH) return null;
  return trimmed;
}

export async function listExtensionTokensForSession(
  deps: ExtensionTokensDeps = {}
): Promise<ExtensionTokenSummary[] | null> {
  const supabase = await resolveSessionSupabase(deps);
  const user = await getAuthenticatedUser(supabase);
  if (!user) return null;

  const { data, error } = await supabase
    .from("extension_tokens")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to load Extension Tokens: ${error.message}`);
  }

  return (data ?? []).map(mapExtensionTokenRow);
}

export async function handleListExtensionTokens(
  _request: NextRequest,
  deps: ExtensionTokensDeps = {}
): Promise<NextResponse> {
  const supabase = await resolveSessionSupabase(deps);
  const user = await getAuthenticatedUser(supabase);
  if (!user) {
    return noStoreJson({ error: "Unauthorized" }, 401);
  }

  const { data, error } = await supabase
    .from("extension_tokens")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (error) {
    return noStoreJson({ error: "Failed to load Extension Tokens." }, 500);
  }

  return noStoreJson({
    tokens: (data ?? []).map(mapExtensionTokenRow),
  });
}

export async function handleCreateExtensionToken(
  request: NextRequest,
  deps: ExtensionTokensDeps = {}
): Promise<NextResponse> {
  const supabase = await resolveSessionSupabase(deps);
  const user = await getAuthenticatedUser(supabase);
  if (!user) {
    return noStoreJson({ error: "Unauthorized" }, 401);
  }

  let body: Record<string, unknown> = {};
  const rawText = await request.text();
  if (rawText.trim()) {
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return noStoreJson({ error: "Request body must be a JSON object." }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return noStoreJson({ error: "Request body must be valid JSON." }, 400);
    }
  }

  const label = sanitizeTokenLabel(body.label);
  if (label === null) {
    return noStoreJson(
      { error: `Token label must be a string up to ${MAX_TOKEN_LABEL_LENGTH} characters.` },
      400
    );
  }

  const generated = generateExtensionToken();
  const insertRow: TableInsert<"extension_tokens"> = {
    user_id: user.id,
    label,
    token_hash: generated.hash,
    token_prefix: generated.prefix,
  };

  const { result, userUpsertError } = await runWithMissingUserRowFallback(
    supabase,
    user,
    () =>
      supabase
        .from("extension_tokens")
        .insert(insertRow)
        .select("*")
        .single()
  );

  if (userUpsertError || result.error || !result.data) {
    return noStoreJson({ error: "Failed to create Extension Token." }, 500);
  }

  return noStoreJson(
    {
      token: generated.plaintext,
      tokenRecord: mapExtensionTokenRow(result.data),
    },
    201
  );
}

export async function handleRevokeExtensionToken(
  _request: NextRequest,
  tokenId: string,
  deps: ExtensionTokensDeps = {}
): Promise<NextResponse> {
  const supabase = await resolveSessionSupabase(deps);
  const user = await getAuthenticatedUser(supabase);
  if (!user) {
    return noStoreJson({ error: "Unauthorized" }, 401);
  }

  const trimmedId = tokenId.trim();
  if (!trimmedId) {
    return noStoreJson({ error: "Token ID is required." }, 400);
  }

  const { data: existing, error: lookupError } = await supabase
    .from("extension_tokens")
    .select("*")
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (lookupError) {
    return noStoreJson({ error: "Failed to revoke Extension Token." }, 500);
  }
  if (!existing) {
    return noStoreJson({ error: "Extension Token not found." }, 404);
  }

  if (existing.revoked_at) {
    return noStoreJson({
      revoked: true,
      tokenRecord: mapExtensionTokenRow(existing),
    });
  }

  const revokedAt = (deps.now ? deps.now() : new Date()).toISOString();
  const { data: updated, error: updateError } = await supabase
    .from("extension_tokens")
    .update({ revoked_at: revokedAt })
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (updateError || !updated) {
    return noStoreJson({ error: "Failed to revoke Extension Token." }, 500);
  }

  return noStoreJson({
    revoked: true,
    tokenRecord: mapExtensionTokenRow(updated),
  });
}

export async function handlePostExtensionAutoConnect(
  request: NextRequest,
  deps: ExtensionTokensDeps = {}
): Promise<NextResponse> {
  const supabase = await resolveSessionSupabase(deps);
  const user = await getAuthenticatedUser(supabase);
  if (!user) {
    return extensionJson(
      request,
      { connected: false, error: "Not signed in to FlowFRU." },
      401
    );
  }

  const generated = generateExtensionToken();
  const insertRow: TableInsert<"extension_tokens"> = {
    user_id: user.id,
    label: AUTO_CONNECT_TOKEN_LABEL,
    token_hash: generated.hash,
    token_prefix: generated.prefix,
  };

  const { result, userUpsertError } = await runWithMissingUserRowFallback(
    supabase,
    user,
    () =>
      supabase
        .from("extension_tokens")
        .insert(insertRow)
        .select("*")
        .single()
  );

  if (userUpsertError || result.error || !result.data) {
    return extensionJson(
      request,
      { connected: false, error: "Failed to auto-connect Browser Extension." },
      500
    );
  }

  return extensionJson(
    request,
    {
      connected: true,
      token: generated.plaintext,
      tokenRecord: mapExtensionTokenRow(result.data),
      maskedEmail: maskEmailAddress(user.email),
    },
    201
  );
}

export async function revokeAutoConnectedExtensionTokens(
  supabase: ExtensionTokensSupabaseClient,
  userId: string,
  now: () => Date = () => new Date()
): Promise<void> {
  if (!userId) return;
  const revokedAt = now().toISOString();
  await supabase
    .from("extension_tokens")
    .update({ revoked_at: revokedAt })
    .eq("user_id", userId)
    .eq("label", AUTO_CONNECT_TOKEN_LABEL)
    .is("revoked_at", null);
}

/**
 * Best-effort revocation of auto-connected Extension Tokens during sign-out.
 */
export async function safeRevokeAutoConnectedExtensionTokens(
  supabase: unknown,
  userId?: string | null
): Promise<void> {
  if (!userId) return;
  await revokeAutoConnectedExtensionTokens(
    supabase as ExtensionTokensSupabaseClient,
    userId
  ).catch(() => null);
}
