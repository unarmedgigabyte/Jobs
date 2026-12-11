-- Wave 5 (Ticket #102): Additive original file format & original .docx metadata on resume_profiles

ALTER TABLE resume_profiles
  ADD COLUMN IF NOT EXISTS original_file_mime TEXT,
  ADD COLUMN IF NOT EXISTS original_file_name TEXT,
  ADD COLUMN IF NOT EXISTS original_docx_path TEXT;

-- Reload PostgREST schema cache so new columns are immediately visible to API clients
NOTIFY pgrst, 'reload schema';
