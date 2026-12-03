-- Ticket #76: Scope External Jobs (submitted_by_user_id IS NOT NULL) privately to owning user.
-- Shared catalog postings (submitted_by_user_id IS NULL) remain readable by anon and authenticated.

DROP POLICY IF EXISTS job_postings_public_select_active ON job_postings;
CREATE POLICY job_postings_public_select_active ON job_postings
  FOR SELECT TO anon, authenticated
  USING (status = 'active' AND submitted_by_user_id IS NULL);

DROP POLICY IF EXISTS job_postings_own_external_select ON job_postings;
CREATE POLICY job_postings_own_external_select ON job_postings
  FOR SELECT TO authenticated
  USING (submitted_by_user_id = auth.uid());
