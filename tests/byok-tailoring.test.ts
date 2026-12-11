import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { isEncryptedField } from "../src/lib/encryption";
import {
  handleDeleteByok,
  handleGetByok,
  handleSaveByok,
} from "../src/lib/llm/byok-handler";
import { handleGenerateLlm } from "../src/lib/llm/generate-handler";
import {
  applyDiffsToResumeContent,
  buildKeywordChecklist,
  buildTailoringPrompt,
  parseTailoringResponse,
  runTailoringSession,
  type TailoredBulletDiff,
} from "../src/lib/llm/tailoring-engine";
import {
  handleCreateResumeProfile,
  handleUpdateResumeProfile,
} from "../src/lib/resume-profiles-handler";
import type { JobPosting, ResumeProfile } from "../src/lib/types";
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

test("GET, PUT, and DELETE /api/byok enforce Supabase authentication with 401", async () => {
  const store = createInMemorySupabaseStore();
  const anon = store.asAnon();

  const getRes = await handleGetByok(
    new NextRequest("http://localhost:3000/api/byok", { method: "GET" }),
    { supabase: anon }
  );
  assert.equal(getRes.status, 401);

  const putRes = await handleSaveByok(
    new NextRequest("http://localhost:3000/api/byok", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "openai",
        model: "gpt-4o",
        apiKey: "sk-proj-secret123456",
      }),
    }),
    { supabase: anon }
  );
  assert.equal(putRes.status, 401);

  const delRes = await handleDeleteByok(
    new NextRequest("http://localhost:3000/api/byok", { method: "DELETE" }),
    { supabase: anon }
  );
  assert.equal(delRes.status, 401);
});

test("PUT /api/byok encrypts credentials in users.byok_credentials_encrypted and GET never leaks plaintext keys", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const secretKey = "sk-ant-api03-super-secret-token-9876";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "diego@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // Initially unconfigured
    const initialRes = await handleGetByok(
      new NextRequest("http://localhost:3000/api/byok", { method: "GET" }),
      { supabase }
    );
    assert.equal(initialRes.status, 200);
    const initialBody = await initialRes.json();
    assert.equal(initialBody.configured, false);
    assert.equal(initialBody.activeProvider, null);

    // Save Anthropic BYOK Key
    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-5-20250929",
          apiKey: secretKey,
        }),
      }),
      { supabase }
    );
    assert.equal(saveRes.status, 200);
    const saveText = await saveRes.text();
    assert.equal(saveText.includes(secretKey), false, "PUT response must never leak plaintext key");
    const saveBody = JSON.parse(saveText);
    assert.equal(saveBody.configured, true);
    assert.equal(saveBody.activeProvider, "anthropic");
    assert.equal(saveBody.activeModel, "claude-sonnet-4-5-20250929");
    assert.ok(saveBody.maskedKey?.endsWith("9876"));

    // Verify raw DB column stores an encrypted AES-256-GCM envelope, never plaintext
    const storedRow = store.tables.users.find((u) => u.id === user.id);
    assert.ok(storedRow, "users row should exist");
    assert.ok(
      isEncryptedField(storedRow.byok_credentials_encrypted),
      "users.byok_credentials_encrypted must be an EncryptedField envelope"
    );
    assert.equal(
      JSON.stringify(storedRow.byok_credentials_encrypted).includes(secretKey),
      false,
      "Raw DB row must never contain plaintext API key"
    );

    // GET /api/byok returns masked metadata only
    const getRes = await handleGetByok(
      new NextRequest("http://localhost:3000/api/byok", { method: "GET" }),
      { supabase }
    );
    assert.equal(getRes.status, 200);
    const getText = await getRes.text();
    assert.equal(getText.includes(secretKey), false, "GET response must never leak plaintext key");
    const getBody = JSON.parse(getText);
    assert.equal(getBody.configured, true);
    assert.equal(getBody.activeProvider, "anthropic");
    assert.equal(getBody.activeModel, "claude-sonnet-4-5-20250929");
    assert.equal(getBody.providers.anthropic.configured, true);
    assert.equal(getBody.providers.openai.configured, false);

    // DELETE /api/byok clears credentials to NULL
    const delRes = await handleDeleteByok(
      new NextRequest("http://localhost:3000/api/byok", { method: "DELETE" }),
      { supabase }
    );
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.configured, false);
    assert.equal(delBody.activeProvider, null);
    assert.equal(
      store.tables.users.find((u) => u.id === user.id)?.byok_credentials_encrypted,
      null
    );
  });
});

test("PUT /api/byok rejects invalid providers/models and fails loudly when ENCRYPTION_MASTER_KEY is missing", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "sofia@flowfru.mx",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);

  // Disallowed provider ("manual")
  const badProviderRes = await handleSaveByok(
    new NextRequest("http://localhost:3000/api/byok", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "manual",
        model: "manual-copy",
        apiKey: "ignored",
      }),
    }),
    { supabase }
  );
  assert.equal(badProviderRes.status, 400);

  // Disallowed model for valid provider
  const badModelRes = await handleSaveByok(
    new NextRequest("http://localhost:3000/api/byok", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "openai",
        model: "whisper-1",
        apiKey: "sk-proj-testkey1234",
      }),
    }),
    { supabase }
  );
  assert.equal(badModelRes.status, 400);

  // Missing ENCRYPTION_MASTER_KEY fails loudly and writes nothing
  await withMasterKey(undefined, async () => {
    const missingKeyRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "gemini",
          model: "gemini-2.5-flash",
          apiKey: "AIzaSy-secret-gemini-key-1234",
        }),
      }),
      { supabase }
    );
    assert.equal(missingKeyRes.status, 500);
    const body = await missingKeyRes.json();
    assert.match(body.error, /ENCRYPTION_MASTER_KEY/i);
    assert.equal(
      store.tables.users.find((u) => u.id === user.id)?.byok_credentials_encrypted,
      null,
      "Must never persist unencrypted credentials when master key is absent"
    );
  });
});

test("POST /api/llm/generate enforces auth, ignores client-supplied apiKey, and rejects unconfigured users with 422", async () => {
  const masterKey = randomBytes(32).toString("base64");
  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "carlos@flowfru.mx",
      createPublicUser: true,
    });

    // Unauthenticated -> 401
    const anonRes = await handleGenerateLlm(
      new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          model: "gpt-4o",
          messages: [{ role: "user", content: "Tailor my resume" }],
        }),
      }),
      { supabase: store.asAnon() }
    );
    assert.equal(anonRes.status, 401);

    // Authenticated user WITHOUT saved BYOK Key — even with smuggled apiKey in body -> 422
    let fetchCalled = false;
    const noKeyRes = await handleGenerateLlm(
      new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          model: "gpt-4o",
          apiKey: "sk-smuggled-plaintext-key",
          messages: [{ role: "user", content: "Tailor my resume" }],
        }),
      }),
      {
        supabase: store.asUser(user.id),
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response("{}");
        },
      }
    );
    assert.equal(noKeyRes.status, 422);
    assert.equal(fetchCalled, false, "Must never call upstream provider without server-stored BYOK Key");
    const noKeyBody = await noKeyRes.json();
    assert.match(noKeyBody.error, /AI Connection|BYOK/i);
  });
});

test("POST /api/llm/generate rejects non-allowlisted models with 400", async () => {
  const masterKey = randomBytes(32).toString("base64");
  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "elena@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // Configure a valid encrypted Gemini key
    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "gemini",
          model: "gemini-2.5-flash",
          apiKey: "AIzaSy-valid-key-9999",
        }),
      }),
      { supabase }
    );
    assert.equal(saveRes.status, 200);

    let fetchCalled = false;
    const badModelRes = await handleGenerateLlm(
      new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "gemini",
          model: "../evil-model?key=leak",
          messages: [{ role: "user", content: "hello" }],
        }),
      }),
      {
        supabase,
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response("{}");
        },
      }
    );
    assert.equal(badModelRes.status, 400);
    assert.equal(fetchCalled, false);
    const body = await badModelRes.json();
    assert.match(body.error, /allowlist/i);
  });
});

test("POST /api/llm/generate decrypts Gemini BYOK Key server-side, uses x-goog-api-key header (never ?key=), and enforces 60s timeout", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const geminiSecret = "AIzaSy-live-gemini-secret-4321";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "lucia@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "gemini",
          model: "gemini-2.5-flash",
          apiKey: geminiSecret,
        }),
      }),
      { supabase }
    );

    const captured: { url?: string; headers?: Record<string, string>; signal?: AbortSignal | null } = {};
    const res = await handleGenerateLlm(
      new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Tailor bullets" }],
        }),
      }),
      {
        supabase,
        fetchImpl: async (input, init) => {
          captured.url = String(input);
          captured.headers = Object.fromEntries(new Headers(init?.headers).entries());
          captured.signal = init?.signal ?? null;
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "OK" }] } }],
              usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      }
    );

    assert.equal(res.status, 200);
    assert.ok(captured.url, "Upstream fetch must be invoked");
    assert.equal(
      captured.url.includes("?key="),
      false,
      "Gemini URL must NEVER contain ?key= query string"
    );
    assert.equal(
      captured.url.includes(geminiSecret),
      false,
      "Gemini URL must NEVER contain the API key"
    );
    assert.equal(
      captured.url,
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    assert.equal(
      captured.headers?.["x-goog-api-key"],
      geminiSecret,
      "Gemini key must be passed via x-goog-api-key header"
    );
    assert.ok(
      captured.signal instanceof AbortSignal,
      "Outbound LLM request must attach an AbortSignal timeout"
    );

    const data = await res.json();
    assert.equal(data.content, "OK");
    assert.equal(data.provider, "gemini");
    assert.equal(data.model, "gemini-2.5-flash");
  });
});

test("POST /api/llm/generate decrypts Anthropic/OpenAI keys and maps provider timeout to 504", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const anthropicSecret = "sk-ant-api03-secret-7777";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "mateo@flowfru.mx",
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
          apiKey: anthropicSecret,
        }),
      }),
      { supabase }
    );

    // Timeout simulation
    const timeoutRes = await handleGenerateLlm(
      new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-5-20250929",
          messages: [{ role: "user", content: "Tailor bullets" }],
        }),
      }),
      {
        supabase,
        fetchImpl: async (_input, init) => {
          assert.equal(new Headers(init?.headers).get("x-api-key"), anthropicSecret);
          assert.ok(init?.signal instanceof AbortSignal);
          const err = new Error("The operation was aborted due to timeout");
          err.name = "TimeoutError";
          throw err;
        },
      }
    );

    assert.equal(timeoutRes.status, 504);
    const body = await timeoutRes.json();
    assert.match(body.error, /timed out/i);
    assert.equal(JSON.stringify(body).includes(anthropicSecret), false);
  });
});

test("buildKeywordChecklist extracts Data & Tech keywords with token boundaries and avoids substring false positives", () => {
  const activeResume: Pick<ResumeProfile, "content" | "parsedSkills"> = {
    content: `# María José Núñez
## Summary
Analytics professional using SQL, Python, Power BI, and C# to deliver clean Nginx pipelines asap.

## Experience
- Built dashboards in Power BI and automated ETL with Python and SQL.
`,
    parsedSkills: ["SQL", "Python", "Power BI", "C#"],
  };

  const job: Partial<JobPosting> = {
    title: "Senior Analytics Engineer",
    company: "Kavak",
    requiredSkills: ["SQL", "Python", "dbt", "Snowflake", "Airflow", "Power BI", "C++"],
    description:
      "We need clean code delivered asap running on Nginx with SQL, dbt, Snowflake, Airflow, C++, and C# experience.",
  };

  const checklist = buildKeywordChecklist(activeResume, job);

  // Already present in Active Resume
  assert.ok(checklist.presentKeywords.includes("SQL"));
  assert.ok(checklist.presentKeywords.includes("Python"));
  assert.ok(checklist.presentKeywords.includes("Power BI"));
  assert.ok(checklist.presentKeywords.includes("C#"));
  assert.ok(checklist.presentKeywords.includes("Nginx"));

  // Missing keywords offered in Keyword Checklist
  assert.ok(checklist.missingKeywords.includes("dbt"));
  assert.ok(checklist.missingKeywords.includes("Snowflake"));
  assert.ok(checklist.missingKeywords.includes("Airflow"));
  assert.ok(checklist.missingKeywords.includes("C++"));

  // Boundary safety: "clean" must NOT extract "Lean", "asap" must NOT extract "SAP", "Nginx" must NOT extract "NX"
  const allLower = checklist.allKeywords.map((k) => k.toLowerCase());
  assert.equal(allLower.includes("lean"), false, "'clean' must not match 'Lean'");
  assert.equal(allLower.includes("sap"), false, "'asap' must not match 'SAP'");
  assert.equal(allLower.includes("nx"), false, "'Nginx' must not match 'NX'");
});

test("buildTailoringPrompt passes ONLY user-ticked Keyword Checklist items and enforces truthfulness guardrails", () => {
  const profile: ResumeProfile = {
    id: "res-1",
    name: "Data Analyst CV",
    targetRole: "Data Analyst",
    updatedAt: "2026-11-25T00:00:00.000Z",
    content: `# Ana López
## Experience
- Built weekly sales dashboards in SQL and Power BI for regional teams.
`,
  };

  const job: Partial<JobPosting> = {
    title: "Analytics Engineer",
    company: "Clip",
    location: "CDMX",
    requiredSkills: ["SQL", "Power BI", "dbt", "Snowflake", "Airflow"],
    description: "Build scalable analytics models and executive reporting for Mexico payments.",
  };

  const checklist = buildKeywordChecklist(profile, job);
  assert.deepEqual(
    checklist.missingKeywords.sort(),
    ["Airflow", "Snowflake", "dbt"]
  );

  // Candidate ticks ONLY "dbt" (leaves Snowflake and Airflow unchecked)
  const prompt = buildTailoringPrompt({
    profile,
    job,
    selectedKeywords: ["dbt"],
  });

  assert.match(prompt, /dbt/);
  assert.equal(
    prompt.includes("Snowflake"),
    false,
    "Unchecked keyword 'Snowflake' must NOT be injected into the tailoring prompt"
  );
  assert.equal(
    prompt.includes("Airflow"),
    false,
    "Unchecked keyword 'Airflow' must NOT be injected into the tailoring prompt"
  );
  assert.match(prompt, /never invent|never fabricate|do not fabricate|strict truthfulness/i);

  // When candidate ticks ZERO keywords, prompt explicitly instructs not to add missing skills
  const zeroCheckedPrompt = buildTailoringPrompt({
    profile,
    job,
    selectedKeywords: [],
  });
  assert.equal(zeroCheckedPrompt.includes("dbt"), false);
  assert.equal(zeroCheckedPrompt.includes("Snowflake"), false);
  assert.equal(zeroCheckedPrompt.includes("Airflow"), false);
  assert.match(zeroCheckedPrompt, /no additional.*keywords/i);
});

test("accepted and inline-edited diffs apply cleanly and save to existing or new Resume Profile respecting the 5-profile cap", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "tailor@flowfru.mx",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);

  // Seed initial Resume Profile
  const originalContent = `# Ana López
## Professional Experience
- Built weekly sales dashboards in SQL and Power BI for regional teams.
- Maintained ETL pipelines for finance reporting.
`;

  const createInitialRes = await handleCreateResumeProfile(
    new NextRequest("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Data Analyst Base",
        targetRole: "Data Analyst",
        content: originalContent,
        isActive: true,
      }),
    }),
    { supabase }
  );
  assert.equal(createInitialRes.status, 201);
  const { profile: baseProfile } = await createInitialRes.json();

  // Parse structured LLM tailoring output
  const llmRawOutput = `\`\`\`json
{
  "matchScore": 84,
  "strengths": ["Strong SQL and Power BI delivery"],
  "bulletModifications": [
    {
      "section": "Professional Experience",
      "original": "Built weekly sales dashboards in SQL and Power BI for regional teams.",
      "rewritten": "Accelerated regional sales reporting by 40% by building automated SQL, dbt, and Power BI dashboards.",
      "reason": "Applies Google XYZ formula and integrates candidate-verified dbt skill."
    },
    {
      "section": "Professional Experience",
      "original": "Maintained ETL pipelines for finance reporting.",
      "rewritten": "Automated finance ETL workflows reducing reconciliation errors by 25%.",
      "reason": "Adds measurable impact."
    }
  ]
}
\`\`\``;

  const parsed = parseTailoringResponse(llmRawOutput, baseProfile, {
    title: "Analytics Engineer",
    company: "Clip",
  });
  assert.equal(parsed.bulletModifications.length, 2);

  // User accepts & inline-edits bullet 1, rejects bullet 2
  const reviewedDiffs: TailoredBulletDiff[] = [
    {
      ...parsed.bulletModifications[0],
      rewritten:
        "Accelerated regional sales reporting by 35% by building automated SQL, dbt, and Power BI dashboards.",
      accepted: true,
      edited: true,
    },
    {
      ...parsed.bulletModifications[1],
      accepted: false,
    },
  ];

  const updatedContent = applyDiffsToResumeContent(baseProfile.content, reviewedDiffs);
  assert.ok(updatedContent.includes("Accelerated regional sales reporting by 35%"));
  assert.ok(
    updatedContent.includes("Maintained ETL pipelines for finance reporting."),
    "Rejected bullet must remain untouched"
  );

  // 1. Save accepted diffs back to existing Resume Profile
  const patchRes = await handleUpdateResumeProfile(
    new NextRequest(`http://localhost:3000/api/resumes/${baseProfile.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetRole: "Analytics Engineer",
        content: updatedContent,
      }),
    }),
    baseProfile.id,
    { supabase }
  );
  assert.equal(patchRes.status, 200);
  const patchBody = await patchRes.json();
  assert.ok(patchBody.profile.content.includes("Accelerated regional sales reporting by 35%"));
  assert.ok(patchBody.profile.parsedSkills.includes("dbt"));

  // 2. Save as new Resume Profile up to 5-profile cap, then verify 6th is rejected with 409
  for (let i = 2; i <= 5; i++) {
    const res = await handleCreateResumeProfile(
      new NextRequest("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `Data Analyst Base (Company ${i})`,
          targetRole: "Analytics Engineer",
          content: updatedContent,
        }),
      }),
      { supabase }
    );
    assert.equal(res.status, 201);
  }

  const sixthRes = await handleCreateResumeProfile(
    new NextRequest("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Data Analyst Base (Clip)",
        targetRole: "Analytics Engineer",
        content: updatedContent,
      }),
    }),
    { supabase }
  );
  assert.equal(sixthRes.status, 409);
  const sixthBody = await sixthRes.json();
  assert.equal(sixthBody.code, "RESUME_PROFILE_LIMIT_REACHED");
});

test("runTailoringSession sends no client apiKey, forwards ticked-only prompt through /api/llm/generate to OpenAI, and returns parsed diffs", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const openaiSecret = "sk-proj-openai-secret-5555";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "valeria@flowfru.mx",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // Save OpenAI key
    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          model: "gpt-4o",
          apiKey: openaiSecret,
        }),
      }),
      { supabase }
    );
    assert.equal(saveRes.status, 200);

    // Switch model to gpt-4o-mini without re-entering apiKey
    const switchModelRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          model: "gpt-4o-mini",
        }),
      }),
      { supabase }
    );
    assert.equal(switchModelRes.status, 200);
    const switchBody = await switchModelRes.json();
    assert.equal(switchBody.activeModel, "gpt-4o-mini");

    const profile: ResumeProfile = {
      id: "prof-1",
      name: "BI Analyst CV",
      targetRole: "BI Analyst",
      updatedAt: "2026-11-25T00:00:00.000Z",
      content: `# Valeria Cruz
## Experience
- Built monthly revenue reports in SQL and Tableau.
`,
    };

    const job: Partial<JobPosting> = {
      title: "Senior BI Analyst",
      company: "Mercado Libre",
      requiredSkills: ["SQL", "Tableau", "Looker", "Airflow"],
      description: "Lead executive BI reporting across Mexico marketplace.",
    };

    let capturedProxyPayload: Record<string, unknown> | null = null;
    let capturedUpstreamAuth: string | null = null;
    let capturedUpstreamPrompt = "";

    // Wire runTailoringSession -> handleGenerateLlm -> mocked OpenAI upstream
    const clientFetch: typeof fetch = async (input, init) => {
      assert.equal(String(input), "/api/llm/generate");
      capturedProxyPayload = JSON.parse(String(init?.body ?? "{}"));
      const req = new NextRequest("http://localhost:3000/api/llm/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: String(init?.body ?? "{}"),
      });
      return handleGenerateLlm(req, {
        supabase,
        fetchImpl: async (upstreamUrl, upstreamInit) => {
          assert.equal(String(upstreamUrl), "https://api.openai.com/v1/chat/completions");
          capturedUpstreamAuth = new Headers(upstreamInit?.headers).get("authorization");
          assert.ok(upstreamInit?.signal instanceof AbortSignal);
          const upstreamBody = JSON.parse(String(upstreamInit?.body ?? "{}"));
          assert.equal(upstreamBody.model, "gpt-4o-mini");
          capturedUpstreamPrompt = upstreamBody.messages
            .map((m: { content: string }) => m.content)
            .join("\n");

          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: `\`\`\`json
{
  "matchScore": 86,
  "strengths": ["Direct SQL and Tableau delivery"],
  "bulletModifications": [
    {
      "section": "Experience",
      "original": "Built monthly revenue reports in SQL and Tableau.",
      "rewritten": "Delivered executive monthly revenue reporting in SQL, Tableau, and Looker for Mexico leadership.",
      "reason": "Integrates candidate-verified Looker skill using Google XYZ framing."
    }
  ]
}
\`\`\``,
                  },
                },
              ],
              usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        },
      });
    };

    const result = await runTailoringSession(
      {
        profile,
        job,
        selectedKeywords: ["Looker"], // Airflow intentionally NOT checked
      },
      clientFetch
    );

    assert.ok(capturedProxyPayload);
    assert.equal(
      "apiKey" in capturedProxyPayload,
      false,
      "Client must never send apiKey in /api/llm/generate request"
    );
    assert.equal(capturedUpstreamAuth, `Bearer ${openaiSecret}`);
    assert.ok(capturedUpstreamPrompt.includes("Looker"));
    assert.equal(
      capturedUpstreamPrompt.includes("Airflow"),
      false,
      "Unchecked Airflow must not be passed to LLM"
    );
    assert.equal(result.bulletModifications.length, 1);
    assert.ok(result.bulletModifications[0].rewritten.includes("Looker"));
  });
});
