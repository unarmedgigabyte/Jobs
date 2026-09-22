# Wayfinder Map: Mexico Aerospace Job Aggregator & AI Resume Tailoring

## Destination

A zero-cost Next.js application that continuously discovers fresh aerospace jobs in Mexico directly from corporate ATS endpoints (Safran, Bombardier, Honeywell, Airbus, GE, etc.), provides an extensible multi-sector adapter registry, stores multiple user CV profiles (e.g. Operations, Mechanical), and tailors selected resumes to job postings via user-provided LLM keys (Claude, OpenAI, Gemini) or 1-click web prompt export.

## Notes

- **Primary Domain**: Job discovery (Mexico Aerospace initially), ATS scrapers, Multi-resume management, LLM resume tailoring.
- **Cost Constraint**: $0 operational cost. Zero paid third-party APIs. Client-side storage + BYOK / free web prompts.
- **Skills to Consult**: `mattpocock-skills:research`, `mattpocock-skills:prototype`, `mattpocock-skills:domain-modeling`, `mattpocock-skills:grilling`.
- **Target Stack**: Next.js (App Router), Tailwind CSS, TypeScript, SQLite / Prisma client-ready cache, LocalStorage / IndexedDB for user keys and resume drafts.

## Decisions so far

- [Research Mexico Aerospace ATS Endpoints and Direct Scraping Feeds](tickets/001-mexico-aerospace-ats-adapters.md): Direct endpoints identified for Safran (Drupal), Bombardier (SuccessFactors), Airbus (Workday), GE Aerospace (Workday), Collins Aerospace / RTX (Workday), Honeywell (Oracle Cloud).
- [Prototype Extensible ATS Adapter Interface and Ingestion Pipeline](tickets/002-pluggable-adapter-architecture.md): Defined `JobAdapter` interface, `AdapterRegistry` (Safran, GE, Airbus, Collins, Tesla, etc.), deduplicated concurrent pipeline, on-demand `/api/jobs/sync` API route, and CLI runner.
- [Prototype Multi-Resume Profile Store and In-Browser Markdown Editor](tickets/003-multi-resume-profile-store-and-editor.md): Implemented local-first multi-resume storage, profile switcher, and in-browser markdown editor with live preview in `src/components/cv/`.
- [Prototype BYOK LLM Connector and One-Click Prompt Copier](tickets/004-byok-llm-connector-and-prompt-exporter.md): Implemented client-side key storage, zero-retention API proxy for Claude/ChatGPT/Gemini, and 1-Click ATS prompt generator with web app shortcuts.
- [Prototype Resume Tailoring and Keyword Alignment Diff Engine](tickets/005-resume-tailoring-and-keyword-diff-engine.md): Implemented interactive keyword matching, bullet diff suggestions with Google XYZ impact formula, selective accept/reject drawer, and profile merging.
- [006: Declarative Multi-Sector Registry & Regional Hub Filter UI](tickets/006-declarative-sector-and-regional-hub-ui.md): Built sector switcher (Aerospace, Automotive, Software), regional Mexican cluster pill bar, ITAR restrictions parser, and active filters.
- [007: Zero-Cost Direct ATS Ingestion Pipeline & CLI Runner](tickets/007-direct-ats-ingestion-and-cli-runner.md): Built direct scrapers for Safran, GE, Airbus, Collins, Tesla, OpenAI, Figma, concurrent runner, deduplication, and CLI runner (`scripts/sync-jobs.ts`).
- [008: Jobright.ai Multidimensional Match Scoring & Gap Analysis UI](tickets/008-jobright-multidimensional-scoring-engine.md): Implemented 4-dimension composite match scoring (Seniority 25%, Technical 35%, Experience 25%, Education 15%), 4-card score breakdown UI, and "Recommended" sort toggle.
- [009: Multi-Resume Profile Manager, Markdown Editor & ATS Print PDF](tickets/009-multi-resume-profile-manager-and-print-pdf.md): Implemented local-first multi-resume CRUD, active switcher, live side-by-side Markdown editor, print PDF stylesheet, and `.md` export.
- [010: Google XYZ Bullet Tailoring, Interactive Diff Modal & BYOK Connector](tickets/010-google-xyz-bullet-tailoring-and-diff-modal.md): Implemented Google XYZ impact formula generator, interactive side-by-side diff modal with per-bullet accept/edit, and Fork-on-Save support.
- [011: Application CRM Pipeline Tracker & 1-Click LinkedIn Outreach Drafter](tickets/011-application-crm-pipeline-and-outreach-drafter.md): Built local-first CRM pipeline tracker (`Prospect` -> `Applied` -> `Screening` -> `Interview` -> `Offer`), automated 7-day inactivity follow-up alerts, and 1-click LinkedIn outreach drafter.
- [012: 1-Click Single-File JSON Backup & Data Portability](tickets/012-json-backup-and-data-portability.md): Implemented full export and restoration utility (`exportBackupArchive` / `importBackupArchive`) with 1-click download and drag-and-drop restore modal.

## Active Feature Tickets (Ready for Agent)

*(All current feature tickets 006 through 012 are complete!)*

## Not yet specified

- PDF export template styling and layout fidelity engine.
- Automated email or webhook alert when fresh matching aerospace jobs appear.
- Expansion to other Mexican manufacturing hubs (Automotive, Electronics, Medical Devices).
- Automated cover letter generation tied to tailored resume profiles.

## Out of scope

- Paid job aggregator API subscriptions (RapidAPI, ScrapingBee, etc.).
- Paid hosted backend worker infrastructure (AWS ECS, Kubernetes, paid Redis clusters).
- Auto-applying / headless form-filling bots that submit applications automatically.
