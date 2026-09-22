# 010: Google XYZ Bullet Tailoring, Interactive Diff Modal & BYOK Connector

**What to build:**
An interactive AI resume tailoring engine that compares a selected resume against a job description, extracts matching/missing keywords, generates bullet rewrites formatted with the Google XYZ impact formula ("Accomplished [X], as measured by [Y], by doing [Z]"), and presents changes in an interactive side-by-side diff modal with per-bullet Accept/Reject/Edit controls and Fork-on-Save support. Includes zero-retention BYOK (Claude, OpenAI, Gemini) and a 1-click web prompt copier.

**Blocked by:** Ticket 008 (Jobright Multidimensional Match Scoring), Ticket 009 (Multi-Resume Profile Manager)

**Status:** completed

- [x] Client-side BYOK key management securely stores API keys in `localStorage` with zero server persistence
- [x] 1-Click Prompt Copier formats comprehensive ATS prompts and generates direct web links to ChatGPT, Claude, and Gemini
- [x] Ephemeral LLM proxy route executes prompt with user-supplied key and extracts structured JSON bullet suggestions
- [x] Interactive `TailoringDiffModal` renders side-by-side original vs. suggested bullet comparisons
- [x] Users can selectively accept, reject, or inline-edit each bullet and save to the active profile or fork as a new CV
