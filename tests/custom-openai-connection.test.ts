import test from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_LLM_PROVIDERS,
  SUPPORTED_MODELS,
  createEmptyByokStatus,
  getDefaultModelForProvider,
  isAllowedModel,
  isAllowedProvider,
} from "../src/lib/llm/types";
import { validateCustomOpenAiBaseUrl } from "../src/lib/llm/custom-openai-url";

test("Slice 1: custom_openai provider types and dev-localhost vs prod-HTTPS SSRF validation", async () => {
  assert.ok(ALLOWED_LLM_PROVIDERS.includes("custom_openai"));
  assert.equal(isAllowedProvider("custom_openai"), true);
  assert.ok(SUPPORTED_MODELS.custom_openai.length >= 1);
  assert.ok(getDefaultModelForProvider("custom_openai").length > 0);

  // Arbitrary safe OpenAI-compatible model IDs are allowed; unsafe IDs are rejected
  assert.equal(isAllowedModel("custom_openai", "gpt-4o"), true);
  assert.equal(isAllowedModel("custom_openai", "anthropic/claude-sonnet-4"), true);
  assert.equal(isAllowedModel("custom_openai", "llama3.2:latest"), true);
  assert.equal(isAllowedModel("custom_openai", "../etc/passwd"), false);
  assert.equal(isAllowedModel("custom_openai", "bad model name"), false);

  const empty = createEmptyByokStatus();
  assert.equal(empty.providers.custom_openai.configured, false);
  assert.equal(empty.providers.custom_openai.baseUrl ?? null, null);

  // Local dev: allows http://localhost:* and http://127.0.0.1:* and normalizes trailing slash
  const devLocal = await validateCustomOpenAiBaseUrl("http://localhost:20128/v1/", {
    isProduction: false,
  });
  assert.equal(devLocal.ok, true);
  if (devLocal.ok) {
    assert.equal(devLocal.baseUrl, "http://localhost:20128/v1");
  }

  const devLoopback = await validateCustomOpenAiBaseUrl("http://127.0.0.1:11434/v1", {
    isProduction: false,
  });
  assert.equal(devLoopback.ok, true);

  // Local dev still blocks non-localhost HTTP and metadata/private IPs
  const devRemoteHttp = await validateCustomOpenAiBaseUrl("http://example.com/v1", {
    isProduction: false,
  });
  assert.equal(devRemoteHttp.ok, false);

  const devMetadata = await validateCustomOpenAiBaseUrl("http://169.254.169.254/v1", {
    isProduction: false,
  });
  assert.equal(devMetadata.ok, false);

  // Hosted production: rejects http://localhost and http://127.0.0.1
  const prodLocalhost = await validateCustomOpenAiBaseUrl("http://localhost:20128/v1", {
    isProduction: true,
  });
  assert.equal(prodLocalhost.ok, false);

  const prodLoopback = await validateCustomOpenAiBaseUrl("http://127.0.0.1:11434/v1", {
    isProduction: true,
  });
  assert.equal(prodLoopback.ok, false);

  // Hosted production: rejects HTTPS pointing to private/loopback/metadata DNS results
  const prodPrivateDns = await validateCustomOpenAiBaseUrl("https://evil.example.com/v1", {
    isProduction: true,
    dnsLookup: async () => [{ address: "10.0.0.5", family: 4 }],
  });
  assert.equal(prodPrivateDns.ok, false);

  const prodMetadataDns = await validateCustomOpenAiBaseUrl("https://meta.example.com/v1", {
    isProduction: true,
    dnsLookup: async () => [{ address: "169.254.169.254", family: 4 }],
  });
  assert.equal(prodMetadataDns.ok, false);

  // Hosted production: allows HTTPS resolving to public IP
  const prodPublicHttps = await validateCustomOpenAiBaseUrl("https://gateway.example.com/v1/", {
    isProduction: true,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  assert.equal(prodPublicHttps.ok, true);
  if (prodPublicHttps.ok) {
    assert.equal(prodPublicHttps.baseUrl, "https://gateway.example.com/v1");
  }
});

test("Slice 2: custom_openai credentials (keyless & keyed) encrypt server-side, mask keys, and enforce SSRF on resolve", async () => {
  const { randomBytes } = await import("node:crypto");
  const { NextRequest } = await import("next/server");
  const { handleGetByok, handleSaveByok } = await import("../src/lib/llm/byok-handler");
  const { resolveAuthorizedByokProvider } = await import("../src/lib/llm/byok-service");
  const { isEncryptedField } = await import("../src/lib/encryption");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );

  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "omniroute@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // 1. Save keyless local OmniRoute gateway
    const saveKeylessReq = new NextRequest("http://localhost:3000/api/byok", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "custom_openai",
        baseUrl: "http://localhost:20128/v1/",
        model: "anthropic/claude-sonnet-4",
      }),
    });
    const saveKeylessRes = await handleSaveByok(saveKeylessReq, {
      supabase,
      isProduction: false,
    });
    assert.equal(saveKeylessRes.status, 200);
    const saveKeylessJson = await saveKeylessRes.json();
    assert.equal(saveKeylessJson.configured, true);
    assert.equal(saveKeylessJson.activeProvider, "custom_openai");
    assert.equal(saveKeylessJson.activeModel, "anthropic/claude-sonnet-4");
    assert.equal(saveKeylessJson.maskedKey, null);
    assert.equal(saveKeylessJson.providers.custom_openai.configured, true);
    assert.equal(saveKeylessJson.providers.custom_openai.baseUrl, "http://localhost:20128/v1");
    assert.equal(saveKeylessJson.providers.custom_openai.maskedKey, null);

    // Verify encrypted envelope in DB
    const dbRow = store.tables.users.find((u) => u.id === user.id);
    assert.ok(dbRow?.byok_credentials_encrypted);
    assert.equal(isEncryptedField(dbRow.byok_credentials_encrypted), true);

    // 2. Save keyed custom gateway and verify maskedKey is returned (never plaintext)
    const saveKeyedReq = new NextRequest("http://localhost:3000/api/byok", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "custom_openai",
        baseUrl: "https://gateway.example.com/v1",
        apiKey: "sk-custom-gateway-secret-9988",
        model: "gpt-4o",
      }),
    });
    const saveKeyedRes = await handleSaveByok(saveKeyedReq, {
      supabase,
      isProduction: true,
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    assert.equal(saveKeyedRes.status, 200);
    const saveKeyedJson = await saveKeyedRes.json();
    assert.equal(saveKeyedJson.providers.custom_openai.baseUrl, "https://gateway.example.com/v1");
    assert.ok(saveKeyedJson.providers.custom_openai.maskedKey?.endsWith("9988"));
    assert.equal(
      JSON.stringify(saveKeyedJson).includes("sk-custom-gateway-secret-9988"),
      false
    );

    // GET /api/byok returns sanitized status
    const getRes = await handleGetByok(new NextRequest("http://localhost:3000/api/byok"), {
      supabase,
    });
    assert.equal(getRes.status, 200);
    const getJson = await getRes.json();
    assert.equal(getJson.providers.custom_openai.baseUrl, "https://gateway.example.com/v1");

    // 3. Reject saving http://localhost in hosted production
    const prodSaveReq = new NextRequest("http://localhost:3000/api/byok", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "custom_openai",
        baseUrl: "http://localhost:20128/v1",
        model: "gpt-4o",
      }),
    });
    const prodSaveRes = await handleSaveByok(prodSaveReq, {
      supabase,
      isProduction: true,
    });
    assert.equal(prodSaveRes.status, 400);

    // 4. resolveAuthorizedByokProvider returns baseUrl and enforces SSRF in prod
    const resolved = await resolveAuthorizedByokProvider({
      supabase,
      userId: user.id,
      isProduction: true,
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    assert.equal(resolved.provider, "custom_openai");
    assert.equal(resolved.baseUrl, "https://gateway.example.com/v1");
    assert.equal(resolved.apiKey, "sk-custom-gateway-secret-9988");
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 3: live /v1/models discovery and POST /api/byok/test work for keyless and keyed custom_openai gateways", async () => {
  const { randomBytes } = await import("node:crypto");
  const { NextRequest } = await import("next/server");
  const { handleSaveByok, handleTestByok } = await import("../src/lib/llm/byok-handler");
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
      email: "discovery-gateway@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    const captured: Array<{
      url: string;
      method: string;
      headers: Record<string, string>;
    }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const headers = (init?.headers ?? {}) as Record<string, string>;
      captured.push({ url, method, headers });

      if (url === "http://localhost:20128/v1/models") {
        return new Response(
          JSON.stringify({
            data: [
              { id: "anthropic/claude-sonnet-4", owned_by: "omniroute" },
              { id: "openai/gpt-4o-mini", owned_by: "omniroute" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url === "http://localhost:20128/v1/chat/completions") {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "OK" } }],
            usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url === "https://gateway.example.com/v1/chat/completions") {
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

    // 1. Pre-save keyless discovery via POST /api/byok/models
    const postModelsReq = new NextRequest("http://localhost:3000/api/byok/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "custom_openai",
        baseUrl: "http://localhost:20128/v1/",
      }),
    });
    const postModelsRes = await handlePostByokModels(postModelsReq, {
      supabase,
      fetchImpl: mockFetch,
      isProduction: false,
    });
    assert.equal(postModelsRes.status, 200);
    const postModelsJson = await postModelsRes.json();
    assert.equal(postModelsJson.source, "live");
    assert.ok(
      postModelsJson.models.some((m: { id: string }) => m.id === "anthropic/claude-sonnet-4")
    );
    // Keyless request must NOT send an empty "Bearer " Authorization header
    assert.equal(captured[0].headers.Authorization, undefined);

    // 2. Pre-save keyless connection test via POST /api/byok/test
    const keylessTestReq = new NextRequest("http://localhost:3000/api/byok/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "custom_openai",
        baseUrl: "http://localhost:20128/v1",
        model: "anthropic/claude-sonnet-4",
      }),
    });
    const keylessTestRes = await handleTestByok(keylessTestReq, {
      supabase,
      fetchImpl: mockFetch,
      isProduction: false,
    });
    assert.equal(keylessTestRes.status, 200);
    const keylessTestJson = await keylessTestRes.json();
    assert.equal(keylessTestJson.ok, true);
    assert.equal(captured[1].url, "http://localhost:20128/v1/chat/completions");
    assert.equal(captured[1].headers.Authorization, undefined);

    // 3. Save keyless config, then GET /api/byok/models uses saved baseUrl
    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "custom_openai",
          baseUrl: "http://localhost:20128/v1",
          model: "anthropic/claude-sonnet-4",
        }),
      }),
      { supabase, isProduction: false }
    );
    assert.equal(saveRes.status, 200);

    const getModelsRes = await handleGetByokModels(
      new NextRequest("http://localhost:3000/api/byok/models?provider=custom_openai"),
      { supabase, fetchImpl: mockFetch, isProduction: false }
    );
    assert.equal(getModelsRes.status, 200);
    const getModelsJson = await getModelsRes.json();
    assert.equal(getModelsJson.source, "live");

    // 4. Keyed connection test sends Bearer token
    const keyedTestRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "custom_openai",
          baseUrl: "https://gateway.example.com/v1",
          apiKey: "sk-gateway-test-123",
          model: "gpt-4o",
        }),
      }),
      {
        supabase,
        fetchImpl: mockFetch,
        isProduction: true,
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      }
    );
    assert.equal(keyedTestRes.status, 200);
    const keyedCall = captured.find(
      (c) => c.url === "https://gateway.example.com/v1/chat/completions"
    );
    assert.equal(keyedCall?.headers.Authorization, "Bearer sk-gateway-test-123");

    // 5. Production SSRF guard blocks http://localhost on /api/byok/test
    const blockedTestRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "custom_openai",
          baseUrl: "http://localhost:20128/v1",
          model: "gpt-4o",
        }),
      }),
      { supabase, fetchImpl: mockFetch, isProduction: true }
    );
    assert.equal(blockedTestRes.status, 400);
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 4: all server-side LLM consumers route cleanly through active custom_openai gateway", async () => {
  const { randomBytes } = await import("node:crypto");
  const { NextRequest } = await import("next/server");
  const { handleSaveByok } = await import("../src/lib/llm/byok-handler");
  const { handleGenerateLlm } = await import("../src/lib/llm/generate-handler");
  const { createCareerInterviewSession, executeCareerInterviewTurn } = await import(
    "../src/lib/career-interview"
  );
  const { handleRunTailoringHarness } = await import(
    "../src/lib/llm/tailoring-harness/route-handler"
  );
  const { handlePostExtensionDraftAnswer } = await import(
    "../src/lib/extension-api-handler"
  );
  const { handleCreateExtensionToken } = await import(
    "../src/lib/extension-tokens-handler"
  );
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );

  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "consumer-routing@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // Seed an active resume profile for Tailoring Harness + Extension
    const nowIso = new Date().toISOString();
    store.tables.resume_profiles.push({
      id: "resume-custom-1",
      user_id: user.id,
      name: "Data Analyst CV",
      target_role: "Data Analyst",
      content: "Data analyst with SQL and Python experience.",
      structured_content: {
        summary: "Data analyst with SQL and Python experience.",
        skills: ["SQL", "Python"],
        experience: [
          {
            role: "Data Analyst",
            company: "Acme Corp",
            startDate: "2022-01",
            endDate: "Present",
            bullets: ["Built SQL dashboards for executive reporting."],
          },
        ],
        education: [],
        projects: [],
        certifications: [],
        languages: [],
      },
      parsed_skills: ["SQL", "Python"],
      is_active: true,
      is_master: true,
      original_file_path: null,
      style_profile: null,
      has_user_edits: false,
      created_at: nowIso,
      updated_at: nowIso,
    });

    // Seed a job posting for Tailoring Harness
    store.tables.job_postings.push({
      id: "job-custom-1",
      title: "Senior Data Analyst",
      company: "Beta Co",
      description: "Looking for SQL, Python, and dbt.",
      skills: ["SQL", "Python", "dbt"],
      location: "Mexico City",
      remote_type: "Remote",
      country: "Mexico",
      sector: "Data & Analytics",
      url: "https://example.com/jobs/1",
      status: "open",
    } as never);

    // Save active custom_openai gateway
    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "custom_openai",
          baseUrl: "http://localhost:20128/v1",
          model: "anthropic/claude-sonnet-4",
        }),
      }),
      { supabase, isProduction: false }
    );
    assert.equal(saveRes.status, 200);

    const routedUrls: string[] = [];
    const stubGatewayFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      routedUrls.push(url);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      const userText = JSON.stringify(body.messages ?? []);

      // Tailoring harness returns structured JSON
      if (userText.includes("TARGET_JOB_TITLE") || userText.includes("Senior Data Analyst")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Senior Data Analyst skilled in SQL and Python.",
                    skills: ["SQL", "Python"],
                    experience: [
                      {
                        role: "Data Analyst",
                        company: "Acme Corp",
                        startDate: "2022-01",
                        endDate: "Present",
                        bullets: ["Built SQL and Python dashboards for executive reporting."],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      // Career Interview returns structured turn JSON
      if (userText.includes("Acme") || userText.includes("interview") || body.messages?.length) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    reply: "What measurable impact did your SQL dashboards have?",
                    memoryDrafts: [],
                    shouldSuggestDone: false,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "Drafted answer from custom gateway." } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    // 1. POST /api/llm/generate
    const genRes = await handleGenerateLlm(
      new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Hello gateway" }],
        }),
      }),
      { supabase, fetchImpl: stubGatewayFetch }
    );
    assert.equal(genRes.status, 200);
    const genJson = await genRes.json();
    assert.equal(genJson.provider, "custom_openai");

    // 2. Career Interview turn
    const started = await createCareerInterviewSession(
      { targetRoleOrProject: "Acme Corp Data Analyst" },
      { supabase: supabase as never, fetchImpl: stubGatewayFetch }
    );
    const turn = await executeCareerInterviewTurn(
      started.session.id,
      { message: "I built executive SQL dashboards." },
      { supabase: supabase as never, fetchImpl: stubGatewayFetch }
    );
    assert.ok(turn.assistantMessage.content.length > 0);

    // 3. Tailoring Harness
    const harnessRes = await handleRunTailoringHarness(
      new NextRequest("http://localhost:3000/api/llm/tailor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "quick",
          selectedSections: ["summary"],
          selectedKeywords: [],
          baseStructured: {
            summary: "Data analyst with SQL and Python experience.",
            skills: ["SQL", "Python"],
            experience: [
              {
                role: "Data Analyst",
                company: "Acme Corp",
                startDate: "2022-01",
                endDate: "Present",
                bullets: ["Built SQL dashboards for executive reporting."],
              },
            ],
            education: [],
            projects: [],
            certifications: [],
            languages: [],
          },
          job: {
            id: "job-custom-1",
            title: "Senior Data Analyst",
            company: "Beta Co",
            description: "Looking for SQL, Python, and dbt.",
          },
        }),
      }),
      { supabase, fetchImpl: stubGatewayFetch }
    );
    assert.equal(harnessRes.status, 200);

    // 4. Extension open-ended answer drafting
    const tokenRes = await handleCreateExtensionToken(
      new NextRequest("http://localhost:3000/api/extension/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Test Ext" }),
      }),
      { supabase: supabase as never }
    );
    const { token } = (await tokenRes.json()) as { token: string };
    const extRes = await handlePostExtensionDraftAnswer(
      new NextRequest("http://localhost:3000/api/extension/draft-answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          question: "Why do you want to work here?",
          jobTitle: "Senior Data Analyst",
          company: "Beta Co",
        }),
      }),
      { supabase: supabase as never, fetchImpl: stubGatewayFetch }
    );
    assert.equal(extRes.status, 200);

    // Every consumer hit http://localhost:20128/v1/chat/completions
    assert.equal(routedUrls.length >= 4, true);
    assert.ok(
      routedUrls.every((u) => u === "http://localhost:20128/v1/chat/completions")
    );
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 5: AiConnectionPanel renders three top-level tabs including Custom OpenAI-Compatible and client passes baseUrl", async () => {
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { AiConnectionPanel } = await import(
    "../src/components/llm/LLMSettingsModal"
  );
  const {
    fetchByokModels,
    resetByokStatusCacheForTests,
    saveByokConfig,
    testByokConnection,
  } = await import("../src/lib/llm/byok-client");

  resetByokStatusCacheForTests();

  const html = renderToStaticMarkup(
    React.createElement(AiConnectionPanel, { isActive: false })
  );

  // Three top-level tabs
  assert.ok(html.includes("OpenRouter"));
  assert.ok(html.includes("Google AI Studio"));
  assert.ok(html.includes("Custom OpenAI-Compatible"));
  assert.ok(html.includes("OmniRoute / Gateway"));

  // Direct Anthropic & OpenAI remain collapsed under Advanced
  assert.ok(html.includes("Advanced: Direct Anthropic &amp; OpenAI keys"));
  assert.equal(html.includes("Claude (Direct)"), false);
  assert.equal(html.includes("OpenAI (Direct)"), false);

  // Client helpers forward baseUrl for custom_openai
  const calls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, body });

    if (url.startsWith("/api/byok/models")) {
      return new Response(
        JSON.stringify({
          provider: "custom_openai",
          source: "live",
          cached: false,
          models: [{ id: "gpt-4o", name: "gpt-4o", provider: "custom_openai", description: "Gateway", contextWindow: "128k" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url === "/api/byok/test") {
      return new Response(
        JSON.stringify({ ok: true, provider: "custom_openai", model: "gpt-4o", message: "Connected!" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        configured: true,
        activeProvider: "custom_openai",
        activeModel: "gpt-4o",
        maskedKey: null,
        providers: {},
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  await fetchByokModels(
    "custom_openai",
    { baseUrl: "http://localhost:20128/v1", refresh: true },
    mockFetch
  );
  assert.equal(calls[0].body?.baseUrl, "http://localhost:20128/v1");

  await testByokConnection(
    { provider: "custom_openai", baseUrl: "http://localhost:20128/v1", model: "gpt-4o" },
    mockFetch
  );
  assert.equal(calls[1].body?.baseUrl, "http://localhost:20128/v1");

  await saveByokConfig(
    { provider: "custom_openai", baseUrl: "http://localhost:20128/v1", model: "gpt-4o" },
    mockFetch
  );
  assert.equal(calls[2].body?.baseUrl, "http://localhost:20128/v1");
});
