import test from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_LLM_PROVIDERS,
  SUPPORTED_MODELS,
  createEmptyByokStatus,
  getDefaultModelForProvider,
  isAllowedModel,
  isAllowedProvider,
  resolveCurrentModelId,
} from "../src/lib/llm/types";

test("Slice 1: OpenRouter is primary provider with real current model catalogs and no over-eager retired blocks", () => {
  assert.deepEqual(ALLOWED_LLM_PROVIDERS, [
    "openrouter",
    "gemini",
    "custom_openai",
    "anthropic",
    "openai",
  ]);
  assert.equal(isAllowedProvider("openrouter"), true);

  // OpenRouter defaults to openrouter/free for zero-credit accounts
  assert.equal(getDefaultModelForProvider("openrouter"), "openrouter/free");
  assert.ok(SUPPORTED_MODELS.openrouter.some((m) => m.id === "openrouter/free" && m.isFree));

  // Real current models pass validation across all providers
  assert.equal(isAllowedModel("openrouter", "openrouter/free"), true);
  assert.equal(isAllowedModel("openrouter", "anthropic/claude-sonnet-4"), true);
  assert.equal(isAllowedModel("openrouter", "openai/gpt-4o-mini"), true);
  assert.equal(isAllowedModel("openrouter", "google/gemini-2.5-flash:free"), true);

  assert.equal(isAllowedModel("gemini", "gemini-2.5-flash"), true);
  assert.equal(isAllowedModel("gemini", "gemini-2.5-pro"), true);
  assert.equal(isAllowedModel("gemini", "gemini-2.0-flash"), true);

  assert.equal(isAllowedModel("anthropic", "claude-sonnet-4-5-20250929"), true);
  assert.equal(isAllowedModel("anthropic", "claude-sonnet-4-20250514"), true);
  assert.equal(isAllowedModel("anthropic", "claude-3-7-sonnet-20250219"), true);
  assert.equal(isAllowedModel("anthropic", "claude-3-5-haiku-20241022"), true);

  assert.equal(isAllowedModel("openai", "gpt-4o"), true);
  assert.equal(isAllowedModel("openai", "gpt-4o-mini"), true);
  assert.equal(isAllowedModel("openai", "gpt-4.1"), true);
  assert.equal(isAllowedModel("openai", "gpt-5"), true);
  assert.equal(isAllowedModel("openai", "o3-mini"), true);

  // Unsafe, cross-provider, and non-chat models remain rejected
  assert.equal(isAllowedModel("openrouter", "../etc/passwd"), false);
  assert.equal(isAllowedModel("openrouter", "no-slash-model"), false);
  assert.equal(isAllowedModel("openai", "gpt-4o-realtime-preview"), false);
  assert.equal(isAllowedModel("openai", "text-embedding-3-large"), false);
  assert.equal(isAllowedModel("gemini", "text-embedding-004"), false);
  assert.equal(isAllowedModel("anthropic", "gpt-4o"), false);

  // Empty status includes openrouter
  const empty = createEmptyByokStatus();
  assert.equal(empty.providers.openrouter.configured, false);
  assert.equal(empty.providers.openrouter.model, "openrouter/free");

  // Fictional legacy IDs migrate cleanly to real current defaults
  assert.equal(resolveCurrentModelId("anthropic", "claude-sonnet-5-5"), getDefaultModelForProvider("anthropic"));
  assert.equal(resolveCurrentModelId("openai", "gpt-6.2-sol"), getDefaultModelForProvider("openai"));
  assert.equal(resolveCurrentModelId("gemini", "gemini-4-hydrogen"), getDefaultModelForProvider("gemini"));
});

test("Slice 2: POST /api/llm/generate and POST /api/byok/test support OpenRouter with encrypted server-side key", async () => {
  const { randomBytes } = await import("node:crypto");
  const { NextRequest } = await import("next/server");
  const { handleSaveByok, handleTestByok } = await import("../src/lib/llm/byok-handler");
  const { handleGenerateLlm } = await import("../src/lib/llm/generate-handler");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );

  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "openrouter@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    const capturedRequests: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      capturedRequests.push({ url, headers, body });

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "OK" } }],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    // Save OpenRouter key
    const saveReq = new NextRequest("http://localhost:3000/api/byok", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "openrouter",
        model: "openrouter/free",
        apiKey: "sk-or-v1-secret-test-key-1234",
      }),
    });
    const saveRes = await handleSaveByok(saveReq, { supabase });
    assert.equal(saveRes.status, 200);
    const saveJson = await saveRes.json();
    assert.equal(saveJson.activeProvider, "openrouter");
    assert.equal(saveJson.activeModel, "openrouter/free");

    // Test saved OpenRouter key via POST /api/byok/test
    const testReq = new NextRequest("http://localhost:3000/api/byok/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "openrouter", model: "openrouter/free" }),
    });
    const testRes = await handleTestByok(testReq, { supabase, fetchImpl: mockFetch });
    assert.equal(testRes.status, 200);
    const testJson = await testRes.json();
    assert.equal(testJson.ok, true);
    assert.equal(testJson.provider, "openrouter");

    // Run generation via POST /api/llm/generate
    const genReq = new NextRequest("http://localhost:3000/api/llm/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "openrouter",
        model: "anthropic/claude-sonnet-4",
        systemPrompt: "Be concise",
        messages: [{ role: "user", content: "Tailor my bullet" }],
      }),
    });
    const genRes = await handleGenerateLlm(genReq, { supabase, fetchImpl: mockFetch });
    assert.equal(genRes.status, 200);
    const genJson = await genRes.json();
    assert.equal(genJson.provider, "openrouter");
    assert.equal(genJson.model, "anthropic/claude-sonnet-4");
    assert.equal(genJson.content, "OK");

    assert.equal(capturedRequests.length, 2);
    assert.equal(capturedRequests[1].url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(
      capturedRequests[1].headers.Authorization,
      "Bearer sk-or-v1-secret-test-key-1234"
    );
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 3: OpenRouter OAuth PKCE start & callback exchange code server-side and store encrypted key defaulting to openrouter/free", async () => {
  const { createHash, randomBytes } = await import("node:crypto");
  const { NextRequest } = await import("next/server");
  const {
    OPENROUTER_PKCE_COOKIE,
    handleOpenRouterOAuthCallback,
    handleOpenRouterOAuthStart,
  } = await import("../src/lib/llm/openrouter-oauth-handler");
  const { getByokStatus } = await import("../src/lib/llm/byok-service");
  const { decryptField } = await import("../src/lib/encryption");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );

  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "pkce@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // 1. Unauthenticated start returns 401
    const unauthStart = await handleOpenRouterOAuthStart(
      new NextRequest("http://localhost:3000/api/byok/openrouter/start"),
      { supabase: store.asAnon() }
    );
    assert.equal(unauthStart.status, 401);

    // 2. Authenticated start generates S256 PKCE challenge and encrypted cookie
    const startReq = new NextRequest(
      "http://localhost:3000/api/byok/openrouter/start?returnTo=%2Fsettings"
    );
    const startRes = await handleOpenRouterOAuthStart(startReq, { supabase });
    assert.equal(startRes.status, 302);

    const location = startRes.headers.get("location");
    assert.ok(location);
    const authUrl = new URL(location);
    assert.equal(authUrl.origin, "https://openrouter.ai");
    assert.equal(authUrl.pathname, "/auth");
    assert.equal(
      authUrl.searchParams.get("callback_url"),
      "http://localhost:3000/api/byok/openrouter/callback"
    );
    assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
    const codeChallenge = authUrl.searchParams.get("code_challenge");
    assert.ok(codeChallenge && codeChallenge.length >= 43);

    const pkceCookie = startRes.cookies.get(OPENROUTER_PKCE_COOKIE);
    assert.ok(pkceCookie?.value);
    const decryptedCookie = JSON.parse(
      decryptField(JSON.parse(pkceCookie.value))
    ) as {
      userId: string;
      codeVerifier: string;
      returnTo: string;
    };
    assert.equal(decryptedCookie.userId, user.id);
    assert.equal(decryptedCookie.returnTo, "/settings");
    const expectedChallenge = createHash("sha256")
      .update(decryptedCookie.codeVerifier)
      .digest("base64url");
    assert.equal(codeChallenge, expectedChallenge);

    // 3. Callback exchanges code + code_verifier server-side and stores encrypted OpenRouter key
    let exchangeBody: Record<string, unknown> | null = null;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://openrouter.ai/api/v1/auth/keys") {
        exchangeBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ key: "sk-or-v1-oauth-issued-9876" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://openrouter.ai/api/v1/auth/key") {
        return new Response(
          JSON.stringify({ data: { limit_remaining: 0, is_free_tier: true } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const callbackReq = new NextRequest(
      "http://localhost:3000/api/byok/openrouter/callback?code=or-auth-code-123",
      {
        headers: {
          cookie: `${OPENROUTER_PKCE_COOKIE}=${encodeURIComponent(pkceCookie.value)}`,
        },
      }
    );
    const callbackRes = await handleOpenRouterOAuthCallback(callbackReq, {
      supabase,
      fetchImpl: mockFetch,
    });
    assert.equal(callbackRes.status, 302);
    assert.equal(
      callbackRes.headers.get("location"),
      "http://localhost:3000/settings?ai_connected=openrouter"
    );
    assert.deepEqual(exchangeBody, {
      code: "or-auth-code-123",
      code_verifier: decryptedCookie.codeVerifier,
      code_challenge_method: "S256",
    });

    // Verify encrypted credentials saved on user with openrouter/free default
    const status = await getByokStatus({ supabase });
    assert.equal(status.configured, true);
    assert.equal(status.activeProvider, "openrouter");
    assert.equal(status.activeModel, "openrouter/free");
    assert.equal(status.providers.openrouter.configured, true);
    assert.ok(status.maskedKey?.includes("9876"));
    assert.ok(!status.maskedKey?.includes("sk-or-v1-oauth-issued-9876"));
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 4: Live model discovery loads OpenRouter free/paid models and supports pre-save discovery with candidate key", async () => {
  const { randomBytes } = await import("node:crypto");
  const { NextRequest } = await import("next/server");
  const {
    handleGetByokModels,
    handlePostByokModels,
    resetByokModelsCacheForTests,
  } = await import("../src/lib/llm/byok-models-handler");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );

  resetByokModelsCacheForTests();
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "models@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://openrouter.ai/api/v1/models") {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "openrouter/free",
                name: "Free Models Router",
                context_length: 200000,
                pricing: { prompt: "0", completion: "0" },
              },
              {
                id: "google/gemini-2.0-flash-exp:free",
                name: "Google: Gemini 2.0 Flash Exp (free)",
                context_length: 1048576,
                pricing: { prompt: "0", completion: "0" },
              },
              {
                id: "anthropic/claude-sonnet-4",
                name: "Anthropic: Claude Sonnet 4",
                context_length: 200000,
                pricing: { prompt: "0.000003", completion: "0.000015" },
              },
              {
                id: "openai/gpt-4o",
                name: "OpenAI: GPT-4o",
                context_length: 128000,
                pricing: { prompt: "0.0000025", completion: "0.00001" },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://generativelanguage.googleapis.com/v1beta/models") {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        assert.equal(headers["x-goog-api-key"], "AIzaSy-candidate-before-save");
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "models/gemini-2.5-flash",
                displayName: "Gemini 2.5 Flash",
                supportedGenerationMethods: ["generateContent"],
              },
              {
                name: "models/gemini-2.5-pro",
                displayName: "Gemini 2.5 Pro",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    // 1. OpenRouter models load live even before saving an OpenRouter key
    const orReq = new NextRequest(
      "http://localhost:3000/api/byok/models?provider=openrouter"
    );
    const orRes = await handleGetByokModels(orReq, {
      supabase,
      fetchImpl: mockFetch,
    });
    assert.equal(orRes.status, 200);
    const orJson = await orRes.json();
    assert.equal(orJson.provider, "openrouter");
    assert.equal(orJson.source, "live");
    const freeRouter = orJson.models.find((m: { id: string }) => m.id === "openrouter/free");
    const freeGemini = orJson.models.find(
      (m: { id: string }) => m.id === "google/gemini-2.0-flash-exp:free"
    );
    const paidClaude = orJson.models.find(
      (m: { id: string }) => m.id === "anthropic/claude-sonnet-4"
    );
    assert.equal(freeRouter?.isFree, true);
    assert.equal(freeGemini?.isFree, true);
    assert.equal(paidClaude?.isFree, false);

    // 2. Pre-save discovery via POST /api/byok/models with candidate Gemini key
    const preSaveReq = new NextRequest("http://localhost:3000/api/byok/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "gemini",
        apiKey: "AIzaSy-candidate-before-save",
      }),
    });
    const preSaveRes = await handlePostByokModels(preSaveReq, {
      supabase,
      fetchImpl: mockFetch,
    });
    assert.equal(preSaveRes.status, 200);
    const preSaveJson = await preSaveRes.json();
    assert.equal(preSaveJson.source, "live");
    assert.ok(
      preSaveJson.models.some((m: { id: string }) => m.id === "gemini-2.5-flash")
    );
    assert.ok(
      preSaveJson.models.some((m: { id: string }) => m.id === "gemini-2.5-pro")
    );
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 5: Client AI-connection status store retries after transient fetch errors and resets on sign-out", async () => {
  const {
    ensureByokStatusLoaded,
    getByokStatusSnapshot,
    resetByokStatusCache,
    resetByokStatusCacheForTests,
  } = await import("../src/lib/llm/byok-client");
  const { createEmptyByokStatus } = await import("../src/lib/llm/types");

  resetByokStatusCacheForTests();

  // 1. Transient fetch error does NOT lock isLoaded=true
  let attempts = 0;
  const flakyFetch: typeof fetch = async () => {
    attempts += 1;
    if (attempts === 1) {
      throw new Error("Transient network timeout");
    }
    const okStatus = createEmptyByokStatus();
    okStatus.configured = true;
    okStatus.activeProvider = "openrouter";
    okStatus.activeModel = "openrouter/free";
    okStatus.providers.openrouter = {
      configured: true,
      model: "openrouter/free",
      maskedKey: "sk-or-v••••••••1234",
    };
    return new Response(JSON.stringify(okStatus), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  await assert.rejects(() => ensureByokStatusLoaded(flakyFetch), /Transient network timeout/);
  assert.equal(getByokStatusSnapshot().isLoaded, false);

  // 2. Subsequent ensureByokStatusLoaded retries cleanly and succeeds
  const recovered = await ensureByokStatusLoaded(flakyFetch);
  assert.equal(attempts, 2);
  assert.equal(recovered.configured, true);
  assert.equal(recovered.activeProvider, "openrouter");
  assert.equal(getByokStatusSnapshot().isLoaded, true);

  // 3. Sign-out reset clears cached snapshot and isLoaded
  resetByokStatusCache();
  const afterReset = getByokStatusSnapshot();
  assert.equal(afterReset.isLoaded, false);
  assert.equal(afterReset.status.configured, false);
  assert.equal(afterReset.status.activeProvider, null);
});

test("Slice 6: AiConnectionPanel renders Connect with OpenRouter, Google AI Studio guide, Advanced toggle, and Free/Paid tags", async () => {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { AiConnectionPanel } = await import(
    "../src/components/llm/LLMSettingsModal"
  );

  const html = renderToStaticMarkup(
    React.createElement(AiConnectionPanel, {
      returnTo: "/settings",
    })
  );

  assert.match(html, /Connect with OpenRouter/i);
  assert.match(html, /\/api\/byok\/openrouter\/start\?returnTo=%2Fsettings/);
  assert.match(html, /Google AI Studio/i);
  assert.match(html, /No credit card/i);
  assert.match(html, /Advanced/i);
  assert.match(html, /Free/i);
  assert.match(html, /Paid/i);
  assert.ok(!/BYOK Key/i.test(html), "Must use canonical AI Connection terminology");
});
