# FlowFRU Agent & Repo Guide

## Domain Documentation

- Canonical domain glossary: `GLOSSARY.md` (use these exact terms in specs, issues, code, and UI).
- Architecture Decision Records: `docs/adr/` (`0001`–`0004`).
- Current codebase audit baseline: `docs/audit.md`.

## Issue Tracker & Triage Labels

- **Issue tracker:** GitHub Issues on `unarmedgigabyte/Jobs` (via `gh` CLI).
- **Workflow:** Both specs and tickets live only in GitHub Issues (nothing saved locally in `docs/specs/`). A spec is published as a parent GitHub Issue (labeled `spec`), and its implementation tickets are published as child GitHub Issues referencing the parent spec.
- **Triage label vocabulary:**
  - `needs-triage` — New issue or idea not yet reviewed.
  - `needs-refinement` — Worth doing, still missing details or decisions.
  - `ready-for-agent` — Approved and clear enough for an AI agent to implement.
  - `in-progress` — Actively being implemented.
  - `blocked` — Waiting on another issue, credential, or user decision.
