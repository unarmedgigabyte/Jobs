# 018: Job Cards Overhaul — Clearbit Logos, Clean Metadata & Clutter Removal

**What to build:**
Redesign the job feed cards (`JobBoardCard.tsx`) to display official company logos via Clearbit (`https://logo.clearbit.com/{domain}`) with a clean fallback to company initials on load error. Remove clutter text like `via "company name"`, eliminate all decorative emojis, and ensure clean presentation of job title, location, sector tag, and multidimensional match score badge.

**Blocked by:** Ticket 029 (Dashboard Dropdown Filters & Strict Tag Matching Fix)

**Status:** ready-for-agent

- [ ] Add Clearbit logo component fetching `https://logo.clearbit.com/{domain}` with domain resolution
- [ ] Implement graceful fallback rendering company initials when logo fails or domain is unavailable
- [ ] Remove all `via [source/company]` clutter text from card metadata lines
- [ ] Strip all decorative emojis from job card status badges, tags, and action buttons
- [ ] Clean up card typography, spacing, and match score indicator styling
