import test from "node:test";
import assert from "node:assert/strict";
import { verifyPostgresMigration } from "../scripts/verify-postgres-migration";

test("verifyPostgresMigration rejects empty DATABASE_URL explicitly", async () => {
  await assert.rejects(
    () => verifyPostgresMigration(""),
    /DATABASE_URL is required/i
  );
});

test(
  "real Postgres canonical migration enforces 9-table schema, RLS isolation, active job reads, 5-resume cap, and source_url deduplication",
  {
    skip: !process.env.DATABASE_URL
      ? "DATABASE_URL not configured; skipping live Postgres migration verification"
      : false,
  },
  async () => {
    const report = await verifyPostgresMigration(process.env.DATABASE_URL!);
    assert.deepEqual(report.tablesVerified.sort(), [
      "career_interview_sessions",
      "career_memories",
      "company_watchlist",
      "eeo_responses",
      "extension_tokens",
      "job_postings",
      "onboarding_drafts",
      "pending_tailored_cvs",
      "profiles",
      "resume_profiles",
      "user_job_states",
      "users",
    ]);
    assert.equal(report.rlsIsolated, true);
    assert.equal(report.publicActiveJobsOnly, true);
    assert.equal(report.resumeCapEnforced, true);
    assert.equal(report.singleActiveResumeEnforced, true);
    assert.equal(report.sourceUrlDeduplicated, true);
  }
);
