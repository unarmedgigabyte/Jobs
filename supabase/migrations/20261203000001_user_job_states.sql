-- FlowFRU Wave 3 Schema Migration (Ticket #70)
-- Adds RLS-protected per-user job state table:
--   10. user_job_states (per-user Liked & Applied tracking for Job Postings)

CREATE TABLE IF NOT EXISTS user_job_states (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_posting_id TEXT NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
  is_liked BOOLEAN NOT NULL DEFAULT FALSE,
  liked_at TIMESTAMPTZ,
  is_applied BOOLEAN NOT NULL DEFAULT FALSE,
  applied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_job_states_user_job_unique UNIQUE (user_id, job_posting_id)
);

CREATE INDEX IF NOT EXISTS idx_user_job_states_user_id
  ON user_job_states(user_id);
CREATE INDEX IF NOT EXISTS idx_user_job_states_user_liked
  ON user_job_states(user_id, is_liked)
  WHERE is_liked = TRUE;
CREATE INDEX IF NOT EXISTS idx_user_job_states_user_applied
  ON user_job_states(user_id, is_applied)
  WHERE is_applied = TRUE;

DROP TRIGGER IF EXISTS trg_user_job_states_updated_at ON user_job_states;
CREATE TRIGGER trg_user_job_states_updated_at
BEFORE UPDATE ON user_job_states
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

ALTER TABLE user_job_states ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_job_states_own ON user_job_states;
CREATE POLICY user_job_states_own ON user_job_states
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON user_job_states FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE
      ON user_job_states
      TO authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL
      ON user_job_states
      TO service_role;
  END IF;
END
$$;
