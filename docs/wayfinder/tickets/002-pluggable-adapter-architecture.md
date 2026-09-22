# Prototype Extensible ATS Adapter Interface and Ingestion Pipeline

- **Type**: `wayfinder:prototype`
- **Status**: Closed
- **Assignee**: Completed
- **Blocked By**: `Research Mexico Aerospace ATS Endpoints and Direct Scraping Feeds` (001)

## Question

How should the unified `JobAdapter` TypeScript interface and registry be structured in Next.js so that adding new companies and industries is a single modular file, supporting both on-demand sync from the dashboard UI and scheduled/CLI batch runs with deduplication?

## Resolution

Implemented pluggable ATS adapter architecture & ingestion pipeline:
1. **Unified Interface (`src/lib/discovery/types.ts`)**: Defined `JobAdapter` (`id`, `name`, `sector`, `country`, `fetchJobs(filter?: JobFilter)`), `JobFilter`, `RawJob`, and `FetchResult`.
2. **Standard Adapters (`src/lib/discovery/adapters/`)**:
   - `safran-drupal.ts` (Safran Mexico Drupal 10)
   - `workday.ts` (GE Aerospace, Airbus, Collins Aerospace, RTX)
   - `greenhouse.ts` & `lever.ts`
3. **Extensible Registry (`src/lib/discovery/registry.ts`)**: `AdapterRegistry` with single-line registration helpers (`registerWorkday`, `registerSafran`, `registerCompany`) and filtering by sector (`aerospace`, `automotive`, `software`) and country.
4. **Ingestion & Deduplication (`src/lib/discovery/pipeline.ts`)**: Concurrent fetching, multi-key deduplication (canonical URL + ID), and newest-first date normalization.
5. **API & CLI Sync**:
   - `src/app/api/jobs/sync/route.ts`: On-demand Next.js sync endpoint.
   - `scripts/sync-jobs.ts`: Standalone CLI sync runner with `--sector` and `--country` flags.
6. **Verified**: Passed `scripts/test-adapters.ts` and `tsc --noEmit`.
