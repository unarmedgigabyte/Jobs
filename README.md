# FlowFRU

Job search web app and browser extension focused on data and tech roles in Mexico and LatAm.

Built with Next.js, TypeScript, Tailwind CSS, and Supabase. It pulls job postings from ATS feeds and company career pages, scores them against your resume, lets you edit and tailor CVs (using your own AI API key or web AI prompts) and export them as PDFs, and includes a Chrome/Firefox extension for saving postings and filling out application forms.

## Project layout

- `src/` - Next.js app, API routes, job ingestion, scoring, and CV editor
- `extension/` - Manifest V3 browser extension for Chrome, Edge, and Firefox
- `supabase/migrations/` - Postgres schema and RLS migrations
- `scripts/` - Job sync, DB setup/verification, and extension build scripts
- `tests/` - Automated test suite

## Commands

- `npm test` - Run the test suite
- `npm run build` - Production build
- `npm run build:extension` - Build Chrome and Firefox extension packages in `dist/`
- `npm run sync` - Run the job ingestion script locally
