# 011: Application CRM Pipeline Tracker & 1-Click LinkedIn Outreach Drafter

**What to build:**
A local-first application lifecycle tracker allowing candidates to manage job statuses across stages (`Prospect` -> `Applied` -> `Screening` -> `Interview` -> `Offer` / `Rejected`). Automatically flags applications in `Applied` state exceeding 7 days for follow-up and provides a 1-click ultra-concise LinkedIn recruiter connection message drafter (≤200 characters).

**Blocked by:** Ticket 006 (Declarative Multi-Sector Registry & Regional Hub Filter UI)

**Status:** completed

- [x] CRM state machine tracks application records with status transitions and timestamps
- [x] Application stage selector on job detail view allows 1-click status updates
- [x] Automated 7-day inactivity calculation flags applied jobs needing follow-up
- [x] 1-Click LinkedIn Outreach button generates concise recruiter connection messages under 200 characters
- [x] Copy feedback state provides visual confirmation upon copying outreach text to clipboard
