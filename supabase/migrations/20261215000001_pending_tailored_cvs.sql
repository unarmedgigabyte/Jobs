-- FlowFRU Wave 6 Schema Migration (ADR-0009 / Issue #112)
-- Adds user-scoped `pending_tailored_cvs` table storing validated tailored CV
-- outputs uploaded from the Browser Extension outside the 5 Resume Profile
-- slots until the candidate confirms activation with a single Yes/No prompt.

CREATE TABLE IF NOT EXISTS pending_tailored_cvs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  base_resume_profile_id UUID REFERENCES resume_profiles(id) ON DELETE SET NULL,
  source_provider TEXT,
  job_posting_id TEXT REFERENCES job_postings(id) ON DELETE SET NULL,
  job_title TEXT,
  job_company TEXT,
  suggested_name TEXT NOT NULL,
  target_role TEXT NOT NULL DEFAULT '',
  tailored_resume_json JSONB NOT NULL,
  tailored_markdown TEXT NOT NULL,
  new_career_memories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  assistant_reply TEXT,
  resume_changes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  warnings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pending_tailored_cvs_source_provider_check
    CHECK (source_provider IS NULL OR source_provider IN ('gemini', 'chatgpt', 'claude')),
  CONSTRAINT pending_tailored_cvs_resume_object_check
    CHECK (jsonb_typeof(tailored_resume_json) = 'object'),
  CONSTRAINT pending_tailored_cvs_memories_array_check
    CHECK (jsonb_typeof(new_career_memories_json) = 'array'),
  CONSTRAINT pending_tailored_cvs_changes_array_check
    CHECK (jsonb_typeof(resume_changes_json) = 'array'),
  CONSTRAINT pending_tailored_cvs_warnings_array_check
    CHECK (jsonb_typeof(warnings_json) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_pending_tailored_cvs_user_created
  ON pending_tailored_cvs(user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_pending_tailored_cvs_updated_at ON pending_tailored_cvs;
CREATE TRIGGER trg_pending_tailored_cvs_updated_at
BEFORE UPDATE ON pending_tailored_cvs
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

ALTER TABLE pending_tailored_cvs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pending_tailored_cvs_own ON pending_tailored_cvs;
CREATE POLICY pending_tailored_cvs_own ON pending_tailored_cvs
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON pending_tailored_cvs FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE
      ON pending_tailored_cvs
      TO authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL
      ON pending_tailored_cvs
      TO service_role;
  END IF;
END
$$;
