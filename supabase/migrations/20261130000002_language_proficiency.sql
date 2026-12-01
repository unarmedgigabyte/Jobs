-- FlowFRU Additive Migration (ADR-0005 / Wave 1)
-- Extends the canonical `profiles` table while preserving the 6-table schema and all RLS policies:
--   profiles.languages_json JSONB NOT NULL DEFAULT '[]'::jsonb
-- Stores structured 4-dimension CEFR Language Proficiency entries
-- (language, general, reading, speaking, writing) on Candidate Profile for autofill,
-- projected cleanly as `Language (General)` onto Resume Profiles and ATS Vector PDFs.

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS languages_json JSONB NOT NULL DEFAULT '[]'::jsonb;
