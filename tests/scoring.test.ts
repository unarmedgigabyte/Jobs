import test from "node:test";
import assert from "node:assert/strict";
import { computeMultidimensionalMatchScore, extractSeniorityLevel, extractCandidateYearsOfExperience, extractRequiredYearsFromJob } from "../src/lib/scoring";
import type { ResumeProfile, JobPosting } from "../src/lib/types";

test("Seniority extraction accurately detects levels", () => {
  assert.equal(extractSeniorityLevel("Senior Mechanical Engineer").level, 4);
  assert.equal(extractSeniorityLevel("Engineering Intern").level, 1);
  assert.equal(extractSeniorityLevel("Director of Propulsion").level, 7);
  assert.equal(extractSeniorityLevel("Aerospace Systems Specialist").level, 3);
});

test("Multidimensional match scoring computes 4 dimensions with 0-100 bounds and ITAR flag", () => {
  const profile: ResumeProfile = {
    id: "prof_1",
    name: "Aerospace Master CV",
    targetRole: "Senior Propulsion Engineer",
    content: `# Jordan Alvarez
Experienced Aerospace Propulsion Engineer with 8 years in AS9100, CATIA V5, GD&T, and CFD.
Graduated in Aerospace Engineering, 2016. Six Sigma Green Belt certified.
- Designed combustion chamber components using CATIA and SolidWorks.
- Executed AS9100 quality audits and GD&T tolerance stackups.
`,
    updatedAt: new Date().toISOString(),
  };

  const job: Partial<JobPosting> = {
    id: "job_1",
    title: "Senior Propulsion Engineer",
    company: "Safran",
    location: "Querétaro, MX",
    description: "Looking for a Senior Propulsion Engineer with 5+ years experience in AS9100, CATIA, GD&T, and Aerospace degree. ITAR compliance required.",
    keySkillsMatched: ["CATIA", "GD&T", "AS9100"],
    keySkillsMissing: ["Ansys"],
    itarRestricted: true,
  };

  const score = computeMultidimensionalMatchScore(profile, job, { candidateCitizenship: "MX" });
  const clearedScore = computeMultidimensionalMatchScore(profile, job, { candidateCitizenship: "US" });

  assert.ok(score.overall >= 0 && score.overall <= 100);
  assert.equal(clearedScore.overall - score.overall, 20);
  assert.equal(typeof score.titleSeniority.score, "number");
  assert.equal(typeof score.technicalSkills.score, "number");
  assert.equal(typeof score.experienceTimeline.score, "number");
  assert.equal(typeof score.educationCertifications.score, "number");
  assert.ok(score.technicalSkills.standardsCovered.includes("AS9100"));
  assert.ok(score.technicalSkills.standardsCovered.includes("GD&T"));
  assert.ok(score.educationCertifications.matchedCredentials.includes("SIX SIGMA GREEN BELT"));
  assert.equal(score.itarCleared, false); // MX citizen on ITAR restricted job
});
