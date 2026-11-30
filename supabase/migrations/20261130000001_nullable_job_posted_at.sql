-- FlowFRU Additive Migration (ADR-0002 / Ticket #54)
-- Allow job_postings.posted_at to be NULL when an upstream source omits an employer
-- posted date or reports a capped relative window (e.g. Workday "Posted 30+ Days Ago").
-- Prevents fabricating sync time as posted_at and triggering false "Re-stamped" verdicts.

ALTER TABLE job_postings
  ALTER COLUMN posted_at DROP NOT NULL,
  ALTER COLUMN posted_at DROP DEFAULT;
