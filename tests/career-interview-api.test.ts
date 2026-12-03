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
