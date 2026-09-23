# 017: Dashboard Dropdown Filters & Strict Tag Matching Fix

**What to build:**
Refactor the Sector and Regional Hub controls in the main dashboard (`src/components/dashboard/JobBoard.tsx`) from horizontal tab strips and pill clouds into clean dropdown selectors. Fix the underlying filtering logic: when a sector or cluster filter is selected, jobs with non-matching, null, or untagged sectors/clusters are strictly hidden from the feed. Remove all decorative emoji icons from headers and filter labels.

**Blocked by:** Ticket 025 (Supabase Database Schema & Data Models Migration)

**Status:** ready-for-agent

- [ ] Convert Sector tabs into an accessible dropdown component (`All Sectors`, `Aerospace`, `Automotive`, `Tech`)
- [ ] Convert Regional Hub pills into a dropdown component (`All Hubs`, `Querétaro`, `Monterrey`, `Chihuahua`, `Sonora`, `Baja California`, `Jalisco`)
- [ ] Fix filter evaluation: strictly exclude untagged/null sector jobs when an active sector filter is selected
- [ ] Fix cluster matching logic to accurately map Mexican engineering hub locations
- [ ] Remove all decorative emoji icons across dashboard headers and filter labels
