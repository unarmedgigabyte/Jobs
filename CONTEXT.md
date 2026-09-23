# CONTEXT

Canonical glossary for the NEEDJOB platform. No implementation details here — only domain terms and their precise meanings.

---

## Terms

**Job Posting**
A single open role ingested from a company's ATS, a job board API, or submitted by a user. Has a canonical `id`, `company`, `title`, `location`, `country_code`, `sector`, `cluster`, `postedAt`, `url`, and `source`. Distinct from a *Listing* (the raw payload from a source before normalization).

**Sector**
A top-level industry category used to group Job Postings. Current sectors: `aerospace`, `automotive`, `tech`. Each sector has its own set of Clusters. A Job Posting belongs to exactly one Sector, assigned at ingest by the pipeline.

**Cluster**
A geographic or organizational sub-grouping within a Sector. Examples: `Querétaro`, `Chihuahua`, `Guadalajara`. A Job Posting belongs to at most one Cluster, detected from its location string at ingest. Unresolved locations map to `Mexico / Other Hub`.

**ATS (Applicant Tracking System)**
The software a company uses to manage job postings and applications. Examples: Workday, SAP SuccessFactors, Lever, Greenhouse, Taleo. The pipeline ingests directly from each company's ATS endpoint.

**ATS Adapter**
A TypeScript module that knows how to fetch Job Postings from one specific ATS vendor. Adapters are vendor-specific, not company-specific — one Workday adapter serves all Workday customers. Source: `open-jobs` backend.

**Company Registry**
The canonical list of target companies with their ATS vendor + slug. Used by the ingest pipeline to know which companies to poll. Covers aerospace, automotive, and tech companies operating in Mexico.

**Resume Profile**
A user's saved CV variant — a structured document targeting a specific role. A user may store up to 5 Resume Profiles maximum in their account. One profile is marked Active at any time.

**Match Score**
A 0–100 integer representing how well a user's active Resume Profile matches a Job Posting. Computed by the Multidimensional Scoring Engine across 4 dimensions: Title/Seniority (25%), Technical Skills (35%), Experience Timeline (25%), Education/Certifications (15%).

**Multidimensional Score Breakdown**
The per-dimension detail behind a Match Score. Displayed on the right panel of the job detail view beneath the Resume Editor.

**Tailoring Call**
One invocation of the LLM layer to suggest CV changes for a specific Job Posting. Consumes either the user's own API key (unlimited) or the platform's free-tier quota (5 per month per user).

**BYOK (Bring Your Own Key)**
A user-configured LLM provider API key stored encrypted in their Supabase account. Unlocks unlimited Tailoring Calls. Supported providers: Claude (Anthropic), GPT-4o (OpenAI), Gemini (Google).

**Free Tier**
5 Tailoring Calls per month, served from the platform's own API key using Claude Haiku. Resets monthly. Counter stored in the `users` table as `tailoring_calls_used` + `tailoring_calls_reset_at`.

**Community Listing**
A Job Posting submitted manually by a user (e.g. pasted from a LinkedIn recruiter text post or uploaded flyer image). Normalized by the LLM layer at submission time. Tagged `source: community`.

**Public Search Crawler**
A scheduled background process querying search index dorks for public recruiter hiring posts in Mexico, parsed by Claude Haiku into Job Postings.

**Ingest Pipeline**
The scheduled process that polls each entry in the Company Registry, runs the appropriate ATS Adapter, normalizes results, deduplicates, and upserts into the `job_postings` Supabase table. Runs every 6 hours.

**Clearbit Logo**
Company logo fetched on-demand from `https://logo.clearbit.com/{domain}`. No API key required. Used for job card and detail view display.

**Session**
A server-side authenticated state managed by Supabase Auth. Replaces the previous placeholder cookie (`signal_session`). Returning sign-in goes straight to dashboard; new sign-up enters onboarding resume upload.

**Onboarding Draft**
Temporary state accumulated across the 5-step onboarding wizard. Step 1 parses resume via Claude Haiku with an editable preview before finalizing.

**Citizenship**
A user's nationality/passport country. Supports primary citizenship and optional secondary citizenship. Uses ISO 3166-1 alpha-2 country list.

**Apply Scope**
The set of countries a user wants to see jobs for. Multi-select list from ISO 3166-1 countries. Defaulting to Mexico (`MX`).

**ITAR Restriction**
A flag on a Job Posting indicating the role requires US Person status, security clearance, or export-control compliance. Detected at ingest via regex patterns.

**ATS-Optimized PDF Export**
Vector PDF generated directly from the tailored CV model with selectable text and clean layout. Filename defaults to customizable pattern (e.g. `[Name] - [Company] - [Job Title].pdf`) with name selection dropdown and manual edit capability.
