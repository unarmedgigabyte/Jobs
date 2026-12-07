-- Wave 3: Original PDF binary storage, visual style DNA, and edit-tracking flag on resume_profiles

ALTER TABLE resume_profiles
  ADD COLUMN IF NOT EXISTS original_file_path TEXT,
  ADD COLUMN IF NOT EXISTS style_profile JSONB,
  ADD COLUMN IF NOT EXISTS has_user_edits BOOLEAN NOT NULL DEFAULT false;

-- Private Supabase Storage bucket for original uploaded PDF binaries
INSERT INTO storage.buckets (id, name, public)
VALUES ('resume-originals', 'resume-originals', false)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Users can manage own resume originals'
  ) THEN
    CREATE POLICY "Users can manage own resume originals"
      ON storage.objects
      FOR ALL
      TO authenticated
      USING (
        bucket_id = 'resume-originals'
        AND (storage.foldername(name))[1] = auth.uid()::text
      )
      WITH CHECK (
        bucket_id = 'resume-originals'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );
  END IF;
END
$$;

-- Reload PostgREST schema cache so new columns are immediately visible to API clients
NOTIFY pgrst, 'reload schema';

