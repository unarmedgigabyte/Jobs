-- Enable pgvector extension for semantic embedding similarity
CREATE EXTENSION IF NOT EXISTS vector;

-- Drop legacy application CRM tracking tables if they exist
DROP TABLE IF EXISTS "Application" CASCADE;
DROP TABLE IF EXISTS "applications" CASCADE;
DROP TABLE IF EXISTS "CvDraft" CASCADE;
DROP TABLE IF EXISTS "cv_drafts" CASCADE;

-- Users table
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  full_name TEXT,
  tailoring_calls_used INTEGER NOT NULL DEFAULT 0,
  tailoring_calls_reset_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  byok_credentials JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Resume profiles table (strict 5-profile ceiling per user)
CREATE TABLE IF NOT EXISTS resume_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_role TEXT NOT NULL DEFAULT 'Engineering Specialist',
  content TEXT NOT NULL,
  parsed_skills TEXT[] NOT NULL DEFAULT '{}',
  is_master BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_resume_profiles_user_id ON resume_profiles(user_id);

-- Enforce maximum 5 resume profiles per user via trigger
CREATE OR REPLACE FUNCTION check_resume_profile_limit()
RETURNS TRIGGER AS $$
BEGIN
  -- Serialize writes per user so concurrent inserts cannot bypass the ceiling.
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

-- Onboarding drafts table
CREATE TABLE IF NOT EXISTS onboarding_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  draft_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Job postings table
CREATE TABLE IF NOT EXISTS job_postings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  company TEXT NOT NULL,
  location TEXT NOT NULL,
  country_code VARCHAR(2) NOT NULL DEFAULT 'MX',
  sector TEXT NOT NULL DEFAULT 'aerospace',
  cluster TEXT,
  remote BOOLEAN NOT NULL DEFAULT FALSE,
  employment_type TEXT,
  requires_citizenship TEXT[] NOT NULL DEFAULT '{}',
  required_skills TEXT[] NOT NULL DEFAULT '{}',
  itar_restricted BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active',
  experience_years INTEGER,
  multidimensional_score JSONB,
  source TEXT NOT NULL,
  source_url TEXT NOT NULL,
  posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  raw_text TEXT NOT NULL,
  embedding vector(1536),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_job_postings_sector ON job_postings(sector);
CREATE INDEX IF NOT EXISTS idx_job_postings_country_code ON job_postings(country_code);
CREATE INDEX IF NOT EXISTS idx_job_postings_status ON job_postings(status);
CREATE INDEX IF NOT EXISTS idx_job_postings_cluster ON job_postings(cluster);

-- Validate values at the database boundary.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_postings_country_code_check'
  ) THEN
    ALTER TABLE job_postings
      ADD CONSTRAINT job_postings_country_code_check
      CHECK (country_code ~ '^[A-Z]{2}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_postings_status_check'
  ) THEN
    ALTER TABLE job_postings
      ADD CONSTRAINT job_postings_status_check
      CHECK (status IN ('active', 'closed'));
  END IF;
END
$$;

-- Supabase clients must only access user-owned data. Job listings are public
-- to authenticated users; writes stay server-side through service-role jobs.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE resume_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_postings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_select_own ON users;
CREATE POLICY users_select_own ON users
  FOR SELECT USING (id = auth.uid());

DROP POLICY IF EXISTS users_update_own ON users;
CREATE POLICY users_update_own ON users
  FOR UPDATE USING (id = auth.uid()) WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS resume_profiles_own ON resume_profiles;
CREATE POLICY resume_profiles_own ON resume_profiles
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS onboarding_drafts_own ON onboarding_drafts;
CREATE POLICY onboarding_drafts_own ON onboarding_drafts
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS job_postings_authenticated_read ON job_postings;
CREATE POLICY job_postings_authenticated_read ON job_postings
  FOR SELECT TO authenticated USING (true);
