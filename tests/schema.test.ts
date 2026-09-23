import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20260923000001_schema_overhaul.sql"),
  "utf8"
);

test("ticket 13 migration defines persistent tables and job metadata", () => {
  for (const table of ["users", "resume_profiles", "onboarding_drafts", "job_postings"]) {
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  }
  for (const column of [
    "country_code VARCHAR(2)",
    "sector TEXT",
    "cluster TEXT",
    "itar_restricted BOOLEAN",
    "status TEXT",
    "source TEXT",
  ]) {
    assert.match(migration, new RegExp(column.replace(/[()]/g, "\\$&")));
  }
});

test("ticket 13 migration enforces five resume profiles per user", () => {
  assert.match(migration, /check_resume_profile_limit/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, />= 5/);
  assert.match(migration, /BEFORE INSERT OR UPDATE OF user_id/);
});

test("ticket 13 migration enables RLS and authenticated job reads", () => {
  for (const table of ["users", "resume_profiles", "onboarding_drafts", "job_postings"]) {
    assert.match(migration, new RegExp(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`));
  }
  assert.match(migration, /resume_profiles_own ON resume_profiles/);
  assert.match(migration, /onboarding_drafts_own ON onboarding_drafts/);
  assert.match(migration, /job_postings_authenticated_read ON job_postings/);
  assert.match(migration, /TO authenticated USING \(true\)/);
});
