# ADR 0001 — Supabase for Auth, Database, and Storage

**Status:** Accepted  
**Date:** 2026-09-23

## Context

The app previously used a placeholder cookie with no user store. Real accounts are needed to persist Resume Profiles, onboarding data, Tailoring Call quotas, and BYOK keys across devices. Three options were evaluated: NextAuth + self-managed Postgres, Clerk (hosted auth), and Supabase (hosted auth + Postgres + file storage).

The job ingest pipeline needs a database to write to. User resume files need somewhere to live. A BYOK key needs to be stored encrypted per user.

## Decision

Use Supabase for auth, database, and file storage.

- Auth: Supabase Auth with Google OAuth + email/password. Replaces the `signal_session` placeholder cookie.
- Database: Supabase Postgres for `users`, `job_postings`, `resume_profiles`, `applications`, `onboarding_drafts` tables.
- Storage: Supabase Storage bucket for uploaded PDF/DOCX resume files.
- Ingest cron: Supabase Edge Function on a 6-hour schedule.

## Alternatives rejected

**NextAuth + self-managed Postgres:** More code, more operational overhead. Would still need a DB host, ending up in the same place but with more glue. Worth it at scale; not worth it at launch.

**Clerk:** Excellent DX, but splits auth from DB — user data would live in Clerk while job data lives elsewhere. Two vendors for one concern.

## Consequences

- Free tier covers 50,000 MAU and 500 MB DB storage — sufficient for Mexico aerospace/automotive/tech focus.
- Migrating off Supabase later (if needed at scale) requires exporting Postgres data and rewiring auth middleware — non-trivial but not catastrophic.
- `src/lib/auth-actions.ts` placeholder logic is replaced by `@supabase/ssr` server-side session helpers.
- `src/lib/resume-storage.ts` localStorage calls are replaced by Supabase DB queries after auth is wired.
