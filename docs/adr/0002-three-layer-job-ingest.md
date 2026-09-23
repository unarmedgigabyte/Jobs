# ADR 0002 — 3-Layer Job Ingest Pipeline

**Status:** Accepted  
**Date:** 2026-09-23

## Context

Jobs were previously mock/static data. The app needs real, fresh job listings from aerospace, automotive, and tech companies operating in Mexico. Companies use different ATS vendors; some post exclusively on LinkedIn or OCC Mundial; some recruiters post only as free-form text with no ATS at all.

## Decision

Three ingest layers, run in order, results merged into a single `job_postings` Supabase table:

**Layer 1 — Direct ATS polling via open-jobs adapters**  
The `AI-Job-Search-Repos/open-jobs/backend/src/ats/` TypeScript adapters are adapted into a Next.js API route / Supabase Edge Function cron. Each company in the Company Registry has an ATS vendor + slug. The correct adapter is called, results normalized, upserted every 6 hours. Covers ~80% of Tier 1 targets (most use Workday or SAP SuccessFactors).

**Layer 2 — Adzuna API fallback**  
Free tier (1,000 calls/day). Catches companies not in the Company Registry or whose ATS blocks direct polling. Filtered to Mexico (`country=mx`), sectors `aerospace, automotive, tech`. Used as supplement, not primary.

**Layer 3 — Community Listing submission**  
Users paste a job URL, LinkedIn post text, or upload an image. A single LLM call (Claude Haiku) normalizes it to the `JobPosting` shape and upserts with `source: community`. Handles LinkedIn recruiter-only postings that have no machine-readable source.

## Alternatives rejected

**LinkedIn scraping:** ToS violation, IP-ban risk, legally murky. Rejected entirely.

**Single third-party aggregator (e.g. JSearch):** Coverage of Mexico aerospace/automotive Tier 1 companies is poor — these companies' ATS boards are not well-indexed by generalist aggregators. Direct ATS polling gives better coverage and fresher data.

## Consequences

- Workday slug research is required for each target company — a one-time manual task to build out `boards.json`.
- Some ATS vendors (iCIMS, Taleo) may require session management or block headless requests; those fall back to Adzuna.
- Community Listings consume Tailoring Call quota (or free tier) for the normalization LLM call.
- `src/app/api/jobs/route.ts` changes from returning static data to querying Supabase `job_postings`.
- `src/app/api/jobs/sync/route.ts` becomes the webhook/trigger endpoint for the cron.
