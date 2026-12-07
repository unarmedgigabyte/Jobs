-- FlowFRU Additive Migration (Wave 4 / Ticket #86)
-- Adds configurable Screening Defaults JSONB column on canonical `profiles`:
--   profiles.screening_defaults_json JSONB NOT NULL DEFAULT '{...}'::jsonb
-- Stores reusable candidate answers for common ATS screening questions so they
-- can be edited in /profile and synced automatically to the Browser Extension.

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS screening_defaults_json JSONB NOT NULL DEFAULT '{"age18Plus":true,"meetsBasicQualifications":true,"acceptPrivacyNotice":true,"workedHereBefore":false,"relativesAtCompany":false,"governmentOfficial":false,"previousEmployerRestriction":false,"activeInfonavitFonacotLoan":false}'::jsonb;
