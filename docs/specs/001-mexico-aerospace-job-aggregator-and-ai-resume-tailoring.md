# Spec: Mexico Aerospace & Multi-Sector Zero-Cost Job Aggregator & AI Tailoring Platform

- **Type**: `engineering:spec`
- **Status**: `ready-for-agent`
- **Created**: 2026-09-21

## Problem Statement

Engineering and manufacturing professionals in Mexico's aerospace corridors (Querétaro, Chihuahua, Baja California, Sonora, Nuevo León, CDMX, Guanajuato) face major hurdles discovering newly listed plant and design roles. Key aerospace original equipment manufacturers (Safran, Airbus, Bombardier, GE Aerospace, Collins Aerospace/RTX, Honeywell) operate distinct, fragmented career portals with varying ATS engines (Workday CXS, Drupal Views, SAP SuccessFactors, Greenhouse, Lever). Commercial job aggregators charge expensive monthly subscriptions, lag behind real-time openings, lack regional cluster intelligence, and fail to filter export-control (ITAR / US Person) constraints.

Furthermore, applicants targeting diverse disciplines (e.g., Operations Management vs. Mechanical CAD Design vs. Quality & Compliance) cannot tailor their specialized resumes to employer ATS requirements without exposing their API keys or paying for proprietary AI services with cloud lock-in and zero data portability.

## Solution

A zero-cost, local-first Next.js web application and CLI that:
1. **Direct Public ATS Ingestion**: Connects directly to public ATS endpoints (Safran Drupal Views, Workday Candidate Experience Systems, Greenhouse, Lever, Ashby, SAP SuccessFactors) with zero proxy subscription fees and zero recurring server costs.
2. **Declarative Multi-Sector & Cluster Architecture**: Automatically categorizes postings into Mexican aerospace hubs (Querétaro, Chihuahua, Mexicali/Tijuana, Sonora, Monterrey, CDMX, Guanajuato) and detects ITAR/US-Person requirements, with seamless scalability to Automotive and Software sectors via declarative JSON configuration.
3. **Jobright-Aligned Multidimensional Match Scoring**: Evaluates candidate-job alignment across four distinct dimensions (Title & Seniority 25%, Technical Skills & Domain Standards 35%, Experience Timeline 25%, Education & Credentials 15%) rather than superficial keyword matching.
4. **Local Multi-Resume Management & ATS Print PDF**: Supports multiple localized CV variations with an in-browser Markdown editor, side-by-side preview, and clean ATS-compliant `@media print` single-page PDF output.
5. **Interactive Google XYZ Resume Tailoring**: Employs zero-retention client-side BYOK LLM execution (Claude, OpenAI, Gemini) and 1-click web prompt copying to generate high-impact bullet points following the Google XYZ formula ("Accomplished [X], as measured by [Y], by doing [Z]") with interactive side-by-side diffing and Fork-on-Save versioning.
6. **1-Click Portable JSON Backup & Restore**: Bundles all resume profiles, tailored versions, search preferences, and CRM records into a single portable `.json` file for multi-device sync without requiring user accounts or central databases.
7. **Application Pipeline CRM & Recruiter Outreach**: Tracks candidate application stages (`Prospect` -> `Applied` -> `Screening` -> `Interview` -> `Offer` / `Rejected`), automatically flags >7-day follow-up cadences, and generates 1-click ultra-concise LinkedIn recruiter connection messages (≤200 characters).

## User Stories

1. As an aerospace engineer in Querétaro, I want to see open manufacturing and propulsion roles from Safran, Airbus, and GE Aerospace on a single dashboard, so that I don't have to manually check multiple career portals daily.
2. As a candidate in Mexicali/Tijuana, I want job listings tagged with their regional hub, so that I can focus on local precision machining and aerostructures positions.
3. As a job seeker, I want to filter by ITAR / US Person restrictions, so that I do not spend time applying to roles requiring foreign export control clearances if I am not eligible.
4. As a candidate, I want to see whether a role is active or closed/expired, so that I do not apply to stale job requisitions.
5. As an applicant, I want to sort opportunities by "Recommended (Jobright Match)" against my active CV, so that the highest-relevance jobs appear at the top of my feed.
6. As a candidate, I want to see a 4-card score breakdown (Title & Seniority, Technical & Standards, Experience Timeline, Education & Certs), so that I understand my strengths and qualification gaps for each position.
7. As an engineer with both Operations and Mechanical Design experience, I want to maintain multiple base CV profiles, so that I can target distinct career pathways without losing my master copy.
8. As a user, I want an in-browser Markdown editor with live preview and keyboard shortcuts, so that I can polish my resume directly in the app.
9. As a job seeker, I want to print my resume directly to PDF using clean ATS-friendly typography with zero UI distractions, so that I can submit clean PDFs to employer portals.
10. As a privacy-conscious user, I want my LLM API keys stored solely in my local browser storage, so that no third-party server retains my credentials.
11. As a user without paid LLM API keys, I want a "1-Click Prompt" button that generates pre-formatted prompts with direct links to ChatGPT, Claude, and Gemini web interfaces, so that I can tailor my resume for free.
12. As a candidate, I want to click "Tailor Resume for this Job" to receive suggested bullet point rewrites formatted with the Google XYZ formula, so that my achievements emphasize measurable business outcomes.
13. As an applicant, I want an interactive side-by-side diff viewer where I can selectively accept, reject, or customize bullet suggestions, so that I preserve absolute truthfulness in my career history.
14. As a user, I want to save tailored resumes as new profile forks (e.g. "Operations CV (Safran)"), so that my base templates remain pristine.
15. As a candidate applying for a job, I want to copy a concise LinkedIn connection message (≤200 characters) for plant recruiters, so that I can build rapport immediately after applying.
16. As an active applicant, I want to track each application stage from `Prospect` through `Applied`, `Interview`, and `Offer`, so that I stay organized across multiple hiring pipelines.
17. As an applicant, I want the system to alert me when an application has been in `Applied` status for over 7 days, so that I remember to send a professional follow-up.
18. As a candidate switching devices or browsers, I want to export all my CVs and application data into a single `.json` backup file and restore it with one click, so that I own my data completely without account lock-in.
19. As a developer, I want to add new industry sectors (e.g., Automotive in Monterrey, Software in Guadalajara) via a declarative JSON configuration file, so that the platform scales without major code refactoring.
20. As a developer or automated cron job, I want a CLI command (`scripts/sync-jobs.ts`) with `--sector`, `--location`, and `--entry-level` flags, so that I can automate scrapers and export fresh listings directly to JSON.

## Implementation Decisions

### 1. Unified ATS Ingestion & Declarative Sectors
- Ingestion adapters implement a standardized contract returning raw listings with title, company, location, date, URL, and raw description.
- Sectors and regional cluster keywords are defined declaratively in configuration and loaded dynamically into discovery filters and dashboard tabs.
- Location and description text are enriched with regional cluster tags, ITAR indicators, and required years of experience at ingestion time.
- Direct public REST and Drupal views endpoints are used for Safran, Workday CXS, Greenhouse, Lever, Ashby, and SuccessFactors without third-party scraping proxies.

### 2. Jobright-Aligned Multidimensional Match Engine
- Evaluates candidate resumes against job requisitions across four weighted dimensions:
  1. Title & Seniority Match (25% weight): Compares seniority hierarchy level deltas (Intern=1 through VP/Director=5) and token overlap.
  2. Technical Skills & Standards (35% weight): Matches domain standards (AS9100, GD&T, NADCAP, APQP) and engineering tools (CATIA, SolidWorks, NX, ANSYS).
  3. Experience Timeline (25% weight): Compares documented candidate work history years against job minimum requirements.
  4. Education & Credentials (15% weight): Evaluates degree discipline alignment and industry certifications (Six Sigma, PMP, CQE, PE).

### 3. Local-First Resume Store & Full Data Portability
- Resume profiles are stored locally in the browser with unique identifiers, target roles, Markdown content, and update timestamps.
- Single-file Backup Archive schema bundles resume profiles, CRM application records, and search preferences into a versioned JSON payload (`exportBackupArchive` / `importBackupArchive`).
- In-browser ATS PDF printing uses dedicated CSS print media queries eliminating headers, navigation sidebars, and interactive buttons.

### 4. Interactive Tailoring & Diff Engine
- LLM prompt generator produces structured bullet suggestions adhering to the Google XYZ impact formula ("Accomplished [X], as measured by [Y], by doing [Z]").
- Side-by-side diff modal enables line-by-line inspection with individual Accept/Reject/Edit controls.
- Tailored profiles support "Fork on Save" to create job-specific CV variants without mutating the base template.

### 5. Application CRM & Recruiter Outreach
- Application state machine tracks stages: `prospect`, `applied`, `screening`, `interview`, `offer`, `rejected`, and `withdrawn`.
- Applications in `applied` stage exceeding 7 days are automatically marked with a follow-up indicator.
- Recruiter outreach generator drafts ultra-concise LinkedIn connection notes constrained to ≤200 characters.

## Testing Decisions

- **Good Test Criteria**: Tests must verify public API behavior, data normalization, scoring calculation accuracy, and storage portability without asserting private implementation details.
- **Testing Seams**:
  1. *Discovery & Ingestion Seam*: CLI test suite (`scripts/test-adapters.ts` and `scripts/sync-jobs.ts`) asserting live and mock adapter execution, location filtering, and deduplication.
  2. *Scoring Engine Seam*: Standalone verification of `computeMultidimensionalMatchScore` asserting expected weight distributions, standard detections, and seniority level calculations.
  3. *Portability & Storage Seam*: Local storage backup/restore verification asserting JSON export validity and lossless round-trip import.
  4. *Next.js Build Seam*: Full TypeScript compilation (`npx tsc --noEmit`) and production static/dynamic route generation (`npm run build`).

## Out of Scope

- Paid commercial scraping proxy services (BrightData, ScrapingBee).
- Centralized relational user database hosting (all user data is strictly local-first and portable).
- Headless automated bot submission of job applications on employer portals.
- Paid cloud worker infrastructures or message broker queues.

## Further Notes

- The architecture is built with Next.js 15 App Router, React 19, Tailwind CSS, and TypeScript.
- All LLM API interactions strictly adhere to Bring-Your-Own-Key (BYOK) with zero server-side key retention.
