import test from "node:test";
import assert from "node:assert/strict";
import {
  rankCareerMemoriesForJob,
  type CareerMemoryRecord,
} from "../src/lib/career-memory-types";

function makeMemory(overrides: Partial<CareerMemoryRecord>): CareerMemoryRecord {
  return {
    id: overrides.id ?? "mem-1",
    kind: overrides.kind ?? "experience_story",
    title: overrides.title ?? "Default story",
    linkedCompany: overrides.linkedCompany ?? null,
    linkedRole: overrides.linkedRole ?? null,
    context: overrides.context ?? "Default context",
    actionsAndDecisions: overrides.actionsAndDecisions ?? null,
    questionPrompt: overrides.questionPrompt ?? null,
    answer: overrides.answer ?? null,
    verifiedMetrics: overrides.verifiedMetrics ?? [],
    skills: overrides.skills ?? [],
    provenance: overrides.provenance ?? "manual",
    status: overrides.status ?? "verified",
    createdAt: overrides.createdAt ?? "2026-11-01T00:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-11-01T00:00:00.000Z",
  };
}

test("Slice 4: rankCareerMemoriesForJob excludes drafts by default and ranks verified memories deterministically by skill overlap, company, and role", () => {
  const memories: CareerMemoryRecord[] = [
    makeMemory({
      id: "mem-draft-perfect",
      title: "Unverified draft with exact skills",
      linkedCompany: "Kavak",
      linkedRole: "Senior Analytics Engineer",
      skills: ["SQL", "dbt", "BigQuery", "Python"],
      status: "draft",
    }),
    makeMemory({
      id: "mem-top-match",
      title: "dbt & BigQuery analytics platform",
      linkedCompany: "Kavak",
      linkedRole: "Senior Analytics Engineer",
      context: "Rebuilt revenue attribution pipelines in BigQuery and dbt.",
      verifiedMetrics: [{ value: "55%", label: "cost reduction" }],
      skills: ["SQL", "dbt", "BigQuery"],
      status: "verified",
    }),
    makeMemory({
      id: "mem-skill-match",
      title: "Python ETL modernization",
      linkedCompany: "Clip",
      linkedRole: "Data Engineer",
      context: "Built SQL and Python pipelines.",
      skills: ["SQL", "Python"],
      status: "verified",
    }),
    makeMemory({
      id: "mem-unrelated",
      title: "iOS mobile checkout UI",
      linkedCompany: "Rappi",
      linkedRole: "iOS Developer",
      context: "SwiftUI animations for mobile cart.",
      skills: ["Swift", "SwiftUI"],
      status: "verified",
    }),
  ];

  const job = {
    title: "Senior Analytics Engineer",
    company: "Kavak",
    requiredSkills: ["SQL", "dbt", "BigQuery", "Python"],
    description: "Build scalable analytics models with dbt, BigQuery, SQL, and Python.",
  };

  const ranked = rankCareerMemoriesForJob(memories, job);
  assert.deepEqual(
    ranked.map((r) => r.memory.id),
    ["mem-top-match", "mem-skill-match", "mem-unrelated"]
  );
  assert.equal(ranked[0].companyMatch, true);
  assert.equal(ranked[0].roleMatch, true);
  assert.deepEqual(ranked[0].matchedSkills.sort(), ["BigQuery", "SQL", "dbt"]);
  assert.ok(ranked[0].score > ranked[1].score);
  assert.ok(ranked[1].score > ranked[2].score);
  assert.equal(ranked[2].score, 0);

  // Explicit opt-in includes draft memories
  const withDrafts = rankCareerMemoriesForJob(memories, job, {
    verifiedOnly: false,
    limit: 2,
  });
  assert.equal(withDrafts.length, 2);
  assert.equal(withDrafts[0].memory.id, "mem-draft-perfect");
});

test("Slice 4: rankCareerMemoriesForJob enforces token boundaries via skill-match.ts (punctuation skills + no substring false positives)", () => {
  const memories: CareerMemoryRecord[] = [
    makeMemory({
      id: "mem-false-substring",
      title: "Frontend R&D prototype",
      context: "Built React UI and NoSQL cache so teams can go to market quickly.",
      skills: ["React", "NoSQL"],
      status: "verified",
    }),
    makeMemory({
      id: "mem-exact-tokens",
      title: "Statistical modeling & backend services",
      context: "Implemented C++ pricing engine, .NET service, Power BI reports, and R scripts.",
      skills: ["C++", ".NET", "Power BI", "R", "SQL"],
      status: "verified",
    }),
  ];

  const job = {
    title: "Quantitative Systems Engineer",
    company: "GBM",
    requiredSkills: ["SQL", "R", "C++", ".NET", "Power BI", "Go"],
    description: "Requires SQL, R, C++, .NET, Power BI, and Go microservices.",
  };

  const ranked = rankCareerMemoriesForJob(memories, job);
  assert.equal(ranked[0].memory.id, "mem-exact-tokens");
  assert.deepEqual(ranked[0].matchedSkills.sort(), [".NET", "C++", "Power BI", "R", "SQL"]);

  assert.equal(ranked[1].memory.id, "mem-false-substring");
  assert.deepEqual(
    ranked[1].matchedSkills,
    [],
    "NoSQL must not match SQL, R&D/React must not match R, and 'go to market' must not match Go"
  );
  assert.equal(ranked[1].score, 0);
});

test("Slice 4: rankCareerMemoriesForJob filters by kind and breaks ties deterministically", () => {
  const memories: CareerMemoryRecord[] = [
    makeMemory({
      id: "mem-b",
      kind: "reusable_answer",
      questionPrompt: "Describe a Kafka system",
      answer: "Built Kafka consumer group.",
      skills: ["Kafka"],
      updatedAt: "2026-11-01T10:00:00.000Z",
    }),
    makeMemory({
      id: "mem-a",
      kind: "reusable_answer",
      questionPrompt: "Describe a Kafka incident",
      answer: "Recovered Kafka partition.",
      skills: ["Kafka"],
      updatedAt: "2026-11-01T10:00:00.000Z",
    }),
    makeMemory({
      id: "mem-story",
      kind: "experience_story",
      title: "Kafka streaming",
      skills: ["Kafka"],
      updatedAt: "2026-11-05T10:00:00.000Z",
    }),
  ];

  const rankedAnswers = rankCareerMemoriesForJob(
    memories,
    { title: "Data Engineer", requiredSkills: ["Kafka"] },
    { kind: "reusable_answer" }
  );

  assert.deepEqual(
    rankedAnswers.map((r) => r.memory.id),
    ["mem-a", "mem-b"]
  );
});
