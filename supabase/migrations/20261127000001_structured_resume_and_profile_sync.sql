-- FlowFRU Additive Migration (ADR-0005)
-- Extends existing canonical tables (6-table architecture preserved, no new tables):
--   1. resume_profiles.structured_content JSONB — canonical structured resume sections
--   2. profiles.synced_resume_id UUID NULL — FK to resume_profiles(id) ON DELETE SET NULL
--   3. profiles.synced_career_json JSONB NULL — career-only autofill snapshot synced from Active Resume
-- Preserves all RLS policies, 5-profile cap trigger, and single active-resume invariant.

ALTER TABLE resume_profiles
  ADD COLUMN IF NOT EXISTS structured_content JSONB;

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS synced_resume_id UUID REFERENCES resume_profiles(id) ON DELETE SET NULL;

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS synced_career_json JSONB;

CREATE INDEX IF NOT EXISTS idx_profiles_synced_resume_id
  ON profiles(synced_resume_id)
  WHERE synced_resume_id IS NOT NULL;
