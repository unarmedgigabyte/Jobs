import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

globalThis.React = React;

import { JobBoard } from "../src/components/dashboard/JobBoard";
import { JobBoardDetail } from "../src/components/dashboard/JobBoardDetail";
import { FreshnessBadge } from "../src/components/jobs/FreshnessBadge";
import { extractStructuredJobSections } from "../src/lib/job-description";
import { extractYearsOfExperience } from "../src/lib/sectors";
import type { TableRow } from "../src/lib/db-types";
import {
  computeFreshnessVerdict,
  FRESH_MAX_AGE_DAYS,
} from "../src/lib/discovery/freshness";
import {
  mapJobPostingRow,
  mapJobPostingRowAt,
  mapJobPostingSummaryRowAt,
} from "../src/lib/public-jobs";

function makeDbJobRow(
  overrides: Partial<TableRow<"job_postings">> = {}
): TableRow<"job_postings"> {
  const nowIso = new Date().toISOString();
  return {
    id: "job-87-1",
    source: "greenhouse",
    source_url: "https://boards.greenhouse.io/acme/jobs/1",
    title: "Data Engineer",
    company: "Acme Corp",
    location: "Mexico City, Mexico",
    country_code: "MX",
    workplace_type: "hybrid",
    employment_type: "Full-time",
    hub: "cdmx",
    sector: "data",
    required_skills: ["SQL", "Python"],
    raw_text: "<p>Build data pipelines.</p>",
    posted_at: nowIso,
    first_seen_at: nowIso,
    last_seen_at: nowIso,
    status: "active",
    freshness_verdict: "fresh",
    itar_restricted: false,
    requires_citizenship: [],
    experience_years: null,
    submitted_by_user_id: null,
    created_at: nowIso,
    updated_at: nowIso,
    ...overrides,
  };
}

test("Slice 1: Freshness Verdict computes dynamically at read time from posted_at ?? first_seen_at with <=7d Fresh, 8-21d none, >21d Stale", () => {
  assert.equal(FRESH_MAX_AGE_DAYS, 7);

  const now = new Date("2026-12-07T12:00:00.000Z");
  const daysAgo = (d: number) =>
    new Date(now.getTime() - d * 24 * 60 * 60 * 1000).toISOString();

  // Older posted_at (25d) must NOT be masked by today's first_seen_at at ingest time
  assert.equal(
    computeFreshnessVerdict({
      postedAt: daysAgo(25),
      firstSeenAt: daysAgo(0),
      lastSeenAt: daysAgo(0),
      now,
    }),
    "stale"
  );

  // Read-time mapping: <= 7d => "fresh"
  const freshRow = makeDbJobRow({
    posted_at: daysAgo(5),
    first_seen_at: daysAgo(5),
    last_seen_at: daysAgo(0),
    freshness_verdict: "fresh",
  });
  assert.equal(mapJobPostingRowAt(freshRow, now).freshnessVerdict, "fresh");

  // Read-time mapping: 8-21d => undefined (no badge rendered)
  const midRow = makeDbJobRow({
    posted_at: daysAgo(12),
    first_seen_at: daysAgo(0), // ingested today, posted 12d ago
    last_seen_at: daysAgo(0),
    freshness_verdict: "fresh", // stale DB value from ingest
  });
  const mappedMid = mapJobPostingRowAt(midRow, now);
  assert.equal(mappedMid.freshnessVerdict, undefined);
  assert.equal(
    renderToStaticMarkup(
      React.createElement(FreshnessBadge, { verdict: mappedMid.freshnessVerdict })
    ),
    ""
  );

  // Read-time mapping: > 21d => "stale" even if DB row still says "fresh"
  const oldRow = makeDbJobRow({
    posted_at: daysAgo(22),
    first_seen_at: daysAgo(1),
    last_seen_at: daysAgo(0),
    freshness_verdict: "fresh",
  });
  assert.equal(mapJobPostingSummaryRowAt(oldRow, now).freshnessVerdict, "stale");

  // Read-time mapping: posted_at null falls back to first_seen_at
  const nullPostedOldRow = makeDbJobRow({
    posted_at: null,
    first_seen_at: daysAgo(23),
    last_seen_at: daysAgo(0),
    freshness_verdict: "fresh",
  });
  assert.equal(mapJobPostingRowAt(nullPostedOldRow, now).freshnessVerdict, "stale");

  // Read-time mapping: unseen >= 14d => "stale" even if posted 10d ago
  const unseenRow = makeDbJobRow({
    posted_at: daysAgo(10),
    first_seen_at: daysAgo(10),
    last_seen_at: daysAgo(14),
    freshness_verdict: "fresh",
  });
  assert.equal(mapJobPostingRowAt(unseenRow, now).freshnessVerdict, "stale");

  // Preserves restamped and ghost
  const restampedRow = makeDbJobRow({
    posted_at: daysAgo(2),
    first_seen_at: daysAgo(20),
    last_seen_at: daysAgo(0),
    freshness_verdict: "restamped",
  });
  assert.equal(mapJobPostingRowAt(restampedRow, now).freshnessVerdict, "restamped");

  const ghostRow = makeDbJobRow({
    posted_at: daysAgo(190),
    first_seen_at: daysAgo(190),
    last_seen_at: daysAgo(0),
    freshness_verdict: "ghost",
  });
  assert.equal(mapJobPostingRowAt(ghostRow, now).freshnessVerdict, "ghost");
});

test("Slice 2: Role Overview parses EN/ES intro headings into Overview and falls back when <60% coverage or <3 items", () => {
  const enAboutRole = `
    <h3>About the Role</h3>
    <p>We are hiring a Data Engineer to own our core analytics warehouse and streaming ingestion.</p>
    <p>You will partner closely with product and finance stakeholders across Mexico.</p>
    <h3>Requirements</h3>
    <ul>
      <li>3+ years of experience with SQL and Python.</li>
      <li>Experience with dbt and Snowflake.</li>
    </ul>
  `;
  const enSummary = extractStructuredJobSections(enAboutRole);
  assert.equal(enSummary.hasStructuredBullets, true);
  assert.equal(enSummary.sections[0]?.key, "overview");
  assert.equal(enSummary.sections[0]?.title, "Overview");
  assert.equal(enSummary.sections[0]?.bullets.length, 2);

  const esDescPuesto = `
    <h3>Descripción del puesto</h3>
    <p>Buscamos un Analista de Datos para liderar tableros ejecutivos y modelos de negocio.</p>
    <ul>
      <li>Colaborar con equipos de producto y operaciones.</li>
      <li>Automatizar reportes semanales en SQL.</li>
    </ul>
    <h3>Requisitos</h3>
    <ul>
      <li>2+ años de experiencia en SQL y Power BI.</li>
    </ul>
  `;
  const esSummary = extractStructuredJobSections(esDescPuesto);
  assert.equal(esSummary.hasStructuredBullets, true);
  assert.equal(esSummary.sections[0]?.key, "overview");
  assert.ok(esSummary.sections[0]?.bullets.some((b) => b.includes("Analista de Datos")));

  // Fewer than 3 meaningful items -> automatic fallback (hasStructuredBullets: false)
  const sparseJd = `
    <h3>About the Role</h3>
    <p>Short single-paragraph summary of the position.</p>
    <h3>Requirements</h3>
    <ul>
      <li>2+ years of SQL experience.</li>
    </ul>
  `;
  const sparseSummary = extractStructuredJobSections(sparseJd);
  assert.equal(sparseSummary.hasStructuredBullets, false);

  // Unrecognized heading with >40% of non-boilerplate text dropped -> fallback (<60% coverage)
  const lowCoverageJd = `
    <h3>Special Project Context</h3>
    <p>${"This specialized cross-functional initiative spans multiple business units and requires deep domain alignment across regional teams. ".repeat(4)}</p>
    <h3>Requirements</h3>
    <ul>
      <li>SQL</li>
      <li>Python</li>
      <li>dbt</li>
    </ul>
  `;
  const lowCoverageSummary = extractStructuredJobSections(lowCoverageJd);
  assert.equal(lowCoverageSummary.hasStructuredBullets, false);
});

test("Slice 3: Desktop split-pane locks job list scroll independently and bounds detail pane without stretching short descriptions", () => {
  const row = makeDbJobRow({
    id: "split-job-1",
    raw_text: "<p>Short description.</p>",
  });
  const job = mapJobPostingRow(row);

  const boardHtml = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: [job],
      initialSelectedJobId: job.id,
      profiles: [],
      activeProfile: null,
      candidate: null,
      isGuest: true,
    })
  );

  // Split container aligns items to start (no stretch) and bounds height
  assert.ok(boardHtml.includes('data-testid="split-pane-container"'));
  assert.ok(boardHtml.includes("lg:items-start"));
  assert.ok(boardHtml.includes("lg:overflow-hidden"));

  // List column scrolls independently at full bounded height
  assert.ok(boardHtml.includes('data-testid="job-list-scroll-pane"'));
  assert.ok(boardHtml.includes("lg:h-full lg:overflow-y-auto"));

  // Detail wrapper caps at max-h-full instead of forcing lg:h-full stretch
  const detailPaneMatch = boardHtml.match(
    /data-testid="job-detail-scroll-pane"[^>]*class="([^"]*)"/
  );
  assert.ok(detailPaneMatch, "job-detail-scroll-pane should render");
  assert.ok(detailPaneMatch[1].includes("lg:max-h-full"));
  assert.ok(!detailPaneMatch[1].includes("lg:h-full"));

  // Detail card itself uses max-h-full (not h-full) and has an inner overflow-y-auto body
  const detailHtml = renderToStaticMarkup(
    React.createElement(JobBoardDetail, {
      job,
      allJobs: [job],
      onBack: () => {},
      isGuest: true,
    })
  );
  assert.ok(detailHtml.includes("max-h-full"));
  assert.ok(!detailHtml.includes("flex h-full min-w-0 flex-col"));
  assert.ok(detailHtml.includes("min-h-0 flex-1 overflow-y-auto"));
});

test("Slice 4: extractYearsOfExperience rejects degree/vesting/contract/founding false positives, prioritizes Requirements, and evaluates intern/0-yr before numeric fallback", () => {
  // Rejects false positives
  assert.equal(
    extractYearsOfExperience("Requires a 4-year degree in Computer Science or related field."),
    null
  );
  assert.equal(
    extractYearsOfExperience("Includes equity with a 4-year vesting schedule and 1-year cliff."),
    null
  );
  assert.equal(
    extractYearsOfExperience("We have been over 15 years in business serving enterprise clients."),
    null
  );
  assert.equal(
    extractYearsOfExperience("This is a 2-year contract role with renewal options."),
    null
  );

  // Prioritizes Requirements over About Us
  assert.equal(
    extractYearsOfExperience(
      "About Us:\nWith 12 years of experience delivering cloud solutions across LATAM.\n\nRequirements:\n- 3+ years of experience with Python and SQL."
    ),
    3
  );

  // Evaluates internship / 0-year signals before general numeric fallback
  assert.equal(
    extractYearsOfExperience("Software Engineering Intern — join our 2-year rotational program."),
    0
  );
  assert.equal(
    extractYearsOfExperience("Becario de Ciencia de Datos — convenio por 1 año."),
    0
  );

  // Mentoring interns in a senior role does NOT override explicit Requirements experience
  assert.equal(
    extractYearsOfExperience(
      "Requirements:\n- 5+ years of experience in backend systems.\nResponsibilities:\n- Mentor interns and junior engineers."
    ),
    5
  );
});



