# 013: Supabase Database Schema & Data Models Migration

**What to build:**
Create the Supabase Postgres schema migrations for persistent storage across the platform. This establishes the database tables for `users`, `job_postings`, `resume_profiles` (with a strict 5-profile ceiling per user), and `onboarding_drafts`. Completely removes deprecated application CRM tracker tables and schemas. Updates the `job_postings` table schema to include `country_code` (ISO-2 default 'MX'), `sector`, `cluster`, `itar_restricted`, `status`, and `multidimensional_score`.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Create Postgres migrations for `users`, `job_postings`, `resume_profiles`, and `onboarding_drafts` tables
- [ ] Enforce database/API constraint limiting users to a maximum of 5 saved `resume_profiles`
- [ ] Add `country_code` (ISO-2), `sector`, `cluster`, `itar_restricted`, `status`, and `source` columns to `job_postings`
- [ ] Remove all legacy application tracker tables, types, and references
- [ ] Add TypeScript database definition types matching the updated schema
