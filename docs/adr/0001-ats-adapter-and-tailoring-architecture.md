# ADR 0001: ATS Ingestion, Resume Tailoring, and BYOK LLM Architecture

## Status
Accepted (2026-09-21)

## Context
Job seekers in the Mexico aerospace cluster (and future target sectors/regions) need real-time, zero-cost job discovery and ATS-aligned resume tailoring. Existing tools rely on costly third-party scrapers, closed AI wrappers, or hallucination-prone freeform CV generation.

## Decisions

1. **Direct Public ATS Endpoints over Paid Proxies**:
   - Ingestion connects directly to public REST/JSON endpoints (Workday CXS, Safran Drupal, Greenhouse, Lever, Ashby).
   - Zero recurring infrastructure costs ($0 API scraping fees).
   - Pluggable `JobAdapter` architecture allows adding new employers or sectors via single-file modules.

2. **Hybrid Experience Corpus & Selective XYZ Tailoring**:
   - Master experience bullets are kept as factual ground truth ("SELECT and REFINE, never invent metrics").
   - Tailoring suggestions are formatted using the Google XYZ impact formula ("Accomplished [X], as measured by [Y], by doing [Z]").
   - Candidates selectively accept, reject, or edit changes in an interactive diff viewer before merging.

3. **Dual Execution BYOK & 1-Click Web Prompt Export**:
   - Support client-side BYOK (Claude, OpenAI, Gemini) stored only in local storage with zero server persistence.
   - Provide 1-click prompt export linking directly to free web AI interfaces for users without API keys.

4. **Multi-Tenancy Evolution via Prisma Abstraction**:
   - Use Prisma abstraction with SQLite for zero-friction local development, designed to migrate to PostgreSQL + Supabase Auth when opened to multi-user production.

## Consequences
- Fast, zero-cost ingestion with no third-party API dependencies.
- High-trust, verifiable resumes with zero AI hallucinations.
- Privacy-first AI interaction with zero server-side key retention.
