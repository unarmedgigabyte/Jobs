# 024: 3-Layer Ingest Engine (ATS Adapters, Adzuna, Flyer Ingest & Recruiter Crawler)

**What to build:**
Implement the complete 3-layer job ingestion pipeline for Mexican engineering opportunities. Layer 1 ports direct TypeScript ATS adapters (Workday, SAP SuccessFactors, Lever, Greenhouse) with a Mexican Company Registry (`config/boards.json` covering Bombardier, Safran, GE Aviation, Honeywell, GM, Ford, Motorola, Intel, Tesla, etc.) running on a 6-hour cron. Layer 2 integrates Adzuna API fallback for Mexico-scoped engineering listings (`country=mx`). Layer 3 implements multi-modal community flyer/text upload parsed via Claude Vision, plus a background crawler for public recruiter posts.

**Blocked by:** Ticket 025 (Supabase Database Schema & Data Models Migration)

**Status:** ready-for-agent

- [ ] Port open-jobs TypeScript ATS adapters (Workday, SuccessFactors, Lever, Greenhouse) into API sync route
- [ ] Build Mexican Company Registry (`config/boards.json`) covering major Aerospace, Automotive, and Tech employers
- [ ] Implement Layer 2 Adzuna fallback ingest for unindexed Mexican engineering roles
- [ ] Implement Layer 3 multi-modal community submission endpoint (URL, raw text, or flyer image parsed with Claude Vision)
- [ ] Implement scheduled recruiter search crawler and automatic deduplication into `job_postings` table
