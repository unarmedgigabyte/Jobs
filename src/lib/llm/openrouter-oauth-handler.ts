import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { decryptField, encryptField } from "@/lib/encryption";
import { sanitizeNextPath } from "@/lib/redirect-next";
import {
  ByokAuthError,
  requireByokUser,
  resolveByokSupabase,
  saveByokCredentials,
  type ByokServiceDeps,
} from "./byok-service";
import { getDefaultModelForProvider } from "./types";

export const OPENROUTER_PKCE_COOKIE = "flowfru_openrouter_pkce";
const PKCE_COOKIE_TTL_SECONDS = 600;
const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
const OPENROUTER_KEY_EXCHANGE_URL = "https://openrouter.ai/api/v1/auth/keys";
const OPENROUTER_KEY_INFO_URL = "https://openrouter.ai/api/v1/auth/key";

export interface OpenRouterOAuthDeps extends ByokServiceDeps {
  fetchImpl?: typeof fetch;
}

interface PkceCookiePayload {
  userId: string;
  codeVerifier: string;
  returnTo: string;
  createdAt: number;
}

function resolveRequestOrigin(request: NextRequest): string {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // fall through to request origin
    }
  }
  return request.nextUrl.origin;
}

function buildRedirectWithParam(
  origin: string,
  path: string,
  key: string,
  value: string
): string {
  const target = new URL(path, origin);
  target.searchParams.set(key, value);
  return target.toString();
}

export async function handleOpenRouterOAuthStart(
  request: NextRequest,
  deps: ByokServiceDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveByokSupabase(deps);
    const user = await requireByokUser(supabase);

    const rawReturnTo = request.nextUrl?.searchParams?.get("returnTo");
    const returnTo = sanitizeNextPath(rawReturnTo) ?? "/dashboard";
    const origin = resolveRequestOrigin(request);
    const callbackUrl = `${origin}/api/byok/openrouter/callback`;

    const codeVerifier = randomBytes(32).toString("base64url");
    const codeChallenge = createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");

    const cookiePayload: PkceCookiePayload = {
      userId: user.id,
      codeVerifier,
      returnTo,
      createdAt: Date.now(),
    };
    const encryptedCookie = JSON.stringify(
      encryptField(JSON.stringify(cookiePayload))
    );

    const authUrl = new URL(OPENROUTER_AUTH_URL);
    authUrl.searchParams.set("callback_url", callbackUrl);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    const response = NextResponse.redirect(authUrl.toString(), { status: 302 });
    response.cookies.set(OPENROUTER_PKCE_COOKIE, encryptedCookie, {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https://"),
      path: "/",
      maxAge: PKCE_COOKIE_TTL_SECONDS,
    });
    return response;
  } catch (error) {
    if (error instanceof ByokAuthError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to initiate OpenRouter OAuth.",
      },
      { status: 500 }
    );
  }
}

async function resolveInitialOpenRouterModel(
  apiKey: string,
  fetchImpl: typeof fetch
): Promise<string> {
  // Always default newly connected OpenRouter accounts to openrouter/free so
  // zero-credit users succeed immediately without hitting 402 Payment Required.
  try {
    const res = await fetchImpl(OPENROUTER_KEY_INFO_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(4_000),
    });
    if (res.ok) {
      await res.json().catch(() => null);
    }
  } catch {
    // Non-blocking best-effort check
  }
  return getDefaultModelForProvider("openrouter");
}

export async function handleOpenRouterOAuthCallback(
  request: NextRequest,
  deps: OpenRouterOAuthDeps = {}
): Promise<NextResponse> {
  const origin = resolveRequestOrigin(request);

  try {
    const supabase = await resolveByokSupabase(deps);
    const user = await requireByokUser(supabase);

    const rawCookie = request.cookies.get(OPENROUTER_PKCE_COOKIE)?.value;
    if (!rawCookie) {
      return NextResponse.json(
        { error: "Missing OpenRouter PKCE session cookie. Please retry connecting." },
        { status: 400 }
      );
    }

    let parsedCookie: PkceCookiePayload | null = null;
    try {
      const normalizedCookie = rawCookie.includes("%")
        ? decodeURIComponent(rawCookie)
        : rawCookie;
      const decrypted = decryptField(JSON.parse(normalizedCookie));
      const candidate = JSON.parse(decrypted) as Partial<PkceCookiePayload>;
      if (
        candidate &&
        typeof candidate.userId === "string" &&
        typeof candidate.codeVerifier === "string" &&
        typeof candidate.createdAt === "number"
      ) {
        parsedCookie = {
          userId: candidate.userId,
          codeVerifier: candidate.codeVerifier,
          returnTo: sanitizeNextPath(candidate.returnTo) ?? "/dashboard",
          createdAt: candidate.createdAt,
        };
      }
    } catch {
      parsedCookie = null;
    }

    if (
      !parsedCookie ||
      parsedCookie.userId !== user.id ||
      Date.now() - parsedCookie.createdAt > PKCE_COOKIE_TTL_SECONDS * 1000
    ) {
      const res = NextResponse.json(
        { error: "Invalid or expired OpenRouter PKCE session." },
        { status: 400 }
      );
      res.cookies.set(OPENROUTER_PKCE_COOKIE, "", { path: "/", maxAge: 0 });
      return res;
    }

    const oauthError = request.nextUrl?.searchParams?.get("error");
    if (oauthError) {
      const res = NextResponse.redirect(
        buildRedirectWithParam(origin, parsedCookie.returnTo, "ai_error", oauthError),
        { status: 302 }
      );
      res.cookies.set(OPENROUTER_PKCE_COOKIE, "", { path: "/", maxAge: 0 });
      return res;
    }

    const code = request.nextUrl?.searchParams?.get("code")?.trim();
    if (!code) {
      const res = NextResponse.redirect(
        buildRedirectWithParam(
          origin,
          parsedCookie.returnTo,
          "ai_error",
          "missing_code"
        ),
        { status: 302 }
      );
      res.cookies.set(OPENROUTER_PKCE_COOKIE, "", { path: "/", maxAge: 0 });
      return res;
    }

    const fetchImpl = deps.fetchImpl ?? fetch;
    const exchangeRes = await fetchImpl(OPENROUTER_KEY_EXCHANGE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        code_verifier: parsedCookie.codeVerifier,
        code_challenge_method: "S256",
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const exchangeJson = (await exchangeRes.json().catch(() => ({}))) as {
      key?: unknown;
      error?: unknown;
    };
    const issuedKey =
      typeof exchangeJson.key === "string" ? exchangeJson.key.trim() : "";

    if (!exchangeRes.ok || !issuedKey) {
      const res = NextResponse.redirect(
        buildRedirectWithParam(
          origin,
          parsedCookie.returnTo,
          "ai_error",
          "openrouter_exchange_failed"
        ),
        { status: 302 }
      );
      res.cookies.set(OPENROUTER_PKCE_COOKIE, "", { path: "/", maxAge: 0 });
      return res;
    }

    const initialModel = await resolveInitialOpenRouterModel(issuedKey, fetchImpl);
    await saveByokCredentials(
      {
        provider: "openrouter",
        apiKey: issuedKey,
        model: initialModel,
      },
      { supabase }
    );

    const response = NextResponse.redirect(
      buildRedirectWithParam(
        origin,
        parsedCookie.returnTo,
        "ai_connected",
        "openrouter"
      ),
      { status: 302 }
    );
    response.cookies.set(OPENROUTER_PKCE_COOKIE, "", { path: "/", maxAge: 0 });
    return response;
  } catch (error) {
    if (error instanceof ByokAuthError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    return NextResponse.redirect(
      buildRedirectWithParam(origin, "/dashboard", "ai_error", "openrouter_failed"),
      { status: 302 }
    );
  }
}
