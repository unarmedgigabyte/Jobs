import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCareerInterviewSystemPrompt,
  buildOpeningInterviewMessage,
  detectUnquantifiedBullets,
  parseCareerInterviewTurnResponse,
} from "../src/lib/career-interview-types";
import type { StructuredResumeContent } from "../src/lib/structured-resume";

test("Slice 1: buildOpeningInterviewMessage asks one focused Scope question for standalone role and job-contextual gap modes", () => {
  const standalone = buildOpeningInterviewMessage({
    mode: "standalone",
    focusKind: "experience_story",
    targetRoleOrProject: "Payments Warehouse Migration",
    linkedRole: "Senior Data Engineer",
    linkedCompany: "Kueski",
  });

  assert.equal(standalone.role, "assistant");
  assert.equal(standalone.phase, "scope");
  assert.match(standalone.content, /Payments Warehouse Migration/i);
  assert.match(standalone.content, /Kueski/i);
  const standaloneQuestions = (standalone.content.match(/\?/g) ?? []).length;
  assert.equal(standaloneQuestions, 1, "Opening message must ask exactly one focused question");

  const jobContextual = buildOpeningInterviewMessage({
    mode: "job_contextual",
    targetRoleOrProject: "Staff Analytics Engineer — Nubank",
    jobTitle: "Staff Analytics Engineer",
    jobCompany: "Nubank",
    missingKeywords: ["dbt", "Spark"],
    unquantifiedBullets: ["Built ETL pipelines for risk reporting"],
  });

  assert.equal(jobContextual.phase, "scope");
  assert.match(jobContextual.content, /Nubank/i);
  assert.match(jobContextual.content, /dbt/i);
  const jobQuestions = (jobContextual.content.match(/\?/g) ?? []).length;
  assert.equal(jobQuestions, 1, "Job-contextual opening must ask exactly one focused question");
});

test("Slice 1: detectUnquantifiedBullets isolates resume bullets lacking measurable numbers or percentages", () => {
  const structured: StructuredResumeContent = {
    contact: { fullName: "Ana Lopez", email: "ana@test.com", phone: "", location: "CDMX" },
    summary: "Data engineer",
    skills: ["SQL", "Python"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Engineer",
        company: "Kueski",
        location: "Guadalajara",
        startDate: "2022",
        endDate: "Present",
        current: true,
        bullets: [
          "Cut BigQuery spend by 42% across 18 production datasets.",
          "Owned ingestion pipelines for credit scoring models.",
          "Collaborated with product teams on data quality checks.",
        ],
      },
    ],
    education: [],
    projects: [
      {
        id: "proj-1",
        name: "Fraud Alerting",
        bullets: [
          "Reduced false positives by 3x using streaming rules.",
          "Designed alerting architecture for risk analysts.",
        ],
      },
    ],
  };

  const unquantified = detectUnquantifiedBullets(structured);
  assert.deepEqual(unquantified, [
    "Owned ingestion pipelines for credit scoring models.",
    "Collaborated with product teams on data quality checks.",
    "Designed alerting architecture for risk analysts.",
  ]);
});

test("Slice 1: parseCareerInterviewTurnResponse enforces draft status, career_interview provenance, single question, and graceful fallback", () => {
  const fencedJson = [
    "Here is the structured output:",
    "```json",
    JSON.stringify({
      phase: "measurable_outcomes",
      assistantMessage:
        "Good breakdown of the partitioning trade-off. What concrete latency or cost reduction did the BigQuery redesign achieve?",
      extractedMemories: [
        {
          kind: "experience_story",
          title: "BigQuery Incremental Partitioning Redesign",
          linkedCompany: "Kueski",
          linkedRole: "Senior Data Engineer",
          context: "Daily credit risk models were full-scanning 4TB tables.",
          actionsAndDecisions:
            "Chose dbt incremental merge with daily date partitioning over Spark rewrite to ship in 3 weeks.",
          verifiedMetrics: [
            { value: "42%", label: "BigQuery monthly cost reduction", timeframe: "Q3 2025" },
          ],
          skills: ["BigQuery", "dbt", "SQL"],
          // Adversarial attempt by LLM to self-verify
          status: "verified",
          provenance: "manual",
        },
        {
          kind: "reusable_answer",
          questionPrompt: "What is the best thing you built and why?",
          answer: "I redesigned our credit-risk warehouse onto dbt incremental models, cutting spend 42%.",
          skills: ["dbt", "BigQuery"],
          status: "verified",
        },
      ],
      sessionCompleteSuggested: false,
    }),
    "```",
  ].join("\n");

  const parsed = parseCareerInterviewTurnResponse(fencedJson, "technical_decisions");
  assert.equal(parsed.phase, "measurable_outcomes");
  assert.equal((parsed.assistantMessage.match(/\?/g) ?? []).length, 1);
  assert.equal(parsed.extractedMemories.length, 2);

  for (const mem of parsed.extractedMemories) {
    assert.equal(mem.status, "draft", "AI extractions must ALWAYS remain draft");
    assert.equal(mem.provenance, "career_interview", "AI extractions must ALWAYS have career_interview provenance");
  }
  assert.equal(parsed.extractedMemories[0].kind, "experience_story");
  assert.equal(parsed.extractedMemories[0].verifiedMetrics[0]?.value, "42%");
  assert.equal(parsed.extractedMemories[1].kind, "reusable_answer");

  // Graceful fallback when model replies in plain text instead of JSON
  const fallback = parseCareerInterviewTurnResponse(
    "Thanks for sharing that context. Which technical trade-off mattered most when choosing dbt over Spark? Also how big was the team?",
    "scope"
  );
  assert.equal(fallback.phase, "technical_decisions");
  assert.equal(fallback.extractedMemories.length, 0);
  assert.equal(
    (fallback.assistantMessage.match(/\?/g) ?? []).length,
    1,
    "Fallback must trim to one focused question"
  );
});

test("Slice 1: buildCareerInterviewSystemPrompt enforces Scope -> Technical Decisions -> Measurable Outcomes and job gap grounding", () => {
  const prompt = buildCareerInterviewSystemPrompt({
    mode: "job_contextual",
    currentPhase: "technical_decisions",
    targetRoleOrProject: "Senior Data Engineer — Nubank",
    jobTitle: "Senior Data Engineer",
    jobCompany: "Nubank",
    missingKeywords: ["Airflow", "Snowflake"],
    unquantifiedBullets: ["Built ETL pipelines for risk reporting"],
    activeResumeSummary: "Senior Data Engineer at Kueski (2022-Present)",
    existingMemoryTitles: ["Payments Warehouse Migration"],
  });

  assert.match(prompt, /Scope/i);
  assert.match(prompt, /Technical Decisions/i);
  assert.match(prompt, /Measurable Outcomes/i);
  assert.match(prompt, /ONE focused question/i);
  assert.match(prompt, /Airflow/);
  assert.match(prompt, /Snowflake/);
  assert.match(prompt, /Built ETL pipelines for risk reporting/);
  assert.match(prompt, /Payments Warehouse Migration/);
});
