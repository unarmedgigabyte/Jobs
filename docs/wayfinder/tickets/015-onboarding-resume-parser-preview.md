# 015: Onboarding Step 1 — Claude Haiku Resume Parser with Review Preview

**What to build:**
Build an automated resume parsing pipeline on Step 1 of onboarding (`/onboarding/resume`). When a user uploads a PDF or DOCX file, Claude Haiku extracts contact information, professional summary, skills array, work history, and education into structured JSON. Present an interactive editable preview directly in the browser so the user can verify and correct extracted fields before committing to their profile draft.

**Blocked by:** Ticket 026 (Real Supabase Authentication & Route Gating)

**Status:** ready-for-agent

- [ ] Create server action / API route calling Claude Haiku with strict JSON schema for resume parsing
- [ ] Support PDF and DOCX resume uploads via Supabase storage / form-data upload
- [ ] Build interactive editable preview UI on Step 1 allowing users to edit parsed sections before saving
- [ ] Persist verified parsed data into `onboarding_drafts` and default `resume_profiles` table
- [ ] Add error handling and fallback defaults for incomplete or non-standard resume formats
