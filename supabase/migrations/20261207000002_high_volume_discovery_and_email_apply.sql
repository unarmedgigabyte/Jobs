-- Ticket #88: High-volume ATS board discovery (Company Watchlist persistence)
-- and public recruiter email-apply leads on job_postings.

ALTER TABLE job_postings
  ADD COLUMN IF NOT EXISTS apply_method TEXT DEFAULT 'ats'
    CHECK (apply_method IS NULL OR apply_method IN ('ats', 'email')),
  ADD COLUMN IF NOT EXISTS recruiter_email TEXT;

CREATE INDEX IF NOT EXISTS idx_job_postings_apply_method
  ON job_postings (apply_method)
  WHERE apply_method = 'email';

CREATE TABLE IF NOT EXISTS company_watchlist (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  company TEXT NOT NULL,
  adapter TEXT NOT NULL
    CHECK (adapter IN ('greenhouse', 'lever', 'ashby', 'workday', 'smartrecruiters', 'workable')),
  slug TEXT NOT NULL,
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  domain TEXT,
  sector TEXT NOT NULL DEFAULT 'tech',
  country TEXT NOT NULL DEFAULT 'Global',
  discovery_source TEXT NOT NULL DEFAULT 'manual'
    CHECK (discovery_source IN ('seed', 'common_crawl', 'open_jobs', 'github_directory', 'search_api', 'manual')),
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_polled_at TIMESTAMPTZ,
  last_status TEXT CHECK (last_status IS NULL OR last_status IN ('ok', 'gone', 'error')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT company_watchlist_adapter_slug_unique UNIQUE (adapter, slug)
);

CREATE INDEX IF NOT EXISTS idx_company_watchlist_active
  ON company_watchlist (active, adapter);

ALTER TABLE company_watchlist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "company_watchlist_public_read" ON company_watchlist;
CREATE POLICY "company_watchlist_public_read"
  ON company_watchlist
  FOR SELECT
  USING (active = TRUE);

DROP TRIGGER IF EXISTS trg_company_watchlist_updated_at ON company_watchlist;
CREATE TRIGGER trg_company_watchlist_updated_at
  BEFORE UPDATE ON company_watchlist
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
