# 007: Zero-Cost Direct ATS Ingestion Pipeline & CLI Runner

**What to build:**
A zero-cost discovery engine executing direct public REST/JSON queries against employer career portals (Safran Drupal, Workday CXS, Greenhouse, Lever, Ashby, SAP SuccessFactors) without third-party proxy fees. Includes concurrent execution, canonical URL/title deduplication, ITAR and years of experience parsing, and a standalone CLI runner (`scripts/sync-jobs.ts`).

**Blocked by:** None (can start immediately)

**Status:** completed

- [x] Direct ATS adapters implemented for Safran, GE Aerospace, Airbus, Collins Aerospace, Tesla, OpenAI, and Figma
- [x] Concurrent fetch pipeline with error isolation and timeout protection
- [x] Automated normalization populating regional cluster, sector, ITAR restrictions, experience years, and active status
- [x] CLI runner `scripts/sync-jobs.ts` with `--sector`, `--location`, `--country`, and `--entry-level` flags
- [x] Fallback persistence writing fresh deduplicated postings to `data/jobs.json`
