import test from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_LLM_PROVIDERS,
  DIRECT_API_PROVIDERS,
  SUPPORTED_MODELS,
  createEmptyByokStatus,
  detectDirectProviderFromApiKey,
  getDefaultModelForProvider,
  isAllowedModel,
  isAllowedProvider,
  resolveCurrentModelId,
} from "../src/lib/llm/types";

test("Slice 1: OpenRouter is removed and detectDirectProviderFromApiKey classifies Gemini, Anthropic, and OpenAI while rejecting OpenRouter and unrecognized keys", () => {
  // OpenRouter is completely removed from allowed providers and empty status
  assert.equal(isAllowedProvider("openrouter"), false);
  assert.equal(
    (ALLOWED_LLM_PROVIDERS as readonly string[]).includes("openrouter"),
    false
  );
  assert.deepEqual(DIRECT_API_PROVIDERS, ["gemini", "anthropic", "openai"]);

  const empty = createEmptyByokStatus();
  assert.equal("openrouter" in empty.providers, false);
  assert.equal(empty.providers.gemini.configured, false);
  assert.equal(empty.providers.anthropic.configured, false);
  assert.equal(empty.providers.openai.configured, false);

  // Direct provider defaults & real catalogs remain intact
  assert.equal(getDefaultModelForProvider("gemini"), "gemini-2.5-flash");
  assert.equal(getDefaultModelForProvider("anthropic"), "claude-sonnet-4-5-20250929");
  assert.equal(getDefaultModelForProvider("openai"), "gpt-4o");
  for (const provider of DIRECT_API_PROVIDERS) {
    assert.ok(SUPPORTED_MODELS[provider].some((m) => m.recommended));
  }

  // Auto-detection: Google Gemini (AIza...)
  const geminiDetect = detectDirectProviderFromApiKey("AIzaSyB-sample-gemini-key-123456");
  assert.equal(geminiDetect.ok, true);
  if (geminiDetect.ok) {
    assert.equal(geminiDetect.provider, "gemini");
    assert.equal(geminiDetect.providerLabel, "Google Gemini");
  }

  // Auto-detection: Anthropic (sk-ant-...)
  const anthropicDetect = detectDirectProviderFromApiKey("sk-ant-api03-sample-key-987654");
  assert.equal(anthropicDetect.ok, true);
  if (anthropicDetect.ok) {
    assert.equal(anthropicDetect.provider, "anthropic");
    assert.equal(anthropicDetect.providerLabel, "Anthropic");
  }

  // Auto-detection: OpenAI project key (sk-proj-...) and legacy key (sk-...)
  const openaiProjDetect = detectDirectProviderFromApiKey("sk-proj-sample-openai-key-5555");
  assert.equal(openaiProjDetect.ok, true);
  if (openaiProjDetect.ok) {
    assert.equal(openaiProjDetect.provider, "openai");
    assert.equal(openaiProjDetect.providerLabel, "OpenAI");
  }

  const openaiLegacyDetect = detectDirectProviderFromApiKey("sk-legacyOpenAiKey1234567890");
  assert.equal(openaiLegacyDetect.ok, true);
  if (openaiLegacyDetect.ok) {
    assert.equal(openaiLegacyDetect.provider, "openai");
    assert.equal(openaiLegacyDetect.providerLabel, "OpenAI");
  }

  // Rejects OpenRouter keys explicitly (must NOT misclassify sk-or-... as OpenAI)
  const openRouterDetect = detectDirectProviderFromApiKey("sk-or-v1-secret-test-key-1234");
  assert.equal(openRouterDetect.ok, false);
  if (!openRouterDetect.ok) {
    assert.equal(openRouterDetect.code, "unsupported_openrouter");
    assert.match(openRouterDetect.error, /OpenRouter/i);
  }

  // Rejects empty, malformed, incomplete, and unrecognized keys cleanly
  const emptyDetect = detectDirectProviderFromApiKey("   ");
  assert.equal(emptyDetect.ok, false);
  if (!emptyDetect.ok) {
    assert.equal(emptyDetect.code, "empty");
  }

  const whitespaceDetect = detectDirectProviderFromApiKey("AIzaSy bad key with spaces");
  assert.equal(whitespaceDetect.ok, false);
  if (!whitespaceDetect.ok) {
    assert.equal(whitespaceDetect.code, "invalid_format");
  }

  const shortDetect = detectDirectProviderFromApiKey("sk-short");
  assert.equal(shortDetect.ok, false);
  if (!shortDetect.ok) {
    assert.equal(shortDetect.code, "invalid_format");
  }

  const unknownDetect = detectDirectProviderFromApiKey("gsk_unrecognized_provider_key_1234");
  assert.equal(unknownDetect.ok, false);
  if (!unknownDetect.ok) {
    assert.equal(unknownDetect.code, "unrecognized_prefix");
    assert.match(unknownDetect.error, /Google Gemini|Anthropic|OpenAI/i);
  }

  // Legacy model migrations & allowlist gates remain intact
  assert.equal(isAllowedModel("gemini", "gemini-2.5-flash"), true);
  assert.equal(isAllowedModel("anthropic", "claude-sonnet-4-5-20250929"), true);
  assert.equal(isAllowedModel("openai", "gpt-4o"), true);
  assert.equal(isAllowedModel("openai", "gpt-4o-realtime-preview"), false);
  assert.equal(resolveCurrentModelId("anthropic", "claude-sonnet-5-5"), "claude-sonnet-4-5-20250929");
});

test("Slice 2: POST /api/byok/models, POST /api/byok/test, and PUT /api/byok auto-detect Gemini, Anthropic, and OpenAI server-side, encrypt with AES-256-GCM, reject invalid/OpenRouter keys, and never leak plaintext keys", async () => {
  const { randomBytes } = await import("node:crypto");
  const { NextRequest } = await import("next/server");
  const { isEncryptedField } = await import("../src/lib/encryption");
  const { handleGetByok, handleSaveByok, handleTestByok } = await import(
    "../src/lib/llm/byok-handler"
  );
  const { handlePostByokModels, resetByokModelsCacheForTests } = await import(
    "../src/lib/llm/byok-models-handler"
  );
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );

  resetByokModelsCacheForTests();
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  const geminiKey = "AIzaSy-auto-detect-gemini-secret-1111";
  const anthropicKey = "sk-ant-api03-auto-detect-secret-2222";
  const openaiProjKey = "sk-proj-auto-detect-openai-secret-3333";
  const openaiLegacyKey = "sk-legacyAutoDetectOpenAiSecret4444";

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "autodetect@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const stubFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      calls.push({ url, headers });

      if (url === "https://generativelanguage.googleapis.com/v1beta/models") {
        assert.equal(url.includes("?key="), false);
        if (headers["x-goog-api-key"] === "AIzaSy-revoked-gemini-key-0000") {
          return new Response(
            JSON.stringify({ error: { message: "API key not valid." } }),
            { status: 403, headers: { "Content-Type": "application/json" } }
          );
        }
        assert.equal(headers["x-goog-api-key"], geminiKey);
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

      if (url === "https://api.anthropic.com/v1/models") {
        assert.equal(headers["x-api-key"], anthropicKey);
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

      if (url === "https://api.openai.com/v1/models") {
        if (headers.authorization === "Bearer sk-proj-invalid-openai-key-0000") {
          return new Response(
            JSON.stringify({ error: { message: "Incorrect API key provided." } }),
            { status: 401, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            data: [{ id: "gpt-4.1" }, { id: "gpt-4o" }, { id: "whisper-1" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.includes(":generateContent")) {
        assert.equal(headers["x-goog-api-key"], geminiKey);
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: "OK" }] } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url === "https://api.anthropic.com/v1/messages") {
        assert.equal(headers["x-api-key"], anthropicKey);
        return new Response(
          JSON.stringify({
            content: [{ text: "OK" }],
            usage: { input_tokens: 5, output_tokens: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url === "https://api.openai.com/v1/chat/completions") {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "OK" } }],
            usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response("Not Found", { status: 404 });
    };

    // 1. Auto-detect Gemini via POST /api/byok/models without provider field
    const gemModelsRes = await handlePostByokModels(
      new NextRequest("http://localhost:3000/api/byok/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: geminiKey, refresh: true }),
      }),
      { supabase, fetchImpl: stubFetch }
    );
    assert.equal(gemModelsRes.status, 200);
    const gemModelsText = await gemModelsRes.text();
    assert.equal(gemModelsText.includes(geminiKey), false);
    const gemModelsJson = JSON.parse(gemModelsText);
    assert.equal(gemModelsJson.provider, "gemini");
    assert.equal(gemModelsJson.providerLabel, "Google Gemini");
    assert.equal(gemModelsJson.detected, true);
    assert.equal(gemModelsJson.source, "live");
    assert.ok(gemModelsJson.models.some((m: { id: string }) => m.id === "gemini-2.5-pro"));

    // 2. Auto-detect Anthropic via POST /api/byok/models without provider field
    const antModelsRes = await handlePostByokModels(
      new NextRequest("http://localhost:3000/api/byok/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: anthropicKey, refresh: true }),
      }),
      { supabase, fetchImpl: stubFetch }
    );
    assert.equal(antModelsRes.status, 200);
    const antModelsText = await antModelsRes.text();
    assert.equal(antModelsText.includes(anthropicKey), false);
    const antModelsJson = JSON.parse(antModelsText);
    assert.equal(antModelsJson.provider, "anthropic");
    assert.equal(antModelsJson.providerLabel, "Anthropic");
    assert.equal(antModelsJson.source, "live");
    assert.ok(
      antModelsJson.models.some((m: { id: string }) => m.id === "claude-sonnet-4-5-20250929")
    );

    // 3. Auto-detect OpenAI (sk-proj-... and sk-...) via POST /api/byok/models without provider field
    for (const oaiKey of [openaiProjKey, openaiLegacyKey]) {
      const oaiModelsRes = await handlePostByokModels(
        new NextRequest("http://localhost:3000/api/byok/models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ apiKey: oaiKey, refresh: true }),
        }),
        { supabase, fetchImpl: stubFetch }
      );
      assert.equal(oaiModelsRes.status, 200);
      const oaiText = await oaiModelsRes.text();
      assert.equal(oaiText.includes(oaiKey), false);
      const oaiJson = JSON.parse(oaiText);
      assert.equal(oaiJson.provider, "openai");
      assert.equal(oaiJson.providerLabel, "OpenAI");
      assert.equal(oaiJson.source, "live");
      assert.ok(oaiJson.models.some((m: { id: string }) => m.id === "gpt-4.1"));
      assert.equal(
        oaiJson.models.some((m: { id: string }) => m.id === "whisper-1"),
        false
      );
    }

    // 4. Rejects OpenRouter keys & unrecognized keys with 400 and zero upstream calls
    const callsBeforeReject = calls.length;
    const orKeyRes = await handlePostByokModels(
      new NextRequest("http://localhost:3000/api/byok/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: "sk-or-v1-middleman-key-9999" }),
      }),
      { supabase, fetchImpl: stubFetch }
    );
    assert.equal(orKeyRes.status, 400);
    const orKeyJson = await orKeyRes.json();
    assert.match(orKeyJson.error, /OpenRouter/i);

    const unknownKeyRes = await handlePostByokModels(
      new NextRequest("http://localhost:3000/api/byok/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: "not-a-valid-provider-key-1234" }),
      }),
      { supabase, fetchImpl: stubFetch }
    );
    assert.equal(unknownKeyRes.status, 400);
    assert.equal(calls.length, callsBeforeReject, "Invalid key formats must not call upstream");

    // 5. Upstream 401/403 on candidate key returns 422 with actionable error and zero key leak
    const invalidOaiRes = await handlePostByokModels(
      new NextRequest("http://localhost:3000/api/byok/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: "sk-proj-invalid-openai-key-0000" }),
      }),
      { supabase, fetchImpl: stubFetch }
    );
    assert.equal(invalidOaiRes.status, 422);
    const invalidOaiText = await invalidOaiRes.text();
    assert.equal(invalidOaiText.includes("sk-proj-invalid-openai-key-0000"), false);
    assert.match(JSON.parse(invalidOaiText).error, /OpenAI|rejected|invalid/i);

    const revokedGemRes = await handlePostByokModels(
      new NextRequest("http://localhost:3000/api/byok/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: "AIzaSy-revoked-gemini-key-0000" }),
      }),
      { supabase, fetchImpl: stubFetch }
    );
    assert.equal(revokedGemRes.status, 422);

    // 6. POST /api/byok/test auto-detects provider without persisting
    const testGemRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: geminiKey, model: "gemini-2.5-flash" }),
      }),
      { supabase, fetchImpl: stubFetch }
    );
    assert.equal(testGemRes.status, 200);
    const testGemText = await testGemRes.text();
    assert.equal(testGemText.includes(geminiKey), false);
    const testGemJson = JSON.parse(testGemText);
    assert.equal(testGemJson.ok, true);
    assert.equal(testGemJson.provider, "gemini");
    assert.equal(testGemJson.providerLabel, "Google Gemini");
    assert.equal(
      store.tables.users.find((u) => u.id === user.id)?.byok_credentials_encrypted,
      null
    );

    // 7. PUT /api/byok auto-detects provider, encrypts via AES-256-GCM, and never returns plaintext key
    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: anthropicKey,
          model: "claude-sonnet-4-5-20250929",
        }),
      }),
      { supabase }
    );
    assert.equal(saveRes.status, 200);
    const saveText = await saveRes.text();
    assert.equal(saveText.includes(anthropicKey), false);
    const saveJson = JSON.parse(saveText);
    assert.equal(saveJson.configured, true);
    assert.equal(saveJson.activeProvider, "anthropic");
    assert.equal(saveJson.activeProviderLabel, "Anthropic");
    assert.equal(saveJson.activeModel, "claude-sonnet-4-5-20250929");
    assert.ok(saveJson.maskedKey?.endsWith("2222"));

    const userRow = store.tables.users.find((u) => u.id === user.id);
    assert.ok(userRow?.byok_credentials_encrypted);
    assert.equal(isEncryptedField(userRow.byok_credentials_encrypted), true);
    assert.equal(
      JSON.stringify(userRow.byok_credentials_encrypted).includes(anthropicKey),
      false
    );

    // 8. Model-only update via PUT /api/byok without provider or apiKey updates active provider cleanly
    const modelSwitchRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "claude-3-5-haiku-20241022" }),
      }),
      { supabase }
    );
    assert.equal(modelSwitchRes.status, 200);
    const modelSwitchJson = await modelSwitchRes.json();
    assert.equal(modelSwitchJson.activeProvider, "anthropic");
    assert.equal(modelSwitchJson.activeModel, "claude-3-5-haiku-20241022");

    // 9. GET /api/byok returns masked status and activeProviderLabel, zero plaintext leakage
    const getRes = await handleGetByok(
      new NextRequest("http://localhost:3000/api/byok", { method: "GET" }),
      { supabase }
    );
    assert.equal(getRes.status, 200);
    const getText = await getRes.text();
    assert.equal(getText.includes(anthropicKey), false);
    const getJson = JSON.parse(getText);
    assert.equal(getJson.activeProvider, "anthropic");
    assert.equal(getJson.activeProviderLabel, "Anthropic");

    // 10. Rejects OpenRouter save & mismatched provider/key with 400
    const openRouterSaveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openrouter",
          apiKey: "sk-or-v1-test-key-1234",
        }),
      }),
      { supabase }
    );
    assert.equal(openRouterSaveRes.status, 400);

    const mismatchSaveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          apiKey: geminiKey,
        }),
      }),
      { supabase }
    );
    assert.equal(mismatchSaveRes.status, 400);
  } finally {
    resetByokModelsCacheForTests();
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 3: OpenRouter OAuth routes are removed and auto-detected direct AI Connection powers Tailoring Harness, streaming Burble Career Interview, and extension open-ended drafting", async () => {
  const { existsSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { randomBytes } = await import("node:crypto");
  const { NextRequest } = await import("next/server");
  const { handleSaveByok } = await import("../src/lib/llm/byok-handler");
  const { handleRunTailoringHarness } = await import(
    "../src/lib/llm/tailoring-harness/route-handler"
  );
  const { createCareerInterviewSession } = await import(
    "../src/lib/career-interview"
  );
  const { handleCareerInterviewTurn } = await import(
    "../src/lib/career-interview-handler"
  );
  const { handlePostExtensionDraftAnswer } = await import(
    "../src/lib/extension-api-handler"
  );
  const { generateExtensionToken } = await import("../src/lib/extension-auth");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );

  // 1. OpenRouter OAuth routes and handler files are removed
  assert.equal(
    existsSync(join(process.cwd(), "src/app/api/byok/openrouter/start/route.ts")),
    false,
    "OpenRouter OAuth start route must be removed"
  );
  assert.equal(
    existsSync(join(process.cwd(), "src/app/api/byok/openrouter/callback/route.ts")),
    false,
    "OpenRouter OAuth callback route must be removed"
  );
  assert.equal(
    existsSync(join(process.cwd(), "src/lib/llm/openrouter-oauth-handler.ts")),
    false,
    "OpenRouter OAuth handler module must be removed"
  );

  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  const geminiSecret = "AIzaSy-e2e-direct-gemini-secret-7777";

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "e2e-direct@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // Save Gemini key via single-box auto-detection (no provider field)
    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apiKey: geminiSecret,
          model: "gemini-2.5-flash",
        }),
      }),
      { supabase }
    );
    assert.equal(saveRes.status, 200);
    const saveJson = await saveRes.json();
    assert.equal(saveJson.activeProvider, "gemini");

    const encoder = new TextEncoder();
    const makeSseResponse = (chunks: string[]) =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const c of chunks) controller.enqueue(encoder.encode(c));
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );

    const seenUrls: string[] = [];
    const stubGeminiFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      seenUrls.push(url);
      assert.equal(headers["x-goog-api-key"], geminiSecret);
      assert.equal(url.includes("?key="), false);

      if (url.includes("streamGenerateContent?alt=sse")) {
        const interviewJson = JSON.stringify({
          phase: "impact_and_metrics",
          assistantMessage:
            "Nice impact on the ETL pipeline! What measurable latency reduction did your team achieve?",
          recommendedAnswer: "We cut nightly ETL latency by 45% across 18 tables.",
          options: ["Cut ETL runtime by 40%+", "Reduced warehouse spend"],
          extractedMemories: [],
          sessionCompleteSuggested: false,
        });
        return makeSseResponse([
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: interviewJson }] } }],
            usageMetadata: {
              promptTokenCount: 40,
              candidatesTokenCount: 18,
              totalTokenCount: 58,
            },
          })}\n\n`,
        ]);
      }

      const reqBody = String(init?.body ?? "");
      if (reqBody.includes("assistantReply") || reqBody.includes("Data Analyst")) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: '```json\n{"assistantReply":"Sharpened summary for SQL Data Analyst role.","summary":"Data analyst specializing in SQL analytics and executive reporting."}\n```',
                    },
                  ],
                },
              },
            ],
            usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 25, totalTokenCount: 75 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "I led SQL warehouse automation that cut weekly reporting time.",
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 12, totalTokenCount: 32 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    // 2. Tailoring Harness executes against auto-detected Gemini AI Connection
    const tailorRes = await handleRunTailoringHarness(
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
      { supabase, fetchImpl: stubGeminiFetch }
    );
    assert.equal(tailorRes.status, 200);
    const tailorJson = await tailorRes.json();
    assert.equal(tailorJson.usage.provider, "gemini");
    assert.equal(tailorJson.usage.model, "gemini-2.5-flash");
    assert.match(tailorJson.structuredContent.summary, /SQL analytics/i);

    // 3. Streaming Burble Career Interview executes against auto-detected Gemini AI Connection
    const created = await createCareerInterviewSession(
      { mode: "standalone", targetRoleOrProject: "SQL Warehouse Automation" },
      { supabase: supabase as never }
    );
    const sseRes = await handleCareerInterviewTurn(
      new Request(
        `http://localhost:3000/api/career-interview/sessions/${created.session.id}/turn?stream=1`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify({
            message: "I rebuilt our SQL ETL pipeline for finance reporting.",
          }),
        }
      ),
      created.session.id,
      {
        supabase: supabase as never,
        fetchImpl: stubGeminiFetch,
      }
    );
    assert.equal(sseRes.status, 200);
    const sseText = await sseRes.text();
    assert.match(sseText, /latency reduction/i);
    assert.match(sseText, /"provider":"gemini"/);

    // 4. Extension open-ended drafting executes against auto-detected Gemini AI Connection
    const serviceClient = store.asServiceRole();
    const extToken = generateExtensionToken();
    await serviceClient.from("extension_tokens").insert({
      user_id: user.id,
      label: "Direct AI Key Ext",
      token_hash: extToken.hash,
      token_prefix: extToken.prefix,
    });
    const draftRes = await handlePostExtensionDraftAnswer(
      new NextRequest("http://localhost:3000/api/extension/draft-answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${extToken.plaintext}`,
        },
        body: JSON.stringify({
          question: "Describe a recent automation project you led.",
        }),
      }),
      { supabase: serviceClient as never, fetchImpl: stubGeminiFetch }
    );
    assert.equal(draftRes.status, 200);
    const draftJson = await draftRes.json();
    assert.equal(draftJson.provider, "gemini");

    assert.ok(seenUrls.length >= 3);
    assert.ok(
      seenUrls.every((u) => u.startsWith("https://generativelanguage.googleapis.com/")),
      "All server-side consumers must route directly to Google Gemini"
    );
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 4: byok-client auto-detect helpers omit provider, surface 400/422 errors cleanly, and retry/reset shared status cache", async () => {
  const {
    detectAndFetchByokModels,
    ensureByokStatusLoaded,
    getByokStatusSnapshot,
    resetByokStatusCache,
    resetByokStatusCacheForTests,
    saveByokConfig,
    testByokConnection,
  } = await import("../src/lib/llm/byok-client");

  resetByokStatusCacheForTests();

  // 1. Transient fetch error does NOT lock isLoaded=true; subsequent retry succeeds
  let attempts = 0;
  const flakyFetch: typeof fetch = async () => {
    attempts += 1;
    if (attempts === 1) {
      throw new Error("Transient network timeout");
    }
    const okStatus = createEmptyByokStatus();
    okStatus.configured = true;
    okStatus.activeProvider = "gemini";
    okStatus.activeProviderLabel = "Google Gemini";
    okStatus.activeModel = "gemini-2.5-flash";
    okStatus.maskedKey = "AIzaSyB••••••••1234";
    okStatus.providers.gemini = {
      configured: true,
      model: "gemini-2.5-flash",
      maskedKey: "AIzaSyB••••••••1234",
    };
    return new Response(JSON.stringify(okStatus), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  await assert.rejects(() => ensureByokStatusLoaded(flakyFetch), /Transient network timeout/);
  assert.equal(getByokStatusSnapshot().isLoaded, false);

  const recovered = await ensureByokStatusLoaded(flakyFetch);
  assert.equal(attempts, 2);
  assert.equal(recovered.configured, true);
  assert.equal(recovered.activeProvider, "gemini");
  assert.equal(getByokStatusSnapshot().isLoaded, true);

  // Sign-out reset clears cached snapshot
  resetByokStatusCache();
  assert.equal(getByokStatusSnapshot().isLoaded, false);
  assert.equal(getByokStatusSnapshot().status.configured, false);

  // 2. Auto-detect model discovery, test, and save omit provider when using unified single-box input
  const capturedCalls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  const autoDetectFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    capturedCalls.push({ url, method, body });

    if (url === "/api/byok/models" && method === "POST") {
      if (body?.apiKey === "sk-or-v1-bad-1234") {
        return new Response(
          JSON.stringify({ error: "OpenRouter keys are no longer supported." }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          provider: "anthropic",
          providerLabel: "Anthropic",
          detected: true,
          verified: true,
          source: "live",
          cached: false,
          models: [
            {
              id: "claude-sonnet-4-5-20250929",
              name: "Claude Sonnet 4.5",
              provider: "anthropic",
              description: "Balanced model",
              contextWindow: "200k tokens",
              recommended: true,
              liveDiscovered: true,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url === "/api/byok/test" && method === "POST") {
      return new Response(
        JSON.stringify({
          ok: true,
          provider: "anthropic",
          providerLabel: "Anthropic",
          model: "claude-sonnet-4-5-20250929",
          latencyMs: 95,
          message: "Connected successfully to Anthropic (claude-sonnet-4-5-20250929).",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url === "/api/byok" && method === "PUT") {
      const next = createEmptyByokStatus();
      next.configured = true;
      next.activeProvider = "anthropic";
      next.activeProviderLabel = "Anthropic";
      next.activeModel = "claude-sonnet-4-5-20250929";
      next.maskedKey = "sk-ant-••••••••••••9999";
      next.providers.anthropic = {
        configured: true,
        model: "claude-sonnet-4-5-20250929",
        maskedKey: "sk-ant-••••••••••••9999",
      };
      return new Response(JSON.stringify(next), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("Not Found", { status: 404 });
  };

  const rejected = await detectAndFetchByokModels(
    { apiKey: "sk-or-v1-bad-1234", refresh: true },
    autoDetectFetch
  );
  assert.equal(rejected.ok, false);
  assert.match(rejected.error ?? "", /OpenRouter/i);

  const detected = await detectAndFetchByokModels(
    { apiKey: "sk-ant-api03-client-test-9999", refresh: true },
    autoDetectFetch
  );
  assert.equal(detected.ok, true);
  assert.equal(detected.provider, "anthropic");
  assert.equal(detected.providerLabel, "Anthropic");
  assert.equal(detected.models[0]?.id, "claude-sonnet-4-5-20250929");
  assert.equal("provider" in (capturedCalls[1].body ?? {}), false);

  const tested = await testByokConnection(
    { apiKey: "sk-ant-api03-client-test-9999", model: "claude-sonnet-4-5-20250929" },
    autoDetectFetch
  );
  assert.equal(tested.ok, true);
  assert.equal(tested.provider, "anthropic");
  assert.equal(tested.providerLabel, "Anthropic");

  const saved = await saveByokConfig(
    { apiKey: "sk-ant-api03-client-test-9999", model: "claude-sonnet-4-5-20250929" },
    autoDetectFetch
  );
  assert.equal(saved.activeProvider, "anthropic");
  assert.equal(getByokStatusSnapshot().status.activeProvider, "anthropic");

  resetByokStatusCacheForTests();
});

test("Slice 5: AiConnectionPanel and SettingsWorkspace render single unified API key input with provider badge and zero OpenRouter or multi-tab controls", async () => {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { AiConnectionPanel } = await import(
    "../src/components/llm/LLMSettingsModal"
  );
  const { SettingsWorkspace } = await import(
    "../src/components/settings/SettingsWorkspace"
  );
  const { resetByokStatusCacheForTests } = await import(
    "../src/lib/llm/byok-client"
  );

  resetByokStatusCacheForTests();

  // 1. Unconfigured single-box AiConnectionPanel
  const unconfiguredHtml = renderToStaticMarkup(
    React.createElement(AiConnectionPanel, {
      returnTo: "/settings",
      isActive: false,
    })
  );

  // Must have single unified API key input
  assert.match(unconfiguredHtml, /id="ai-connection-key-input"/);
  assert.match(unconfiguredHtml, /Google Gemini/i);
  assert.match(unconfiguredHtml, /Anthropic/i);
  assert.match(unconfiguredHtml, /OpenAI/i);
  assert.match(unconfiguredHtml, /AES-256-GCM/i);

  // Must NOT contain OpenRouter OAuth, OpenRouter text, OmniRoute, or multi-tab controls
  assert.equal(/OpenRouter/i.test(unconfiguredHtml), false, "OpenRouter must be removed");
  assert.equal(
    /\/api\/byok\/openrouter\/start/.test(unconfiguredHtml),
    false,
    "OpenRouter OAuth link must be removed"
  );
  assert.equal(
    /Custom OpenAI-Compatible|OmniRoute/i.test(unconfiguredHtml),
    false,
    "Custom gateway / OmniRoute tab must be removed"
  );
  assert.equal(
    /Advanced: Direct Anthropic|Hide Advanced/i.test(unconfiguredHtml),
    false,
    "Advanced multi-tab toggle must be removed"
  );
  assert.equal(
    /Claude \(Direct\)|OpenAI \(Direct\)/i.test(unconfiguredHtml),
    false,
    "Per-provider tabs must be removed"
  );
  assert.equal(
    /BYOK Key/i.test(unconfiguredHtml),
    false,
    "Must use canonical AI Connection terminology"
  );

  // 2. Configured AiConnectionPanel renders detected/connected provider badge, masked key, and model selector
  const configuredStatus = createEmptyByokStatus();
  configuredStatus.configured = true;
  configuredStatus.activeProvider = "gemini";
  configuredStatus.activeProviderLabel = "Google Gemini";
  configuredStatus.activeModel = "gemini-2.5-flash";
  configuredStatus.maskedKey = "AIzaSyB••••••••••••4321";
  configuredStatus.providers.gemini = {
    configured: true,
    model: "gemini-2.5-flash",
    maskedKey: "AIzaSyB••••••••••••4321",
  };

  const configuredHtml = renderToStaticMarkup(
    React.createElement(AiConnectionPanel, {
      isActive: false,
      initialStatus: configuredStatus,
    })
  );

  assert.match(configuredHtml, /data-testid="detected-provider-badge"/);
  assert.match(configuredHtml, /Google Gemini/);
  assert.match(configuredHtml, /AIzaSyB••••••••••••4321/);
  assert.match(configuredHtml, /id="ai-connection-model-select"/);
  assert.match(configuredHtml, /gemini-2\.5-flash/);

  // 3. SettingsWorkspace has zero OpenRouter mentions in AI Connection section
  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsWorkspace, {
      account: {
        email: "candidate@flowfru.test",
        provider: "google",
        providerLabel: "Google",
        hasPasswordAuth: false,
      },
      initialExtensionTokens: [],
    })
  );
  assert.match(settingsHtml, /AI Connection/);
  assert.equal(/OpenRouter/i.test(settingsHtml), false, "Settings must not reference OpenRouter");
  assert.match(settingsHtml, /id="ai-connection-key-input"/);
});
