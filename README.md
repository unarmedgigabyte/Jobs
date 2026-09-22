# FlowFRU — Phase 1 Web Application

A job platform starting narrow on purpose: aerospace jobs in Mexico,
scoped to recent graduates and 1-4 years of experience, built so the
scope can widen later without a rewrite. Public scroll-driven landing
page, public job search, an onboarding wizard, an authenticated
3-column dashboard (nav / job board / CV panel), and a real discovery
engine that pulls actual job postings from free public sources.

## 1. What's real right now vs. what's still placeholder

| Piece | Status |
|---|---|
| Discovery engine (`src/lib/discovery/`) | **Real.** Fetches actual postings from Greenhouse, Lever, and Workday's public APIs, plus a bespoke adapter for Safran's career site. Two verified sources in the registry (Safran, GE Aerospace); see `company-registry.ts` for how to add more, including Bombardier's in-progress entry. |
| `/api/jobs` | Serves `data/jobs.json` (real discovered postings) when it exists, mock fixtures otherwise. |
| CV matching / scoring | **Not wired up yet, on purpose** — every discovered posting has `matchScore: 0` ("not scored" — the dial shows a dashed ring, not a fake number). See `docs/backend-database-security-matching-pipeline.md` for the algorithm design, ready for when this resumes. |
| Auth, onboarding, encryption, database schema | Placeholder / real-but-unwired, same as documented in earlier phases — see §3 below. |

## 2. Running the discovery engine

```bash
npm install
npm run discover
```

This fetches every company in `src/lib/discovery/company-registry.ts`,
filters to Mexico + entry-level/recent-graduate signals, and writes the
survivors to `data/jobs.json`. Console output reports coverage first
(`N/M postings kept`) and then the specific reason every dropped
posting was dropped — nothing is filtered silently. Run `npm run dev`
afterward and `/dashboard` and `/jobs` will serve the real results.

**Honest caveat:** the URL patterns and API shapes here were verified
by directly fetching each company's real site, but I can't execute
`npm run discover` myself against live external servers — the sandbox
this was built in only allows outbound requests to a fixed set of
domains (npm, GitHub, Anthropic's own API), which doesn't include
Workday, Greenhouse, or any of these career sites. The first time you
actually run it is the first real end-to-end test — if something
doesn't match (a field name, a response shape), that's expected to be
possible and worth telling me about.

## 3. File tree (this phase's additions)

```
job-platform-web/
├── data/
│   └── jobs.json                    # written by `npm run discover` — gitignored, regenerate anytime
├── scripts/
│   └── fetch-jobs.ts                 # the discovery pipeline's entry point
├── src/
│   ├── lib/discovery/
│   │   ├── types.ts                  # RawJob, AtsAdapter, CompanyEntry
│   │   ├── company-registry.ts       # which companies get fetched — see its own comments for how to add one
│   │   ├── filters.ts                # Mexico + entry-level filtering, explicit per-posting reasons
│   │   ├── normalize.ts              # RawJob -> the existing JobPosting shape
│   │   └── adapters/
│   │       ├── greenhouse.ts         # real, public, no API key
│   │       ├── lever.ts              # real, public, no API key
│   │       ├── workday.ts            # real, public-but-undocumented CXS endpoint
│   │       └── safran-drupal.ts      # bespoke — Safran's actual career site isn't on any of the above
│   └── components/dashboard/         # the new 3-column dashboard
│       ├── JobBoard.tsx              # client component: list <-> expanded-detail toggle, filter tabs
│       ├── JobBoardCard.tsx
│       ├── JobBoardDetail.tsx        # full description + link to the real listing
│       ├── CvPanel.tsx               # placeholder — see "what's deferred" below
│       ├── CompanyBadge.tsx          # typographic company monogram, no logo pipeline yet
│       └── WindLines.tsx             # the one decorative motif, used sparingly
```

Everything from earlier phases (auth, onboarding, the landing page,
`prisma/schema.prisma`, `src/lib/encryption.ts`, `src/lib/scoring.ts`)
is unchanged in structure — see `docs/backend-database-security-matching-pipeline.md`
for that layer.

## 4. Setup

```bash
npm install
cp .env.example .env.local
npm run discover      # optional — populates data/jobs.json with real postings
npm run dev
```

Visit `http://localhost:3000`. Search from the landing page's bottom
bar, or sign in and go straight to `/dashboard` to see the 3-column
board.

## 5. Design

See `DESIGN.md` for the sky-blue/wind visual direction and what changed
from the earlier amber palette, and
`docs/backend-database-security-matching-pipeline.md` for the database,
encryption, and match-scoring design (unwired but real).
