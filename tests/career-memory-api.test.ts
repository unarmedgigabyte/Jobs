import test from "node:test";
import assert from "node:assert/strict";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import {
  handleCreateCareerMemory,
  handleDeleteCareerMemory,
  handleGetCareerMemory,
  handleListCareerMemories,
  handleUpdateCareerMemory,
  handleVerifyCareerMemoriesBatch,
} from "../src/lib/career-memory-handler";

function makeJsonRequest(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

test("Slice 2: Career Memory endpoints reject unauthenticated requests with 401", async () => {
  const store = createInMemorySupabaseStore();
  const anon = store.asAnon();

  const resList = await handleListCareerMemories(
    new Request("http://localhost/api/career-memories"),
    { supabase: anon }
  );
  assert.equal(resList.status, 401);

  const resCreate = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "experience_story",
      title: "Test",
      context: "Details",
    }),
    { supabase: anon }
  );
  assert.equal(resCreate.status, 401);

  const resGet = await handleGetCareerMemory(
    new Request("http://localhost/api/career-memories/abc"),
    "abc",
    { supabase: anon }
  );
  assert.equal(resGet.status, 401);

  const resPatch = await handleUpdateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories/abc", "PATCH", { status: "verified" }),
    "abc",
    { supabase: anon }
  );
  assert.equal(resPatch.status, 401);

  const resDelete = await handleDeleteCareerMemory(
    new Request("http://localhost/api/career-memories/abc", { method: "DELETE" }),
    "abc",
    { supabase: anon }
  );
  assert.equal(resDelete.status, 401);

  const resBatch = await handleVerifyCareerMemoriesBatch(
    makeJsonRequest("http://localhost/api/career-memories/verify-batch", "POST", {
      ids: ["abc"],
    }),
    { supabase: anon }
  );
  assert.equal(resBatch.status, 401);
});

test("Slice 2: POST /api/career-memories validates 2-kind schema, verifiedMetrics[], and provenance", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, { email: "alice@flowfru.test", createPublicUser: true });
  const supabase = store.asUser(alice.id);

  // Invalid kind
  const badKind = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "random_note",
      title: "Oops",
    }),
    { supabase }
  );
  assert.equal(badKind.status, 400);

  // experience_story missing title
  const missingTitle = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "experience_story",
      context: "Built a pipeline",
    }),
    { supabase }
  );
  assert.equal(missingTitle.status, 400);

  // experience_story missing both context and actionsAndDecisions
  const missingBody = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "experience_story",
      title: "Warehouse migration",
    }),
    { supabase }
  );
  assert.equal(missingBody.status, 400);

  // reusable_answer missing questionPrompt or answer
  const missingPrompt = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "reusable_answer",
      answer: "Because I love data.",
    }),
    { supabase }
  );
  assert.equal(missingPrompt.status, 400);

  const missingAnswer = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "reusable_answer",
      questionPrompt: "What is the best thing you built?",
    }),
    { supabase }
  );
  assert.equal(missingAnswer.status, 400);

  // Malformed verifiedMetrics entry (missing label)
  const badMetrics = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "experience_story",
      title: "Warehouse migration",
      context: "Migrated 40TB from Postgres to BigQuery.",
      verifiedMetrics: [{ value: "40TB", label: "" }],
    }),
    { supabase }
  );
  assert.equal(badMetrics.status, 400);

  // Invalid provenance
  const badProvenance = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "experience_story",
      title: "Warehouse migration",
      context: "Migrated 40TB.",
      provenance: "imported",
    }),
    { supabase }
  );
  assert.equal(badProvenance.status, 400);
});

test("Slice 2: CRUD round-trip preserves verifiedMetrics[], provenance, skills, status transitions, filters, and enforces user isolation", async () => {
  const store = createInMemorySupabaseStore();
  // Alice intentionally does NOT have public.users pre-seeded to test missing-user FK fallback
  const alice = seedAuthUser(store, { email: "alice@flowfru.test", createPublicUser: false });
  const bob = seedAuthUser(store, { email: "bob@flowfru.test", createPublicUser: true });
  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);

  // 1. Create experience_story (provenance=career_interview defaults status to draft)
  const createStoryRes = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "experience_story",
      title: "Real-time fraud feature store",
      linkedCompany: "Nubank",
      linkedRole: "Senior Data Engineer",
      context: "Batch scoring missed rapid card-testing bursts.",
      actionsAndDecisions:
        "Built Kafka + Flink streaming aggregates into Redis with idempotent replay.",
      verifiedMetrics: [
        { value: "42%", label: "reduction in false declines", timeframe: "Q1 2025" },
        { value: "<120ms", label: "p99 scoring latency" },
      ],
      skills: ["Kafka", "SQL", "Python", "sql"], // duplicate case-insensitively
      provenance: "career_interview",
    }),
    { supabase: aliceClient }
  );
  assert.equal(createStoryRes.status, 201);
  const createdStoryBody = await createStoryRes.json();
  const story = createdStoryBody.memory;
  assert.equal(story.kind, "experience_story");
  assert.equal(story.status, "draft");
  assert.equal(story.provenance, "career_interview");
  assert.equal(story.linkedCompany, "Nubank");
  assert.equal(story.linkedRole, "Senior Data Engineer");
  assert.deepEqual(story.verifiedMetrics, [
    "42% reduction in false declines (Q1 2025)",
    "<120ms p99 scoring latency",
  ]);
  assert.deepEqual(story.metrics, [
    "42% reduction in false declines (Q1 2025)",
    "<120ms p99 scoring latency",
  ]);
  assert.ok(story.skills.includes("Kafka"));
  assert.ok(story.skills.includes("SQL"));
  assert.ok(story.skills.includes("Python"));
  assert.equal(
    story.skills.filter((s: string) => s.toLowerCase() === "sql").length,
    1
  );

  // 2. Legacy reusable_answer input migrates cleanly into unified experience_story (manual defaults status to verified)
  const createAnswerRes = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "reusable_answer",
      questionPrompt: "What is the best system you built and why?",
      answer: "Our real-time feature store cut false declines by 42% across 8M cards.",
      skills: ["Kafka", "System Design"],
      provenance: "manual",
    }),
    { supabase: aliceClient }
  );
  assert.equal(createAnswerRes.status, 201);
  const answer = (await createAnswerRes.json()).memory;
  assert.equal(answer.kind, "experience_story");
  assert.equal(answer.status, "verified");
  assert.equal(answer.provenance, "manual");
  assert.equal(answer.title, "What is the best system you built and why?");
  assert.equal(
    answer.summary,
    "Our real-time feature store cut false declines by 42% across 8M cards."
  );

  // 3. Bob creates his own memory — must be completely isolated from Alice
  const bobCreateRes = await handleCreateCareerMemory(
    makeJsonRequest("http://localhost/api/career-memories", "POST", {
      kind: "reusable_answer",
      questionPrompt: "Why remote?",
      answer: "Deep async focus.",
      provenance: "autofill_learned",
    }),
    { supabase: bobClient }
  );
  assert.equal(bobCreateRes.status, 201);
  const bobMemory = (await bobCreateRes.json()).memory;
  assert.equal(bobMemory.status, "draft");
  assert.equal(bobMemory.provenance, "autofill_learned");

  // Bob cannot GET, PATCH, or DELETE Alice's story
  assert.equal(
    (await handleGetCareerMemory(new Request("http://localhost"), story.id, { supabase: bobClient }))
      .status,
    404
  );
  assert.equal(
    (
      await handleUpdateCareerMemory(
        makeJsonRequest("http://localhost", "PATCH", { status: "verified" }),
        story.id,
        { supabase: bobClient }
      )
    ).status,
    404
  );
  assert.equal(
    (
      await handleDeleteCareerMemory(new Request("http://localhost", { method: "DELETE" }), story.id, {
        supabase: bobClient,
      })
    ).status,
    404
  );

  // 4. Alice lists & filters by kind, status, skill, search
  const allAlice = await (
    await handleListCareerMemories(new Request("http://localhost/api/career-memories"), {
      supabase: aliceClient,
    })
  ).json();
  assert.equal(allAlice.memories.length, 2);

  const draftsOnly = await (
    await handleListCareerMemories(
      new Request("http://localhost/api/career-memories?status=draft"),
      { supabase: aliceClient }
    )
  ).json();
  assert.equal(draftsOnly.memories.length, 1);
  assert.equal(draftsOnly.memories[0].id, story.id);

  const storiesOnly = await (
    await handleListCareerMemories(
      new Request("http://localhost/api/career-memories?kind=experience_story"),
      { supabase: aliceClient }
    )
  ).json();
  assert.equal(storiesOnly.memories.length, 2);

  const skillFiltered = await (
    await handleListCareerMemories(
      new Request("http://localhost/api/career-memories?skill=python"),
      { supabase: aliceClient }
    )
  ).json();
  assert.equal(skillFiltered.memories.length, 1);
  assert.equal(skillFiltered.memories[0].id, story.id);

  const searchFiltered = await (
    await handleListCareerMemories(
      new Request("http://localhost/api/career-memories?search=Nubank"),
      { supabase: aliceClient }
    )
  ).json();
  assert.equal(searchFiltered.memories.length, 1);
  assert.equal(searchFiltered.memories[0].id, story.id);

  // 5. Status transition draft -> verified -> draft & metric preservation
  const verifyRes = await handleUpdateCareerMemory(
    makeJsonRequest(`http://localhost/api/career-memories/${story.id}`, "PATCH", {
      status: "verified",
    }),
    story.id,
    { supabase: aliceClient }
  );
  assert.equal(verifyRes.status, 200);
  const verifiedStory = (await verifyRes.json()).memory;
  assert.equal(verifiedStory.status, "verified");
  assert.equal(verifiedStory.verifiedMetrics.length, 2);
  assert.equal(verifiedStory.provenance, "career_interview");

  const unverifyRes = await handleUpdateCareerMemory(
    makeJsonRequest(`http://localhost/api/career-memories/${story.id}`, "PATCH", {
      status: "draft",
    }),
    story.id,
    { supabase: aliceClient }
  );
  assert.equal(unverifyRes.status, 200);
  assert.equal((await unverifyRes.json()).memory.status, "draft");

  // 6. Delete removes Alice's story cleanly
  const deleteRes = await handleDeleteCareerMemory(
    new Request(`http://localhost/api/career-memories/${story.id}`, { method: "DELETE" }),
    story.id,
    { supabase: aliceClient }
  );
  assert.equal(deleteRes.status, 200);
  assert.equal((await deleteRes.json()).deletedId, story.id);
  assert.equal(
    (await handleGetCareerMemory(new Request("http://localhost"), story.id, { supabase: aliceClient }))
      .status,
    404
  );
});

test("Slice 3: POST /api/career-memories/verify-batch promotes selected draft cards atomically and rejects cross-user IDs without partial writes", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, { email: "alice@flowfru.test", createPublicUser: true });
  const bob = seedAuthUser(store, { email: "bob@flowfru.test", createPublicUser: true });
  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);

  const d1 = (
    await (
      await handleCreateCareerMemory(
        makeJsonRequest("http://localhost/api/career-memories", "POST", {
          kind: "experience_story",
          title: "Draft Story 1",
          context: "Scope 1",
          provenance: "career_interview",
          status: "draft",
        }),
        { supabase: aliceClient }
      )
    ).json()
  ).memory;

  const d2 = (
    await (
      await handleCreateCareerMemory(
        makeJsonRequest("http://localhost/api/career-memories", "POST", {
          kind: "reusable_answer",
          questionPrompt: "Prompt 2",
          answer: "Answer 2",
          provenance: "career_interview",
          status: "draft",
        }),
        { supabase: aliceClient }
      )
    ).json()
  ).memory;

  const d3Unselected = (
    await (
      await handleCreateCareerMemory(
        makeJsonRequest("http://localhost/api/career-memories", "POST", {
          kind: "experience_story",
          title: "Draft Story 3 (leave as draft)",
          context: "Scope 3",
          provenance: "career_interview",
          status: "draft",
        }),
        { supabase: aliceClient }
      )
    ).json()
  ).memory;

  const bobDraft = (
    await (
      await handleCreateCareerMemory(
        makeJsonRequest("http://localhost/api/career-memories", "POST", {
          kind: "experience_story",
          title: "Bob Private Draft",
          context: "Private",
          provenance: "career_interview",
          status: "draft",
        }),
        { supabase: bobClient }
      )
    ).json()
  ).memory;

  // Reject empty ids with 400
  const emptyRes = await handleVerifyCareerMemoriesBatch(
    makeJsonRequest("http://localhost/api/career-memories/verify-batch", "POST", { ids: [] }),
    { supabase: aliceClient }
  );
  assert.equal(emptyRes.status, 400);

  // Atomic cross-user protection: batch containing Alice's d1 + Bob's draft MUST fail 404 and leave BOTH as draft
  const mixedRes = await handleVerifyCareerMemoriesBatch(
    makeJsonRequest("http://localhost/api/career-memories/verify-batch", "POST", {
      ids: [d1.id, bobDraft.id],
    }),
    { supabase: aliceClient }
  );
  assert.equal(mixedRes.status, 404);

  const d1AfterFailedBatch = (
    await (
      await handleGetCareerMemory(new Request("http://localhost"), d1.id, { supabase: aliceClient })
    ).json()
  ).memory;
  assert.equal(d1AfterFailedBatch.status, "draft", "Failed batch must not partially verify d1");

  const bobAfterFailedBatch = (
    await (
      await handleGetCareerMemory(new Request("http://localhost"), bobDraft.id, {
        supabase: bobClient,
      })
    ).json()
  ).memory;
  assert.equal(bobAfterFailedBatch.status, "draft", "Bob's draft must remain untouched");

  // Valid batch promotes d1 and d2 while leaving d3Unselected as draft
  const okRes = await handleVerifyCareerMemoriesBatch(
    makeJsonRequest("http://localhost/api/career-memories/verify-batch", "POST", {
      ids: [d1.id, d2.id, d1.id], // duplicates tolerated
    }),
    { supabase: aliceClient }
  );
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.verifiedCount, 2);
  assert.equal(okBody.alreadyVerifiedCount, 0);
  assert.equal(okBody.memories.length, 2);
  assert.ok(okBody.memories.every((m: { status: string }) => m.status === "verified"));

  const d3Check = (
    await (
      await handleGetCareerMemory(new Request("http://localhost"), d3Unselected.id, {
        supabase: aliceClient,
      })
    ).json()
  ).memory;
  assert.equal(d3Check.status, "draft");
});
