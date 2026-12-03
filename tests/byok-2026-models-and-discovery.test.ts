import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { encryptField } from "../src/lib/encryption";
import {
  ALLOWED_LLM_MODELS,
  SUPPORTED_MODELS,
  getDefaultModelForProvider,
  isAllowedModel,
  resolveCurrentModelId,
} from "../src/lib/llm/types";
import { handleGetByok, handleSaveByok, handleTestByok } from "../src/lib/llm/byok-handler";
import {
  handleGetByokModels,
  resetByokModelsCacheForTests,
} from "../src/lib/llm/byok-models-handler";
import { handleGenerateLlm } from "../src/lib/llm/generate-handler";
import { handleRunTailoringHarness } from "../src/lib/llm/tailoring-harness/route-handler";
import {
  createCareerInterviewSession,
  executeCareerInterviewTurn,
} from "../src/lib/career-interview";
import { handlePostExtensionDraftAnswer } from "../src/lib/extension-api-handler";
import { generateExtensionToken } from "../src/lib/extension-auth";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import type { Json } from "../src/lib/db-types";

function withMasterKey<T>(
  key: string | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const previous = process.env.ENCRYPTION_MASTER_KEY;
  if (key === undefined) {
    delete process.env.ENCRYPTION_MASTER_KEY;
  } else {
    process.env.ENCRYPTION_MASTER_KEY = key;
  }
  return fn().finally(() => {
    if (previous === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = previous;
    }
  });
}

test("Slice 1.1: 2026 BYOK model allowlists expose exact current OpenRouter, Anthropic, OpenAI, and Gemini models", () => {
  // OpenRouter catalog
  assert.equal(getDefaultModelForProvider("openrouter"), "openrouter/free");
  assert.equal(isAllowedModel("openrouter", "openrouter/free"), true);

  // Anthropic catalog
  assert.deepEqual(ALLOWED_LLM_MODELS.anthropic, [
    "claude-sonnet-4-5-20250929",
    "claude-sonnet-4-20250514",
    "claude-3-7-sonnet-20250219",
    "claude-3-5-haiku-20241022",
  ]);
  assert.equal(getDefaultModelForProvider("anthropic"), "claude-sonnet-4-5-20250929");
  assert.equal(isAllowedModel("anthropic", "claude-sonnet-4-5-20250929"), true);
  assert.equal(isAllowedModel("anthropic", "claude-3-7-sonnet-20250219"), true);

  // OpenAI catalog
  assert.deepEqual(ALLOWED_LLM_MODELS.openai, [
    "gpt-4o",
    "gpt-4o-mini",
    "gpt-4.1",
    "gpt-4.1-mini",
    "o3-mini",
  ]);
  assert.equal(getDefaultModelForProvider("openai"), "gpt-4o");
  assert.equal(isAllowedModel("openai", "gpt-4.1"), true);
  assert.equal(isAllowedModel("openai", "gpt-4o"), true);
  assert.equal(isAllowedModel("openai", "gpt-5"), true);

  // Google Gemini catalog
  assert.deepEqual(ALLOWED_LLM_MODELS.gemini, [
    "gemini-2.5-flash",
    "gemini-2.5-pro",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
  ]);
  assert.equal(getDefaultModelForProvider("gemini"), "gemini-2.5-flash");
  assert.equal(isAllowedModel("gemini", "gemini-2.5-flash"), true);
  assert.equal(isAllowedModel("gemini", "gemini-2.0-flash"), true);

  // Every provider has a recommended entry in SUPPORTED_MODELS
  for (const provider of ["openrouter", "anthropic", "openai", "gemini"] as const) {
    assert.ok(SUPPORTED_MODELS[provider].some((m) => m.recommended));
  }
});

test("Slice 1.2: fictional legacy model IDs migrate cleanly to real defaults while real models are preserved", async () => {
  assert.equal(
    resolveCurrentModelId("anthropic", "claude-sonnet-5-5"),
    "claude-sonnet-4-5-20250929"
  );
  assert.equal(
    resolveCurrentModelId("anthropic", "claude-3-5-haiku-20241022"),
    "claude-3-5-haiku-20241022"
  );
  assert.equal(resolveCurrentModelId("openai", "gpt-6.2-sol"), "gpt-4o");
  assert.equal(resolveCurrentModelId("openai", "gpt-4o-mini"), "gpt-4o-mini");
  assert.equal(
    resolveCurrentModelId("gemini", "gemini-4-hydrogen"),
    "gemini-2.5-flash"
  );
  assert.equal(
    resolveCurrentModelId("gemini", "gemini-2.5-flash"),
    "gemini-2.5-flash"
  );

  const masterKey = randomBytes(32).toString("base64");
  const anthropicSecret = "sk-ant-legacy-account-9999";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "legacy@flowfru.mx",
      createPublicUser: true,
    });

    // Seed an existing account row encrypted with previously stored fictional model IDs
    const legacyStored = {
      activeProvider: "anthropic",
      providers: {
        anthropic: {
          apiKey: anthropicSecret,
          model: "claude-sonnet-5-5",
        },
        openai: {
          apiKey: "sk-proj-legacy-1111",
          model: "gpt-6.2-sol",
        },
        gemini: {
          apiKey: "AIzaSy-legacy-2222",
          model: "gemini-4-hydrogen",
        },
      },
    };

    const userRow = store.tables.users.find((u) => u.id === user.id);
    assert.ok(userRow);
    userRow.byok_credentials_encrypted = encryptField(
      JSON.stringify(legacyStored)
    ) as unknown as Json;

    const supabase = store.asUser(user.id);

    // GET /api/byok reports migrated real defaults
    const statusRes = await handleGetByok(
      new NextRequest("http://localhost:3000/api/byok", { method: "GET" }),
      { supabase }
    );
    assert.equal(statusRes.status, 200);
    const statusBody = await statusRes.json();
    assert.equal(statusBody.activeModel, "claude-sonnet-4-5-20250929");
    assert.equal(statusBody.providers.anthropic.model, "claude-sonnet-4-5-20250929");
    assert.equal(statusBody.providers.openai.model, "gpt-4o");
    assert.equal(statusBody.providers.gemini.model, "gemini-2.5-flash");

    // POST /api/llm/generate seamlessly calls Anthropic with migrated claude-sonnet-4-5-20250929
    let capturedModel = "";
    const genRes = await handleGenerateLlm(
      new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Hello" }],
        }),
      }),
      {
        supabase,
        fetchImpl: async (_url, init) => {
          const payload = JSON.parse(String(init?.body ?? "{}"));
          capturedModel = payload.model;
          return new Response(
            JSON.stringify({
              content: [{ text: "OK" }],
              usage: { input_tokens: 12, output_tokens: 3 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(genRes.status, 200);
    assert.equal(capturedModel, "claude-sonnet-4-5-20250929");
  });
});

test("Slice 1.3: Anthropic prompt caching sends ephemeral cache_control and OpenAI gpt-6 uses max_completion_tokens cleanly", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const anthropicKey = "sk-ant-cache-test-1234";
  const openaiKey = "sk-proj-gpt6-test-5678";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "cache@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-5-20250929",
          apiKey: anthropicKey,
        }),
      }),
      { supabase }
    );
    await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          model: "gpt-5",
          apiKey: openaiKey,
        }),
      }),
      { supabase }
    );

    // 1. Anthropic with cacheSystemPrompt: true sends cache_control block & reads cache usage
    let anthropicBody: Record<string, unknown> = {};
    const antRes = await handleGenerateLlm(
      new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-5-20250929",
          systemPrompt: "Strict ATS rubric prompt",
          cacheSystemPrompt: true,
          messages: [{ role: "user", content: "Tailor resume" }],
        }),
      }),
      {
        supabase,
        fetchImpl: async (_url, init) => {
          anthropicBody = JSON.parse(String(init?.body ?? "{}"));
          return new Response(
            JSON.stringify({
              content: [{ text: "OK" }],
              usage: {
                input_tokens: 100,
                output_tokens: 20,
                cache_read_input_tokens: 80,
                cache_creation_input_tokens: 0,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(antRes.status, 200);
    assert.ok(Array.isArray(anthropicBody.system));
    const systemBlocks = anthropicBody.system as Array<{
      type: string;
      text: string;
      cache_control?: { type: string };
    }>;
    assert.equal(systemBlocks[0].type, "text");
    assert.equal(systemBlocks[0].cache_control?.type, "ephemeral");
    assert.equal("top_p" in anthropicBody, false);
    const antPayload = await antRes.json();
    assert.equal(antPayload.usage.cacheReadTokens, 80);

    // 2. OpenAI gpt-5 sends max_completion_tokens and omits legacy max_tokens & temperature
    let openaiBody: Record<string, unknown> = {};
    const oaiRes = await handleGenerateLlm(
      new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          model: "gpt-5",
          messages: [{ role: "user", content: "Tailor resume" }],
        }),
      }),
      {
        supabase,
        fetchImpl: async (_url, init) => {
          openaiBody = JSON.parse(String(init?.body ?? "{}"));
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "OK" } }],
              usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(oaiRes.status, 200);
    assert.equal("max_tokens" in openaiBody, false);
    assert.equal("temperature" in openaiBody, false);
    assert.equal(typeof openaiBody.max_completion_tokens, "number");
  });
});

test("Slice 1.4: GET /api/byok/models enforces auth, discovers live models with caching, and falls back gracefully on upstream errors", async () => {
  resetByokModelsCacheForTests();
  const masterKey = randomBytes(32).toString("base64");
  const anthropicKey = "sk-ant-discover-1111";
  const geminiKey = "AIzaSy-discover-2222";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "models@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // 1. Unauthenticated -> 401
    const anonRes = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=anthropic"),
      { supabase: store.asAnon() }
    );
    assert.equal(anonRes.status, 401);

    // 2. Invalid provider -> 400
    const badProviderRes = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=unknown"),
      { supabase }
    );
    assert.equal(badProviderRes.status, 400);

    // 3. No key configured for provider -> graceful curated fallback (200)
    const fallbackUnconfigured = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=anthropic"),
      { supabase }
    );
    assert.equal(fallbackUnconfigured.status, 200);
    const unconfBody = await fallbackUnconfigured.json();
    assert.equal(unconfBody.source, "fallback");
    assert.equal(unconfBody.models[0].id, "claude-sonnet-4-5-20250929");

    // 4. Save Anthropic + Gemini keys
    await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-5-20250929",
          apiKey: anthropicKey,
        }),
      }),
      { supabase }
    );
    await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "gemini",
          model: "gemini-2.5-flash",
          apiKey: geminiKey,
        }),
      }),
      { supabase }
    );

    // 5. Live Anthropic model discovery + cache hit on second call
    let anthropicFetchCount = 0;
    const liveFetch: typeof fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.startsWith("https://api.anthropic.com/v1/models")) {
        anthropicFetchCount += 1;
        assert.equal(new Headers(init?.headers).get("x-api-key"), anthropicKey);
        return new Response(
          JSON.stringify({
            data: [
              { id: "claude-sonnet-4-5-20250929", display_name: "Claude Sonnet 4.5" },
              { id: "claude-3-5-haiku-20241022", display_name: "Claude 3.5 Haiku" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (urlStr.startsWith("https://generativelanguage.googleapis.com/v1beta/models")) {
        assert.equal(urlStr.includes("?key="), false, "Gemini models endpoint must NEVER put key in query string");
        assert.equal(new Headers(init?.headers).get("x-goog-api-key"), geminiKey);
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "models/gemini-2.5-flash",
                displayName: "Gemini 4 Hydrogen",
                supportedGenerationMethods: ["generateContent"],
              },
              {
                name: "models/text-embedding-004",
                displayName: "Embedding",
                supportedGenerationMethods: ["embedContent"],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const liveRes1 = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=anthropic"),
      { supabase, fetchImpl: liveFetch }
    );
    assert.equal(liveRes1.status, 200);
    const liveText1 = await liveRes1.text();
    assert.equal(liveText1.includes(anthropicKey), false, "Must never leak API key");
    const liveBody1 = JSON.parse(liveText1);
    assert.equal(liveBody1.source, "live");
    assert.equal(liveBody1.cached, false);
    assert.equal(anthropicFetchCount, 1);
    assert.ok(liveBody1.models.some((m: { id: string }) => m.id === "claude-sonnet-4-5-20250929"));

    // Second request uses cache -> zero additional upstream fetches
    const liveRes2 = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=anthropic"),
      { supabase, fetchImpl: liveFetch }
    );
    assert.equal(liveRes2.status, 200);
    const liveBody2 = await liveRes2.json();
    assert.equal(liveBody2.cached, true);
    assert.equal(anthropicFetchCount, 1);

    // Explicit refresh=1 bypasses cache
    const liveRes3 = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=anthropic&refresh=1"),
      { supabase, fetchImpl: liveFetch }
    );
    assert.equal(liveRes3.status, 200);
    const liveBody3 = await liveRes3.json();
    assert.equal(liveBody3.cached, false);
    assert.equal(anthropicFetchCount, 2);

    // Gemini filters out embedding models and uses x-goog-api-key header
    const gemRes = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=gemini"),
      { supabase, fetchImpl: liveFetch }
    );
    assert.equal(gemRes.status, 200);
    const gemBody = await gemRes.json();
    assert.equal(gemBody.source, "live");
    assert.ok(gemBody.models.some((m: { id: string }) => m.id === "gemini-2.5-flash"));
    assert.equal(
      gemBody.models.some((m: { id: string }) => m.id === "text-embedding-004"),
      false
    );

    // 6. Upstream failure falls back gracefully to curated catalog
    const fallbackErrRes = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=anthropic&refresh=1"),
      {
        supabase,
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: "Upstream 503" } }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          }),
      }
    );
    assert.equal(fallbackErrRes.status, 200);
    const fallbackErrBody = await fallbackErrRes.json();
    assert.equal(fallbackErrBody.source, "fallback");
    assert.equal(fallbackErrBody.models.length, SUPPORTED_MODELS.anthropic.length);
  });

  resetByokModelsCacheForTests();
});

test("Slice 1.5: live-discovered chat model snapshots work end-to-end across BYOK, Tailoring Harness, Career Interview, and Extension while non-chat/cross-provider/unsafe IDs are rejected with 400", async () => {
  resetByokModelsCacheForTests();

  // Direct allowlist & migration contract
  assert.equal(isAllowedModel("anthropic", "claude-sonnet-4-6-20261101"), true);
  assert.equal(isAllowedModel("openai", "gpt-5.3-chat"), true);
  assert.equal(isAllowedModel("gemini", "gemini-4.1-hydrogen"), true);
  assert.equal(
    resolveCurrentModelId("anthropic", "claude-sonnet-4-6-20261101"),
    "claude-sonnet-4-6-20261101"
  );
  assert.equal(resolveCurrentModelId("openai", "gpt-5.3-chat"), "gpt-5.3-chat");
  assert.equal(
    resolveCurrentModelId("gemini", "gemini-4.1-hydrogen"),
    "gemini-4.1-hydrogen"
  );

  // Disallowed: non-chat, cross-provider, injection
  assert.equal(isAllowedModel("openai", "whisper-1"), false);
  assert.equal(isAllowedModel("openai", "text-embedding-3-large"), false);
  assert.equal(isAllowedModel("openai", "gpt-6-audio-preview"), false);
  assert.equal(isAllowedModel("openai", "claude-sonnet-4-5-20250929"), false);
  assert.equal(isAllowedModel("anthropic", "gpt-5"), false);
  assert.equal(isAllowedModel("gemini", "gemini-embedding-001"), false);
  assert.equal(isAllowedModel("gemini", "gemini-2.5-tts"), false);
  assert.equal(isAllowedModel("anthropic", "../evil"), false);
  assert.equal(isAllowedModel("openai", "../evil"), false);

  const masterKey = randomBytes(32).toString("base64");

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "live-snapshot@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // 1. Save initial Anthropic key so GET /api/byok/models can query upstream
    const initSave = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-5-20250929",
          apiKey: "sk-ant-live-snap-1111",
        }),
      }),
      { supabase }
    );
    assert.equal(initSave.status, 200);

    // 2. GET /api/byok/models returns live-discovered snapshot and filters disallowed IDs through isAllowedModel
    const modelsRes = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=anthropic&refresh=1"),
      {
        supabase,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              data: [
                { id: "claude-sonnet-4-6-20261101", display_name: "Claude Sonnet 4.6" },
                { id: "gpt-5.3-chat", display_name: "Cross Provider Noise" },
                { id: "../evil", display_name: "Bad Path" },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          ),
      }
    );
    assert.equal(modelsRes.status, 200);
    const modelsBody = await modelsRes.json();
    assert.ok(
      modelsBody.models.some((m: { id: string }) => m.id === "claude-sonnet-4-6-20261101")
    );
    assert.equal(
      modelsBody.models.some((m: { id: string }) => m.id === "gpt-5.3-chat"),
      false
    );
    assert.equal(
      modelsBody.models.some((m: { id: string }) => m.id === "../evil"),
      false
    );

    // 3. POST /api/byok/test accepts live-discovered snapshot and rejects disallowed IDs with 400
    const badTestRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          model: "whisper-1",
          apiKey: "sk-proj-test-1234",
        }),
      }),
      { supabase }
    );
    assert.equal(badTestRes.status, 400);

    let testedModel = "";
    const okTestRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-6-20261101",
          apiKey: "sk-ant-live-snap-1111",
        }),
      }),
      {
        supabase,
        fetchImpl: async (_url, init) => {
          testedModel = JSON.parse(String(init?.body ?? "{}")).model;
          return new Response(
            JSON.stringify({ content: [{ text: "OK" }], usage: { input_tokens: 5, output_tokens: 1 } }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(okTestRes.status, 200);
    assert.equal(testedModel, "claude-sonnet-4-6-20261101");

    // 4. PUT /api/byok saves live-discovered snapshot and GET /api/byok preserves it (does NOT reset to default)
    const saveLiveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-6-20261101",
        }),
      }),
      { supabase }
    );
    assert.equal(saveLiveRes.status, 200);
    const saveLiveBody = await saveLiveRes.json();
    assert.equal(saveLiveBody.activeModel, "claude-sonnet-4-6-20261101");

    const getStatusRes = await handleGetByok(
      new NextRequest("http://localhost:3000/api/byok", { method: "GET" }),
      { supabase }
    );
    assert.equal(getStatusRes.status, 200);
    const getStatusBody = await getStatusRes.json();
    assert.equal(getStatusBody.activeModel, "claude-sonnet-4-6-20261101");

    // 5. POST /api/tailoring/run succeeds with saved live-discovered snapshot and rejects cross-provider model with 400
    const badTailorRes = await handleRunTailoringHarness(
      new NextRequest("http://localhost:3000/api/tailoring/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "quick",
          provider: "anthropic",
          model: "gpt-5.3-chat",
          baseStructured: {
            contact: { fullName: "Ana Gomez", email: "ana@example.com" },
            summary: "Data analyst experienced in SQL.",
            skills: ["SQL"],
            experience: [],
            education: [],
            projects: [],
          },
          selectedSections: ["summary"],
          selectedKeywords: [],
          job: { title: "Data Analyst", company: "FlowFRU" },
        }),
      }),
      { supabase }
    );
    assert.equal(badTailorRes.status, 400);

    let harnessModel = "";
    const okTailorRes = await handleRunTailoringHarness(
      new NextRequest("http://localhost:3000/api/tailoring/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "quick",
          baseStructured: {
            contact: { fullName: "Ana Gomez", email: "ana@example.com" },
            summary: "Data analyst experienced in SQL.",
            skills: ["SQL"],
            experience: [],
            education: [],
            projects: [],
          },
          selectedSections: ["summary"],
          selectedKeywords: [],
          job: { title: "Data Analyst", company: "FlowFRU" },
        }),
      }),
      {
        supabase,
        fetchImpl: async (_url, init) => {
          harnessModel = JSON.parse(String(init?.body ?? "{}")).model;
          return new Response(
            JSON.stringify({
              content: [
                {
                  text: '```json\n{"assistantReply":"Updated summary.","summary":"SQL-focused Data Analyst delivering accurate reporting."}\n```',
                },
              ],
              usage: { input_tokens: 20, output_tokens: 15 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(okTailorRes.status, 200);
    assert.equal(harnessModel, "claude-sonnet-4-6-20261101");

    // 6. Career Interview turn works with live-discovered snapshot
    const createdSession = await createCareerInterviewSession(
      { mode: "standalone", targetRoleOrProject: "SQL Warehouse Migration" },
      { supabase }
    );
    let interviewModel = "";
    const turnResult = await executeCareerInterviewTurn(
      createdSession.session.id,
      { message: "I owned the SQL warehouse migration across 12 analysts." },
      {
        supabase,
        fetchImpl: async (_url, init) => {
          interviewModel = JSON.parse(String(init?.body ?? "{}")).model;
          return new Response(
            JSON.stringify({
              content: [
                {
                  text: JSON.stringify({
                    phase: "technical_decisions",
                    assistantMessage: "What schema trade-offs did you make?",
                    extractedMemories: [],
                    sessionCompleteSuggested: false,
                  }),
                },
              ],
              usage: { input_tokens: 20, output_tokens: 12 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(interviewModel, "claude-sonnet-4-6-20261101");
    assert.equal(turnResult.turnUsage.model, "claude-sonnet-4-6-20261101");

    // 7. Extension draft-answer works with live-discovered snapshot and rejects disallowed model with 400
    const serviceClient = store.asServiceRole();
    const extToken = generateExtensionToken();
    await serviceClient.from("extension_tokens").insert({
      user_id: user.id,
      label: "Live Snapshot Test",
      token_hash: extToken.hash,
      token_prefix: extToken.prefix,
    });
    const badDraftRes = await handlePostExtensionDraftAnswer(
      new NextRequest("http://localhost:3000/api/extension/draft-answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${extToken.plaintext}`,
        },
        body: JSON.stringify({
          question: "Why do you want to join FlowFRU?",
          provider: "anthropic",
          model: "../evil",
        }),
      }),
      { supabase: serviceClient as never }
    );
    assert.equal(badDraftRes.status, 400);

    let draftModel = "";
    const okDraftRes = await handlePostExtensionDraftAnswer(
      new NextRequest("http://localhost:3000/api/extension/draft-answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${extToken.plaintext}`,
        },
        body: JSON.stringify({
          question: "Why do you want to join FlowFRU?",
        }),
      }),
      {
        supabase: serviceClient as never,
        fetchImpl: async (_url, init) => {
          draftModel = JSON.parse(String(init?.body ?? "{}")).model;
          return new Response(
            JSON.stringify({
              content: [{ text: "I bring hands-on SQL experience aligned with FlowFRU." }],
              usage: { input_tokens: 18, output_tokens: 10 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(okDraftRes.status, 200);
    assert.equal(draftModel, "claude-sonnet-4-6-20261101");
  });

  resetByokModelsCacheForTests();
});
