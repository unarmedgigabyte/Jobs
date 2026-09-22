# ADR 0003: Multidimensional Jobright Match Scoring, Data Portability, and ATS Liveness

## Status
Accepted (2026-09-21)

## Context
Candidates evaluating aerospace and engineering positions need high-precision candidate-to-job matching that goes beyond naive keyword counts. They need a multi-dimensional score evaluating role hierarchy, domain tool coverage, years of experience, and credentials. Additionally, local-first storage requires full JSON backup/restore portability, and dynamic ATS sync needs soft liveness tracking (flagging closed postings without destructive deletion).

## Decisions

1. **Multidimensional Match Scoring (Jobright Alignment)**:
   - Calculate composite 0–100 match score across 4 weighted dimensions:
     - **Title & Seniority (25%)**: Target title alignment & hierarchy matching.
     - **Technical Skills & Standards (35%)**: Domain standards (AS9100, GD&T, NADCAP) and engineering software (CATIA, SolidWorks, NX, ANSYS).
     - **Years of Experience (25%)**: Total timeline experience vs. stated job requirement.
     - **Education & Certifications (15%)**: Degree relevance and engineering credentials (Six Sigma, CQE, PMP).

2. **Fork-on-Save Profile Versioning**:
   - When saving tailored resume diffs, prompt candidates to either update their active profile or create a tailored fork (e.g., "Operations CV (Safran Lead)").

3. **Soft-Expiration Liveness Status**:
   - When a job drops off an ATS feed, flag as `Closed / Expired` with visual status tag instead of immediate deletion, allowing candidates to view history.

4. **1-Click Single-File Backup & Restore**:
   - Provide a portable JSON archive bundling all resume profiles, application CRM stages, search filters, and settings with validation on import.

5. **Stale-While-Revalidate with Per-Adapter Fallback**:
   - Background fetch with local cache serving; if one ATS adapter errors, keep existing records and surface a discrete warning without failing the entire sync.

## Consequences
- Transparent, Jobright-grade match breakdown empowering candidates with actionable gap analysis.
- Non-destructive resume iteration via forked CV profiles.
- Zero data loss from network hiccups or removed ATS postings.
- Seamless multi-device migration with zero cloud account requirement.
