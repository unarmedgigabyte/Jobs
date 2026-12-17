import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Pool, type PoolClient } from "pg";

export const MIGRATIONS_DIR = resolve(process.cwd(), "supabase/migrations");
export const CANONICAL_MIGRATION_PATH = resolve(
  MIGRATIONS_DIR,
  "20261126000001_canonical_schema.sql"
);

export interface PostgresVerificationReport {
  schema: string;
  tablesVerified: string[];
  rlsIsolated: boolean;
  publicActiveJobsOnly: boolean;
  resumeCapEnforced: boolean;
  singleActiveResumeEnforced: boolean;
  sourceUrlDeduplicated: boolean;
}

const CANONICAL_TABLES = [
  "users",
  "profiles",
  "eeo_responses",
  "resume_profiles",
  "onboarding_drafts",
  "job_postings",
  "career_memories",
  "career_interview_sessions",
  "extension_tokens",
  "user_job_states",
  "company_watchlist",
  "pending_tailored_cvs",
] as const;

async function withRole<T>(
  pool: Pool,
  schema: string,
  role: "anon" | "authenticated" | "service_role",
  userId: string | null,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL search_path TO "${schema}", public`);
    await client.query(`SET LOCAL ROLE ${role}`);
    if (userId) {
      const claims = JSON.stringify({ sub: userId, role });
      await client.query(
        `SELECT set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
        [userId, claims]
      );
    } else {
      await client.query(
        `SELECT set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{}', true)`
      );
    }
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function expectPgErrorCode(
  fn: () => Promise<unknown>,
  expectedCode: string,
  label: string
): Promise<void> {
  try {
    await fn();
    assert.fail(`Expected Postgres error ${expectedCode} for: ${label}`);
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    assert.equal(
      code,
      expectedCode,
      `Expected Postgres error code ${expectedCode} for "${label}", got ${String(code)}: ${String(err)}`
    );
  }
}

export async function verifyPostgresMigration(
  databaseUrl: string
): Promise<PostgresVerificationReport> {
  if (!databaseUrl || !databaseUrl.trim()) {
    throw new Error("DATABASE_URL is required to run Postgres migration verification.");
  }

  const migrationFiles = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const migrationSqlList = migrationFiles.map((file) =>
    readFileSync(join(MIGRATIONS_DIR, file), "utf8")
  );
  const scratchSchema = `flowfru_verify_${randomBytes(6).toString("hex")}`;
  const aliceId = randomUUID();
  const bobId = randomUUID();
  const concurrentUserId = randomUUID();

  const pool = new Pool({ connectionString: databaseUrl, max: 10 });

  try {
    const setupClient = await pool.connect();
    try {
      // Bootstrap Supabase-compatible auth schema and roles only when missing (vanilla Postgres support).
      // On hosted Supabase, auth schema/users/uid() already exist and are owned by supabase_admin,
      // so attempting CREATE/GRANT on schema auth as postgres would fail with 42501.
      await setupClient.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
            CREATE ROLE anon NOLOGIN NOINHERIT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
            CREATE ROLE authenticated NOLOGIN NOINHERIT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
            CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
          END IF;

          IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'auth') THEN
            CREATE SCHEMA auth;
            CREATE TABLE auth.users (
              id UUID PRIMARY KEY,
              email TEXT
            );
            CREATE FUNCTION auth.uid() RETURNS UUID AS $fn$
              SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
            $fn$ LANGUAGE sql STABLE;
            GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
            GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
          END IF;
        END
        $$;
      `);

      // Create isolated scratch schema and apply canonical migration twice (proves idempotency)
      await setupClient.query(`CREATE SCHEMA "${scratchSchema}"`);
      await setupClient.query(
        `GRANT USAGE ON SCHEMA "${scratchSchema}" TO anon, authenticated, service_role`
      );
      await setupClient.query(`SET search_path TO "${scratchSchema}", public`);
      for (const sql of migrationSqlList) {
        await setupClient.query(sql);
      }
      for (const sql of migrationSqlList) {
        await setupClient.query(sql);
      }

      // Verify exact 6 tables exist and RLS is enabled on each
      const tablesRes = await setupClient.query<{
        relname: string;
        relrowsecurity: boolean;
      }>(
        `
        SELECT c.relname, c.relrowsecurity
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relkind = 'r'
        ORDER BY c.relname
        `,
        [scratchSchema]
      );
      const foundTables = tablesRes.rows.map((r) => r.relname);
      assert.deepEqual(foundTables, [...CANONICAL_TABLES].sort());
      for (const row of tablesRes.rows) {
        assert.equal(row.relrowsecurity, true, `RLS must be enabled on ${row.relname}`);
      }

      // Verify removed columns do not exist
      const colsRes = await setupClient.query<{
        table_name: string;
        column_name: string;
      }>(
        `
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = $1
        `,
        [scratchSchema]
      );
      const colSet = new Set(colsRes.rows.map((r) => `${r.table_name}.${r.column_name}`));
      assert.equal(colSet.has("users.tailoring_calls_used"), false);
      assert.equal(colSet.has("users.byok_credentials_encrypted"), true);
      assert.equal(colSet.has("job_postings.multidimensional_score"), false);
      assert.equal(colSet.has("job_postings.embedding"), false);
      assert.equal(colSet.has("job_postings.freshness_verdict"), true);
      assert.equal(colSet.has("resume_profiles.is_active"), true);
      assert.equal(colSet.has("resume_profiles.structured_content"), true);
      assert.equal(colSet.has("resume_profiles.original_file_path"), true);
      assert.equal(colSet.has("resume_profiles.style_profile"), true);
      assert.equal(colSet.has("resume_profiles.has_user_edits"), true);
      assert.equal(colSet.has("profiles.synced_resume_id"), true);
      assert.equal(colSet.has("profiles.synced_career_json"), true);
      assert.equal(colSet.has("profiles.languages_json"), true);
      assert.equal(colSet.has("career_memories.verified_metrics"), true);
      assert.equal(colSet.has("career_interview_sessions.messages_json"), true);
      assert.equal(colSet.has("extension_tokens.token_hash"), true);
      assert.equal(colSet.has("pending_tailored_cvs.tailored_resume_json"), true);
      assert.equal(colSet.has("pending_tailored_cvs.new_career_memories_json"), true);

      // Seed auth.users test identities
      await setupClient.query(
        `INSERT INTO auth.users (id, email) VALUES ($1, $2), ($3, $4), ($5, $6) ON CONFLICT (id) DO NOTHING`,
        [
          aliceId,
          `alice-${scratchSchema}@flowfru.test`,
          bobId,
          `bob-${scratchSchema}@flowfru.test`,
          concurrentUserId,
          `conc-${scratchSchema}@flowfru.test`,
        ]
      );
    } finally {
      setupClient.release();
    }

    // 1. Prove per-user RLS isolation across user-owned tables
    await withRole(pool, scratchSchema, "authenticated", aliceId, async (client) => {
      await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [
        aliceId,
        `alice-${scratchSchema}@flowfru.test`,
      ]);
      await client.query(
        `INSERT INTO profiles (user_id, full_name, primary_citizenship, secondary_citizenship) VALUES ($1, 'Alice MX', 'MX', 'US')`,
        [aliceId]
      );
      await client.query(
        `INSERT INTO eeo_responses (user_id, gender_encrypted) VALUES ($1, '{"ciphertext":"enc"}'::jsonb)`,
        [aliceId]
      );
      await client.query(
        `INSERT INTO onboarding_drafts (user_id, draft_json) VALUES ($1, '{"step":1}'::jsonb)`,
        [aliceId]
      );
      await client.query(
        `INSERT INTO career_memories (user_id, kind, title, context, status) VALUES ($1, 'experience_story', 'Built ETL', 'Legacy pipeline', 'draft')`,
        [aliceId]
      );
      await client.query(
        `INSERT INTO career_interview_sessions (user_id, target_role_or_project) VALUES ($1, 'Data Engineer')`,
        [aliceId]
      );
      await client.query(
        `INSERT INTO extension_tokens (user_id, label, token_hash, token_prefix) VALUES ($1, 'Chrome', $2, 'ff_ext_test')`,
        [aliceId, `hash-${scratchSchema}-alice`]
      );
      await client.query(
        `INSERT INTO pending_tailored_cvs (user_id, source_provider, suggested_name, target_role, tailored_resume_json, tailored_markdown) VALUES ($1, 'gemini', 'Tailored CV', 'Data Engineer', '{}'::jsonb, '# Tailored')`,
        [aliceId]
      );
    });

    await withRole(pool, scratchSchema, "authenticated", bobId, async (client) => {
      await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [
        bobId,
        `bob-${scratchSchema}@flowfru.test`,
      ]);
      for (const tbl of [
        "profiles",
        "eeo_responses",
        "onboarding_drafts",
        "resume_profiles",
        "career_memories",
        "career_interview_sessions",
        "extension_tokens",
        "pending_tailored_cvs",
      ]) {
        const res = await client.query(`SELECT * FROM ${tbl}`);
        assert.equal(res.rowCount, 0, `Bob must not see Alice rows in ${tbl}`);
      }
      const ownUsers = await client.query(`SELECT id FROM users`);
      assert.deepEqual(
        ownUsers.rows.map((r) => r.id),
        [bobId]
      );
      const upd = await client.query(
        `UPDATE profiles SET full_name = 'Tampered' WHERE user_id = $1`,
        [aliceId]
      );
      assert.equal(upd.rowCount, 0);
      const del = await client.query(`DELETE FROM eeo_responses WHERE user_id = $1`, [aliceId]);
      assert.equal(del.rowCount, 0);
    });

    await expectPgErrorCode(
      () =>
        withRole(pool, scratchSchema, "authenticated", bobId, (client) =>
          client.query(`INSERT INTO profiles (user_id, full_name) VALUES ($1, 'Spoof')`, [aliceId])
        ),
      "42501",
      "Bob spoof-inserting Alice profile"
    );

    await expectPgErrorCode(
      () =>
        withRole(pool, scratchSchema, "anon", null, (client) =>
          client.query(`SELECT * FROM profiles`)
        ),
      "42501",
      "anon reading profiles"
    );

    // 2. Prove public active-job reads & write restrictions on job_postings
    const firstSeen = "2026-10-01T10:00:00.000Z";
    await withRole(pool, scratchSchema, "service_role", null, async (client) => {
      await client.query(
        `INSERT INTO job_postings (id, source, source_url, title, company, location, country_code, sector, hub, workplace_type, raw_text, status, first_seen_at, last_seen_at)
         VALUES
           ('svc_active', 'open-jobs', 'https://verify.test/active-1', 'Data Analyst', 'Acme MX', 'CDMX', 'MX', 'data', 'cdmx', 'hybrid', 'SQL Python', 'active', $1, $1),
           ('svc_closed', 'open-jobs', 'https://verify.test/closed-1', 'Closed Role', 'Acme MX', 'CDMX', 'MX', 'data', 'cdmx', 'onsite', 'Closed', 'closed', $1, $1)`,
        [firstSeen]
      );
    });

    await withRole(pool, scratchSchema, "anon", null, async (client) => {
      const res = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM job_postings`
      );
      assert.equal(res.rowCount, 1);
      assert.equal(res.rows[0].id, "svc_active");
      assert.equal(res.rows[0].status, "active");
    });

    await expectPgErrorCode(
      () =>
        withRole(pool, scratchSchema, "anon", null, (client) =>
          client.query(
            `INSERT INTO job_postings (source, source_url, title, company, location, raw_text)
             VALUES ('manual', 'https://verify.test/anon', 'Anon Job', 'Co', 'MX', 'desc')`
          )
        ),
      "42501",
      "anon inserting job_postings"
    );

    await withRole(pool, scratchSchema, "authenticated", aliceId, async (client) => {
      const manual = await client.query<{ id: string }>(
        `INSERT INTO job_postings (source, source_url, title, company, location, sector, hub, workplace_type, raw_text, submitted_by_user_id)
         VALUES ('manual', 'https://verify.test/manual-alice', 'BI Analyst', 'Kavak', 'CDMX', 'data', 'cdmx', 'remote', 'SQL dbt', $1)
         RETURNING id`,
        [aliceId]
      );
      assert.equal(manual.rowCount, 1);
    });

    await expectPgErrorCode(
      () =>
        withRole(pool, scratchSchema, "authenticated", aliceId, (client) =>
          client.query(
            `INSERT INTO job_postings (source, source_url, title, company, location, raw_text, submitted_by_user_id)
             VALUES ('open-jobs', 'https://verify.test/null-submit', 'Spoof System', 'Co', 'MX', 'desc', NULL)`
          )
        ),
      "42501",
      "authenticated inserting system job with NULL submitted_by_user_id"
    );

    await expectPgErrorCode(
      () =>
        withRole(pool, scratchSchema, "authenticated", aliceId, (client) =>
          client.query(
            `INSERT INTO job_postings (source, source_url, title, company, location, raw_text, submitted_by_user_id)
             VALUES ('manual', 'https://verify.test/spoof-bob', 'Spoof Bob', 'Co', 'MX', 'desc', $1)`,
            [bobId]
          )
        ),
      "42501",
      "authenticated spoofing another user submitted_by_user_id"
    );

    // 3. Prove 5-resume-profile cap (sequential + concurrent) and single active-resume invariant
    const aliceResumeIds: string[] = [];
    await withRole(pool, scratchSchema, "authenticated", aliceId, async (client) => {
      for (let i = 1; i <= 5; i++) {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO resume_profiles (user_id, name, content, is_active) VALUES ($1, $2, $3, $4) RETURNING id`,
          [aliceId, `Resume ${i}`, `Body ${i}`, i === 1]
        );
        aliceResumeIds.push(inserted.rows[0].id);
      }
    });

    await expectPgErrorCode(
      () =>
        withRole(pool, scratchSchema, "authenticated", aliceId, (client) =>
          client.query(
            `INSERT INTO resume_profiles (user_id, name, content) VALUES ($1, 'Resume 6', 'Overflow')`,
            [aliceId]
          )
        ),
      "23514",
      "6th resume_profiles insert for same user"
    );

    await withRole(pool, scratchSchema, "authenticated", aliceId, async (client) => {
      await client.query(`UPDATE resume_profiles SET is_active = TRUE WHERE id = $1`, [
        aliceResumeIds[2],
      ]);
      const activeRows = await client.query<{ id: string }>(
        `SELECT id FROM resume_profiles WHERE user_id = $1 AND is_active = TRUE`,
        [aliceId]
      );
      assert.equal(activeRows.rowCount, 1);
      assert.equal(activeRows.rows[0].id, aliceResumeIds[2]);
    });

    // Concurrency check: 8 parallel transactions racing to insert resume_profiles for one user
    await withRole(pool, scratchSchema, "authenticated", concurrentUserId, (client) =>
      client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [
        concurrentUserId,
        `conc-${scratchSchema}@flowfru.test`,
      ])
    );

    const raceResults = await Promise.allSettled(
      Array.from({ length: 8 }, (_, idx) =>
        withRole(pool, scratchSchema, "authenticated", concurrentUserId, (client) =>
          client.query(
            `INSERT INTO resume_profiles (user_id, name, content) VALUES ($1, $2, $3)`,
            [concurrentUserId, `Race ${idx + 1}`, `Content ${idx + 1}`]
          )
        )
      )
    );
    const succeeded = raceResults.filter((r) => r.status === "fulfilled").length;
    const rejected = raceResults.filter((r) => r.status === "rejected").length;
    assert.equal(succeeded, 5, `Expected exactly 5 concurrent inserts to succeed, got ${succeeded}`);
    assert.equal(rejected, 3, `Expected 3 concurrent inserts to be blocked, got ${rejected}`);

    // 4. Prove source_url deduplication & upsert preserving first_seen_at
    await expectPgErrorCode(
      () =>
        withRole(pool, scratchSchema, "service_role", null, (client) =>
          client.query(
            `INSERT INTO job_postings (source, source_url, title, company, location, raw_text)
             VALUES ('open-jobs', 'https://verify.test/active-1', 'Dup', 'Acme', 'CDMX', 'desc')`
          )
        ),
      "23505",
      "duplicate source_url insert"
    );

    const laterSeen = "2026-10-20T12:00:00.000Z";
    await withRole(pool, scratchSchema, "service_role", null, async (client) => {
      const upserted = await client.query<{
        id: string;
        first_seen_at: Date;
        last_seen_at: Date;
        title: string;
      }>(
        `INSERT INTO job_postings (source, source_url, title, company, location, raw_text, last_seen_at, freshness_verdict)
         VALUES ('open-jobs', 'https://verify.test/active-1', 'Senior Data Analyst', 'Acme MX', 'CDMX', 'SQL Python dbt', $1, 'restamped')
         ON CONFLICT (source_url) WHERE submitted_by_user_id IS NULL DO UPDATE
           SET title = EXCLUDED.title,
               raw_text = EXCLUDED.raw_text,
               last_seen_at = EXCLUDED.last_seen_at,
               freshness_verdict = EXCLUDED.freshness_verdict
         RETURNING id, first_seen_at, last_seen_at, title`,
        [laterSeen]
      );
      assert.equal(upserted.rows[0].id, "svc_active");
      assert.equal(upserted.rows[0].title, "Senior Data Analyst");
      assert.equal(upserted.rows[0].first_seen_at.toISOString(), firstSeen);
      assert.equal(upserted.rows[0].last_seen_at.toISOString(), laterSeen);
    });

    return {
      schema: scratchSchema,
      tablesVerified: [...CANONICAL_TABLES],
      rlsIsolated: true,
      publicActiveJobsOnly: true,
      resumeCapEnforced: true,
      singleActiveResumeEnforced: true,
      sourceUrlDeduplicated: true,
    };
  } finally {
    const cleanupClient = await pool.connect().catch(() => null);
    if (cleanupClient) {
      try {
        await cleanupClient.query(`DROP SCHEMA IF EXISTS "${scratchSchema}" CASCADE`);
        await cleanupClient
          .query(`DELETE FROM auth.users WHERE id IN ($1, $2, $3)`, [
            aliceId,
            bobId,
            concurrentUserId,
          ])
          .catch(() => {});
      } finally {
        cleanupClient.release();
      }
    }
    await pool.end();
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].replace(/\\/g, "/").endsWith("scripts/verify-postgres-migration.ts");

if (isDirectExecution) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set. Skipping live Postgres verification.");
    process.exit(1);
  }
  verifyPostgresMigration(url)
    .then((report) => {
      console.log("Postgres canonical migration verification PASSED:", JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error("Postgres canonical migration verification FAILED:", err);
      process.exit(1);
    });
}
