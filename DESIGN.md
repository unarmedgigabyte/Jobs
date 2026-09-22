# Design Direction — "4U"

This has gone through several passes as the brief got more specific each
time. This version documents where things stand now, not the full
history of earlier directions.

**A naming note up front:** "4U" overlaps closely with existing job-
search products already operating in this space (Apply4U, Apply4us,
Apply4Me). Fine for a Phase 1 prototype; worth a trademark/domain check
before this goes anywhere near a real launch.

## Palette

| Token | Hex | Use |
|---|---|---|
| `bg` / `surface` | `#FFFFFF` | Base white |
| `ink` | `#111114` | Primary text, dark panels |
| `slate` | `#6B6B72` | Secondary text |
| `line` | `#E4E4E8` | Hairlines (now mostly superseded by `ink/10` — see below) |
| `amber` (DEFAULT) | `#F0A93E` | Filled buttons/badges — always paired with dark `ink` text on top |
| `amber.deep` | `#A8650D` | Amber used AS text/strokes on light backgrounds |
| `amber.soft` | `#FCEACB` | Light tint for badge backgrounds |

**Why two ambers.** `#F0A93E` against white is roughly 2:1 contrast —
fine for a button's fill (the text on top is dark ink, not the amber
itself), but well under WCAG AA's 4.5:1 for actual text or icon strokes.
`amber.deep` is what's used anywhere amber needs to *be* the text
color — links, eyebrow labels, the match-dial stroke.

**Sky colors** (`src/lib/sky-theme.ts`) stay separate from the Tailwind
palette — they feed a raw CSS gradient and inline SVG fills, not
utility classes.

**Punchier CTAs** (`src/lib/cta-styles.ts`, `CTA_SOLID` / `CTA_COMPACT`)
are one shared pair of classes now, used everywhere a "Join"/"Find &
apply" button appears — bigger padding, an amber-tinted glow shadow, and
a hover lift, instead of each button having its own slightly-different
styling.

## The landing page — how the journey works

**Visitors start at the bottom**, `JourneyScene` scrolls there on
mount; the hero section is the last element in the DOM on purpose.

**The sky is one gradient**, not scroll-linked color math — a
`linear-gradient` stretched across the full scrollable height, so
scrolling just reveals a different slice of the same gradient rather
than animating a color.

**The balloon's position is measured, not guessed.** Earlier versions
used a hardcoded `bottom` offset, which is what let it clip off the top
of the screen — a `bottom`-anchored element's *top* edge depends on its
own height, which varies by viewport width, so a fixed vh guess
couldn't account for that reliably. The current version instead:
- Centers using framer-motion's own `x`/`y` percentage transforms
  (`left: 50%`, `x: "-50%"`, `y: "-50%"`) combined with an animated
  `top` value — `y: "-50%"` keeps the balloon's actual *center* on
  that `top` value regardless of its rendered size, which is what
  guarantees it can't clip at the top anymore. (Using a raw CSS
  `transform: translate(...)` string instead would have silently
  conflicted with framer's own transform handling for the balloon's
  rotation wobble — they have to go through the same system.)
- Measures the hero heading's actual on-screen position via
  `getBoundingClientRect()` on mount (`Balloon.tsx`'s `startAboveRef`),
  and starts the balloon a fixed pixel clearance above that — adaptive
  to the real rendered text height rather than a hardcoded vh guess.
- Ends at `top: 50vh` exactly — dead-center of the viewport at arrival.
- The arrival section's content is split top/bottom (`justify-between`
  across a full `min-h-screen` section) instead of centered, so the
  badge+headline sit near the top of the screen and the paragraph+CTA
  sit near the bottom — leaving the vertical middle clear for the
  balloon instead of both wanting the same space.

**Content beats, bottom to top:** hero (start) → discover roles →
tailor CV → track applications → who we are → fireworks/hired
(arrival).

**Messages are actual cloud shapes now** (`CloudMessage.tsx`) — layered
SVG circles behind a base ellipse, not a rounded rectangle with corner
accents. Text sits in generous padding within the shape's flattest,
roomiest area so it stays clear of the bumpy top edge.

**Fireworks** got denser and more varied — six bursts instead of five,
mixed white/amber, spark dots at each line's tip, a small center flash —
rather than one repeated small pattern.

**The glass bottom bar** is a stronger blur, higher white opacity, and
an upward-cast shadow using the sky's own dark tone (not a generic grey
shadow), with refined `ink/10` dividers instead of the flatter `line`
grey — meant to read as an elevated glass panel rather than a flat bar.

## The dashboard and auth pages now share this language too

- **Dashboard** (`AppShell.tsx`): a pale gradient tint of the sky
  (`#EAF6FF` → white) instead of flat white, and job/CV cards are now
  floating white rounded cards (`rounded-2xl`, soft shadow) instead of
  a hairline-divider list — same "cards on a sky" idea as the landing
  page's clouds, scaled down for a working, information-dense UI. This
  is intentionally *not* the full saturated gradient or literal cloud
  shapes — a dashboard needs to stay legible for actual daily use.
- **Auth pages** (`AuthCard.tsx`): the card itself stays plain white
  for form legibility, but now floats on the same light-to-mid sky-blue
  gradient as the landing page, rather than sitting on flat white.

## Honesty notes

- The balloon, mountain, and cloud shapes are original, simplified SVGs
  I approximated — not traced from any reference imagery. A designer's
  actual artwork would drop into the same elements without touching the
  surrounding motion/layout code.
- I still can't visually test scroll timing in a live browser. The
  balloon's measured clearance and each section's `min-h` values are
  reasonable, not verified-perfect — `CLEARANCE_PX` in `Balloon.tsx` is
  the first number to adjust if it's still too close to the text.
- `CloudMessage`'s cloud shape uses `preserveAspectRatio="slice"` so it
  crops rather than distorts if a message ends up with unusually long
  body text — worth knowing if a future message's copy is much longer
  than the current ones.

## Addendum — search, onboarding, and EEO data

**Search stayed a plain GET form on purpose.** `GlassSearchBar`'s form
posts to `/jobs` as a normal URL with query params, not a client-side
fetch — no JS required, and results are bookmarkable/shareable as an
ordinary link.

**Browsing is public; applying is the auth gate.** `/jobs` and
`/jobs/[jobId]` are outside `middleware.ts`'s protected prefixes on
purpose — a visitor can search and read about a role with no account.
The "Improve resume, write a cover letter & apply" button on the detail
page is where the gate actually sits, and it carries the job's id
through `/signup?next=<jobId>` so onboarding can route back to that
specific job instead of dropping the visitor on a generic dashboard.

**The EEO step got extra scrutiny, not less.** It's a genuinely standard
feature — every major ATS (Greenhouse, Workday, iCIMS) asks these same
questions — so it's built for real: every field defaults to "Prefer not
to say," and the framing matches how real EEO self-ID forms are legally
required to state that answering is voluntary. What's explicitly *not*
production-ready is the storage: this data currently lives in the same
short-lived onboarding cookie as everything else, which is fine for
demoing the flow but wrong for anything real. `prisma/schema.prisma`
keeps `EeoResponse` as its own model, separate from `Profile`, so a real
implementation can put tighter access controls and encryption on it
without that being a later migration.

## Addendum — FlowFRU rebrand and the 3-column dashboard

**Palette:** amber and pink are gone. One accent now — `sky` (`#2E8FE0`,
same two-shade DEFAULT/deep pattern as before for the same contrast
reason: DEFAULT is a button fill paired with dark text, `deep` is for
anywhere blue needs to actually be legible text against white).

**"Wind" is one component, used three times, not a texture.**
`WindLines.tsx` is a pair of soft flowing curves — it appears in the CV
panel and empty states, nowhere else. The temptation with a "wind"
theme is decorative clutter everywhere; the restraint principle from
every earlier design pass in this project still applies here.

**No emojis, no logos that don't exist.** `CompanyBadge` is a plain
typographic monogram (initials on a deterministic-but-varied blue
shade) rather than a placeholder icon or emoji — a real logo pipeline
is a later problem, and a generic briefcase icon would have read as
more "template" than a plain, confident set of initials does.

**The match-score dial's empty state is new, and matters.** Every
discovered posting starts with `matchScore: 0` (no CV uploaded yet). A
score of literal zero rendered the normal way would read as "0%
match" — a bad match — rather than "not scored." `MatchDial` now
special-cases zero into a dashed, unfilled ring with "add CV" instead
of "match," so an absent score never looks like a negative one.

**"Recommended" is visible but disabled, not hidden.** The job board's
filter tabs show both "Most recent" (active) and "Recommended"
(grayed out, `cursor-not-allowed`, with a tooltip explaining why) —
telling the person the feature exists and what unlocks it, rather than
pretending it isn't planned.

**Scope boundary, stated plainly:** the balloon-journey landing page's
actual copy ("Job hunting is exhausting...") and structure are
unchanged this round — only its color tokens were updated so nothing
clashes with the new palette. Reworking that page's content for the
FlowFRU/aerospace framing is a reasonable next step, not something
folded into this pass.
