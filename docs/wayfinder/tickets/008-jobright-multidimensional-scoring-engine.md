# 008: Jobright.ai Multidimensional Match Scoring & Gap Analysis UI

**What to build:**
A composite 0–100 candidate match scoring algorithm evaluating job postings against the user's active resume across four distinct dimensions (Title & Seniority 25%, Technical Skills & Standards 35%, Experience Timeline 25%, Education & Credentials 15%). Includes a 4-card multidimensional score breakdown in the job detail view and a "Recommended (Jobright Match)" sorting toggle on the job board.

**Blocked by:** Ticket 006 (Declarative Multi-Sector Registry & Regional Hub Filter UI)

**Status:** completed

- [x] Scoring engine computes 4-dimensional score breakdown (`titleSeniority`, `technicalSkills`, `experienceTimeline`, `educationCertifications`)
- [x] Hierarchy level delta algorithm correctly ranks Intern (1) through Director/VP (5)
- [x] Technical domain standard scanner detects AS9100, GD&T, NADCAP, APQP, CATIA, SolidWorks, NX, and ANSYS
- [x] Job detail view displays 4 visual progress cards with domain breakdown details
- [x] "Recommended (Jobright Match)" toggle sorts job board feed in descending order of overall match score
