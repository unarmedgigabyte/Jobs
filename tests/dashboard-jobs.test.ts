import test from "node:test";
import assert from "node:assert/strict";
import {
  filterAndScoreDashboardJobs,
  type CandidateDashboardContext,
} from "../src/lib/dashboard-jobs";
import { loadDashboardData } from "../src/lib/dashboard-loader";
import type { CloudResumeProfile, JobPosting } from "../src/lib/types";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

function makeResume(overrides: Partial<CloudResumeProfile>): CloudResumeProfile {
  return {
    id: overrides.id ?? "res_1",
    name: overrides.name ?? "Resume",
    targetRole: overrides.targetRole ?? "Data Analyst",
    content: overrides.content ?? "",
    parsedSkills: overrides.parsedSkills ?? [],
    isActive: overrides.isActive ?? true,
    isMaster: overrides.isMaster ?? false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
}

function makeJob(overrides: Partial<JobPosting>): JobPosting {
  return {
    id: overrides.id ?? "job_1",
    title: overrides.title ?? "Data Analyst",
    company: overrides.company ?? "Acme MX",
    location: overrides.location ?? "CDMX, Mexico",
    countryCode: overrides.countryCode ?? "MX",
    remote: overrides.remote ?? false,
    workplaceType: overrides.workplaceType ?? "hybrid",
    source: overrides.source ?? "greenhouse",
    postedAt: overrides.postedAt ?? "2026-01-10T00:00:00Z",
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: [],
    requiredSkills: overrides.requiredSkills ?? [],
    description: overrides.description ?? "",
    sector: overrides.sector,
    hub: overrides.hub,
    itarRestricted: overrides.itarRestricted ?? false,
    requiresCitizenship: overrides.requiresCitizenship ?? [],
    status: overrides.status ?? "active",
  };
}

test("strict sector and unified hub filtering hides untagged and non-matching Job Postings", () => {
  const jobs: JobPosting[] = [
    makeJob({ id: "j_data_cdmx", title: "BI Analyst", sector: "data", hub: "cdmx", location: "CDMX, Mexico" }),
    makeJob({ id: "j_data_remote", title: "Analytics Engineer", sector: "data", hub: "remote_mx_latam", location: "Remote - LATAM", remote: true, workplaceType: "remote" }),
    makeJob({ id: "j_tech_mty", title: "Backend Engineer", sector: "tech", hub: "monterrey", location: "Monterrey, NL" }),
    makeJob({ id: "j_legacy_sw", title: "Frontend Engineer", sector: "software", hub: "guadalajara", location: "Guadalajara, Jalisco" }),
    makeJob({ id: "j_untagged", title: "Operations Coordinator", sector: undefined, hub: "cdmx", location: "CDMX, Mexico" }),
    makeJob({ id: "j_blank_sector", title: "Generalist", sector: "", hub: "queretaro", location: "Querétaro, MX" }),
    makeJob({ id: "j_dormant_aero", title: "Propulsion Engineer", sector: "aerospace", hub: "queretaro", location: "Querétaro, MX" }),
  ];

  // Selecting "data" strictly keeps ONLY data jobs (hides tech, aerospace, and untagged)
  const dataOnly = filterAndScoreDashboardJobs(jobs, {
    activeSector: "data",
    activeHub: "all",
  });
  assert.deepEqual(
    dataOnly.map((j) => j.id),
    ["j_data_cdmx", "j_data_remote"]
  );

  // Selecting "tech" includes canonical "tech" and legacy "software" alias, hides untagged and data
  const techOnly = filterAndScoreDashboardJobs(jobs, {
    activeSector: "tech",
    activeHub: "all",
  });
  assert.deepEqual(
    techOnly.map((j) => j.id),
    ["j_tech_mty", "j_legacy_sw"]
  );

  // Unified hub filter narrows across sectors cleanly
  const remoteOnly = filterAndScoreDashboardJobs(jobs, {
    activeSector: "all",
    activeHub: "remote_mx_latam",
  });
  assert.deepEqual(
    remoteOnly.map((j) => j.id),
    ["j_data_remote"]
  );

  const cdmxData = filterAndScoreDashboardJobs(jobs, {
    activeSector: "data",
    activeHub: "cdmx",
  });
  assert.deepEqual(
    cdmxData.map((j) => j.id),
    ["j_data_cdmx"]
  );
});

test("dashboard honors dual citizenship, hide_restricted_citizenship_jobs, and apply_countries", () => {
  const jobs: JobPosting[] = [
    makeJob({ id: "j_mx_open", title: "Data Analyst", countryCode: "MX", sector: "data", hub: "cdmx", itarRestricted: false }),
    makeJob({ id: "j_itar", title: "Defense Data Engineer", countryCode: "MX", sector: "data", hub: "queretaro", itarRestricted: true }),
    makeJob({ id: "j_de_onsite", title: "Data Scientist", countryCode: "DE", sector: "data", hub: "other_mx", location: "Berlin, Germany", workplaceType: "onsite" }),
    makeJob({ id: "j_remote_latam", title: "Remote BI Developer", countryCode: "US", sector: "data", hub: "remote_mx_latam", location: "Remote - Mexico/LatAm", remote: true, workplaceType: "remote" }),
  ];

  const resume = makeResume({
    targetRole: "Data Analyst",
    parsedSkills: ["SQL", "Python"],
    content: "# Ana\n## Experience\nData Analyst (Jan 2022 - Present)\nSQL, Python",
  });

  // MX-only user with hideRestrictedCitizenshipJobs=true and applyCountries=["MX"]
  const mxOnlyCandidate: CandidateDashboardContext = {
    primaryCitizenship: "MX",
    secondaryCitizenship: null,
    applyScope: "specific",
    applyCountries: ["MX"],
    hideRestrictedCitizenshipJobs: true,
  };
  const mxFeed = filterAndScoreDashboardJobs(jobs, {
    activeSector: "all",
    activeHub: "all",
    activeProfile: resume,
    candidate: mxOnlyCandidate,
  });
  // Hides ITAR (ineligible for MX-only) AND hides Berlin onsite (outside applyCountries), keeps MX + Remote MX/LatAm
  assert.deepEqual(
    mxFeed.map((j) => j.id),
    ["j_mx_open", "j_remote_latam"]
  );

  // Dual MX+US citizen with hideRestrictedCitizenshipJobs=true -> ITAR job IS eligible and stays visible!
  const dualCandidate: CandidateDashboardContext = {
    primaryCitizenship: "MX",
    secondaryCitizenship: "US",
    applyScope: "specific",
    applyCountries: ["MX"],
    hideRestrictedCitizenshipJobs: true,
  };
  const dualFeed = filterAndScoreDashboardJobs(jobs, {
    activeSector: "all",
    activeHub: "all",
    activeProfile: resume,
    candidate: dualCandidate,
  });
  assert.deepEqual(
    dualFeed.map((j) => j.id),
    ["j_mx_open", "j_itar", "j_remote_latam"]
  );
  const itarJobResult = dualFeed.find((j) => j.id === "j_itar");
  assert.equal(itarJobResult?.multidimensionalScore?.itarCleared, true);

  // Worldwide scope shows Berlin onsite job too
  const worldwideFeed = filterAndScoreDashboardJobs(jobs, {
    activeSector: "all",
    activeHub: "all",
    activeProfile: resume,
    candidate: { ...dualCandidate, applyScope: "worldwide" },
  });
  assert.equal(worldwideFeed.some((j) => j.id === "j_de_onsite"), true);
});

test("switching Active Resume immediately recomputes Match Scores and re-sorts Best Match Score", () => {
  const dataResume = makeResume({
    id: "res_data",
    name: "Data Analyst CV",
    targetRole: "Senior Data Analyst",
    parsedSkills: ["SQL", "Python", "Power BI", "dbt", "BigQuery"],
    content: `# Candidate
## Experience
Senior Data Analyst | DataMX | Jan 2020 - Present
- Built SQL, Python, Power BI, dbt, and BigQuery pipelines.
## Education
B.S. Statistics (2015 - 2019)`,
  });

  const techResume = makeResume({
    id: "res_tech",
    name: "Full Stack CV",
    targetRole: "Senior Full Stack Engineer",
    parsedSkills: ["TypeScript", "React", "Next.js", "Node.js", "AWS", "Docker"],
    content: `# Candidate
## Experience
Senior Full Stack Engineer | AppMX | Jan 2020 - Present
- Built TypeScript, React, Next.js, Node.js, AWS, and Docker applications.
## Education
B.S. Computer Science (2015 - 2019)`,
  });

  const jobs: JobPosting[] = [
    makeJob({
      id: "job_data",
      title: "Senior Data Analyst",
      sector: "data",
      hub: "cdmx",
      requiredSkills: ["SQL", "Python", "Power BI", "dbt", "BigQuery"],
      description: "5+ years SQL, Python, Power BI, dbt, BigQuery, Statistics.",
      experienceYears: 5,
    }),
    makeJob({
      id: "job_tech",
      title: "Senior Full Stack Engineer",
      sector: "tech",
      hub: "cdmx",
      requiredSkills: ["TypeScript", "React", "Next.js", "Node.js", "AWS"],
      description: "5+ years TypeScript, React, Next.js, Node.js, AWS, Computer Science.",
      experienceYears: 5,
    }),
  ];

  const withDataActive = filterAndScoreDashboardJobs(jobs, {
    activeSector: "all",
    activeHub: "all",
    activeProfile: dataResume,
    sortByMatch: true,
  });
  assert.equal(withDataActive[0].id, "job_data");
  assert.ok(withDataActive[0].matchScore > withDataActive[1].matchScore);
  assert.ok(withDataActive[0].keySkillsMatched.includes("Power BI"));

  const withTechActive = filterAndScoreDashboardJobs(jobs, {
    activeSector: "all",
    activeHub: "all",
    activeProfile: techResume,
    sortByMatch: true,
  });
  assert.equal(withTechActive[0].id, "job_tech");
  assert.ok(withTechActive[0].matchScore > withTechActive[1].matchScore);
  assert.ok(withTechActive[0].keySkillsMatched.includes("TypeScript"));
});

test("loadDashboardData reads active sanitized Job Postings, user preferences, and cloud Resume Profiles from Supabase", async () => {
  const store = createInMemorySupabaseStore();
  const serviceClient = store.asServiceRole();
  const authUser = seedAuthUser(store, {
    email: "ana@flowfru.mx",
    createPublicUser: true,
  });
  const userId = authUser.id;
  const userClient = store.asUser(userId);

  await serviceClient.from("profiles").insert({
    user_id: userId,
    full_name: "Ana Sofía",
    primary_citizenship: "MX",
    secondary_citizenship: "US",
    apply_scope: "specific",
    apply_countries: ["MX"],
    hide_restricted_citizenship_jobs: true,
  });
  await serviceClient.from("resume_profiles").insert({
    user_id: userId,
    name: "BI Analyst",
    target_role: "BI Analyst",
    content: "# Ana Sofía\n## Experience\nBI Analyst (Jan 2022 - Present)\nSQL, Power BI",
    parsed_skills: ["SQL", "Power BI"],
    is_active: true,
    is_master: true,
  });

  await serviceClient.from("job_postings").insert([
    {
      source: "greenhouse",
      source_url: "https://boards.greenhouse.io/kavak/jobs/101",
      title: "Senior BI Analyst",
      company: "Kavak",
      location: "Ciudad de México, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      required_skills: ["SQL", "Power BI"],
      raw_text: "<script>alert(1)</script><p>Build <strong>Power BI</strong> dashboards.</p><ul><li>SQL pipelines</li></ul>",
      status: "active",
    },
    {
      source: "lever",
      source_url: "https://jobs.lever.co/old/202",
      title: "Closed Role",
      company: "OldCo",
      location: "CDMX",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "onsite",
      raw_text: "No longer open",
      status: "closed",
    },
  ]);

  const data = await loadDashboardData(userClient as unknown as Parameters<typeof loadDashboardData>[0]);

  assert.equal(data.fullName, "Ana Sofía");
  assert.equal(data.profiles.length, 1);
  assert.equal(data.activeProfileId, data.profiles[0].id);
  assert.equal(data.candidate.primaryCitizenship, "MX");
  assert.equal(data.candidate.secondaryCitizenship, "US");
  assert.equal(data.candidate.hideRestrictedCitizenshipJobs, true);
  assert.deepEqual(data.candidate.applyCountries, ["MX"]);

  // Only active Supabase job postings returned, with sanitized HTML and zero static score
  assert.equal(data.jobs.length, 1);
  assert.equal(data.jobs[0].title, "Senior BI Analyst");
  assert.equal(data.jobs[0].matchScore, 0);
  assert.equal(data.jobs[0].hub, "cdmx");
  assert.equal(data.jobs[0].sector, "data");
  assert.ok(!data.jobs[0].description?.includes("<script>"));
  assert.ok(!data.jobs[0].description?.includes("<p>"));
  assert.ok(data.jobs[0].description?.includes("Build Power BI dashboards."));
});

test("loadDashboardData exempts user External Jobs from MX filter and 200-row cap, and Recommended feed keeps them", async () => {
  const store = createInMemorySupabaseStore();
  const serviceClient = store.asServiceRole();
  const ana = seedAuthUser(store, { email: "ana-ext@flowfru.mx", createPublicUser: true });
  const bob = seedAuthUser(store, { email: "bob-ext@flowfru.mx", createPublicUser: true });

  await serviceClient.from("profiles").insert({
    user_id: ana.id,
    full_name: "Ana",
    apply_scope: "specific",
    apply_countries: ["MX"],
  });

  // Seed 205 newer MX catalog postings so a 200-row cap would drop older rows
  const catalogRows = Array.from({ length: 205 }, (_, i) => ({
    source: "open-jobs:greenhouse",
    source_url: `https://boards.greenhouse.io/mxco/jobs/${i + 1}`,
    title: `Catalog Role ${i + 1}`,
    company: "MxCo",
    location: "Ciudad de México, Mexico",
    country_code: "MX",
    sector: "data",
    hub: "cdmx",
    workplace_type: "onsite" as const,
    raw_text: "SQL Python",
    status: "active" as const,
    posted_at: `2026-12-02T${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00.000Z`,
    first_seen_at: `2026-12-02T${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}:00.000Z`,
  }));
  await serviceClient.from("job_postings").insert(catalogRows);

  // Seed Ana's older, undated, non-Mexico External Job + Bob's private External Job
  await serviceClient.from("job_postings").insert([
    {
      id: "ana-us-external",
      source: "manual",
      source_url: "https://jobs.lever.co/stripe/ana-austin",
      title: "Senior Analytics Engineer",
      company: "Stripe",
      location: "Austin, TX",
      country_code: "US",
      sector: "data",
      hub: "other_global",
      workplace_type: "onsite",
      raw_text: "dbt SQL Snowflake",
      status: "active",
      posted_at: null,
      first_seen_at: "2026-10-01T00:00:00.000Z",
      submitted_by_user_id: ana.id,
    },
    {
      id: "bob-us-external",
      source: "extension",
      source_url: "https://jobs.lever.co/stripe/bob-nyc",
      title: "Bob Private Role",
      company: "Stripe",
      location: "New York, NY",
      country_code: "US",
      sector: "tech",
      hub: "other_global",
      workplace_type: "onsite",
      raw_text: "TypeScript React",
      status: "active",
      posted_at: null,
      first_seen_at: "2026-12-03T00:00:00.000Z",
      submitted_by_user_id: bob.id,
    },
  ]);

  const data = await loadDashboardData(
    store.asUser(ana.id) as unknown as Parameters<typeof loadDashboardData>[0]
  );

  assert.ok(
    data.savedJobs.some((j) => j.id === "ana-us-external"),
    "Ana's non-MX, undated External Job must load in savedJobs despite MX filter and 200-row cap"
  );
  assert.equal(
    data.jobs.some((j) => j.id === "ana-us-external"),
    false,
    "Ana's External Job must NOT pollute the general Recommended feed slice"
  );
  assert.equal(
    data.savedJobs.some((j) => j.id === "bob-us-external"),
    false,
    "Bob's private External Job must not leak into Ana's dashboard"
  );

  const externalVisible = filterAndScoreDashboardJobs(data.savedJobs, {
    locationQuery: "Mexico City",
    candidate: data.candidate,
  });
  assert.ok(
    externalVisible.some((j) => j.id === "ana-us-external"),
    "External tab must surface Ana's External Job even under default Mexico City filter"
  );
});
