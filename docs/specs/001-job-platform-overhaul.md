# Specification: Mexico Aerospace/Auto/Tech Job Aggregator & AI Tailoring Platform Overhaul

## Problem Statement

Mexican engineering job seekers (specifically across the aerospace, automotive, and emerging tech clusters in Querétaro, Chihuahua, Monterrey, Sonora, and Baja California) struggle to find relevant openings because job listings are fragmented across dozens of corporate ATS portals (Workday, SuccessFactors, Lever), local boards (OCC Mundial), and recruiter posts on LinkedIn. Existing job boards frequently link to stale listings, lack transparent ATS match scoring, and offer no structured way to tailor resumes for specific role keywords. Furthermore, candidates lose their tailored resumes across devices due to local storage limitations, face complex or confusing citizenship filters, and lack an intuitive document editor to refine AI-suggested bullet points before exporting ATS-compliant PDFs.

## Solution

A unified, real-time job discovery and AI resume tailoring workspace powered by Supabase Auth and Postgres. The platform continuously ingests open roles directly from major Tier 1 employer ATS systems across Mexico, supplemented by Adzuna and multi-modal community flyer parsing. It scores each listing against the candidate's active CV using a 4-dimension match engine. Clicking any job smoothly expands into a full split-screen workspace with the exact job description on the left and a WYSIWYG paper-canvas resume editor on the right. Users can switch between up to 5 saved resume profiles, trigger 1-click Google X-Y-Z AI tailoring with custom tweak prompts, and export ATS-optimized vector PDFs with customizable filenames.

## User Stories

1. As a new user, I want to sign up with my email and password or Google account, so that my resume profiles and preferences are saved permanently to the cloud across devices.
2. As a returning user, I want my login to immediately redirect me to the dashboard, so that I can immediately view fresh job matches without repeating onboarding.
3. As a new user onboarding on Step 1, I want to upload my PDF or DOCX resume, so that Claude Haiku automatically extracts and structures my contact info, work history, skills, and education.
4. As a new user, I want an editable preview of my parsed resume before saving it, so that I can correct any inaccuracies extracted from my original file.
5. As an international or multi-national candidate on Step 4, I want to select my primary citizenship from a complete ISO 3166-1 country list, so that ITAR/defense job restrictions reflect my actual legal status.
6. As a dual-citizen candidate, I want to optionally select a secondary citizenship, so that I am not improperly filtered out of cross-border North American roles.
7. As a job seeker on Step 4, I want to choose my target application countries using a multi-select dropdown rather than a free-text input, so that my geographic preferences are structured and unambiguous.
8. As a candidate on the dashboard, I want to filter jobs by Sector using a clean dropdown menu (Aerospace, Automotive, Tech), so that I only see positions relevant to my industry.
9. As a candidate on the dashboard, I want untagged or non-matching sector jobs strictly hidden when a sector filter is selected, so that my feed is not cluttered with irrelevant roles.
10. As a candidate on the dashboard, I want to filter jobs by Regional Hub (Querétaro, Monterrey, Chihuahua, Sonora, Baja California, Jalisco) using a dropdown menu, so that I can target specific manufacturing clusters.
11. As a job seeker browsing the feed, I want each job card to display the company's official logo via Clearbit, so that I can visually identify employers at a glance.
12. As a job seeker, I want the clutter text "via company name" and all decorative emojis removed from job cards and dashboard headers, so that the interface feels professional and distraction-free.
13. As a candidate browsing jobs, I want to click any job card and have it smoothly expand into a 2-column split-screen view while keeping the left navigation rail visible, so that I have maximum workspace without losing global navigation.
14. As a candidate viewing an expanded job, I want to see the job title, company name, posted date, match score dial, link to original listing, and a "Back to jobs" button in the top header, so that I have all key metadata and navigation controls readily available.
15. As a candidate in the split view, I want to read the full, exact job description from the employer on the left panel, so that I can evaluate role requirements in detail.
16. As a candidate in the split view, I want a dropdown at the top of the right panel to select which of my saved resume profiles (up to 5 max) to use for tailoring, so that I can adapt the right CV variant for the role.
17. As a candidate in the split view, I want to view my resume on an inline paper-like document canvas (WYSIWYG), so that I can see the exact visual layout of my document.
18. As a candidate reviewing AI-suggested changes, I want keyword additions and bullet rewrites highlighted in soft green on the document canvas, so that I can immediately identify what the AI modified.
19. As a candidate editing my CV, I want to click directly into any text block or bullet point on the canvas and edit it in place, so that I have full creative control over my resume.
20. As a candidate in the split view, I want a "Change CV with AI" button that rewrites bullet points to match missing job keywords using the Google X-Y-Z formula, so that my resume passes employer ATS filters with strong impact metrics.
21. As a power user, I want an inline instruction bar above the resume canvas to provide custom prompts (e.g. "emphasize AS9100 quality standards"), so that I can guide the AI without opening complex configuration modals.
22. As a free-tier candidate, I want 5 free AI tailoring calls per month powered by Claude Haiku on the platform key, so that I can experience the value of AI tailoring without needing an API key upfront.
23. As a power user, I want to supply my own API key (Claude, OpenAI, or Gemini) via a Bring-Your-Own-Key (BYOK) toggle in Settings, so that I can run unlimited resume tailoring calls at zero platform cost.
24. As a candidate who customized a resume for a job, I want the option to save that version directly as a new master profile in my library (up to 5 profiles total), so that I can reuse it as a base template for future applications.
25. As a candidate ready to apply, I want to download my tailored resume as an ATS-optimized vector PDF with clean selectable text, so that employer ATS systems parse my qualifications accurately.
26. As a candidate downloading a PDF, I want a customizable filename selector with patterns like `[Name] - [Company] - [Job Title].pdf` and manual text editing, so that my submitted files look professional.
27. As a candidate in the split view, I want to view the Jobright Multidimensional Match Breakdown (Seniority 25%, Technical Skills 35%, Experience 25%, Education 15%) at the bottom of the right panel, so that I understand exactly why a role was scored high or low.
28. As a candidate finding an offline or recruiter flyer post, I want to paste raw text or upload an image screenshot, so that Claude extracts the job details and adds it to my feed as a community listing.
29. As a platform user, I want the system to continuously ingest job openings from major employers across Mexico (Bombardier, Safran, GE Aviation, Honeywell, GM, Ford, Motorola, Intel) using direct ATS adapters, so that my feed reflects real, live job opportunities.

## Implementation Decisions

### 1. Database Schema & Supabase Data Layer
- **Postgres Database via Supabase**: Tables for `users`, `job_postings`, `resume_profiles`, and `onboarding_drafts`.
- **User Account Scope**: Enforce a strict maximum limit of 5 `resume_profiles` per user.
- **Removed Modules**: Application tracker database tables and UI components are completely removed.
- **Postings Schema**: Include `country_code` (ISO-2, default `'MX'`), `sector`, `cluster`, `itar_restricted`, `status` (`'active' | 'closed'`), `source`, and `multidimensional_score`.

### 2. Authentication & Onboarding
- **Supabase SSR Auth**: Replace placeholder session cookies with `@supabase/ssr` server actions and middleware.
- **Routing**: Returning users authenticate directly to `/dashboard`. New sign-ups route to `/onboarding/resume`.
- **Structured Resume Parser**: Server action calling Claude Haiku to extract contact information, summary, skills array, work history, and education into a strict JSON schema, presenting an editable preview before commit.
- **Step 4 ISO Country Lists**: Replace hardcoded US citizenship and text input with complete ISO 3166-1 country datasets for Primary Citizenship, Secondary Citizenship, and Multi-Select Target Countries.

### 3. Dashboard UI & Strict Filtering
- **Dropdown Filters**: Replace horizontal sector tabs and cluster pill clouds with accessible HTML/Tailwind `<select>` or custom dropdown components.
- **Strict Filtering Logic**: A job must have its `sector` match the selected sector exactly; untagged jobs are excluded when a specific sector is selected. Cluster matching requires exact or keyword cluster matches.
- **Card Styling**: Replace placeholder company badges with Clearbit logo images (`https://logo.clearbit.com/{domain}`) with graceful fallback to company initials. Remove "via source" text and all decorative emoji icons across the board.

### 4. 2-Column Split-Screen Workspace
- **Animated Transition**: Clicking a job card triggers a container layout expansion into a 2-column workspace, retaining the left navigation rail.
- **Left Panel (Job Spec)**: Displays full raw HTML/markdown job description, company name, location, and cluster.
- **Top Bar Header**: Job Title, Company, Posted Date, MatchDial percentage score, External Listing URL link button, and `← Back to jobs` action button.
- **Right Panel (Document Canvas & Match Breakdown)**:
  - Top: Profile selector dropdown (1 to 5 saved profiles) + "Save as Master Profile" action.
  - Middle: Paper-style WYSIWYG document editor rendering the CV with inline editing capability and visual diff highlights for AI additions/deletions.
  - Action Controls: "Change CV with AI" trigger button executing ATS keyword alignment (Google X-Y-Z formula) + inline custom prompt input.
  - Export: "Download PDF" action rendering an ATS-compliant vector PDF with selectable filename template dropdown and manual edit input.
  - Bottom: Multidimensional Match Breakdown card showing 4-axis scores (Seniority 25%, Technical 35%, Experience 25%, Education 15%).

### 5. 3-Layer Ingest Engine
- **Layer 1 (Direct ATS Adapters)**: Port TypeScript fetchers from `open-jobs` for Workday, SAP SuccessFactors, Lever, and Greenhouse targeting Mexican company registries.
- **Layer 2 (Adzuna Fallback)**: Automated query fetching Mexico-scoped engineering listings (`country=mx`).
- **Layer 3 (Community / Flyer Multi-Modal Ingest)**: Ingest route accepting text, links, or image uploads, parsed via Claude into standardized `JobPosting` records.
- **Public Search Crawler**: Background runner executing search dorks for recruiter posts in Mexico.

### 6. Hybrid LLM Architecture
- **Free Tier Quota**: 5 calls per month per user using platform Anthropic API key with Claude Haiku. Tracked via `tailoring_calls_used` on the `users` table.
- **BYOK Layer**: Settings modal supporting encrypted user API keys for Anthropic, OpenAI, or Google Gemini.

## Testing Decisions

### What Makes a Good Test
Tests must verify externally observable behaviors and API contracts rather than internal implementation details. Tests must run deterministically without requiring live external network calls by mocking LLM and ATS network boundaries at the transport layer.

### Modules Tested
1. **Resume Parser & Schema Validation**:
   - Verify raw resume text formats (single-column, two-column, Spanish, English) parse into canonical `ResumeProfile` JSON structures.
   - Verify that incomplete inputs trigger fallback defaults without throwing unhandled exceptions.
2. **Strict Sector & Cluster Filter Logic**:
   - Test that jobs with matching `sector` pass the filter.
   - Test that jobs with non-matching `sector` or `null`/undefined `sector` are strictly rejected when a filter is active.
   - Test that cluster keyword matching correctly maps Mexican cities (Querétaro, Chihuahua, Monterrey, Hermosillo, Mexicali, Tijuana) to their parent cluster.
3. **Multidimensional Match Scoring Engine**:
   - Verify that composite score correctly weights Title/Seniority (25%), Technical (35%), Experience (25%), and Education (15%).
   - Verify ITAR restriction flags deduct or highlight clearance requirements based on user citizenship.
4. **AI Tailoring Diff & Keyword Insertion**:
   - Test that tailoring engine injects missing keywords into resume bullet points following Google X-Y-Z pattern.
   - Verify diff output correctly identifies original vs rewritten segments for UI highlighting.
5. **PDF Generator Output Structure**:
   - Verify PDF export produces clean text streams without rasterized text.

## Out of Scope

- Automated direct-apply browser automation bots (e.g. automated Workday form submission with headless browsers).
- Job applications pipeline CRM tracker (explicitly removed per requirements).
- Paid Stripe subscription billing infrastructure (handled via free-tier quota and BYOK).
- Non-Mexico domestic job boards outside the multi-country schema readiness.

## Further Notes

- All UI components adhere strictly to the clean Sky/Ink color design system without decorative emojis.
- Vector PDFs generated on the client or server must retain ATS-friendly metadata tags.
