import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CloudResumeProfile, JobPosting } from "../src/lib/types";
import { JobBoard } from "../src/components/dashboard/JobBoard";
import { DashboardWorkspace } from "../src/components/dashboard/DashboardWorkspace";
import {
  buildCompanyContextJobs,
  createInitialJobSelectionState,
  findJobPostingAcrossSources,
  needsJobPostingDetailFetch,
  resolveSelectedJobPosting,
  selectJobPosting,
  syncSelectedJobSnapshot,
} from "../src/lib/job-feed-selection";
import {
  filterAndScoreDashboardJobs,
  mergePaginatedJobPostings,
} from "../src/lib/dashboard-jobs";
import {
  computeFeedTabCounts,
  filterJobsByFeedTab,
  resolveJobState,
  type FeedJobState,
} from "../src/lib/job-feed-tabs";
import { buildDeterministicCompanyProfile } from "../src/lib/company-profile";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;

function makeJob(overrides: Partial<JobPosting>): JobPosting {
  return {
    id: overrides.id ?? "job-1",
    title: overrides.title ?? "Senior Data Analyst",
    company: overrides.company ?? "Kavak",
    location: overrides.location ?? "Mexico City, CDMX, Mexico",
    countryCode: overrides.countryCode ?? "MX",
    remote: overrides.remote ?? false,
    workplaceType: overrides.workplaceType ?? "hybrid",
    source: overrides.source ?? "greenhouse:kavak",
    postedAt: overrides.postedAt ?? "2026-12-01T12:00:00.000Z",
    matchScore: overrides.matchScore ?? 0,
    keySkillsMatched: overrides.keySkillsMatched ?? [],
    keySkillsMissing: overrides.keySkillsMissing ?? ["SQL", "dbt"],
    requiredSkills: overrides.requiredSkills ?? ["SQL", "dbt"],
    description: overrides.description ?? "Short summary for Senior Data Analyst.",
    isSummary: overrides.isSummary ?? true,
    sector: overrides.sector ?? "data",
    hub: overrides.hub ?? "cdmx",
    status: overrides.status ?? "active",
    url: overrides.url ?? "https://boards.greenhouse.io/kavak/jobs/1",
    ...overrides,
  };
}

test("Slice 1: createInitialJobSelectionState, findJobPostingAcrossSources, and selectJobPosting capture, replace, and clear snapshots", () => {
  const page1Job = makeJob({ id: "job-p1-1", title: "Analytics Engineer" });
  const savedCrossPageJob = makeJob({
    id: "job-p2-saved",
    title: "Staff Data Scientist",
    isLiked: true,
  });
  const page2Job = makeJob({ id: "job-p2-1", title: "ML Engineer", company: "Clip" });

  // Initial selection finds a Job Posting from page 1 jobs or savedJobs
  const fromPage1 = createInitialJobSelectionState("job-p1-1", [page1Job], [savedCrossPageJob]);
  assert.equal(fromPage1.selectedId, "job-p1-1");
  assert.equal(fromPage1.selectedJobSnapshot?.title, "Analytics Engineer");

  const fromSaved = createInitialJobSelectionState("job-p2-saved", [page1Job], [savedCrossPageJob]);
  assert.equal(fromSaved.selectedId, "job-p2-saved");
  assert.equal(fromSaved.selectedJobSnapshot?.title, "Staff Data Scientist");

  const missingInitial = createInitialJobSelectionState("unknown-id", [page1Job], [savedCrossPageJob]);
  assert.equal(missingInitial.selectedId, null);
  assert.equal(missingInitial.selectedJobSnapshot, null);

  // Unified fallback priority: filteredJobs -> allLoadedJobs -> jobDetailCache -> selectedJobSnapshot
  const filteredVariant = makeJob({ id: "job-p1-1", title: "From Filtered", matchScore: 88 });
  const loadedVariant = makeJob({ id: "job-p1-1", title: "From Loaded", matchScore: 72 });
  const cachedDetailVariant = makeJob({
    id: "job-p1-1",
    title: "From Cache",
    description: "Full cached description",
    descriptionHtml: "<p>Full cached description</p>",
    isSummary: false,
  });
  const snapshotVariant = makeJob({ id: "job-p1-1", title: "From Snapshot" });

  assert.equal(
    findJobPostingAcrossSources("job-p1-1", {
      filteredJobs: [filteredVariant],
      allLoadedJobs: [loadedVariant],
      jobDetailCache: { "job-p1-1": cachedDetailVariant },
      selectedJobSnapshot: snapshotVariant,
    })?.title,
    "From Filtered"
  );
  assert.equal(
    findJobPostingAcrossSources("job-p1-1", {
      filteredJobs: [],
      allLoadedJobs: [loadedVariant],
      jobDetailCache: { "job-p1-1": cachedDetailVariant },
      selectedJobSnapshot: snapshotVariant,
    })?.title,
    "From Loaded"
  );
  assert.equal(
    findJobPostingAcrossSources("job-p1-1", {
      filteredJobs: [],
      allLoadedJobs: [],
      jobDetailCache: { "job-p1-1": cachedDetailVariant },
      selectedJobSnapshot: snapshotVariant,
    })?.title,
    "From Cache"
  );
  assert.equal(
    findJobPostingAcrossSources("job-p1-1", {
      filteredJobs: [],
      allLoadedJobs: [],
      jobDetailCache: {},
      selectedJobSnapshot: snapshotVariant,
    })?.title,
    "From Snapshot"
  );
  // Snapshot must NOT match a different Job Posting ID
  assert.equal(
    findJobPostingAcrossSources("job-other", {
      filteredJobs: [],
      allLoadedJobs: [],
      jobDetailCache: {},
      selectedJobSnapshot: snapshotVariant,
    }),
    null
  );

  // Selecting another Job Posting replaces the pinned snapshot cleanly
  const selectedFirst = selectJobPosting("job-p1-1", {
    filteredJobs: [page1Job],
    allLoadedJobs: [page1Job],
    jobDetailCache: {},
    selectedJobSnapshot: null,
  });
  assert.equal(selectedFirst.selectedId, "job-p1-1");
  assert.equal(selectedFirst.selectedJobSnapshot?.id, "job-p1-1");

  const selectedSecond = selectJobPosting("job-p2-1", {
    filteredJobs: [page2Job],
    allLoadedJobs: [page2Job],
    jobDetailCache: {},
    selectedJobSnapshot: selectedFirst.selectedJobSnapshot,
  });
  assert.equal(selectedSecond.selectedId, "job-p2-1");
  assert.equal(selectedSecond.selectedJobSnapshot?.id, "job-p2-1");
  assert.equal(selectedSecond.selectedJobSnapshot?.company, "Clip");

  // Explicitly closing the panel clears both selectedId and selectedJobSnapshot
  const closed = selectJobPosting(null, {
    filteredJobs: [page2Job],
    allLoadedJobs: [page2Job],
    jobDetailCache: {},
    selectedJobSnapshot: selectedSecond.selectedJobSnapshot,
  });
  assert.equal(closed.selectedId, null);
  assert.equal(closed.selectedJobSnapshot, null);
});

test("Slice 2: pinned Job Posting stays resolved with full description and live Match Score across pagination, page size, search/filters, and feed tab switches", () => {
  const activeResume: CloudResumeProfile = {
    id: "res-1",
    name: "Analytics Resume",
    targetRole: "Senior Data Analyst",
    content: "Senior Data Analyst experienced with SQL, Python, dbt, and Looker in Mexico City.",
    parsedSkills: ["SQL", "Python", "dbt", "Looker"],
    isActive: true,
    isMaster: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  const page1Selected = makeJob({
    id: "job-p1-pinned",
    title: "Senior Data Analyst",
    company: "Kavak",
    location: "Mexico City, CDMX, Mexico",
    sector: "data",
    requiredSkills: ["SQL", "Python", "dbt"],
    description: "Short summary for Kavak Senior Data Analyst...",
    isSummary: true,
  });
  const page1Other = makeJob({
    id: "job-p1-2",
    title: "BI Analyst",
    company: "Clip",
    sector: "data",
  });
  const page2Job = makeJob({
    id: "job-p2-1",
    title: "Backend Engineer",
    company: "Nu Mexico",
    sector: "tech",
    requiredSkills: ["Go", "Kubernetes"],
  });
  const externalJob = makeJob({
    id: "job-ext-1",
    title: "External Analytics Lead",
    company: "Stripe",
    source: "extension",
    isExternal: true,
  });

  // 1. User selects a summary Job Posting on Page 1
  const page1Filtered = filterAndScoreDashboardJobs([page1Selected, page1Other], {
    activeProfile: activeResume,
  });
  let selection = selectJobPosting("job-p1-pinned", {
    filteredJobs: page1Filtered,
    allLoadedJobs: [page1Selected, page1Other],
    jobDetailCache: {},
    selectedJobSnapshot: null,
  });
  assert.equal(
    needsJobPostingDetailFetch(selection, {
      allLoadedJobs: [page1Selected, page1Other],
      jobDetailCache: {},
    }),
    true,
    "Summary Job Posting should trigger on-demand detail fetch"
  );

  // 2. User navigates to Page 2 BEFORE the full-description fetch resolves
  const page2Loaded = [page2Job];
  const page2Filtered = filterAndScoreDashboardJobs(page2Loaded, {
    activeProfile: activeResume,
  });
  assert.equal(
    needsJobPostingDetailFetch(selection, {
      allLoadedJobs: page2Loaded,
      jobDetailCache: {},
    }),
    true,
    "Detail fetch requirement must stay true via selectedJobSnapshot even after Page 2 replaces pageJobs"
  );

  // 3. On-demand full description arrives from /api/jobs/job-p1-pinned while on Page 2
  const fullDetail = makeJob({
    ...page1Selected,
    description: "Full description: own SQL, Python, and dbt models for Kavak.",
    descriptionHtml: "<h2>Role</h2><p>Own SQL, Python, and dbt models for Kavak.</p>",
    isSummary: false,
    isLiked: undefined,
    isApplied: undefined,
  });
  const detailCache: Record<string, JobPosting> = {
    "job-p1-pinned": fullDetail,
  };
  selection = syncSelectedJobSnapshot(selection, fullDetail);
  assert.equal(
    needsJobPostingDetailFetch(selection, {
      allLoadedJobs: page2Loaded,
      jobDetailCache: detailCache,
    }),
    false,
    "Once detail cache is hydrated, no further detail fetch is needed"
  );

  // 4. Resolved pinned Job Posting on Page 2 retains full description + live Match Score
  const resolvedOnPage2 = resolveSelectedJobPosting(selection, {
    filteredJobs: page2Filtered,
    allLoadedJobs: page2Loaded,
    jobDetailCache: detailCache,
    isGuest: false,
    activeProfile: activeResume,
  });
  assert.ok(resolvedOnPage2, "Pinned Job Posting must remain open on Page 2");
  assert.equal(resolvedOnPage2.id, "job-p1-pinned");
  assert.equal(resolvedOnPage2.isSummary, false);
  assert.ok(resolvedOnPage2.descriptionHtml?.includes("Own SQL, Python, and dbt models"));
  assert.ok(resolvedOnPage2.matchScore > 0, "Pinned Job Posting must stay dynamically scored");

  // 5. Changing page size (e.g. 25 -> 50) or applying search/filters that return 0 matching rows keeps it pinned
  const emptyFiltered = filterAndScoreDashboardJobs(page2Loaded, {
    searchQuery: "nonexistent-role-xyz",
    activeSector: "tech",
    activeProfile: activeResume,
  });
  assert.equal(emptyFiltered.length, 0);
  const resolvedUnderSearchFilter = resolveSelectedJobPosting(selection, {
    filteredJobs: emptyFiltered,
    allLoadedJobs: page2Loaded,
    jobDetailCache: detailCache,
    isGuest: false,
    activeProfile: activeResume,
  });
  assert.equal(resolvedUnderSearchFilter?.id, "job-p1-pinned");
  assert.equal(resolvedUnderSearchFilter?.isSummary, false);

  // 6. Switching across feed tabs (Liked, Applied, External) keeps the pinned Job Posting open
  const loadedWithExternal = mergePaginatedJobPostings(page2Loaded, [externalJob]);
  for (const tab of ["recommended", "liked", "applied", "external"] as const) {
    const tabFiltered = filterJobsByFeedTab(loadedWithExternal, tab);
    const resolvedOnTab = resolveSelectedJobPosting(selection, {
      filteredJobs: tabFiltered,
      allLoadedJobs: loadedWithExternal,
      jobDetailCache: detailCache,
      isGuest: false,
      activeProfile: activeResume,
    });
    assert.equal(
      resolvedOnTab?.id,
      "job-p1-pinned",
      `Pinned Job Posting must remain open when switching to ${tab} tab`
    );
    assert.ok(resolvedOnTab?.descriptionHtml?.includes("Kavak"));
  }
});

test("Slice 3: actions on a pinned Job Posting from a previous page preserve state, update tabs/counts, and keep Company tab context intact", () => {
  const page1Pinned = makeJob({
    id: "job-p1-action",
    title: "Principal Analytics Engineer",
    company: "Kavak",
    isLiked: true,
    likedAt: "2026-12-01T10:00:00.000Z",
    isApplied: false,
    isSummary: true,
  });
  const page2Only = makeJob({
    id: "job-p2-other",
    title: "Platform Engineer",
    company: "Clip",
  });

  // Select on Page 1, then hydrate public detail (which omits user-specific isLiked)
  let selection = selectJobPosting("job-p1-action", {
    filteredJobs: [page1Pinned],
    allLoadedJobs: [page1Pinned],
    jobDetailCache: {},
    selectedJobSnapshot: null,
  });
  const publicDetail = makeJob({
    ...page1Pinned,
    description: "Full Kavak role description with dbt & Airflow.",
    descriptionHtml: "<p>Full Kavak role description with dbt &amp; Airflow.</p>",
    isSummary: false,
    isLiked: undefined,
    likedAt: undefined,
    isApplied: undefined,
    appliedAt: undefined,
  });
  const jobDetailCache: Record<string, JobPosting> = {
    "job-p1-action": publicDetail,
  };
  selection = syncSelectedJobSnapshot(selection, publicDetail);

  // Navigate to Page 2 where page1Pinned is absent from pageJobs and retainedSpecialJobs
  const page2Jobs = [page2Only];
  const resolved = resolveSelectedJobPosting(selection, {
    filteredJobs: page2Jobs,
    allLoadedJobs: page2Jobs,
    jobDetailCache,
  });
  assert.ok(resolved);
  assert.equal(
    resolved.isLiked,
    true,
    "Pinned Job Posting must preserve isLiked metadata even after public detail hydration"
  );

  // Like / Mark Applied mutation resolves target via unified fallback chain
  const mutationTarget = findJobPostingAcrossSources("job-p1-action", {
    filteredJobs: page2Jobs,
    allLoadedJobs: page2Jobs,
    jobDetailCache,
    selectedJobSnapshot: selection.selectedJobSnapshot,
  });
  assert.ok(mutationTarget, "Mutation target must resolve for pinned cross-page Job Posting");
  assert.equal(
    mutationTarget.isLiked,
    true,
    "Mutation target must preserve user-specific isLiked state from snapshot when merging public detail cache"
  );

  const stateMap = new Map<string, FeedJobState>([
    [
      "job-p1-action",
      {
        isLiked: true,
        likedAt: "2026-12-01T10:00:00.000Z",
        isApplied: true,
        appliedAt: "2026-12-02T09:00:00.000Z",
      },
    ],
  ]);

  // Retaining mutated target into retainedSpecialJobs updates tab counts and Applied tab immediately
  const retainedSpecialJobs = mergePaginatedJobPostings([], [mutationTarget]);
  const allLoadedAfterAction = mergePaginatedJobPostings(page2Jobs, retainedSpecialJobs);
  const counts = computeFeedTabCounts(allLoadedAfterAction, stateMap);
  assert.equal(counts.liked, 1);
  assert.equal(counts.applied, 1);

  // On Recommended tab, applied job disappears from left list, yet remains pinned on the right
  const recommendedFiltered = filterJobsByFeedTab(allLoadedAfterAction, "recommended", stateMap);
  assert.equal(recommendedFiltered.some((j) => j.id === "job-p1-action"), false);
  const stillPinned = resolveSelectedJobPosting(selection, {
    filteredJobs: recommendedFiltered,
    allLoadedJobs: allLoadedAfterAction,
    jobDetailCache,
  });
  assert.equal(stillPinned?.id, "job-p1-action");
  assert.equal(resolveJobState(stillPinned!, stateMap).isApplied, true);

  // Company tab context includes the pinned Job Posting even when current page has 0 jobs from Kavak
  const companyJobs = buildCompanyContextJobs(page2Jobs, resolved);
  const companyProfile = buildDeterministicCompanyProfile(
    resolved.company,
    companyJobs,
    resolved.id
  );
  assert.equal(companyProfile.openRoleCount, 1);
  assert.equal(companyProfile.companyName, "Kavak");
});

test("Slice 4: JobBoard and DashboardWorkspace SSR keep cross-page pinned Job Posting open under search/tab switches and synchronize split-screen layout", () => {
  const page2Job = makeJob({
    id: "job-p2-visible",
    title: "Backend Go Engineer",
    company: "Clip",
    sector: "tech",
  });
  const pinnedFromPage1 = makeJob({
    id: "job-p1-pinned-ssr",
    title: "Lead Analytics Engineer",
    company: "Kavak",
    description: "Own end-to-end dbt and Snowflake modeling for Kavak LatAm.",
    descriptionHtml:
      "<h3>Role Scope</h3><p>Own end-to-end dbt and Snowflake modeling for Kavak LatAm.</p>",
    isSummary: false,
    isLiked: true,
  });

  // JobBoard keeps pinned cross-page Job Posting open even when search query matches 0 rows and External tab is active
  const boardHtml = renderToStaticMarkup(
    React.createElement(JobBoard, {
      jobs: [page2Job],
      savedJobs: [pinnedFromPage1],
      initialSelectedJobId: "job-p1-pinned-ssr",
      initialFeedTab: "external",
      initialSearchQuery: "no-such-match-xyz",
      isGuest: false,
    })
  );
  assert.ok(
    boardHtml.includes('data-testid="job-detail-card"'),
    "Expected pinned Job Posting detail card to stay mounted across tab/search mismatch"
  );
  assert.ok(boardHtml.includes("Lead Analytics Engineer"));
  assert.ok(boardHtml.includes("Own end-to-end dbt and Snowflake modeling for Kavak LatAm."));

  // DashboardWorkspace opens split-screen (hiding CvPanel) for cross-page initialJobId in savedJobs
  const workspaceOpenHtml = renderToStaticMarkup(
    React.createElement(DashboardWorkspace, {
      jobs: [page2Job],
      savedJobs: [pinnedFromPage1],
      fullName: "Ana Morales",
      initialProfiles: [],
      initialActiveProfileId: null,
      initialJobId: "job-p1-pinned-ssr",
      isGuest: false,
    })
  );
  assert.ok(
    workspaceOpenHtml.includes('data-testid="job-detail-card"'),
    "DashboardWorkspace must render pinned detail panel when initialJobId is in savedJobs"
  );
  assert.equal(
    workspaceOpenHtml.includes("Your Resumes"),
    false,
    "DashboardWorkspace must hide CvPanel while split-screen detail panel is open"
  );

  // DashboardWorkspace restores default right-hand CvPanel when no Job Posting is selected
  const workspaceClosedHtml = renderToStaticMarkup(
    React.createElement(DashboardWorkspace, {
      jobs: [page2Job],
      savedJobs: [pinnedFromPage1],
      fullName: "Ana Morales",
      initialProfiles: [],
      initialActiveProfileId: null,
      initialJobId: null,
      isGuest: false,
    })
  );
  assert.equal(workspaceClosedHtml.includes('data-testid="job-detail-card"'), false);
  assert.ok(
    workspaceClosedHtml.includes("lg:grid-cols-[1fr_320px]"),
    "DashboardWorkspace must restore default 2-column workspace layout when closed"
  );

  // Wiring check: JobBoard wires selectedJobSnapshot & unified fallback selection helpers
  const boardSource = readFileSync(
    join(process.cwd(), "src/components/dashboard/JobBoard.tsx"),
    "utf8"
  );
  assert.ok(boardSource.includes("selectedJobSnapshot"));
  assert.ok(boardSource.includes("resolveSelectedJobPosting"));
  assert.ok(boardSource.includes("findJobPostingAcrossSources"));
  assert.ok(boardSource.includes("selectJobPosting"));
  assert.ok(boardSource.includes("needsJobPostingDetailFetch"));
  assert.ok(boardSource.includes("syncSelectedJobSnapshot"));
  assert.ok(boardSource.includes("buildCompanyContextJobs"));
});
