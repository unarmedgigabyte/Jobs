-- Replace global job_postings_source_url_key with partial unique indexes so
-- multiple candidates can privately capture the same External Job URL without 409 conflicts.
ALTER TABLE job_postings
  DROP CONSTRAINT IF EXISTS job_postings_source_url_key;

DROP INDEX IF EXISTS idx_job_postings_public_source_url_unique;
CREATE UNIQUE INDEX idx_job_postings_public_source_url_unique
  ON job_postings (source_url)
  WHERE submitted_by_user_id IS NULL;

DROP INDEX IF EXISTS idx_job_postings_private_user_source_url_unique;
CREATE UNIQUE INDEX idx_job_postings_private_user_source_url_unique
  ON job_postings (submitted_by_user_id, source_url)
  WHERE submitted_by_user_id IS NOT NULL;
