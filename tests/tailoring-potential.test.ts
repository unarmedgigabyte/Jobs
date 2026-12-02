import test from "node:test";
import assert from "node:assert/strict";
import type { CareerMemoryRecord } from "../src/lib/career-memory-types";
import type { CloudResumeProfile, JobPosting } from "../src/lib/types";
import { computeMultidimensionalMatchScore } from "../src/lib/scoring";
import { computeTailoringPotential } from "../src/lib/tailoring-potential";
import { filterAndScoreDashboardJobs } from "../src/lib/dashboard-jobs";
import { loadDashboardData, type DashboardSupabaseClient } from "../src/lib/dashboard-loader";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

function makeActiveProfile(): CloudResumeProfile {
  return {
    id: "res-active-1",
    name: "Data Analyst Base",
    targetRole: "Data Analyst",
    content: `# Ana López
## Summary
Data Analyst with 4 years delivering SQL and Power BI reporting.
## Experience
### Data Analyst — Konfío (Jan 2022 - Present)
- Built weekly SQL and Power BI dashboards for leadership.
## Education
B.S. Applied Mathematics — ITAM (2016 - 2020)
`,
    parsedSkills: ["SQL", "Power BI", "Excel"],
    isActive: true,
    isMaster: true,
    createdAt: "2026-11-25T00:00:00.000Z",
    updatedAt: "2026-11-25T00:00:00.000Z",
  };
}

function makeJob(overrides: Partial<JobPosting> = {}): JobPosting {
  return {
    id: "job-1",
    title: "Analytics Engineer",
    company: "Kavak",
    location: "Mexico City, Mexico",
    remote: false,
    workplaceType: "hybrid",
    employmentType: "Full-time",
    countryCode: "MX",
    sector: "data",
    source: "greenhouse",
    postedAt: "2026-11-28T00:00:00.000Z",
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: [],
    requiredSkills: ["SQL", "Power BI", "dbt", "Snowflake", "Python", "Airflow"],
    description:
      "Own analytics engineering models with SQL, Power BI, dbt, Snowflake, Python, and Airflow in Mexico City.",
    ...overrides,
  };
}

function makeVerifiedMemory(
  overrides: Partial<CareerMemoryRecord> = {}
): CareerMemoryRecord {
  return {
    id: "mem-ver-1",
    kind: "experience_story",
    title: "Credit Risk dbt & Snowflake Migration",
    linkedCompany: "Konfío",
    linkedRole: "Data Analyst",
    context: "Migrated SQL pipelines to cloud warehouse.",
    actionsAndDecisions:
      "Built modular dbt models on Snowflake and automated data prep with Python.",
    questionPrompt: null,
    answer: null,
    verifiedMetrics: [{ value: "42%", label: "faster reporting" }],
    skills: ["dbt", "Snowflake", "Python"],
    provenance: "career_interview",
    status: "verified",
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
    ...overrides,
  };
}

function makeDraftMemory(): CareerMemoryRecord {
  return {
    id: "mem-draft-1",
    kind: "experience_story",
    title: "Draft Airflow Experiment",
    linkedCompany: "Konfío",
    linkedRole: "Data Analyst",
    context: "Unverified draft.",
    actionsAndDecisions: "Tried Airflow.",
    questionPrompt: null,
    answer: null,
    verifiedMetrics: [],
    skills: ["Airflow"],
    provenance: "career_interview",
    status: "draft",
    createdAt: "2026-11-29T00:00:00.000Z",
    updatedAt: "2026-11-29T00:00:00.000Z",
  };
}

test("Slice 4.1: computeTailoringPotential computes positive +X% delta from verified Career Memory only without mutating Active Resume or primary Match Score", () => {
  const profile = makeActiveProfile();
  const profileSnapshotBefore = JSON.stringify(profile);
  const job = makeJob();

  const honestBreakdown = computeMultidimensionalMatchScore(profile, job);
  const potential = computeTailoringPotential(profile, job, [
    makeVerifiedMemory(),
    makeDraftMemory(),
  ]);

  // Active Resume is never mutated
  assert.equal(JSON.stringify(profile), profileSnapshotBefore);

  // Primary Match Score stays 100% honest to Active Resume
  assert.equal(potential.primaryScore, honestBreakdown.overall);
  assert.ok(
    potential.delta > 0,
    `Expected positive Tailoring Potential delta, got ${potential.delta}`
  );
  assert.equal(potential.potentialScore, potential.primaryScore + potential.delta);

  // Covered missing skills come strictly from verified Career Memory (NOT draft Airflow)
  assert.ok(potential.coveredMissingSkills.includes("dbt"));
  assert.ok(potential.coveredMissingSkills.includes("Snowflake"));
  assert.ok(potential.coveredMissingSkills.includes("Python"));
  assert.equal(potential.coveredMissingSkills.includes("Airflow"), false);
  assert.deepEqual(potential.supportingMemoryIds, ["mem-ver-1"]);

  // Draft-only memories produce zero delta
  const draftOnly = computeTailoringPotential(profile, job, [makeDraftMemory()]);
  assert.equal(draftOnly.delta, 0);
  assert.deepEqual(draftOnly.coveredMissingSkills, []);
});

test("Slice 4.2: filterAndScoreDashboardJobs preserves honest primary Match Score while attaching secondary Tailoring Potential", () => {
  const profile = makeActiveProfile();
  const jobA = makeJob({ id: "job-a", title: "Analytics Engineer" });
  const jobB = makeJob({
    id: "job-b",
    title: "Data Analyst",
    requiredSkills: ["SQL", "Power BI", "Excel"],
    description: "Data Analyst role using SQL, Power BI, and Excel in Mexico City.",
  });

  const withoutMemory = filterAndScoreDashboardJobs([jobA, jobB], {
    activeProfile: profile,
    sortByMatch: true,
    locationQuery: "Mexico City",
  });

  const withMemory = filterAndScoreDashboardJobs([jobA, jobB], {
    activeProfile: profile,
    careerMemories: [makeVerifiedMemory(), makeDraftMemory()],
    sortByMatch: true,
    locationQuery: "Mexico City",
  });

  const aWithout = withoutMemory.find((j) => j.id === "job-a")!;
  const aWith = withMemory.find((j) => j.id === "job-a")!;
  const bWithout = withoutMemory.find((j) => j.id === "job-b")!;
  const bWith = withMemory.find((j) => j.id === "job-b")!;

  // Primary Match Score MUST be strictly identical with or without Career Memory
  assert.equal(aWith.matchScore, aWithout.matchScore);
  assert.equal(bWith.matchScore, bWithout.matchScore);

  // Job A has positive secondary Tailoring Potential; Job B already matches all skills so delta is 0/undefined
  assert.ok(aWith.tailoringPotential && aWith.tailoringPotential.delta > 0);
  assert.ok(aWith.tailoringPotential.coveredMissingSkills.includes("dbt"));
  assert.equal(aWith.tailoringPotential.coveredMissingSkills.includes("Airflow"), false);
  assert.equal(bWith.tailoringPotential, undefined);

  // Primary sort order remains honest to Active Resume Match Score
  assert.deepEqual(
    withMemory.map((j) => j.id),
    withoutMemory.map((j) => j.id)
  );
});

test("Slice 4.3: loadDashboardData loads verified Career Memories for signed-in users (excluding drafts) and empty list for guests", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "feed@flowfru.mx",
    createPublicUser: true,
  });
  const userSupabase = store.asUser(user.id);

  await userSupabase.from("career_memories").insert([
    {
      user_id: user.id,
      kind: "experience_story",
      title: "Verified dbt Story",
      context: "Built dbt models",
      actions_and_decisions: "Migrated warehouse to Snowflake",
      skills: ["dbt", "Snowflake"],
      verified_metrics: [],
      provenance: "manual",
      status: "verified",
    },
    {
      user_id: user.id,
      kind: "experience_story",
      title: "Draft Airflow Story",
      context: "Draft only",
      actions_and_decisions: "Tried Airflow",
      skills: ["Airflow"],
      verified_metrics: [],
      provenance: "career_interview",
      status: "draft",
    },
  ]);

  const authData = await loadDashboardData(
    userSupabase as unknown as DashboardSupabaseClient
  );
  assert.equal(authData.careerMemories.length, 1);
  assert.equal(authData.careerMemories[0].status, "verified");
  assert.equal(authData.careerMemories[0].title, "Verified dbt Story");

  const guestData = await loadDashboardData(
    store.asAnon() as unknown as DashboardSupabaseClient
  );
  assert.deepEqual(guestData.careerMemories, []);
});
