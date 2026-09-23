# 019: Expanded 2-Column Split-Screen Workspace Container

**What to build:**
Implement an animated layout expansion when clicking any job card: smoothly expand the view into a full-width 2-column split-screen workspace while keeping the far-left navigation rail persistently visible. Build the top header containing Job Title, Company, Posted Date, Match Score percentage dial (top right), External Listing URL link button, and `← Back to jobs` return action. Render the full, exact employer job description on the left panel. Remove deprecated 1-click prompt and LinkedIn outreach buttons.

**Blocked by:** Ticket 029 (Dashboard Dropdown Filters & Strict Tag Matching Fix), Ticket 030 (Job Cards Overhaul — Clearbit Logos, Clean Metadata & Clutter Removal)

**Status:** ready-for-agent

- [ ] Implement smooth expanding transition from job feed card to 2-column workspace
- [ ] Keep the far-left global navigation sidebar/rail pinned and accessible
- [ ] Build top header bar with Title, Company, Date, MatchDial percentage, External Link button, and `← Back to jobs`
- [ ] Render exact, full-text / HTML employer job description on the left panel with styled typography
- [ ] Remove legacy LinkedIn outreach drafter and 1-click prompt generator buttons
