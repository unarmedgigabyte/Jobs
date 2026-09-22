# ADR 0002: Cluster Filtering, Sector Config, In-Browser PDF, and Application CRM

## Status
Accepted (2026-09-21)

## Context
Candidates targeting Mexico Aerospace need filtering tailored to regional manufacturing clusters (Querétaro, Chihuahua, Mexicali/Tijuana, Sonora, CDMX) and clear export control (ITAR / citizenship) indicators. In addition, the platform must scale to other sectors (Automotive, Software) and provide follow-up CRM tooling without heavy third-party dependencies or PDF server overhead.

## Decisions

1. **Regional Cluster Filtering & ITAR Badges**:
   - Job listings are categorized by Mexican aerospace hubs (Querétaro, Chihuahua, Baja California, Sonora, Nuevo León, CDMX).
   - Postings with export control / citizenship constraints display visual indicators to guide candidates before applying.

2. **Declarative Sector Configuration**:
   - Sector configurations (Aerospace, Automotive, Software) and their employer registries are stored in declarative config (`config/sectors.json`), selectable in the UI and CLI (`--sector`).

3. **In-Browser ATS PDF Styling**:
   - Use CSS `@media print` rules with optimized ATS typography, strict page-break control, and zero UI chrome for fast, zero-dependency PDF generation from the browser print dialog.

4. **Lightweight Application CRM & Outreach Generator**:
   - Track application stages (`Prospect` -> `Applied` -> `Screening` -> `Interview` -> `Offer`/`Rejected`).
   - Highlight applications in `Applied` status older than 7 days for follow-up.
   - Provide a 1-click LinkedIn outreach message generator (≤200 characters) tailored to plant recruiters.

## Consequences
- Fast regional discovery tailored to Mexico's aerospace supply chain.
- Instant, zero-cost PDF generation directly in-browser.
- High-touch follow-up cadence without invasive mailbox permissions.
- Modular path to add new industrial sectors with zero core code changes.
