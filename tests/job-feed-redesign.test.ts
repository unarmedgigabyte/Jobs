import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDescriptionSnippet,
  formatRelativePostedDate,
  inferJobEmploymentType,
  normalizeEmploymentType,
} from "../src/lib/job-feed-format";

test("buildDescriptionSnippet strips HTML and truncates cleanly on word boundary with isTruncated flag", () => {
  const shortDesc = "<p>Build <strong>SQL</strong> dashboards in Mexico City.</p>";
  const shortResult = buildDescriptionSnippet(shortDesc, 160);
  assert.equal(shortResult.isTruncated, false);
  assert.equal(shortResult.snippet, "Build SQL dashboards in Mexico City.");
  assert.equal(shortResult.fullText, "Build SQL dashboards in Mexico City.");

  const longDesc =
    "<p>Join our Mexico City Data &amp; Analytics team to design scalable dbt pipelines, mentor junior analysts, partner with fintech product squads, and deliver executive Power BI reporting across Latin America every week.</p>";
  const longResult = buildDescriptionSnippet(longDesc, 110);
  assert.equal(longResult.isTruncated, true);
  assert.ok(longResult.snippet.length <= 114);
  assert.ok(longResult.snippet.endsWith("…"));
  assert.ok(!longResult.snippet.includes("<p>"));
  assert.ok(longResult.fullText.includes("Latin America every week."));
});

test("formatRelativePostedDate formats ISO timestamps into compact LinkedIn-style relative dates", () => {
  const ref = new Date("2026-04-20T12:00:00Z");
  assert.equal(formatRelativePostedDate("2026-04-20T09:00:00Z", ref), "3h ago");
  assert.equal(formatRelativePostedDate("2026-04-19T12:00:00Z", ref), "1d ago");
  assert.equal(formatRelativePostedDate("2026-04-15T12:00:00Z", ref), "5d ago");
  assert.equal(formatRelativePostedDate("2026-04-06T12:00:00Z", ref), "2w ago");
  assert.equal(formatRelativePostedDate("2026-02-15T12:00:00Z", ref), "2mo ago");
  assert.equal(formatRelativePostedDate("", ref), "Recently");
});

test("normalizeEmploymentType and inferJobEmploymentType normalize English and Spanish values", () => {
  assert.equal(normalizeEmploymentType("Full-time"), "full_time");
  assert.equal(normalizeEmploymentType("Tiempo completo"), "full_time");
  assert.equal(normalizeEmploymentType("Part-Time"), "part_time");
  assert.equal(normalizeEmploymentType("Medio tiempo"), "part_time");
  assert.equal(normalizeEmploymentType("Contract"), "contract");
  assert.equal(normalizeEmploymentType("Freelance"), "contract");
  assert.equal(normalizeEmploymentType("Internship"), "internship");
  assert.equal(normalizeEmploymentType("Becario"), "internship");

  assert.equal(
    inferJobEmploymentType({
      title: "Data Analyst Intern",
      employmentType: undefined,
      description: "",
    }),
    "internship"
  );
  assert.equal(
    inferJobEmploymentType({
      title: "Senior Data Engineer",
      employmentType: "Contract",
      description: "",
    }),
    "contract"
  );
  assert.equal(
    inferJobEmploymentType({
      title: "Senior Data Analyst",
      employmentType: undefined,
      description: "Full-time position in CDMX.",
    }),
    "full_time"
  );
});

import { getMatchScoreVisual } from "../src/lib/match-score-visual";

test("getMatchScoreVisual maps 0-100 Match Scores smoothly across red, orange, amber, and green bands", () => {
  // No resume / unscored state
  const unscored = getMatchScoreVisual(0, { hasResume: false });
  assert.equal(unscored.hasScore, false);
  assert.equal(unscored.tier, "unscored");
  assert.equal(unscored.displayValue, "—");

  // Scored 0 (with resume) still displays 0 in red band
  const zeroScored = getMatchScoreVisual(0, { hasResume: true });
  assert.equal(zeroScored.hasScore, true);
  assert.equal(zeroScored.tier, "low");
  assert.equal(zeroScored.displayValue, "0");

  // Band transitions: low (red) -> fair (orange) -> good (amber) -> strong (green) -> excellent (deep green)
  const low = getMatchScoreVisual(28);
  const fair = getMatchScoreVisual(52);
  const good = getMatchScoreVisual(68);
  const strong = getMatchScoreVisual(82);
  const excellent = getMatchScoreVisual(95);

  assert.equal(low.tier, "low");
  assert.equal(fair.tier, "fair");
  assert.equal(good.tier, "good");
  assert.equal(strong.tier, "strong");
  assert.equal(excellent.tier, "excellent");

  // Distinct visual colors progressing from red to green
  assert.notEqual(low.strokeColor, fair.strokeColor);
  assert.notEqual(fair.strokeColor, good.strokeColor);
  assert.notEqual(good.strokeColor, strong.strokeColor);
  assert.equal(low.strokeColor.toLowerCase(), "#ef4444");
  assert.equal(strong.strokeColor.toLowerCase(), "#10b981");
  assert.equal(excellent.strokeColor.toLowerCase(), "#059669");

  // Clamping out-of-range values
  assert.equal(getMatchScoreVisual(142).score, 100);
  assert.equal(getMatchScoreVisual(-12, { hasResume: true }).score, 0);
});

import { buildDeterministicCompanyProfile } from "../src/lib/company-profile";
import type { JobPosting } from "../src/lib/types";

function makeFeedJob(overrides: Partial<JobPosting>): JobPosting {
  return {
    id: overrides.id ?? "job_1",
    title: overrides.title ?? "Data Analyst",
    company: overrides.company ?? "Kavak",
    location: overrides.location ?? "Mexico City, CDMX, Mexico",
    countryCode: overrides.countryCode ?? "MX",
    remote: overrides.remote ?? false,
    workplaceType: overrides.workplaceType ?? "hybrid",
    employmentType: overrides.employmentType,
    source: overrides.source ?? "greenhouse",
    postedAt: overrides.postedAt ?? "2026-04-18T10:00:00Z",
    matchScore: overrides.matchScore ?? 0,
    keySkillsMatched: overrides.keySkillsMatched ?? [],
    keySkillsMissing: overrides.keySkillsMissing ?? [],
    requiredSkills: overrides.requiredSkills ?? [],
    description: overrides.description ?? "Work with SQL and Python.",
    url: overrides.url ?? "https://boards.greenhouse.io/kavak/jobs/101",
    sector: overrides.sector ?? "data",
    hub: overrides.hub,
    status: overrides.status ?? "active",
    experienceYears: overrides.experienceYears,
    itarRestricted: overrides.itarRestricted ?? false,
  };
}

test("buildDeterministicCompanyProfile aggregates locations, active Sectors, deterministic links, and other open Job Postings with zero AI calls", () => {
  const jobs: JobPosting[] = [
    makeFeedJob({
      id: "k1",
      title: "Senior Data Analyst",
      company: "Kavak",
      location: "Mexico City, CDMX, Mexico",
      countryCode: "MX",
      sector: "data",
      workplaceType: "hybrid",
      employmentType: "Full-time",
      url: "https://boards.greenhouse.io/kavak/jobs/101",
      status: "active",
    }),
    makeFeedJob({
      id: "k2",
      title: "Backend Software Engineer",
      company: "kavak ",
      location: "Guadalajara, Jalisco, Mexico",
      countryCode: "MX",
      sector: "tech",
      workplaceType: "remote",
      remote: true,
      employmentType: "Full-time",
      url: "https://boards.greenhouse.io/kavak/jobs/202",
      status: "active",
    }),
    makeFeedJob({
      id: "k3",
      title: "BI Analyst",
      company: "Kavak",
      location: "Mexico City, CDMX, Mexico",
      countryCode: "MX",
      sector: "data",
      workplaceType: "hybrid",
      url: "https://mx.indeed.com/viewjob?jk=999",
      status: "active",
    }),
    makeFeedJob({
      id: "k_closed",
      title: "Expired Role",
      company: "Kavak",
      location: "Monterrey, NL, Mexico",
      countryCode: "MX",
      sector: "tech",
      status: "closed",
    }),
    makeFeedJob({
      id: "other_co",
      title: "Data Scientist",
      company: "Nu Mexico",
      location: "Mexico City, CDMX, Mexico",
      countryCode: "MX",
      sector: "data",
      url: "https://boards.greenhouse.io/nubank/jobs/555",
      status: "active",
    }),
  ];

  const profile = buildDeterministicCompanyProfile("Kavak", jobs, "k1");

  assert.equal(profile.companyName, "Kavak");
  assert.equal(profile.openRoleCount, 3);
  assert.deepEqual(
    profile.otherOpenJobs.map((j) => j.id),
    ["k2", "k3"]
  );
  assert.deepEqual(
    profile.activeSectors.map((s) => s.id),
    ["data", "tech"]
  );
  assert.equal(profile.observedLocations.length, 2);
  assert.equal(profile.observedLocations[0].location, "Mexico City, CDMX, Mexico");
  assert.equal(profile.observedLocations[0].count, 2);
  assert.equal(profile.observedLocations[0].countryCode, "MX");
  assert.equal(profile.observedLocations[1].location, "Guadalajara, Jalisco, Mexico");
  assert.equal(profile.observedLocations[1].count, 1);

  // Deterministic links: direct ATS board root extracted, website inferred, LinkedIn link built
  assert.equal(profile.links.careersUrl, "https://boards.greenhouse.io/kavak");
  assert.equal(profile.links.websiteUrl, "https://kavak.com");
  assert.ok(profile.links.linkedinUrl.startsWith("https://www.linkedin.com/"));
  assert.ok(!profile.links.careersUrl.includes("indeed.com"));
});

test("buildDeterministicCompanyProfile extracts corporate career root and avoids middleman URLs for website/careers", () => {
  const jobs: JobPosting[] = [
    makeFeedJob({
      id: "b1",
      company: "BBVA Mexico",
      url: "https://bbva.wd3.myworkdayjobs.com/BBVA/job/CDMX/Data-Analyst_123",
    }),
    makeFeedJob({
      id: "h1",
      company: "Remote Corp",
      url: "https://himalayas.app/companies/remote-corp/jobs/engineer",
    }),
  ];

  const bbva = buildDeterministicCompanyProfile("BBVA Mexico", jobs, "b1");
  assert.equal(bbva.links.careersUrl, "https://bbva.wd3.myworkdayjobs.com/BBVA");
  assert.ok(bbva.links.websiteUrl?.startsWith("https://"));

  const remoteCorp = buildDeterministicCompanyProfile("Remote Corp", jobs, "h1");
  assert.equal(remoteCorp.links.careersUrl, null);
  assert.equal(remoteCorp.links.websiteUrl, "https://remotecorp.com");
});

import {
  DEFAULT_FEED_LOCATION,
  extractAvailableCompanies,
  filterAndScoreDashboardJobs,
  isWorldwideLocationQuery,
} from "../src/lib/dashboard-jobs";
import { MEXICO_CITY_LOCATION_OPTION, WORLDWIDE_LOCATION_OPTION } from "../src/lib/location-types";

test("unified Location filter defaults to Mexico City (CDMX + MX remote), excludes middleman boards, and unlocks them only on Worldwide", () => {
  assert.equal(DEFAULT_FEED_LOCATION.label, MEXICO_CITY_LOCATION_OPTION.label);
  assert.equal(isWorldwideLocationQuery("Worldwide"), true);
  assert.equal(isWorldwideLocationQuery("Mexico City, CDMX, Mexico"), false);

  const jobs: JobPosting[] = [
    makeFeedJob({
      id: "cdmx_onsite",
      title: "Senior Data Analyst",
      company: "BBVA Mexico",
      location: "Mexico City, CDMX, Mexico",
      countryCode: "MX",
      hub: "cdmx",
      workplaceType: "hybrid",
      source: "workday:bbva",
      url: "https://bbva.wd3.myworkdayjobs.com/BBVA/job/CDMX/1",
    }),
    makeFeedJob({
      id: "mx_remote",
      title: "Analytics Engineer",
      company: "Nu Mexico",
      location: "Remote - Mexico / LATAM",
      countryCode: "MX",
      hub: "remote_mx_latam",
      remote: true,
      workplaceType: "remote",
      source: "greenhouse:nubank",
      url: "https://boards.greenhouse.io/nubank/jobs/2",
    }),
    makeFeedJob({
      id: "mty_onsite",
      title: "Data Engineer",
      company: "Banorte",
      location: "Monterrey, Nuevo León, Mexico",
      countryCode: "MX",
      hub: "monterrey",
      workplaceType: "onsite",
      source: "successfactors:banorte",
    }),
    makeFeedJob({
      id: "spain_onsite",
      title: "Data Scientist",
      company: "Cabify",
      location: "Madrid, Spain",
      countryCode: "ES",
      hub: "other_mx",
      workplaceType: "hybrid",
      source: "greenhouse:cabify",
    }),
    makeFeedJob({
      id: "himalayas_global",
      title: "Global Remote Data Analyst",
      company: "US Startup",
      location: "Remote - Worldwide",
      countryCode: "US",
      hub: "remote_mx_latam",
      remote: true,
      workplaceType: "remote",
      source: "global-remote:himalayas",
      url: "https://himalayas.app/companies/us-startup/jobs/data-analyst",
    }),
  ];

  // 1. Default Mexico City: includes CDMX + Mexico-eligible remote, excludes Monterrey onsite, Madrid, and Himalayas middleman
  const mexicoCityFeed = filterAndScoreDashboardJobs(jobs, {
    locationQuery: DEFAULT_FEED_LOCATION.label,
    locationOption: DEFAULT_FEED_LOCATION,
    candidate: {
      primaryCitizenship: "MX",
      secondaryCitizenship: null,
      applyScope: "worldwide", // Even if guest has worldwide scope, Mexico City location must exclude Himalayas
      applyCountries: ["MX"],
      hideRestrictedCitizenshipJobs: false,
    },
  });
  assert.deepEqual(
    mexicoCityFeed.map((j) => j.id),
    ["cdmx_onsite", "mx_remote"]
  );

  // 2. Specific city: Monterrey strictly matches Monterrey only
  const mtyFeed = filterAndScoreDashboardJobs(jobs, {
    locationQuery: "Monterrey, Nuevo León, Mexico",
  });
  assert.deepEqual(
    mtyFeed.map((j) => j.id),
    ["mty_onsite"]
  );

  // 3. Country switch: Spain matches Madrid even if candidate's default applyCountries is ["MX"]
  const spainFeed = filterAndScoreDashboardJobs(jobs, {
    locationQuery: "Spain",
    locationOption: {
      id: "country:ES",
      kind: "country",
      label: "Spain",
      city: "",
      region: "",
      countryCode: "ES",
      countryName: "Spain",
    },
    candidate: {
      primaryCitizenship: "MX",
      secondaryCitizenship: null,
      applyScope: "specific",
      applyCountries: ["MX"],
      hideRestrictedCitizenshipJobs: false,
    },
  });
  assert.deepEqual(
    spainFeed.map((j) => j.id),
    ["spain_onsite"]
  );

  // 4. Country switch: Mexico includes CDMX, MX remote, and Monterrey, still excluding Himalayas & Spain
  const mexicoCountryFeed = filterAndScoreDashboardJobs(jobs, {
    locationQuery: "Mexico",
    locationOption: {
      id: "country:MX",
      kind: "country",
      label: "Mexico",
      city: "",
      region: "",
      countryCode: "MX",
      countryName: "Mexico",
    },
  });
  assert.deepEqual(
    mexicoCountryFeed.map((j) => j.id),
    ["cdmx_onsite", "mx_remote", "mty_onsite"]
  );

  // 5. Worldwide: unlocks all geographies including global middleman remote boards
  const worldwideFeed = filterAndScoreDashboardJobs(jobs, {
    locationQuery: WORLDWIDE_LOCATION_OPTION.label,
    locationOption: WORLDWIDE_LOCATION_OPTION,
    candidate: {
      primaryCitizenship: "MX",
      secondaryCitizenship: null,
      applyScope: "specific",
      applyCountries: ["MX"],
      hideRestrictedCitizenshipJobs: false,
    },
  });
  assert.deepEqual(
    worldwideFeed.map((j) => j.id),
    ["cdmx_onsite", "mx_remote", "mty_onsite", "spain_onsite", "himalayas_global"]
  );
});

test("LinkedIn filter bar dimensions filter accurately across Date Posted, Company, Workplace, Experience, Employment Type, and strict Sector", () => {
  const refDate = new Date("2026-04-20T12:00:00Z");
  const jobs: JobPosting[] = [
    makeFeedJob({
      id: "recent_data_hybrid",
      title: "Senior Data Analyst",
      company: "Kavak",
      postedAt: "2026-04-20T06:00:00Z", // 6h ago (within 24h)
      workplaceType: "hybrid",
      employmentType: "Full-time",
      experienceYears: 6,
      sector: "data",
    }),
    makeFeedJob({
      id: "week_tech_remote",
      title: "Junior Backend Engineer",
      company: "Clip",
      postedAt: "2026-04-16T12:00:00Z", // 4d ago (within week)
      workplaceType: "remote",
      remote: true,
      employmentType: "Contract",
      experienceYears: 2,
      sector: "tech",
    }),
    makeFeedJob({
      id: "month_intern_onsite",
      title: "Data Science Intern",
      company: "Kavak",
      postedAt: "2026-04-02T12:00:00Z", // 18d ago (within month)
      workplaceType: "onsite",
      employmentType: "Internship",
      experienceYears: 0,
      sector: "data",
    }),
    makeFeedJob({
      id: "old_untagged",
      title: "Operations Specialist",
      company: "LegacyCo",
      postedAt: "2026-02-01T12:00:00Z", // > 2 months ago
      workplaceType: "onsite",
      employmentType: "Part-time",
      sector: "",
    }),
  ];

  // Date Posted: 24h, week, month
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { datePosted: "24h", referenceDate: refDate }).map((j) => j.id),
    ["recent_data_hybrid"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { datePosted: "week", referenceDate: refDate }).map((j) => j.id),
    ["recent_data_hybrid", "week_tech_remote"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { datePosted: "month", referenceDate: refDate }).map((j) => j.id),
    ["recent_data_hybrid", "week_tech_remote", "month_intern_onsite"]
  );

  // Company filter + extractAvailableCompanies
  const companies = extractAvailableCompanies(jobs);
  assert.equal(companies[0].name, "Kavak");
  assert.equal(companies[0].count, 2);
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { company: "Clip" }).map((j) => j.id),
    ["week_tech_remote"]
  );

  // Workplace Type filter
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { workplaceType: "hybrid" }).map((j) => j.id),
    ["recent_data_hybrid"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { workplaceType: "remote" }).map((j) => j.id),
    ["week_tech_remote"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { workplaceType: "onsite" }).map((j) => j.id),
    ["month_intern_onsite", "old_untagged"]
  );

  // Experience Level filter (aligned with landing tiers; unlisted roles rank below explicit matches when toggle is ON)
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { experienceLevel: "entry" }).map((j) => j.id),
    ["month_intern_onsite", "old_untagged"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, {
      experienceLevel: "entry",
      includeUnlistedExperience: false,
    }).map((j) => j.id),
    ["month_intern_onsite"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { experienceLevel: "junior" }).map((j) => j.id),
    ["week_tech_remote", "old_untagged"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, {
      experienceLevel: "junior",
      includeUnlistedExperience: false,
    }).map((j) => j.id),
    ["week_tech_remote"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { experienceLevel: "senior" }).map((j) => j.id),
    ["recent_data_hybrid", "old_untagged"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, {
      experienceLevel: "senior",
      includeUnlistedExperience: false,
    }).map((j) => j.id),
    ["recent_data_hybrid"]
  );

  // Employment Type filter
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { employmentType: "contract" }).map((j) => j.id),
    ["week_tech_remote"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { employmentType: "internship" }).map((j) => j.id),
    ["month_intern_onsite"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { employmentType: "part_time" }).map((j) => j.id),
    ["old_untagged"]
  );

  // Strict Sector filter (excludes untagged & non-matching)
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { activeSector: "data" }).map((j) => j.id),
    ["recent_data_hybrid", "month_intern_onsite"]
  );
  assert.deepEqual(
    filterAndScoreDashboardJobs(jobs, { activeSector: "tech" }).map((j) => j.id),
    ["week_tech_remote"]
  );
});

import { readFileSync } from "node:fs";
import { join } from "node:path";

test("JobBoard and JobBoardDetail UI contracts remove retired controls and expose #46 hooks", () => {
  const root = process.cwd();
  const jobBoardSrc = readFileSync(
    join(root, "src", "components", "dashboard", "JobBoard.tsx"),
    "utf8"
  );
  const jobDetailSrc = readFileSync(
    join(root, "src", "components", "dashboard", "JobBoardDetail.tsx"),
    "utf8"
  );
  const dialSrc = readFileSync(
    join(root, "src", "components", "jobs", "MatchScoreDial.tsx"),
    "utf8"
  );

  // Retired controls must be gone
  assert.ok(!/Resume Profiles/.test(jobBoardSrc), "JobBoard must not render top Resume Profiles button");
  assert.ok(!/Sync Now/i.test(jobBoardSrc), "JobBoard must not render Sync Now");
  assert.ok(!/All Hubs/.test(jobBoardSrc), "JobBoard must retire legacy Hub dropdown");
  assert.ok(!/Score Breakdown/.test(jobDetailSrc), "JobBoardDetail must remove 4-axis Score Breakdown");
  assert.ok(!/AI Company Brief|Company Brief/i.test(jobDetailSrc), "Company tab must have zero AI Company Brief button");

  // Required new capabilities & downstream #46 contracts
  assert.ok(/LocationSearchInput/.test(jobBoardSrc), "JobBoard must use unified flagged LocationSearchInput");
  assert.ok(/DEFAULT_FEED_LOCATION/.test(jobBoardSrc), "JobBoard must default unified Location to Mexico City");
  assert.ok(/onCustomizeResume/.test(jobBoardSrc), "JobBoard must expose onCustomizeResume hook for #46");
  assert.ok(/onCustomizeResume/.test(jobDetailSrc), "JobBoardDetail must expose onCustomizeResume hook for #46");
  assert.ok(/Customize Your Resume/.test(jobDetailSrc), "JobBoardDetail must show Customize Your Resume CTA");
  assert.ok(/Overview/.test(jobDetailSrc) && /Company/.test(jobDetailSrc), "JobBoardDetail must render Overview and Company tabs");
  assert.ok(/export function MatchScoreDial/.test(dialSrc), "MatchScoreDial must be exported for #46 reuse");
});
