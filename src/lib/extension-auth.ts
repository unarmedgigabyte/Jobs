import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import type { TableRow, TableUpdate } from "@/lib/db-types";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { SupabaseLikeClient } from "@/lib/supabase/client-like";

export const EXTENSION_TOKEN_PREFIX = "ffru_ext_";
const EXTENSION_TOKEN_RANDOM_BYTES = 32;
const EXTENSION_TOKEN_DISPLAY_HEX_CHARS = 8;
const EXTENSION_ORIGIN_HOST_RE = /^[a-z0-9_-]{4,64}$/i;

export interface ExtensionTokenSummary {
  id: string;
  label: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface GeneratedExtensionToken {
  plaintext: string;
  hash: string;
  prefix: string;
}

export interface ExtensionAuthContext {
  userId: string;
  tokenId: string;
  tokenPrefix: string;
  label: string;
}

export interface ExtensionAuthSupabaseClient extends SupabaseLikeClient {
  from(table: string): any;
}

export interface ExtensionAuthDeps {
  supabase?: ExtensionAuthSupabaseClient;
  now?: () => Date;
}

export type ExtensionAuthResult =
  | {
      ok: true;
      auth: ExtensionAuthContext;
      supabase: ExtensionAuthSupabaseClient;
    }
  | {
      ok: false;
      response: NextResponse;
    };

export function mapExtensionTokenRow(
  row: TableRow<"extension_tokens">
): ExtensionTokenSummary {
  return {
    id: row.id,
    label: row.label,
    tokenPrefix: row.token_prefix,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

export function hashExtensionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function generateExtensionToken(): GeneratedExtensionToken {
  const randomHex = randomBytes(EXTENSION_TOKEN_RANDOM_BYTES).toString("hex");
  const plaintext = `${EXTENSION_TOKEN_PREFIX}${randomHex}`;
  const hash = hashExtensionToken(plaintext);
  const prefix = `${EXTENSION_TOKEN_PREFIX}${randomHex.slice(0, EXTENSION_TOKEN_DISPLAY_HEX_CHARS)}`;
  return { plaintext, hash, prefix };
}

export function verifyTokenHashConstantTime(
  expectedHash: string,
  candidateHash: string
): boolean {
  if (!expectedHash || !candidateHash) return false;
  const expectedBuf = Buffer.from(expectedHash, "utf8");
  const candidateBuf = Buffer.from(candidateHash, "utf8");
  if (expectedBuf.length !== candidateBuf.length) return false;
  return timingSafeEqual(expectedBuf, candidateBuf);
}

const ALLOWED_EXTENSION_PROTOCOLS = new Set([
  "chrome-extension:",
  "moz-extension:",
]);

export function isAllowedExtensionOrigin(origin: string | null): origin is string {
  if (!origin) return false;
  const trimmed = origin.trim();
  if (
    !trimmed.startsWith("chrome-extension://") &&
    !trimmed.startsWith("moz-extension://")
  ) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_EXTENSION_PROTOCOLS.has(parsed.protocol)) return false;
    if ((parsed.pathname !== "" && parsed.pathname !== "/") || parsed.search || parsed.hash) {
      return false;
    }
    if (!EXTENSION_ORIGIN_HOST_RE.test(parsed.hostname)) return false;
    return `${parsed.protocol}//${parsed.hostname}` === trimmed;
  } catch {
    return false;
  }
}

export function withExtensionCors<T extends Response>(
  request: NextRequest,
  response: T
): T {
  const origin = request.headers.get("origin");
  response.headers.set("Vary", "Origin");

  if (isAllowedExtensionOrigin(origin)) {
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Access-Control-Allow-Credentials", "true");
    response.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.headers.set(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type"
    );
    response.headers.set(
      "Access-Control-Expose-Headers",
      "Content-Disposition, X-Resume-Id, X-Resume-Name"
    );
    response.headers.set("Access-Control-Max-Age", "600");
  }

  return response;
}

export function extensionJson(
  request: NextRequest,
  body: Record<string, unknown>,
  status = 200,
  extraHeaders: Record<string, string> = {}
): NextResponse {
  const response = NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
  return withExtensionCors(request, response);
}

export function handleExtensionOptions(request: NextRequest): NextResponse {
  const origin = request.headers.get("origin");
  if (!isAllowedExtensionOrigin(origin)) {
    return new NextResponse(null, {
      status: 403,
      headers: { Vary: "Origin" },
    });
  }
  const response = new NextResponse(null, { status: 204 });
  return withExtensionCors(request, response);
}

export function maskEmailAddress(email: string | null | undefined): string | null {
  const trimmed = (email ?? "").trim();
  if (!trimmed) return null;
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) return "***";
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

function extractBearerToken(request: NextRequest): string | null {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  if (!token || !token.startsWith(EXTENSION_TOKEN_PREFIX)) return null;
  if (token.length < EXTENSION_TOKEN_PREFIX.length + 16) return null;
  return token;
}

export function resolveExtensionServiceSupabase(
  deps: ExtensionAuthDeps = {}
): ExtensionAuthSupabaseClient {
  if (deps.supabase) return deps.supabase;
  return createServiceRoleClient() as unknown as ExtensionAuthSupabaseClient;
}

export async function authenticateExtensionRequest(
  request: NextRequest,
  deps: ExtensionAuthDeps = {}
): Promise<ExtensionAuthResult> {
  const token = extractBearerToken(request);
  if (!token) {
    return {
      ok: false,
      response: extensionJson(
        request,
        { error: "Missing or invalid Extension Token." },
        401
      ),
    };
  }

  let supabase: ExtensionAuthSupabaseClient;
  try {
    supabase = resolveExtensionServiceSupabase(deps);
  } catch {
    return {
      ok: false,
      response: extensionJson(
        request,
        { error: "Extension authentication service is not configured." },
        500
      ),
    };
  }

  const candidateHash = hashExtensionToken(token);
  const { data: row, error } = (await supabase
    .from("extension_tokens")
    .select("*")
    .eq("token_hash", candidateHash)
    .maybeSingle()) as {
    data: TableRow<"extension_tokens"> | null;
    error: { message: string } | null;
  };

  if (error) {
    return {
      ok: false,
      response: extensionJson(
        request,
        { error: "Unable to verify Extension Token." },
        500
      ),
    };
  }

  if (
    !row ||
    row.revoked_at !== null ||
    !verifyTokenHashConstantTime(row.token_hash, candidateHash)
  ) {
    return {
      ok: false,
      response: extensionJson(
        request,
        { error: "Extension Token is invalid or has been revoked." },
        401
      ),
    };
  }

  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
  const patch: TableUpdate<"extension_tokens"> = { last_used_at: nowIso };
  await supabase
    .from("extension_tokens")
    .update(patch)
    .eq("id", row.id)
    .eq("user_id", row.user_id);

  return {
    ok: true,
    auth: {
      userId: row.user_id,
      tokenId: row.id,
      tokenPrefix: row.token_prefix,
      label: row.label,
    },
    supabase,
  };
}
