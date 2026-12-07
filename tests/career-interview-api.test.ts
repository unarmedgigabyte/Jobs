import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import {
  deleteByokCredentials,
  saveByokCredentials,
} from "../src/lib/llm/byok-service";
import {
  handleUpdateCareerMemory,
  handleVerifyCareerMemoriesBatch,
} from "../src/lib/career-memory-handler";
import {
  handleCareerInterviewTurn,
  handleCreateCareerInterviewSession,
  handleDeleteCareerInterviewSession,
  handleGetCareerInterviewSession,
  handleListCareerInterviewSessions,
  handleUpdateCareerInterviewSession,
} from "../src/lib/career-interview-handler";
import {
  resolveFastNonReasoningModel,
  streamProviderCompletion,
} from "../src/lib/llm/generate-handler";

function makeJsonRequest(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

test("Slice 2: Career Interview session endpoints reject unauthenticated requests with 401", async () => {
  const store = createInMemorySupabaseStore();
  const anon = store.asAnon();

  const resList = await handleListCareerInterviewSessions(
    new Request("http://localhost/api/career-interview/sessions"),
    { supabase: anon }
  );
  assert.equal(resList.status, 401);

  const resCreate = await handleCreateCareerInterviewSession(
    makeJsonRequest("http://localhost/api/career-interview/sessions", "POST", {
      targetRoleOrProject: "Payments Warehouse Migration",
    }),
    { supabase: anon }
  );
  assert.equal(resCreate.status, 401);

  const resGet = await handleGetCareerInterviewSession(
    new Request("http://localhost/api/career-interview/sessions/s1"),
    "s1",
    { supabase: anon }
  );
  assert.equal(resGet.status, 401);

  const resPatch = await handleUpdateCareerInterviewSession(
    makeJsonRequest("http://localhost/api/career-interview/sessions/s1", "PATCH", {
      status: "paused",
    }),
    "s1",
    { supabase: anon }
  );
  assert.equal(resPatch.status, 401);

  const resDelete = await handleDeleteCareerInterviewSession(
    new Request("http://localhost/api/career-interview/sessions/s1", {
      method: "DELETE",
    }),
    "s1",
    { supabase: anon }
  );
  assert.equal(resDelete.status, 401);

  const resTurn = await handleCareerInterviewTurn(
    makeJsonRequest("http://localhost/api/career-interview/sessions/s1/turn", "POST", {
      message: "I led the dbt migration.",
    }),
    "s1",
    { supabase: anon }
  );
  assert.equal(resTurn.status, 401);
});

test("Ticket #74: Career Interview session creation rejects unconfigured accounts with 422 without creating a session", async () => {
  const prevMasterKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const alice = seedAuthUser(store, {
      email: "alice-no-ai@flowfru.test",
      createPublicUser: true,
    });
    const aliceClient = store.asUser(alice.id);

    const resCreate = await handleCreateCareerInterviewSession(
      makeJsonRequest("http://localhost/api/career-interview/sessions", "POST", {
        mode: "standalone",
        targetRoleOrProject: "Payments Warehouse Migration",
      }),
      { supabase: aliceClient }
    );
    assert.equal(resCreate.status, 422);
    const body = await resCreate.json();
    assert.match(String(body.error), /AI Connection|OpenRouter|API key/i);

    const listRes = await handleListCareerInterviewSessions(
      new Request("http://localhost/api/career-interview/sessions"),
      { supabase: aliceClient }
    );
    assert.equal(listRes.status, 200);
    assert.equal((await listRes.json()).sessions.length, 0);
  } finally {
    process.env.ENCRYPTION_MASTER_KEY = prevMasterKey;
  }
});

test("Slice 2: Standalone and job-contextual session creation, pause/reload/resume lifecycle, and RLS isolation", async () => {
  const prevMasterKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice@flowfru.test",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob@flowfru.test",
    createPublicUser: true,
  });

  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);
  const serviceClient = store.asServiceRole();

  await saveByokCredentials(
    {
      provider: "openrouter",
      apiKey: "sk-or-test-alice-key",
    },
    { supabase: aliceClient }
  );

  // Seed an active Resume Profile for Alice with an unquantified bullet
  await aliceClient.from("resume_profiles").insert({
    user_id: alice.id,
    name: "Senior Data Engineer CV",
    target_role: "Senior Data Engineer",
    content: "# Ana\n- Built ETL pipelines for risk reporting",
    structured_content: {
      contact: { fullName: "Ana", email: "alice@flowfru.test", phone: "", location: "CDMX" },
      summary: "Data engineer specializing in warehouse reliability",
      skills: ["SQL", "Python"],
      experience: [
        {
          id: "e1",
          title: "Senior Data Engineer",
          company: "Kueski",
          location: "Guadalajara",
          startDate: "2022",
          endDate: "Present",
          current: true,
          bullets: [
            "Built ETL pipelines for risk reporting across analytics stakeholders.",
          ],
        },
      ],
      education: [],
      projects: [],
    },
    parsed_skills: ["SQL", "Python"],
    is_active: true,
  });

  // Seed a Job Posting for job-contextual mode
  await serviceClient.from("job_postings").insert({
    id: "job-nubank-de",
    source: "greenhouse",
    source_url: "https://boards.greenhouse.io/nubank/jobs/123",
    title: "Staff Data Engineer",
    company: "Nubank",
    location: "Ciudad de Mexico",
    country_code: "MX",
    sector: "data",
    workplace_type: "hybrid",
    required_skills: ["dbt", "Spark", "SQL"],
    raw_text: "Own high-throughput Spark and dbt pipelines.",
  });

  // 1. Standalone session creation
  const standaloneRes = await handleCreateCareerInterviewSession(
    makeJsonRequest("http://localhost/api/career-interview/sessions", "POST", {
      mode: "standalone",
      focusKind: "experience_story",
      targetRoleOrProject: "Credit Risk Warehouse Overhaul",
      linkedCompany: "Kueski",
      linkedRole: "Senior Data Engineer",
    }),
    { supabase: aliceClient }
  );
  assert.equal(standaloneRes.status, 201);
  const standaloneBody = await standaloneRes.json();
  assert.equal(standaloneBody.session.mode, "standalone");
  assert.equal(standaloneBody.session.status, "active");
  assert.equal(standaloneBody.session.currentPhase, "scope");
  assert.equal(standaloneBody.session.messages.length, 1);
  assert.equal(standaloneBody.session.messages[0].role, "assistant");
  assert.deepEqual(standaloneBody.draftMemories, []);

  const standaloneId = standaloneBody.session.id as string;

  // 2. Job-contextual session creation
  const jobRes = await handleCreateCareerInterviewSession(
    makeJsonRequest("http://localhost/api/career-interview/sessions", "POST", {
      mode: "job_contextual",
      jobPostingId: "job-nubank-de",
      missingKeywords: ["dbt", "Spark"],
    }),
    { supabase: aliceClient }
  );
  assert.equal(jobRes.status, 201);
  const jobBody = await jobRes.json();
  assert.equal(jobBody.session.mode, "job_contextual");
  assert.equal(jobBody.session.jobPostingId, "job-nubank-de");
  assert.equal(jobBody.session.sessionContext.jobCompany, "Nubank");
  assert.deepEqual(jobBody.session.sessionContext.missingKeywords, ["dbt", "Spark"]);
  assert.ok(
    (jobBody.session.sessionContext.unquantifiedBullets ?? []).length >= 1,
    "Should auto-detect unquantified bullets from Active Resume"
  );

  // Unknown jobPostingId fails cleanly with 404
  const badJobRes = await handleCreateCareerInterviewSession(
    makeJsonRequest("http://localhost/api/career-interview/sessions", "POST", {
      mode: "job_contextual",
      jobPostingId: "non-existent-job",
    }),
    { supabase: aliceClient }
  );
  assert.equal(badJobRes.status, 404);

  // 3. Pause session, then reload via GET and list with status=paused
  const pauseRes = await handleUpdateCareerInterviewSession(
    makeJsonRequest(
      `http://localhost/api/career-interview/sessions/${standaloneId}`,
      "PATCH",
      { status: "paused" }
    ),
    standaloneId,
    { supabase: aliceClient }
  );
  assert.equal(pauseRes.status, 200);
  const pausedBody = await pauseRes.json();
  assert.equal(pausedBody.session.status, "paused");

  // Reload from DB
  const reloadRes = await handleGetCareerInterviewSession(
    new Request(`http://localhost/api/career-interview/sessions/${standaloneId}`),
    standaloneId,
    { supabase: aliceClient }
  );
  assert.equal(reloadRes.status, 200);
  const reloadBody = await reloadRes.json();
  assert.equal(reloadBody.session.status, "paused");
  assert.equal(reloadBody.session.messages.length, 1);

  // Filter list by status=paused
  const listPausedRes = await handleListCareerInterviewSessions(
    new Request("http://localhost/api/career-interview/sessions?status=paused"),
    { supabase: aliceClient }
  );
  assert.equal(listPausedRes.status, 200);
  const listPausedBody = await listPausedRes.json();
  assert.equal(listPausedBody.sessions.length, 1);
  assert.equal(listPausedBody.sessions[0].id, standaloneId);

  // Resume session
  const resumeRes = await handleUpdateCareerInterviewSession(
    makeJsonRequest(
      `http://localhost/api/career-interview/sessions/${standaloneId}`,
      "PATCH",
      { status: "active" }
    ),
    standaloneId,
    { supabase: aliceClient }
  );
  assert.equal(resumeRes.status, 200);
  assert.equal((await resumeRes.json()).session.status, "active");

  // 4. RLS isolation: Bob cannot see, read, patch, or delete Alice's session
  const bobList = await handleListCareerInterviewSessions(
    new Request("http://localhost/api/career-interview/sessions"),
    { supabase: bobClient }
  );
  assert.equal(bobList.status, 200);
  assert.equal((await bobList.json()).sessions.length, 0);

  const bobGet = await handleGetCareerInterviewSession(
    new Request(`http://localhost/api/career-interview/sessions/${standaloneId}`),
    standaloneId,
    { supabase: bobClient }
  );
  assert.equal(bobGet.status, 404);

  const bobPatch = await handleUpdateCareerInterviewSession(
    makeJsonRequest(
      `http://localhost/api/career-interview/sessions/${standaloneId}`,
      "PATCH",
      { status: "completed" }
    ),
    standaloneId,
    { supabase: bobClient }
  );
  assert.equal(bobPatch.status, 404);

  const bobDelete = await handleDeleteCareerInterviewSession(
    new Request(`http://localhost/api/career-interview/sessions/${standaloneId}`, {
      method: "DELETE",
    }),
    standaloneId,
    { supabase: bobClient }
  );
  assert.equal(bobDelete.status, 404);
  } finally {
    process.env.ENCRYPTION_MASTER_KEY = prevMasterKey;
  }
});

test("Slice 3: Turn execution uses server-side encrypted BYOK Key, tracks token telemetry, extracts draft memories, and integrates with metric edits + batch verification", async () => {
  const prevMasterKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const alice = seedAuthUser(store, {
      email: "alice-turn@flowfru.test",
      createPublicUser: true,
    });
    const aliceClient = store.asUser(alice.id);

    // Configure AI Connection to create session, then disconnect to verify turn gating
    await saveByokCredentials(
      {
        provider: "anthropic",
        apiKey: "sk-ant-test-secret-career-interview-key",
      },
      { supabase: aliceClient }
    );

    // Create standalone session
    const createRes = await handleCreateCareerInterviewSession(
      makeJsonRequest("http://localhost/api/career-interview/sessions", "POST", {
        mode: "standalone",
        targetRoleOrProject: "BigQuery Warehouse Partitioning",
        linkedCompany: "Kueski",
        linkedRole: "Senior Data Engineer",
      }),
      { supabase: aliceClient }
    );
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const sessionId = created.session.id as string;

    // 1. After disconnecting AI Connection, turn fails cleanly with 422
    await deleteByokCredentials(undefined, { supabase: aliceClient });
    const noByokRes = await handleCareerInterviewTurn(
      makeJsonRequest(
        `http://localhost/api/career-interview/sessions/${sessionId}/turn`,
        "POST",
        { message: "I owned the daily credit risk tables in BigQuery." }
      ),
      sessionId,
      { supabase: aliceClient }
    );
    assert.equal(noByokRes.status, 422);

    // 2. Configure encrypted BYOK Key on server (Anthropic)
    await saveByokCredentials(
      {
        provider: "anthropic",
        apiKey: "sk-ant-test-secret-career-interview-key",
      },
      { supabase: aliceClient }
    );

    // Deterministic injected fetch returning 2 sequential turns
    let callCount = 0;
    const seenHeaders: Array<Record<string, string>> = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      callCount += 1;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenHeaders.push(headers);

      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            content: [
              {
                text: JSON.stringify({
                  phase: "technical_decisions",
                  assistantMessage:
                    "Clear scope on the 4TB credit-risk tables. What architectural trade-off did you make between dbt incremental models and a Spark rewrite?",
                  extractedMemories: [],
                  sessionCompleteSuggested: false,
                }),
              },
            ],
            usage: { input_tokens: 420, output_tokens: 85 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          content: [
            {
              text: JSON.stringify({
                phase: "measurable_outcomes",
                assistantMessage:
                  "Great decision shipping dbt incremental partitioning in 3 weeks. Were there any secondary SLA or team adoption gains alongside the 42% cost drop?",
                extractedMemories: [
                  {
                    kind: "experience_story",
                    title: "BigQuery Credit Risk Warehouse Partitioning",
                    linkedCompany: "Kueski",
                    linkedRole: "Senior Data Engineer",
                    context:
                      "Owned 4TB daily credit-risk tables experiencing runaway query bills.",
                    actionsAndDecisions:
                      "Chose dbt incremental merge + date partitioning over a multi-quarter Spark rewrite to deliver in 3 weeks.",
                    verifiedMetrics: [
                      {
                        value: "42%",
                        label: "Monthly BigQuery spend reduction",
                        timeframe: "Q3 2025",
                      },
                    ],
                    skills: ["BigQuery", "dbt", "SQL"],
                    status: "verified", // must be overridden to "draft"
                    provenance: "manual", // must be overridden to "career_interview"
                  },
                  {
                    kind: "reusable_answer",
                    questionPrompt: "What is the best thing you built and why?",
                    answer:
                      "I redesigned Kueski's 4TB credit-risk warehouse with dbt incremental partitioning, cutting BigQuery spend 42% in 3 weeks.",
                    skills: ["BigQuery", "dbt"],
                    status: "verified", // must be overridden to "draft"
                  },
                ],
                sessionCompleteSuggested: false,
              }),
            },
          ],
          usage: { input_tokens: 610, output_tokens: 240 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    // Turn 1
    const turn1Res = await handleCareerInterviewTurn(
      makeJsonRequest(
        `http://localhost/api/career-interview/sessions/${sessionId}/turn`,
        "POST",
        {
          message:
            "I owned our 4TB daily credit-risk tables in BigQuery where full scans spiked our monthly spend.",
        }
      ),
      sessionId,
      { supabase: aliceClient, fetchImpl: mockFetch }
    );
    assert.equal(turn1Res.status, 200);
    const turn1Body = await turn1Res.json();
    assert.equal(seenHeaders[0]["x-api-key"], "sk-ant-test-secret-career-interview-key");
    assert.equal(turn1Body.session.currentPhase, "technical_decisions");
    assert.equal(turn1Body.session.messages.length, 3); // opening + user1 + asst1
    assert.equal(turn1Body.session.tokenUsage.turns, 1);
    assert.equal(turn1Body.session.tokenUsage.promptTokens, 420);
    assert.equal(turn1Body.session.tokenUsage.completionTokens, 85);
    assert.equal(turn1Body.session.tokenUsage.totalTokens, 505);
    assert.equal(turn1Body.newlyExtractedMemories.length, 0);

    // Pause session, then execute Turn 2 (should auto-resume to active)
    const pauseRes = await handleUpdateCareerInterviewSession(
      makeJsonRequest(
        `http://localhost/api/career-interview/sessions/${sessionId}`,
        "PATCH",
        { status: "paused" }
      ),
      sessionId,
      { supabase: aliceClient }
    );
    assert.equal(pauseRes.status, 200);

    const turn2Res = await handleCareerInterviewTurn(
      makeJsonRequest(
        `http://localhost/api/career-interview/sessions/${sessionId}/turn`,
        "POST",
        {
          message:
            "We chose dbt incremental merge + date partitioning over Spark so we could ship in 3 weeks, cutting monthly BigQuery spend by 42%.",
        }
      ),
      sessionId,
      { supabase: aliceClient, fetchImpl: mockFetch }
    );
    assert.equal(turn2Res.status, 200);
    const turn2Body = await turn2Res.json();
    assert.equal(turn2Body.session.status, "active");
    assert.equal(turn2Body.session.currentPhase, "measurable_outcomes");
    assert.equal(turn2Body.session.messages.length, 5);
    assert.equal(turn2Body.session.tokenUsage.turns, 2);
    assert.equal(turn2Body.session.tokenUsage.promptTokens, 1030);
    assert.equal(turn2Body.session.tokenUsage.completionTokens, 325);
    assert.equal(turn2Body.session.tokenUsage.totalTokens, 1355);

    // Both extracted memories saved as status="draft" and provenance="career_interview"
    assert.equal(turn2Body.newlyExtractedMemories.length, 2);
    assert.equal(turn2Body.draftMemories.length, 2);
    assert.equal(turn2Body.session.draftMemoryIds.length, 2);
    for (const mem of turn2Body.draftMemories) {
      assert.equal(mem.status, "draft");
      assert.equal(mem.provenance, "career_interview");
    }

    const storyId = turn2Body.draftMemories[0].id as string;
    const answerId = turn2Body.draftMemories[1].id as string;

    // 3. Edit extracted verified_metrics[] inline, then Verify All via batch endpoint
    const editMetricRes = await handleUpdateCareerMemory(
      makeJsonRequest(
        `http://localhost/api/career-memories/${storyId}`,
        "PATCH",
        {
          verifiedMetrics: [
            {
              value: "44%",
              label: "Verified BigQuery spend reduction",
              timeframe: "Q3 2025",
            },
          ],
        }
      ),
      storyId,
      { supabase: aliceClient }
    );
    assert.equal(editMetricRes.status, 200);
    const editedMem = (await editMetricRes.json()).memory;
    assert.equal(editedMem.verifiedMetrics[0].value, "44%");
    assert.equal(editedMem.status, "draft");

    const batchRes = await handleVerifyCareerMemoriesBatch(
      makeJsonRequest(
        "http://localhost/api/career-memories/verify-batch",
        "POST",
        { ids: [storyId, answerId] }
      ),
      { supabase: aliceClient }
    );
    assert.equal(batchRes.status, 200);
    const batchBody = await batchRes.json();
    assert.equal(batchBody.verifiedCount, 2);

    // Reload session and confirm hydrated draftMemories reflect edited metric + verified status
    const reloadedRes = await handleGetCareerInterviewSession(
      new Request(`http://localhost/api/career-interview/sessions/${sessionId}`),
      sessionId,
      { supabase: aliceClient }
    );
    assert.equal(reloadedRes.status, 200);
    const reloaded = await reloadedRes.json();
    assert.equal(reloaded.draftMemories.length, 2);
    assert.equal(reloaded.draftMemories[0].verifiedMetrics[0].value, "44%");
    assert.equal(reloaded.draftMemories[0].status, "verified");
    assert.equal(reloaded.draftMemories[1].status, "verified");

    // 4. Completed session rejects further turns with 409
    const completeRes = await handleUpdateCareerInterviewSession(
      makeJsonRequest(
        `http://localhost/api/career-interview/sessions/${sessionId}`,
        "PATCH",
        { status: "completed" }
      ),
      sessionId,
      { supabase: aliceClient }
    );
    assert.equal(completeRes.status, 200);

    const turnOnCompletedRes = await handleCareerInterviewTurn(
      makeJsonRequest(
        `http://localhost/api/career-interview/sessions/${sessionId}/turn`,
        "POST",
        { message: "One more thing" }
      ),
      sessionId,
      { supabase: aliceClient, fetchImpl: mockFetch }
    );
    assert.equal(turnOnCompletedRes.status, 409);
  } finally {
    if (prevMasterKey === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = prevMasterKey;
    }
  }
});

function makeSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

async function readSseEvents(
  res: Response
): Promise<Array<{ event: string; data: unknown }>> {
  const text = await res.text();
  const events: Array<{ event: string; data: unknown }> = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    const rawData = dataLines.join("\n");
    let parsed: unknown = rawData;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      // keep raw string
    }
    events.push({ event: eventName, data: parsed });
  }
  return events;
}

test("Ticket #90: streamProviderCompletion streams tokens across all 5 AI Connection providers and resolves fast non-reasoning models", async () => {
  assert.equal(resolveFastNonReasoningModel("openai", "o3-mini"), "gpt-4o-mini");
  assert.equal(resolveFastNonReasoningModel("openai", "gpt-4o"), "gpt-4o");
  assert.equal(
    resolveFastNonReasoningModel("anthropic", "claude-3-7-sonnet-thinking"),
    "claude-3-5-haiku-20241022"
  );
  assert.equal(
    resolveFastNonReasoningModel("gemini", "gemini-2.5-pro"),
    "gemini-2.5-flash"
  );
  assert.equal(
    resolveFastNonReasoningModel("openrouter", "deepseek/deepseek-r1:free"),
    "openrouter/free"
  );
  assert.equal(
    resolveFastNonReasoningModel("custom_openai", "local-llama-3"),
    "local-llama-3"
  );

  // OpenAI / OpenRouter / Custom OpenAI SSE format
  for (const provider of ["openai", "openrouter", "custom_openai"] as const) {
    const tokens: string[] = [];
    const res = await streamProviderCompletion({
      provider,
      apiKey: "sk-test",
      model: "test-model",
      baseUrl: provider === "custom_openai" ? "http://localhost:20128/v1" : undefined,
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.3,
      maxTokens: 512,
      fastNonReasoning: true,
      fetchImpl: async () =>
        makeSseResponse([
          'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"world"}}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n',
          "data: [DONE]\n\n",
        ]),
      signal: AbortSignal.timeout(5000),
      onToken: (delta) => tokens.push(delta),
    });
    assert.equal(res.ok, true, `${provider} stream should succeed`);
    assert.equal(res.payload?.content, "Hello world");
    assert.deepEqual(tokens, ["Hello ", "world"]);
    assert.equal(res.payload?.usage?.totalTokens, 12);
  }

  // Anthropic SSE format
  {
    const tokens: string[] = [];
    const res = await streamProviderCompletion({
      provider: "anthropic",
      apiKey: "sk-ant-test",
      model: "claude-3-5-haiku-20241022",
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.3,
      maxTokens: 512,
      fastNonReasoning: true,
      fetchImpl: async () =>
        makeSseResponse([
          'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":15}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Anthropic "}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"stream"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":4}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      signal: AbortSignal.timeout(5000),
      onToken: (delta) => tokens.push(delta),
    });
    assert.equal(res.ok, true);
    assert.equal(res.payload?.content, "Anthropic stream");
    assert.deepEqual(tokens, ["Anthropic ", "stream"]);
    assert.equal(res.payload?.usage?.totalTokens, 19);
  }

  // Gemini SSE format + thinkingBudget: 0 for fast non-reasoning routing
  {
    const tokens: string[] = [];
    let capturedBody: Record<string, unknown> = {};
    let capturedUrl = "";
    const res = await streamProviderCompletion({
      provider: "gemini",
      apiKey: "AIza-test",
      model: "gemini-2.5-flash",
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.3,
      maxTokens: 512,
      fastNonReasoning: true,
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return makeSseResponse([
          'data: {"candidates":[{"content":{"parts":[{"text":"Gemini "}]}}]}\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"fast"}]}}],"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":2,"totalTokenCount":10}}\n\n',
        ]);
      },
      signal: AbortSignal.timeout(5000),
      onToken: (delta) => tokens.push(delta),
    });
    assert.equal(res.ok, true);
    assert.match(capturedUrl, /streamGenerateContent\?alt=sse/);
    assert.equal(
      ((capturedBody.generationConfig as Record<string, unknown>)?.thinkingConfig as Record<string, unknown>)?.thinkingBudget,
      0
    );
    assert.equal(res.payload?.content, "Gemini fast");
    assert.deepEqual(tokens, ["Gemini ", "fast"]);
    assert.equal(res.payload?.usage?.totalTokens, 10);
  }
});

test("Ticket #90: SSE turn streaming emits status/token/done, uses batched memory insert, and injects autofill_learned context", async () => {
  const prevMasterKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const alice = seedAuthUser(store, {
      email: "alice-burble@flowfru.test",
      createPublicUser: true,
    });
    const aliceClient = store.asUser(alice.id);

    await saveByokCredentials(
      {
        provider: "openai",
        model: "o3-mini",
        apiKey: "sk-openai-test-1234",
      },
      { supabase: aliceClient }
    );

    // Seed an autofill_learned Career Memory from a previous ATS application
    await aliceClient.from("career_memories").insert({
      user_id: alice.id,
      kind: "reusable_answer",
      question_prompt: "Describe a production outage you resolved.",
      answer: "I mitigated a Kafka consumer lag spike during Black Friday.",
      linked_company: "Kueski",
      linked_role: "Senior Data Engineer",
      provenance: "autofill_learned",
      status: "verified",
      skills: ["Kafka"],
      verified_metrics: [],
    });

    const createRes = await handleCreateCareerInterviewSession(
      makeJsonRequest("http://localhost/api/career-interview/sessions", "POST", {
        mode: "standalone",
        focusKind: "experience_story",
      }),
      { supabase: aliceClient }
    );
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const sessionId = created.session.id as string;
    assert.ok(
      created.session.messages[0].options.length >= 2,
      "Opening message should include clickable options"
    );
    assert.ok(
      created.session.messages[0].recommendedAnswer,
      "Opening message should include recommendedAnswer"
    );

    // Track batched insert calls on career_memories
    let memoryInsertCallCount = 0;
    const originalFrom = aliceClient.from.bind(aliceClient);
    const instrumentedClient = {
      ...aliceClient,
      auth: aliceClient.auth,
      from(table: string) {
        const builder = originalFrom(table as never) as unknown as Record<string, unknown>;
        if (table === "career_memories") {
          return new Proxy(builder, {
            get(target, prop, receiver) {
              if (prop === "insert") {
                return (values: unknown) => {
                  memoryInsertCallCount += 1;
                  assert.equal(
                    Array.isArray(values),
                    true,
                    "Extracted memories must be persisted via a single batched insert array"
                  );
                  return (target.insert as (v: unknown) => unknown).call(
                    target,
                    values
                  );
                };
              }
              const val = Reflect.get(target, prop, receiver);
              return typeof val === "function" ? val.bind(target) : val;
            },
          });
        }
        return builder;
      },
    };

    let capturedSystemPrompt = "";
    let capturedModel = "";
    const jsonPayload = JSON.stringify({
      phase: "technical_decisions",
      assistantMessage:
        "Got it on the Kafka lag spike. What consumer partitioning change did you make?",
      recommendedAnswer:
        "I increased partition count from 12 to 48 and tuned max.poll.interval.ms to prevent rebalances.",
      options: [
        "Increased Kafka partitions from 12 to 48",
        "Added backpressure & dead-letter queue",
        "Moved heavy enrichment out of consumers",
      ],
      extractedMemories: [
        {
          kind: "experience_story",
          title: "Black Friday Kafka Lag Mitigation",
          linkedCompany: "Kueski",
          linkedRole: "Senior Data Engineer",
          context: "Kafka consumer lag spiked during Black Friday traffic.",
          actionsAndDecisions: "Rebalanced consumer groups and isolated slow sinks.",
          verifiedMetrics: [{ value: "99.9%", label: "SLA met" }],
          skills: ["Kafka"],
        },
        {
          kind: "reusable_answer",
          questionPrompt: "Describe a production outage you resolved.",
          answer: "During Black Friday, I mitigated a Kafka lag spike to keep SLA at 99.9%.",
          skills: ["Kafka"],
        },
      ],
      sessionCompleteSuggested: false,
    });

    // Split jsonPayload into two SSE chunks to verify incremental token streaming
    const splitAt = jsonPayload.indexOf("What consumer");
    const chunk1 = JSON.stringify({
      choices: [{ delta: { content: jsonPayload.slice(0, splitAt) } }],
    });
    const chunk2 = JSON.stringify({
      choices: [{ delta: { content: jsonPayload.slice(splitAt) } }],
      usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
    });

    const sseRes = await handleCareerInterviewTurn(
      new Request(
        `http://localhost/api/career-interview/sessions/${sessionId}/turn?stream=1`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify({
            message: "I mitigated a Kafka consumer lag spike during Black Friday.",
          }),
        }
      ),
      sessionId,
      {
        supabase: instrumentedClient as never,
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body ?? "{}"));
          capturedModel = String(parsed.model ?? "");
          capturedSystemPrompt = String(parsed.messages?.[0]?.content ?? "");
          return makeSseResponse([
            `data: ${chunk1}\n\n`,
            `data: ${chunk2}\n\n`,
            "data: [DONE]\n\n",
          ]);
        },
      }
    );

    assert.equal(sseRes.status, 200);
    assert.match(
      sseRes.headers.get("Content-Type") ?? "",
      /text\/event-stream/
    );

    const events = await readSseEvents(sseRes);
    const statusEvents = events.filter((e) => e.event === "status");
    const tokenEvents = events.filter((e) => e.event === "token");
    const doneEvents = events.filter((e) => e.event === "done");

    assert.ok(statusEvents.length >= 1, "Must emit status event");
    assert.ok(tokenEvents.length >= 2, "Must stream incremental token events");
    const streamedText = tokenEvents
      .map((e) => (e.data as { text?: string }).text ?? "")
      .join("");
    assert.equal(
      streamedText,
      "Got it on the Kafka lag spike. What consumer partitioning change did you make?"
    );

    assert.equal(doneEvents.length, 1, "Must emit final done event");
    const donePayload = doneEvents[0].data as {
      assistantMessage: {
        recommendedAnswer?: string;
        options?: string[];
      };
      newlyExtractedMemories: unknown[];
      turnUsage: { model: string };
    };
    assert.equal(
      donePayload.assistantMessage.recommendedAnswer,
      "I increased partition count from 12 to 48 and tuned max.poll.interval.ms to prevent rebalances."
    );
    assert.equal(donePayload.assistantMessage.options?.length, 3);
    assert.equal(donePayload.newlyExtractedMemories.length, 2);
    assert.equal(
      memoryInsertCallCount,
      1,
      "All extracted Draft Career Memories must be persisted in a single batched insert"
    );
    assert.equal(
      capturedModel,
      "gpt-4o-mini",
      "Reasoning default model o3-mini should route to fast non-reasoning gpt-4o-mini"
    );
    assert.match(
      capturedSystemPrompt,
      /I mitigated a Kafka consumer lag spike during Black Friday/,
      "autofill_learned memory must be injected into Burble's system prompt"
    );
  } finally {
    if (prevMasterKey === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = prevMasterKey;
    }
  }
});
