# 016: Onboarding Step 4 — ISO Country Citizenship & Target Countries Multi-Select

**What to build:**
Upgrade Step 4 of the onboarding wizard (`/onboarding/eeo`) to support international and dual-citizenship engineering candidates. Replace the hardcoded US citizenship and manual text fields with the full ISO 3166-1 alpha-2 country dataset. Provide a Primary Citizenship dropdown, an optional Secondary Citizenship dropdown, and an accessible multi-select dropdown for target application countries (defaulting to Mexico `'MX'`).

**Blocked by:** Ticket 026 (Real Supabase Authentication & Route Gating)

**Status:** ready-for-agent

- [ ] Create standardized ISO 3166-1 country dataset module with names and 2-letter codes
- [ ] Implement Primary Citizenship select dropdown covering all sovereign nations
- [ ] Add optional Secondary Citizenship select dropdown for dual-citizenship candidates
- [ ] Implement accessible multi-select dropdown for target application countries
- [ ] Persist citizenship and geographic target preferences to `onboarding_drafts` and user preferences
