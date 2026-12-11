-- FlowFRU Additive Migration (Wave 5 / Ticket #98)
-- Extends profiles.screening_defaults_json to include company-scoped exception lists:
--   workedAtCompanies: string[]
--   relativesAtCompanies: string[]
-- Preserves all existing candidate screening answers while backfilling missing exception arrays.

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS screening_defaults_json JSONB NOT NULL DEFAULT '{"age18Plus":true,"meetsBasicQualifications":true,"acceptPrivacyNotice":true,"workedHereBefore":false,"relativesAtCompany":false,"governmentOfficial":false,"previousEmployerRestriction":false,"activeInfonavitFonacotLoan":false,"workedAtCompanies":[],"relativesAtCompanies":[]}'::jsonb;

ALTER TABLE profiles
  ALTER COLUMN screening_defaults_json SET DEFAULT '{"age18Plus":true,"meetsBasicQualifications":true,"acceptPrivacyNotice":true,"workedHereBefore":false,"relativesAtCompany":false,"governmentOfficial":false,"previousEmployerRestriction":false,"activeInfonavitFonacotLoan":false,"workedAtCompanies":[],"relativesAtCompanies":[]}'::jsonb;

UPDATE profiles
SET screening_defaults_json =
  '{"age18Plus":true,"meetsBasicQualifications":true,"acceptPrivacyNotice":true,"workedHereBefore":false,"relativesAtCompany":false,"governmentOfficial":false,"previousEmployerRestriction":false,"activeInfonavitFonacotLoan":false,"workedAtCompanies":[],"relativesAtCompanies":[]}'::jsonb
  || COALESCE(screening_defaults_json, '{}'::jsonb)
WHERE NOT (
  COALESCE(screening_defaults_json, '{}'::jsonb) ? 'workedAtCompanies'
  AND COALESCE(screening_defaults_json, '{}'::jsonb) ? 'relativesAtCompanies'
);
