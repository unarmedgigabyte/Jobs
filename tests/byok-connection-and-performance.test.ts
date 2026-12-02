import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import {
  ALLOWED_LLM_MODELS,
  getDefaultModelForProvider,
  SUPPORTED_MODELS,
} from "../src/lib/llm/types";
import {
  handleDeleteByok,
  handleGetByok,
  handleSaveByok,
  handleTestByok,
} from "../src/lib/llm/byok-handler";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

function withMasterKey<T>(key: string | undefined, fn: () => Promise<T>): Promise<T> {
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

test("Slice 1: refreshed model allowlists expose current Anthropic, OpenAI, and Google Gemini models and drop deprecated ones", () => {
  // Anthropic current 2026 models
  assert.ok(ALLOWED_LLM_MODELS.anthropic.includes("claude-sonnet-5-5"));
  assert.ok(ALLOWED_LLM_MODELS.anthropic.includes("claude-haiku-5-5"));
  assert.ok(ALLOWED_LLM_MODELS.anthropic.includes("claude-opus-5-5"));
  assert.ok(ALLOWED_LLM_MODELS.anthropic.includes("claude-fable-5-2"));
  assert.equal(getDefaultModelForProvider("anthropic"), "claude-sonnet-5-5");
  assert.equal(ALLOWED_LLM_MODELS.anthropic.includes("claude-sonnet-4-5-20250929"), false);
  assert.equal(ALLOWED_LLM_MODELS.anthropic.includes("claude-3-7-sonnet-20250219"), false);

  // OpenAI current 2026 models
  assert.ok(ALLOWED_LLM_MODELS.openai.includes("gpt-6.2-sol"));
  assert.ok(ALLOWED_LLM_MODELS.openai.includes("gpt-6.2-astra"));
  assert.ok(ALLOWED_LLM_MODELS.openai.includes("gpt-6.1-sol"));
  assert.ok(ALLOWED_LLM_MODELS.openai.includes("gpt-6.1-terra"));
  assert.ok(ALLOWED_LLM_MODELS.openai.includes("gpt-6-luna"));
  assert.equal(getDefaultModelForProvider("openai"), "gpt-6.2-sol");
  assert.equal(ALLOWED_LLM_MODELS.openai.includes("gpt-4.1"), false);
  assert.equal(ALLOWED_LLM_MODELS.openai.includes("gpt-4o"), false);

  // Google Gemini current 2026 models
  assert.ok(ALLOWED_LLM_MODELS.gemini.includes("gemini-4-hydrogen"));
  assert.ok(ALLOWED_LLM_MODELS.gemini.includes("gemini-4-neon"));
  assert.ok(ALLOWED_LLM_MODELS.gemini.includes("gemini-4-carbon"));
  assert.ok(ALLOWED_LLM_MODELS.gemini.includes("gemini-3.8-flash"));
  assert.ok(ALLOWED_LLM_MODELS.gemini.includes("gemini-3.5-flash-lite"));
  assert.equal(getDefaultModelForProvider("gemini"), "gemini-4-hydrogen");
  assert.equal(ALLOWED_LLM_MODELS.gemini.includes("gemini-2.5-flash"), false);
  assert.equal(ALLOWED_LLM_MODELS.gemini.includes("gemini-2.0-flash"), false);

  // Every provider has at least one recommended model
  for (const provider of ["anthropic", "openai", "gemini"] as const) {
    assert.ok(
      SUPPORTED_MODELS[provider].some((m) => m.recommended),
      `${provider} must declare a recommended model`
    );
  }
});

test("Slice 1: per-provider encrypted BYOK storage retains one key per provider and lets users switch providers without re-pasting keys", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const anthropicKey = "sk-ant-api03-provider-one-1111";
  const openaiKey = "sk-proj-provider-two-2222";
  const geminiKey = "AIzaSy-provider-three-3333";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "multi.byok@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // Save Anthropic
    const r1 = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          apiKey: anthropicKey,
        }),
      }),
      { supabase }
    );
    assert.equal(r1.status, 200);

    // Save OpenAI — must preserve Anthropic
    const r2 = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          model: "gpt-6.2-sol",
          apiKey: openaiKey,
        }),
      }),
      { supabase }
    );
    assert.equal(r2.status, 200);

    // Save Gemini — must preserve both Anthropic and OpenAI
    const r3 = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "gemini",
          model: "gemini-4-hydrogen",
          apiKey: geminiKey,
        }),
      }),
      { supabase }
    );
    assert.equal(r3.status, 200);
    const body3 = await r3.json();
    assert.equal(body3.activeProvider, "gemini");
    assert.equal(body3.providers.anthropic.configured, true);
    assert.equal(body3.providers.openai.configured, true);
    assert.equal(body3.providers.gemini.configured, true);
    assert.ok(body3.providers.anthropic.maskedKey?.endsWith("1111"));
    assert.ok(body3.providers.openai.maskedKey?.endsWith("2222"));
    assert.ok(body3.providers.gemini.maskedKey?.endsWith("3333"));

    // Switch back to Anthropic WITHOUT re-pasting apiKey
    const rSwitch = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-haiku-5-5",
        }),
      }),
      { supabase }
    );
    assert.equal(rSwitch.status, 200);
    const bodySwitch = await rSwitch.json();
    assert.equal(bodySwitch.activeProvider, "anthropic");
    assert.equal(bodySwitch.activeModel, "claude-haiku-5-5");
    assert.ok(bodySwitch.maskedKey?.endsWith("1111"));
    assert.equal(bodySwitch.providers.openai.configured, true);
    assert.equal(bodySwitch.providers.gemini.configured, true);

    // Delete only OpenAI — Anthropic and Gemini remain encrypted and active stays Anthropic
    const rDelOpenAi = await handleDeleteByok(
      new NextRequest("http://localhost:3000/api/byok?provider=openai", {
        method: "DELETE",
      }),
      { supabase }
    );
    assert.equal(rDelOpenAi.status, 200);
    const bodyAfterDel = await rDelOpenAi.json();
    assert.equal(bodyAfterDel.activeProvider, "anthropic");
    assert.equal(bodyAfterDel.providers.anthropic.configured, true);
    assert.equal(bodyAfterDel.providers.openai.configured, false);
    assert.equal(bodyAfterDel.providers.gemini.configured, true);

    // GET never leaks any plaintext key
    const getRes = await handleGetByok(
      new NextRequest("http://localhost:3000/api/byok", { method: "GET" }),
      { supabase }
    );
    const getText = await getRes.text();
    assert.equal(getText.includes(anthropicKey), false);
    assert.equal(getText.includes(openaiKey), false);
    assert.equal(getText.includes(geminiKey), false);
  });
});

test("Slice 2: POST /api/byok/test enforces auth, validates provider/model, and verifies candidate keys BEFORE persisting", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const candidateKey = "sk-ant-api03-candidate-verify-8888";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "verify@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // 1. Unauthenticated -> 401
    const anonRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "anthropic", model: "claude-sonnet-5-5" }),
      }),
      { supabase: store.asAnon() }
    );
    assert.equal(anonRes.status, 401);

    // 2. Invalid model -> 400 without calling upstream
    let upstreamCalled = false;
    const badModelRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-nonexistent-999",
          apiKey: candidateKey,
        }),
      }),
      {
        supabase,
        fetchImpl: async () => {
          upstreamCalled = true;
          return new Response("{}");
        },
      }
    );
    assert.equal(badModelRes.status, 400);
    assert.equal(upstreamCalled, false);

    // 3. Unconfigured provider with no candidate key -> 422
    const unconfiguredRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-5-5",
        }),
      }),
      { supabase }
    );
    assert.equal(unconfiguredRes.status, 422);

    // 4. Candidate key tested BEFORE persisting — DB remains null
    const captured: { headerKey: string | null; signal: AbortSignal | null } = {
      headerKey: null,
      signal: null,
    };
    const okRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-5-5",
          apiKey: candidateKey,
        }),
      }),
      {
        supabase,
        fetchImpl: async (url, init) => {
          assert.equal(String(url), "https://api.anthropic.com/v1/messages");
          captured.headerKey = new Headers(init?.headers).get("x-api-key");
          captured.signal = init?.signal ?? null;
          return new Response(
            JSON.stringify({
              content: [{ text: "OK" }],
              usage: { input_tokens: 5, output_tokens: 1 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(okRes.status, 200);
    assert.equal(captured.headerKey, candidateKey);
    assert.ok(captured.signal instanceof AbortSignal);
    const okText = await okRes.text();
    assert.equal(okText.includes(candidateKey), false, "Response must never leak plaintext key");
    const okBody = JSON.parse(okText);
    assert.equal(okBody.ok, true);
    assert.equal(okBody.provider, "anthropic");
    assert.equal(okBody.model, "claude-sonnet-5-5");
    assert.equal(
      store.tables.users.find((u) => u.id === user.id)?.byok_credentials_encrypted,
      null,
      "Testing a candidate key must not persist it to the database"
    );
  });
});

test("Slice 2: POST /api/byok/test decrypts saved keys server-side (Gemini header, OpenAI gpt-5 max_completion_tokens) and maps upstream auth failure & timeout clearly", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const geminiSecret = "AIzaSy-saved-gemini-verify-7777";
  const openaiSecret = "sk-proj-saved-openai-verify-6666";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "decrypt.verify@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // Save both Gemini and OpenAI keys
    await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "gemini",
          model: "gemini-4-hydrogen",
          apiKey: geminiSecret,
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
          model: "gpt-6.2-astra",
          apiKey: openaiSecret,
        }),
      }),
      { supabase }
    );

    // 1. Test saved Gemini key without passing apiKey -> decrypts server-side, uses x-goog-api-key header
    const geminiRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", model: "gemini-4-hydrogen" }),
      }),
      {
        supabase,
        fetchImpl: async (url, init) => {
          const urlStr = String(url);
          assert.equal(urlStr.includes("?key="), false);
          assert.equal(
            urlStr,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent"
          );
          assert.equal(new Headers(init?.headers).get("x-goog-api-key"), geminiSecret);
          assert.ok(init?.signal instanceof AbortSignal);
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "OK" }] } }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(geminiRes.status, 200);
    const geminiBody = await geminiRes.json();
    assert.equal(geminiBody.ok, true);
    assert.equal(geminiBody.model, "gemini-4-hydrogen");

    // 2. Test saved OpenAI gpt-5 -> sends max_completion_tokens (not max_tokens)
    const openaiRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "openai", model: "gpt-6.2-astra" }),
      }),
      {
        supabase,
        fetchImpl: async (url, init) => {
          assert.equal(String(url), "https://api.openai.com/v1/chat/completions");
          assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${openaiSecret}`);
          const payload = JSON.parse(String(init?.body ?? "{}"));
          assert.equal("max_tokens" in payload, false, "gpt-5 must not send legacy max_tokens");
          assert.equal(typeof payload.max_completion_tokens, "number");
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "OK" } }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );
    assert.equal(openaiRes.status, 200);

    // 3. Upstream 401 maps to non-401 error (422) with clear message and zero key leak
    const invalidKeyRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "openai", model: "gpt-6.2-sol" }),
      }),
      {
        supabase,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ error: { message: "Incorrect API key provided." } }),
            { status: 401, headers: { "Content-Type": "application/json" } }
          ),
      }
    );
    assert.equal(invalidKeyRes.status, 422);
    const invalidText = await invalidKeyRes.text();
    assert.equal(invalidText.includes(openaiSecret), false);
    const invalidBody = JSON.parse(invalidText);
    assert.equal(invalidBody.ok, false);
    assert.match(invalidBody.error, /Incorrect API key/i);

    // 4. Upstream timeout maps to 504
    const timeoutRes = await handleTestByok(
      new NextRequest("http://localhost:3000/api/byok/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "openai", model: "gpt-6.2-sol" }),
      }),
      {
        supabase,
        timeoutMs: 1000,
        fetchImpl: async () => {
          const err = new Error("Aborted due to timeout");
          err.name = "TimeoutError";
          throw err;
        },
      }
    );
    assert.equal(timeoutRes.status, 504);
    const timeoutBody = await timeoutRes.json();
    assert.equal(timeoutBody.ok, false);
    assert.match(timeoutBody.error, /timed out/i);
  });
});

test("Slice 3: shared BYOK client cache coalesces concurrent GET /api/byok calls into 1 request and updates on save/clear/test", async () => {
  const byokClient = await import("../src/lib/llm/byok-client");
  byokClient.resetByokStatusCacheForTests();

  let getCount = 0;
  let resolveFetch!: (res: Response) => void;
  const pendingFetch = new Promise<Response>((resolve) => {
    resolveFetch = resolve;
  });

  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/byok" && method === "GET") {
      getCount += 1;
      return pendingFetch;
    }
    if (url === "/api/byok/test" && method === "POST") {
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      if (parsed.apiKey === "bad-key") {
        return new Response(
          JSON.stringify({ ok: false, error: "Invalid API key for openai." }),
          { status: 422, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          provider: parsed.provider,
          model: parsed.model,
          latencyMs: 120,
          message: `Connected successfully to ${parsed.model}.`,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url === "/api/byok" && method === "PUT") {
      return new Response(
        JSON.stringify({
          configured: true,
          activeProvider: "openai",
          activeModel: "gpt-6.2-sol",
          maskedKey: "sk-proj••••••••••••9999",
          providers: {
            anthropic: { configured: false, model: "claude-sonnet-5-5", maskedKey: null },
            openai: { configured: true, model: "gpt-6.2-sol", maskedKey: "sk-proj••••••••••••9999" },
            gemini: { configured: false, model: "gemini-4-hydrogen", maskedKey: null },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  };

  // Fire 4 concurrent loads — must coalesce into 1 single GET /api/byok request
  const p1 = byokClient.ensureByokStatusLoaded(fakeFetch);
  const p2 = byokClient.ensureByokStatusLoaded(fakeFetch);
  const p3 = byokClient.ensureByokStatusLoaded(fakeFetch);
  const p4 = byokClient.ensureByokStatusLoaded(fakeFetch);

  assert.equal(getCount, 1, "4 concurrent mounts must fire only 1 GET /api/byok");

  resolveFetch(
    new Response(
      JSON.stringify({
        configured: false,
        activeProvider: null,
        activeModel: null,
        maskedKey: null,
        providers: {
          anthropic: { configured: false, model: "claude-sonnet-5-5", maskedKey: null },
          openai: { configured: false, model: "gpt-6.2-sol", maskedKey: null },
          gemini: { configured: false, model: "gemini-4-hydrogen", maskedKey: null },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  );

  const results = await Promise.all([p1, p2, p3, p4]);
  assert.equal(results.every((r) => r.configured === false), true);

  // Subsequent load hits cache -> 0 additional GET requests
  await byokClient.ensureByokStatusLoaded(fakeFetch);
  assert.equal(getCount, 1, "Loaded status must be served from shared cache");

  // testByokConnection handles both failure and success cleanly
  const failTest = await byokClient.testByokConnection(
    { provider: "openai", model: "gpt-6.2-sol", apiKey: "bad-key" },
    fakeFetch
  );
  assert.equal(failTest.ok, false);
  assert.match(failTest.message, /Invalid API key/i);

  const okTest = await byokClient.testByokConnection(
    { provider: "openai", model: "gpt-6.2-sol", apiKey: "sk-proj-good-9999" },
    fakeFetch
  );
  assert.equal(okTest.ok, true);
  assert.equal(okTest.model, "gpt-6.2-sol");

  // Saving updates the shared cache immediately without another GET
  await byokClient.saveByokConfig(
    { provider: "openai", model: "gpt-6.2-sol", apiKey: "sk-proj-good-9999" },
    fakeFetch
  );
  const snapshot = byokClient.getByokStatusSnapshot();
  assert.equal(snapshot.isLoaded, true);
  assert.equal(snapshot.status.configured, true);
  assert.equal(snapshot.status.activeProvider, "openai");
  assert.equal(getCount, 1);

  byokClient.resetByokStatusCacheForTests();
});

test("Slice 4: cached skill regexes and pre-folded diacritic matcher preserve 100% token-boundary parity and accelerate Match Score computation", async () => {
  const skillMatch = await import("../src/lib/skill-match");
  const { computeMultidimensionalMatchScore, TECHNICAL_SKILLS_CATALOG, DOMAIN_STANDARDS } =
    await import("../src/lib/scoring");

  // 1. Compiled RegExp cache returns identical instance for repeated calls
  const re1 = skillMatch.buildSkillTokenRegex("Power BI");
  const re2 = skillMatch.buildSkillTokenRegex("  power   bi ");
  assert.strictEqual(re1, re2, "buildSkillTokenRegex must return cached RegExp instance");
  assert.equal(re1.global, false, "Cached RegExp must never be stateful (no /g flag)");
  assert.equal(re1.sticky, false, "Cached RegExp must never be stateful (no /y flag)");

  // 2. Pre-folded document matcher matches hasSkillToken with 100% parity across edge cases & Spanish diacritics
  const corpus = [
    "Experiencia en analítica de datos, estadística aplicada y matemáticas.",
    "Stack: SQL, Python, Power BI, C++, C#, .NET Core, Node.js, Go, R, Nginx.",
    "Contact jane@company.net or https://docs.company.net — clean code delivered asap for R&D teams.",
    "Go to market strategy for go live launch.",
  ].join("\n");

  const matcher = skillMatch.createSkillMatcher(corpus);

  const probeTokens = [
    ...TECHNICAL_SKILLS_CATALOG,
    ...DOMAIN_STANDARDS,
    "analitica",
    "analítica",
    "estadistica",
    "estadística",
    "matematicas",
    "matemáticas",
    "R",
    "Go",
    ".NET",
    "C++",
    "C#",
    "NX",
    "Lean",
    "SAP",
  ];

  for (const token of probeTokens) {
    assert.equal(
      matcher.has(token),
      skillMatch.hasSkillToken(corpus, token),
      `Mismatch between createSkillMatcher and hasSkillToken for token "${token}"`
    );
  }

  assert.equal(matcher.has("analitica"), true);
  assert.equal(matcher.has("estadistica"), true);
  assert.equal(matcher.has("matematicas"), true);
  assert.equal(matcher.has("C++"), true);
  assert.equal(matcher.has("C#"), true);
  assert.equal(matcher.has(".NET"), true);
  assert.equal(matcher.has("R"), true);
  assert.equal(matcher.has("Go"), true);
  assert.equal(matcher.has("NX"), false);
  assert.equal(matcher.has("Lean"), false);
  assert.equal(matcher.has("SAP"), false);

  // Email-only ".net" must NOT match ".NET"
  const emailOnlyMatcher = skillMatch.createSkillMatcher(
    "Reach out to dev@acme.net or https://portal.acme.net/jobs"
  );
  assert.equal(emailOnlyMatcher.has(".NET"), false);

  // 3. Regex cache identity + createSkillMatcher / hasSkillToken parity + CI-safe latency bound
  assert.strictEqual(
    skillMatch.buildSkillTokenRegex("Power BI"),
    skillMatch.buildSkillTokenRegex("  power   bi "),
    "buildSkillTokenRegex must return the cached RegExp instance for normalized equivalent keys"
  );
  assert.strictEqual(
    skillMatch.buildSkillTokenRegex("R"),
    skillMatch.buildSkillTokenRegex("r"),
    "buildSkillTokenRegex must cache single-letter R token regex"
  );

  const paritySample =
    "Especialista en analítica, estadística, C++, C#, .NET, Node.js, Go, R, SQL y Power BI; evita nginx, clean, asap y dev@acme.net.";
  const parityMatcher = skillMatch.createSkillMatcher(paritySample);
  for (const token of [
    "analitica",
    "estadistica",
    "C++",
    "C#",
    ".NET",
    "Node.js",
    "Go",
    "R",
    "SQL",
    "Power BI",
    "NX",
    "Lean",
    "SAP",
  ]) {
    assert.equal(
      parityMatcher.has(token),
      skillMatch.hasSkillToken(paritySample, token),
      `createSkillMatcher and hasSkillToken must agree on "${token}"`
    );
  }

  const profile = {
    id: "perf-1",
    name: "Data Analyst",
    targetRole: "Senior Data Analyst",
    updatedAt: "2026-11-26T00:00:00.000Z",
    parsedSkills: ["SQL", "Python", "Power BI", "dbt", "Snowflake"],
    content: `# Ana López
## Summary
Especialista en analítica y estadística con 5 años de experiencia en SQL, Python, Power BI y dbt.
## Experience
### Senior Data Analyst — Kavak (Jan 2021 - Present)
- Construí modelos analíticos en SQL, dbt y Snowflake para dashboards ejecutivos en Power BI.
## Education
Licenciatura en Matemáticas Aplicadas — UNAM (2015 - 2019)
`,
  };

  const job = {
    id: "job-perf-1",
    title: "Senior Analytics Engineer",
    company: "Kavak",
    requiredSkills: ["SQL", "Python", "dbt", "Snowflake", "Airflow", "Power BI"],
    description:
      "Buscamos especialista en analítica, estadística, SQL, Python, dbt, Snowflake, Airflow, Power BI, Looker, BigQuery y Data Governance para CDMX.",
  };

  const start = performance.now();
  let lastScore = 0;
  for (let i = 0; i < 40; i++) {
    lastScore = computeMultidimensionalMatchScore(profile, job).overall;
  }
  const elapsedMs = performance.now() - start;

  assert.ok(lastScore > 50, `Expected meaningful match score, got ${lastScore}`);
  assert.ok(
    elapsedMs < 2000,
    `40 Match Score evaluations took ${elapsedMs.toFixed(1)}ms; expected < 2000ms (CI-safe ceiling) with cached regexes and pre-folded diacritics`
  );
});

test("Slice 5: Connect-to-your-LLM label formatting and non-streaming staged progress helpers behave deterministically", async () => {
  const drawerSession = await import("../src/lib/llm/tailoring-drawer-session");
  const { createEmptyByokStatus } = await import("../src/lib/llm/types");

  // 1. Unconfigured BYOK -> "Connect to your LLM"
  const empty = createEmptyByokStatus();
  const disconnected = drawerSession.formatLlmConnectionBadge(empty);
  assert.equal(disconnected.isConnected, false);
  assert.equal(disconnected.label, "Connect to your LLM");

  // 2. Configured Anthropic -> compact active-provider indicator
  const anthropicConnected = drawerSession.formatLlmConnectionBadge({
    configured: true,
    activeProvider: "anthropic",
    activeModel: "claude-sonnet-5-5",
  });
  assert.equal(anthropicConnected.isConnected, true);
  assert.match(anthropicConnected.label, /Claude/i);
  assert.match(anthropicConnected.label, /Sonnet 5\.5/i);

  // 3. Configured OpenAI & Gemini
  const openaiConnected = drawerSession.formatLlmConnectionBadge({
    configured: true,
    activeProvider: "openai",
    activeModel: "gpt-6.2-sol",
  });
  assert.equal(openaiConnected.isConnected, true);
  assert.match(openaiConnected.label, /OpenAI/i);
  assert.match(openaiConnected.label, /GPT-6\.2 Sol/i);

  const geminiConnected = drawerSession.formatLlmConnectionBadge({
    configured: true,
    activeProvider: "gemini",
    activeModel: "gemini-4-hydrogen",
  });
  assert.equal(geminiConnected.isConnected, true);
  assert.match(geminiConnected.label, /Gemini/i);
  assert.match(geminiConnected.label, /4 Hydrogen/i);

  // 4. Staged progress states for non-streaming tailoring & tweak turns
  assert.ok(drawerSession.TAILORING_PROGRESS_STAGES.length >= 3);
  assert.ok(drawerSession.TWEAK_PROGRESS_STAGES.length >= 2);
  assert.equal(
    drawerSession.getProgressStageMessage(drawerSession.TAILORING_PROGRESS_STAGES, 0),
    drawerSession.TAILORING_PROGRESS_STAGES[0].label
  );
  assert.equal(
    drawerSession.getProgressStageMessage(drawerSession.TAILORING_PROGRESS_STAGES, 99),
    drawerSession.TAILORING_PROGRESS_STAGES[
      drawerSession.TAILORING_PROGRESS_STAGES.length - 1
    ].label
  );
});
