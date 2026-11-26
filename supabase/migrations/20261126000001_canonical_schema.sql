-- FlowFRU Canonical 6-Table Supabase Postgres Schema
-- Tables: users, profiles, eeo_responses, resume_profiles, onboarding_drafts, job_postings
-- Enforces strict Row Level Security (RLS), transactional 5-resume-profile cap,
-- single active-resume invariant, and canonical source_url deduplication.

-- Drop legacy / cut tables if present
DROP TABLE IF EXISTS "Application" CASCADE;
DROP TABLE IF EXISTS "applications" CASCADE;
DROP TABLE IF EXISTS "CvDraft" CASCADE;
DROP TABLE IF EXISTS "cv_drafts" CASCADE;

-- Shared updated_at trigger helper
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. users (1:1 with auth.users; encrypted BYOK credentials; no quota columns)
-- ============================================================================
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  byok_credentials_encrypted JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent cleanup if upgrading from pre-overhaul schema
ALTER TABLE users ADD COLUMN IF NOT EXISTS byok_credentials_encrypted JSONB;
ALTER TABLE users DROP COLUMN IF EXISTS password_hash;
ALTER TABLE users DROP COLUMN IF EXISTS full_name;
ALTER TABLE users DROP COLUMN IF EXISTS tailoring_calls_used;
ALTER TABLE users DROP COLUMN IF EXISTS tailoring_calls_reset_at;
ALTER TABLE users DROP COLUMN IF EXISTS byok_credentials;

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
BEFORE UPDATE ON users
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 2. profiles (1:1 with users; Citizenship, Apply Scope, ITAR toggle, encrypted contact PII)
-- ============================================================================
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  full_name TEXT,
  headline TEXT,
  linkedin TEXT,
  city TEXT,
  region TEXT,
  country TEXT,
  primary_citizenship VARCHAR(2),
  secondary_citizenship VARCHAR(2),
  apply_scope TEXT NOT NULL DEFAULT 'specific',
  apply_countries TEXT[] NOT NULL DEFAULT ARRAY['MX']::TEXT[],
  hide_restricted_citizenship_jobs BOOLEAN NOT NULL DEFAULT FALSE,
  employment_types TEXT[] NOT NULL DEFAULT '{}',
  phone_encrypted JSONB,
  address_encrypted JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT profiles_primary_citizenship_check
    CHECK (primary_citizenship IS NULL OR primary_citizenship ~ '^[A-Z]{2}$'),
  CONSTRAINT profiles_secondary_citizenship_check
    CHECK (secondary_citizenship IS NULL OR secondary_citizenship ~ '^[A-Z]{2}$'),
  CONSTRAINT profiles_apply_scope_check
    CHECK (apply_scope IN ('specific', 'worldwide'))
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON profiles;
CREATE TRIGGER trg_profiles_updated_at
BEFORE UPDATE ON profiles
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 3. eeo_responses (1:1 isolated demographic store; all four EEO fields encrypted)
-- ============================================================================
CREATE TABLE IF NOT EXISTS eeo_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gender_encrypted JSONB,
  race_ethnicity_encrypted JSONB,
  veteran_status_encrypted JSONB,
  disability_status_encrypted JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_eeo_responses_updated_at ON eeo_responses;
CREATE TRIGGER trg_eeo_responses_updated_at
BEFORE UPDATE ON eeo_responses
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 4. resume_profiles (transactional 5-profile cap + single active-resume invariant)
-- ============================================================================
CREATE TABLE IF NOT EXISTS resume_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_role TEXT NOT NULL DEFAULT 'Data & Tech Specialist',
  content TEXT NOT NULL,
  parsed_skills TEXT[] NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  is_master BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE resume_profiles ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_resume_profiles_user_id ON resume_profiles(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_resume_profiles_one_active_per_user
  ON resume_profiles(user_id)
  WHERE is_active = TRUE;

-- Enforce maximum 5 resume profiles per user via transactional advisory lock
CREATE OR REPLACE FUNCTION check_resume_profile_limit()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));
  IF (
    SELECT COUNT(*)
    FROM resume_profiles
    WHERE user_id = NEW.user_id AND id <> NEW.id
  ) >= 5 THEN
    RAISE EXCEPTION 'A user cannot have more than 5 resume profiles.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_check_resume_profile_limit ON resume_profiles;
CREATE TRIGGER trg_check_resume_profile_limit
BEFORE INSERT OR UPDATE OF user_id ON resume_profiles
FOR EACH ROW
EXECUTE FUNCTION check_resume_profile_limit();

-- Atomically deactivate any previously active resume when activating a resume for a user
CREATE OR REPLACE FUNCTION enforce_single_active_resume()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.is_active = TRUE AND pg_trigger_depth() = 1 THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));
    UPDATE resume_profiles
       SET is_active = FALSE
     WHERE user_id = NEW.user_id
       AND id <> NEW.id
       AND is_active = TRUE;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_single_active_resume ON resume_profiles;
CREATE TRIGGER trg_enforce_single_active_resume
BEFORE INSERT OR UPDATE OF is_active, user_id ON resume_profiles
FOR EACH ROW
EXECUTE FUNCTION enforce_single_active_resume();

DROP TRIGGER IF EXISTS trg_resume_profiles_updated_at ON resume_profiles;
CREATE TRIGGER trg_resume_profiles_updated_at
BEFORE UPDATE ON resume_profiles
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 5. onboarding_drafts (cloud-persisted draft replacing size-limited cookie)
-- ============================================================================
CREATE TABLE IF NOT EXISTS onboarding_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_onboarding_drafts_updated_at ON onboarding_drafts;
CREATE TRIGGER trg_onboarding_drafts_updated_at
BEFORE UPDATE ON onboarding_drafts
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- 6. job_postings (shared catalog; canonical unique source_url; no static score or pgvector)
-- ============================================================================
CREATE TABLE IF NOT EXISTS job_postings (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  source TEXT NOT NULL,
  source_url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  location TEXT NOT NULL,
  country_code VARCHAR(2) NOT NULL DEFAULT 'MX',
  sector TEXT NOT NULL DEFAULT 'tech',
  hub TEXT,
  workplace_type TEXT NOT NULL DEFAULT 'onsite',
  employment_type TEXT,
  requires_citizenship TEXT[] NOT NULL DEFAULT '{}',
  itar_restricted BOOLEAN NOT NULL DEFAULT FALSE,
  required_skills TEXT[] NOT NULL DEFAULT '{}',
  experience_years INTEGER,
  raw_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  freshness_verdict TEXT NOT NULL DEFAULT 'fresh',
  submitted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT job_postings_country_code_check
    CHECK (country_code ~ '^[A-Z]{2}$'),
  CONSTRAINT job_postings_workplace_type_check
    CHECK (workplace_type IN ('remote', 'hybrid', 'onsite')),
  CONSTRAINT job_postings_status_check
    CHECK (status IN ('active', 'closed')),
  CONSTRAINT job_postings_freshness_verdict_check
    CHECK (freshness_verdict IN ('fresh', 'stale', 'restamped', 'ghost'))
);

-- Idempotent upgrade cleanup if pre-overhaul job_postings existed
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS hub TEXT;
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS workplace_type TEXT NOT NULL DEFAULT 'onsite';
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS freshness_verdict TEXT NOT NULL DEFAULT 'fresh';
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS submitted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE job_postings DROP COLUMN IF EXISTS multidimensional_score;
ALTER TABLE job_postings DROP COLUMN IF EXISTS embedding;
ALTER TABLE job_postings DROP COLUMN IF EXISTS cluster;
ALTER TABLE job_postings DROP COLUMN IF EXISTS remote;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'job_postings'::regclass
      AND contype = 'u'
      AND conname = 'job_postings_source_url_key'
  ) THEN
    ALTER TABLE job_postings
      ADD CONSTRAINT job_postings_source_url_key UNIQUE (source_url);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_job_postings_status ON job_postings(status);
CREATE INDEX IF NOT EXISTS idx_job_postings_sector ON job_postings(sector);
CREATE INDEX IF NOT EXISTS idx_job_postings_country_code ON job_postings(country_code);
CREATE INDEX IF NOT EXISTS idx_job_postings_hub ON job_postings(hub);
CREATE INDEX IF NOT EXISTS idx_job_postings_workplace_type ON job_postings(workplace_type);
CREATE INDEX IF NOT EXISTS idx_job_postings_last_seen_at ON job_postings(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_job_postings_submitted_by_user_id ON job_postings(submitted_by_user_id);

DROP TRIGGER IF EXISTS trg_job_postings_updated_at ON job_postings;
CREATE TRIGGER trg_job_postings_updated_at
BEFORE UPDATE ON job_postings
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- Row Level Security (RLS) on all six canonical tables
-- ============================================================================
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE eeo_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE resume_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_postings ENABLE ROW LEVEL SECURITY;

-- Drop legacy policies if present
DROP POLICY IF EXISTS users_select_own ON users;
DROP POLICY IF EXISTS users_update_own ON users;
DROP POLICY IF EXISTS job_postings_authenticated_read ON job_postings;

-- User-owned tables: strictly restricted to auth.uid() for authenticated role
DROP POLICY IF EXISTS users_own ON users;
CREATE POLICY users_own ON users
  FOR ALL TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS profiles_own ON profiles;
CREATE POLICY profiles_own ON profiles
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS eeo_responses_own ON eeo_responses;
CREATE POLICY eeo_responses_own ON eeo_responses
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS resume_profiles_own ON resume_profiles;
CREATE POLICY resume_profiles_own ON resume_profiles
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS onboarding_drafts_own ON onboarding_drafts;
CREATE POLICY onboarding_drafts_own ON onboarding_drafts
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- job_postings: public SELECT of active rows for anon + authenticated;
-- writes restricted to service_role (bypasses RLS) or authenticated Manual Job Entry
DROP POLICY IF EXISTS job_postings_public_select_active ON job_postings;
CREATE POLICY job_postings_public_select_active ON job_postings
  FOR SELECT TO anon, authenticated
  USING (status = 'active');

DROP POLICY IF EXISTS job_postings_manual_insert ON job_postings;
CREATE POLICY job_postings_manual_insert ON job_postings
  FOR INSERT TO authenticated
  WITH CHECK (submitted_by_user_id = auth.uid());

DROP POLICY IF EXISTS job_postings_manual_update ON job_postings;
CREATE POLICY job_postings_manual_update ON job_postings
  FOR UPDATE TO authenticated
  USING (submitted_by_user_id = auth.uid())
  WITH CHECK (submitted_by_user_id = auth.uid());

DROP POLICY IF EXISTS job_postings_manual_delete ON job_postings;
CREATE POLICY job_postings_manual_delete ON job_postings
  FOR DELETE TO authenticated
  USING (submitted_by_user_id = auth.uid());

-- Explicit role privileges for defense-in-depth across Supabase & vanilla Postgres
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON users, profiles, eeo_responses, resume_profiles, onboarding_drafts, job_postings FROM anon;
    GRANT SELECT ON job_postings TO anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE
      ON users, profiles, eeo_responses, resume_profiles, onboarding_drafts, job_postings
      TO authenticated;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT ALL
      ON users, profiles, eeo_responses, resume_profiles, onboarding_drafts, job_postings
      TO service_role;
  END IF;
END
$$;
