-- FlowFRU Wave 2 Schema Migration (ADR-0006 & ADR-0007)
-- Adds RLS-protected user tables:
--   7. career_memories (persistent 2-kind Career Memory: experience_story | reusable_answer)
--   8. career_interview_sessions (resumable Career Interview agent sessions)
--   9. extension_tokens (revocable SHA-256 hashed Browser Extension auth tokens)

-- ============================================================================
-- 7. career_memories (persistent Career Memory independent of Resume Profiles)
-- ============================================================================
CREATE TABLE IF NOT EXISTS career_memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT,
  linked_company TEXT,
  linked_role TEXT,
  context TEXT,
  actions_and_decisions TEXT,
  question_prompt TEXT,
  answer TEXT,
  verified_metrics JSONB NOT NULL DEFAULT '[]'::jsonb,
  skills TEXT[] NOT NULL DEFAULT '{}',
  provenance TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT career_memories_kind_check
    CHECK (kind IN ('experience_story', 'reusable_answer')),
  CONSTRAINT career_memories_provenance_check
    CHECK (provenance IN ('career_interview', 'manual', 'autofill_learned')),
  CONSTRAINT career_memories_status_check
    CHECK (status IN ('draft', 'verified')),
  CONSTRAINT career_memories_verified_metrics_array_check
    CHECK (jsonb_typeof(verified_metrics) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_career_memories_user_id ON career_memories(user_id);
CREATE INDEX IF NOT EXISTS idx_career_memories_user_status ON career_memories(user_id, status);
CREATE INDEX IF NOT EXISTS idx_career_memories_user_kind ON career_memories(user_id, kind);

DROP TRIGGER IF EXISTS trg_career_memories_updated_at ON career_memories;
CREATE TRIGGER trg_career_memories_updated_at
BEFORE UPDATE ON career_memories
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 8. career_interview_sessions (pausable/resumable Career Interview sessions)
-- ============================================================================
CREATE TABLE IF NOT EXISTS career_interview_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_posting_id TEXT REFERENCES job_postings(id) ON DELETE SET NULL,
  target_role_or_project TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  messages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  draft_memory_ids UUID[] NOT NULL DEFAULT '{}',
  token_usage_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT career_interview_sessions_status_check
    CHECK (status IN ('active', 'paused', 'completed')),
  CONSTRAINT career_interview_sessions_messages_array_check
    CHECK (jsonb_typeof(messages_json) = 'array'),
  CONSTRAINT career_interview_sessions_token_usage_object_check
    CHECK (jsonb_typeof(token_usage_json) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_career_interview_sessions_user_id
  ON career_interview_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_career_interview_sessions_job_posting_id
  ON career_interview_sessions(job_posting_id);

DROP TRIGGER IF EXISTS trg_career_interview_sessions_updated_at ON career_interview_sessions;
CREATE TRIGGER trg_career_interview_sessions_updated_at
BEFORE UPDATE ON career_interview_sessions
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 9. extension_tokens (revocable SHA-256 hashed tokens for MV3 Browser Extension)
-- ============================================================================
CREATE TABLE IF NOT EXISTS extension_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Browser Extension',
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_extension_tokens_user_id ON extension_tokens(user_id);

-- ============================================================================
-- Row Level Security (RLS) & explicit role privileges
-- ============================================================================
ALTER TABLE career_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE career_interview_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE extension_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS career_memories_own ON career_memories;
CREATE POLICY career_memories_own ON career_memories
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS career_interview_sessions_own ON career_interview_sessions;
CREATE POLICY career_interview_sessions_own ON career_interview_sessions
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS extension_tokens_own ON extension_tokens;
CREATE POLICY extension_tokens_own ON extension_tokens
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON career_memories, career_interview_sessions, extension_tokens FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE
      ON career_memories, career_interview_sessions, extension_tokens
      TO authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL
      ON career_memories, career_interview_sessions, extension_tokens
      TO service_role;
  END IF;
END
$$;
