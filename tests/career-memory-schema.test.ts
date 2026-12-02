import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import { SUPABASE_MIGRATION_FILES } from "../scripts/setup-supabase-db";

const WAVE2_MIGRATION_REL =
  "supabase/migrations/20261202000001_wave2_career_memory_and_extension.sql";

test("Slice 1: Wave 2 SQL migration exists, defines 3 tables with strict RLS, and is registered in setup-supabase-db.ts", () => {
  const migrationPath = join(process.cwd(), WAVE2_MIGRATION_REL);
  assert.equal(existsSync(migrationPath), true, `Missing migration file: ${WAVE2_MIGRATION_REL}`);

  const sql = readFileSync(migrationPath, "utf8");

  // 3 tables with idempotent DDL
  assert.match(sql, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+career_memories\b/i);
  assert.match(sql, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+career_interview_sessions\b/i);
  assert.match(sql, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+extension_tokens\b/i);

  // career_memories 2-kind model & required columns
  assert.match(sql, /kind\s+IN\s*\(\s*'experience_story'\s*,\s*'reusable_answer'\s*\)/i);
  assert.match(sql, /provenance\s+IN\s*\(\s*'career_interview'\s*,\s*'manual'\s*,\s*'autofill_learned'\s*\)/i);
  assert.match(sql, /status\s+IN\s*\(\s*'draft'\s*,\s*'verified'\s*\)/i);
  assert.match(sql, /verified_metrics\s+JSONB\s+NOT\s+NULL\s+DEFAULT\s+'\[\]'::jsonb/i);
  assert.match(sql, /skills\s+TEXT\[\]\s+NOT\s+NULL\s+DEFAULT\s+'\{\}'/i);

  // career_interview_sessions columns & job_posting_id nullable FK referencing job_postings(id)
  assert.match(sql, /job_posting_id\s+TEXT\s+REFERENCES\s+job_postings\s*\(\s*id\s*\)\s+ON\s+DELETE\s+SET\s+NULL/i);
  assert.match(sql, /status\s+IN\s*\(\s*'active'\s*,\s*'paused'\s*,\s*'completed'\s*\)/i);
  assert.match(sql, /messages_json\s+JSONB\s+NOT\s+NULL/i);
  assert.match(sql, /draft_memory_ids\s+UUID\[\]\s+NOT\s+NULL/i);
  assert.match(sql, /token_usage_json\s+JSONB\s+NOT\s+NULL/i);

  // extension_tokens columns & unique token_hash
  assert.match(sql, /token_hash\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i);
  assert.match(sql, /token_prefix\s+TEXT\s+NOT\s+NULL/i);
  assert.match(sql, /last_used_at\s+TIMESTAMPTZ/i);
  assert.match(sql, /revoked_at\s+TIMESTAMPTZ/i);

  // Strict owner-only RLS policies on all 3 tables
  for (const tbl of ["career_memories", "career_interview_sessions", "extension_tokens"]) {
    assert.match(sql, new RegExp(`ALTER\\s+TABLE\\s+${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, "i"));
    assert.match(sql, new RegExp(`CREATE\\s+POLICY\\s+${tbl}_own\\s+ON\\s+${tbl}`, "i"));
  }
  assert.match(sql, /USING\s*\(\s*user_id\s*=\s*auth\.uid\(\)\s*\)/i);
  assert.match(sql, /WITH\s+CHECK\s*\(\s*user_id\s*=\s*auth\.uid\(\)\s*\)/i);

  // Registered in migration list
  assert.ok(
    (SUPABASE_MIGRATION_FILES as readonly string[]).includes(WAVE2_MIGRATION_REL),
    "SUPABASE_MIGRATION_FILES must include the Wave 2 migration"
  );
});

test("Slice 1: InMemorySupabaseClient enforces RLS isolation, CHECK constraints, unique token_hash, FKs, and user cascade delete on Wave 2 tables", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, { email: "alice@flowfru.test", createPublicUser: true });
  const bob = seedAuthUser(store, { email: "bob@flowfru.test", createPublicUser: true });

  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);
  const anonClient = store.asAnon();
  const svcClient = store.asServiceRole();

  // Seed a job posting for nullable FK test
  const { data: seededJob } = await svcClient
    .from("job_postings")
    .insert({
      id: "job-wave2-1",
      source: "manual",
      source_url: "https://example.com/jobs/wave2-1",
      title: "Senior Analytics Engineer",
      company: "Kavak",
      location: "CDMX",
      raw_text: "SQL dbt Python",
    })
    .select("*")
    .single();
  assert.ok(seededJob);

  // Anon is denied on all 3 new tables
  for (const table of ["career_memories", "career_interview_sessions", "extension_tokens"] as const) {
    const res = await anonClient.from(table).select("*");
    assert.equal(res.error?.code, "42501", `anon must be denied on ${table}`);
  }

  // Alice inserts into career_memories, career_interview_sessions, extension_tokens
  const memInsert = await aliceClient
    .from("career_memories")
    .insert({
      user_id: alice.id,
      kind: "experience_story",
      title: "Migrated warehouse to BigQuery",
      linked_company: "Kavak",
      linked_role: "Senior Data Engineer",
      context: "Legacy Postgres analytics cluster timed out daily.",
      actions_and_decisions: "Partitioned tables by event date and moved transforms to dbt.",
      verified_metrics: [{ value: "62%", label: "query latency reduction", timeframe: "Q2 2025" }],
      skills: ["BigQuery", "dbt", "SQL"],
      provenance: "manual",
      status: "verified",
    })
    .select("*")
    .single();
  assert.equal(memInsert.error, null);
  assert.equal(memInsert.data?.kind, "experience_story");

  const sessionInsert = await aliceClient
    .from("career_interview_sessions")
    .insert({
      user_id: alice.id,
      job_posting_id: "job-wave2-1",
      target_role_or_project: "BigQuery migration at Kavak",
      status: "active",
      messages_json: [{ role: "assistant", content: "What was the scope?" }],
      draft_memory_ids: [memInsert.data!.id],
      token_usage_json: { inputTokens: 120, outputTokens: 80 },
    })
    .select("*")
    .single();
  assert.equal(sessionInsert.error, null);
  assert.equal(sessionInsert.data?.job_posting_id, "job-wave2-1");

  const tokenInsert = await aliceClient
    .from("extension_tokens")
    .insert({
      user_id: alice.id,
      label: "Chrome Work Laptop",
      token_hash: "a".repeat(64),
      token_prefix: "ff_ext_abcd",
    })
    .select("*")
    .single();
  assert.equal(tokenInsert.error, null);
  assert.equal(tokenInsert.data?.revoked_at, null);

  // Bob cannot see, update, delete, or spoof-insert Alice's rows
  for (const table of ["career_memories", "career_interview_sessions", "extension_tokens"] as const) {
    const bobRead = await bobClient.from(table).select("*");
    assert.equal(bobRead.error, null);
    assert.equal(bobRead.data?.length, 0, `Bob must not see Alice rows in ${table}`);
  }

  const spoofInsert = await bobClient.from("career_memories").insert({
    user_id: alice.id,
    kind: "reusable_answer",
    question_prompt: "Why us?",
    answer: "Spoof",
  });
  assert.equal(spoofInsert.error?.code, "42501");

  // CHECK constraints rejected
  const badKind = await aliceClient.from("career_memories").insert({
    user_id: alice.id,
    kind: "free_note" as never,
    title: "Invalid kind",
  });
  assert.equal(badKind.error?.code, "23514");

  const badProvenance = await aliceClient.from("career_memories").insert({
    user_id: alice.id,
    kind: "experience_story",
    title: "Bad provenance",
    provenance: "scraped" as never,
  });
  assert.equal(badProvenance.error?.code, "23514");

  const badStatus = await aliceClient.from("career_memories").insert({
    user_id: alice.id,
    kind: "experience_story",
    title: "Bad status",
    status: "archived" as never,
  });
  assert.equal(badStatus.error?.code, "23514");

  const badSessionStatus = await aliceClient.from("career_interview_sessions").insert({
    user_id: alice.id,
    status: "cancelled" as never,
  });
  assert.equal(badSessionStatus.error?.code, "23514");

  // Unique token_hash enforced on extension_tokens
  const dupToken = await bobClient.from("extension_tokens").insert({
    user_id: bob.id,
    label: "Duplicate hash",
    token_hash: "a".repeat(64),
    token_prefix: "ff_ext_abcd",
  });
  assert.equal(dupToken.error?.code, "23505");

  // Invalid job_posting_id FK rejected
  const badJobFk = await aliceClient.from("career_interview_sessions").insert({
    user_id: alice.id,
    job_posting_id: "non-existent-job",
  });
  assert.equal(badJobFk.error?.code, "23503");

  // Deleting job_posting sets career_interview_sessions.job_posting_id = null
  await svcClient.from("job_postings").delete().eq("id", "job-wave2-1");
  const afterJobDel = await aliceClient
    .from("career_interview_sessions")
    .select("*")
    .eq("id", sessionInsert.data!.id)
    .single();
  assert.equal(afterJobDel.data?.job_posting_id, null);

  // Deleting user cascades across all 3 Wave 2 tables
  await svcClient.from("users").delete().eq("id", alice.id);
  const svcMems = await svcClient.from("career_memories").select("*").eq("user_id", alice.id);
  const svcSessions = await svcClient
    .from("career_interview_sessions")
    .select("*")
    .eq("user_id", alice.id);
  const svcTokens = await svcClient.from("extension_tokens").select("*").eq("user_id", alice.id);
  assert.equal(svcMems.data?.length, 0);
  assert.equal(svcSessions.data?.length, 0);
  assert.equal(svcTokens.data?.length, 0);
});
