import test from "node:test";
import assert from "node:assert/strict";
import {
  computeMultidimensionalMatchScore,
  extractSeniorityLevel,
  extractCandidateYearsOfExperience,
  extractRequiredYearsFromJob,
  hasSkillToken,
  evaluateCandidateJobEligibility,
} from "../src/lib/scoring";
import type { ResumeProfile, JobPosting } from "../src/lib/types";

test("Seniority extraction accurately detects levels across Data, Tech, and Engineering", () => {
  assert.equal(extractSeniorityLevel("Senior Mechanical Engineer").level, 4);
  assert.equal(extractSeniorityLevel("Senior Data Analyst").level, 4);
  assert.equal(extractSeniorityLevel("Engineering Intern").level, 1);
  assert.equal(extractSeniorityLevel("Becario de Analítica de Datos").level, 1);
  assert.equal(extractSeniorityLevel("Junior BI Analyst").level, 2);
  assert.equal(extractSeniorityLevel("Director of Propulsion").level, 7);
  assert.equal(extractSeniorityLevel("Staff Analytics Engineer").level, 5);
  assert.equal(extractSeniorityLevel("Aerospace Systems Specialist").level, 3);
});

test("Boundary-safe skill token matching prevents false positives and supports punctuation skills", () => {
  // False-positive regressions that substring .includes() gets wrong
  assert.equal(hasSkillToken("Configured nginx reverse proxy and sphinx docs on Linux", "nx"), false);
  assert.equal(hasSkillToken("Maintain clean codebases and clean data pipelines", "lean"), false);
  assert.equal(hasSkillToken("Please respond ASAP to production alerts", "sap"), false);
  assert.equal(hasSkillToken("Contact jane@company.net or visit https://docs.company.net", ".NET"), false);
  assert.equal(hasSkillToken("Led R&D initiatives with React and Rust", "R"), false);
  assert.equal(hasSkillToken("Go to market strategy for go live launch", "Go"), false);

  // True positives including short tokens and punctuation-bearing skills
  assert.equal(hasSkillToken("Modeled assemblies in Siemens NX and CATIA", "nx"), true);
  assert.equal(hasSkillToken("Applied Lean Six Sigma methodologies", "lean"), true);
  assert.equal(hasSkillToken("Integrated SAP S/4HANA reporting", "sap"), true);
  assert.equal(hasSkillToken("Proficient in C++, C#, .NET Core, and Node.js.", "C++"), true);
  assert.equal(hasSkillToken("Proficient in C++, C#, .NET Core, and Node.js.", "C#"), true);
  assert.equal(hasSkillToken("Proficient in C++, C#, .NET Core, and Node.js.", ".NET"), true);
  assert.equal(hasSkillToken("Proficient in C++, C#, .NET Core, and Node.js.", "Node.js"), true);
  assert.equal(hasSkillToken("Built dashboards in Power BI, SQL, and R.", "Power BI"), true);
  assert.equal(hasSkillToken("Built dashboards in Power BI, SQL, and R.", "SQL"), true);
  assert.equal(hasSkillToken("Built dashboards in Power BI, SQL, and R.", "R"), true);
  assert.equal(hasSkillToken("Backend services written in Go and PostgreSQL", "Go"), true);
});

test("Work-history experience extraction reads only work date ranges and ignores standards or education dates", () => {
  const referenceDate = new Date("2026-01-01T00:00:00Z");

  // Standards and education dates ONLY -> must return null (unknown), NEVER guess 4 or compute from 2015/2014
  const standardsAndEduOnly = `# Ana López
Summary
Quality specialist familiar with ISO 9001:2015, IATF 16949:2016, and AS9100:2016.

## Education
B.S. Industrial Engineering, Tecnológico de Monterrey (2014 - 2018)
`;
  assert.equal(extractCandidateYearsOfExperience(standardsAndEduOnly, referenceDate), null);

  // Explicit work history ranges (non-overlapping): Mar 2020 - Mar 2022 (2y) + Jan 2023 - Jan 2026 (3y) = 5y
  const workHistoryCv = `# Carlos Méndez
## Experience
Data Analyst — FinTech MX (Jan 2023 - Present)
- Built SQL and Power BI dashboards.

Junior Analyst — RetailCo (Mar 2020 - Mar 2022)
- Automated Excel and Python ETL jobs.

## Education
B.S. Statistics, UNAM (2014 - 2019)
`;
  assert.equal(extractCandidateYearsOfExperience(workHistoryCv, referenceDate), 5);

  // Overlapping work history ranges should be merged, not double-counted
  // Jan 2021 - Jan 2025 (4y) overlapped with Jun 2022 - Jun 2024 (contained) => 4y total
  const overlappingCv = `# Sofía Núñez
## Experiencia Laboral
Senior BI Analyst — CloudMX (Ene 2021 - Ene 2025)
Freelance Analytics Consultant (Jun 2022 - Jun 2024)

## Educación
Licenciatura en Economía, ITAM (2015 - 2019)
`;
  assert.equal(extractCandidateYearsOfExperience(overlappingCv, referenceDate), 4);

  // Academic Projects / Proyectos Académicos dates must not inflate work history years
  const workPlusProjectsCv = `
Work Experience
Data Analyst | Clip (Jan 2024 - Jan 2026)
- Built SQL models.

Academic Projects
Capstone ML Pipeline (Jan 2020 - Dec 2022)
- Trained demand forecasting models.
`;
  assert.equal(extractCandidateYearsOfExperience(workPlusProjectsCv, referenceDate), 2);
});

test("Dynamic 4-axis Match Score scores Data & Analytics resumes accurately and reacts to Active Resume switches", () => {
  const referenceDate = new Date("2026-01-01T00:00:00Z");

  const dataResume: ResumeProfile = {
    id: "res_data",
    name: "Data & BI Analyst CV",
    targetRole: "Senior Data Analyst",
    parsedSkills: ["SQL", "Python", "Power BI", "dbt", "BigQuery", "Excel"],
    content: `# María José Núñez
Senior Data Analyst — CDMX

## Experience
Senior Data Analyst | Mercado Analytics | Jan 2022 - Present
- Built executive Power BI and Looker dashboards backed by BigQuery and dbt models.
- Automated SQL and Python ETL pipelines in Airflow.

Data Analyst | Retail Insights | Jan 2020 - Dec 2021
- Delivered A/B testing analysis and Excel reporting.

## Education
B.S. in Applied Mathematics & Statistics, UNAM (2015 - 2019)

## Certifications
Microsoft Certified: Power BI Data Analyst (PL-300)
`,
    updatedAt: "2026-01-01T00:00:00Z",
  };

  const frontendResume: ResumeProfile = {
    id: "res_fe",
    name: "Frontend React CV",
    targetRole: "Junior Frontend Developer",
    parsedSkills: ["JavaScript", "React", "CSS", "HTML"],
    content: `# María José Núñez
Junior Frontend Developer — CDMX

## Experience
Frontend Developer | WebStudio | Jan 2025 - Present
- Built responsive UI components using React, HTML, and CSS.

## Education
B.A. Graphic Design (2020 - 2024)
`,
    updatedAt: "2026-01-01T00:00:00Z",
  };

  const dataJob: Partial<JobPosting> = {
    id: "job_data_1",
    title: "Senior Data Analyst",
    company: "Kavak",
    location: "CDMX, Mexico",
    sector: "data",
    hub: "cdmx",
    requiredSkills: ["SQL", "Python", "Power BI", "dbt", "BigQuery", "Snowflake"],
    description:
      "We are hiring a Senior Data Analyst with 5+ years of experience in SQL, Python, Power BI, dbt, BigQuery, Snowflake, and Airflow. Degree in Statistics, Mathematics, or Data Science preferred. Maintain clean data models and respond asap to stakeholder requests.",
    experienceYears: 5,
    itarRestricted: false,
  };

  const dataScore = computeMultidimensionalMatchScore(dataResume, dataJob, {
    candidateCitizenship: "MX",
    referenceDate,
  });
  const frontendScore = computeMultidimensionalMatchScore(frontendResume, dataJob, {
    candidateCitizenship: "MX",
    referenceDate,
  });

  // Strong Data resume scores much higher than mismatched Frontend resume
  assert.ok(dataScore.overall >= 80, `Expected strong Data match >= 80, got ${dataScore.overall}`);
  assert.ok(frontendScore.overall <= 50, `Expected mismatched Frontend match <= 50, got ${frontendScore.overall}`);
  assert.ok(dataScore.overall - frontendScore.overall >= 30);

  // Exact 4-axis weighted composite formula check (25% / 35% / 25% / 15%)
  const expectedComposite = Math.round(
    dataScore.titleSeniority.score * 0.25 +
      dataScore.technicalSkills.score * 0.35 +
      dataScore.experienceTimeline.score * 0.25 +
      dataScore.educationCertifications.score * 0.15
  );
  assert.equal(dataScore.overall, expectedComposite);

  // Matched/missing skills computed dynamically with boundary safety (no false "LEAN" or "SAP")
  const matchedLower = dataScore.technicalSkills.matched.map((s) => s.toLowerCase());
  const missingLower = dataScore.technicalSkills.missing.map((s) => s.toLowerCase());
  assert.ok(matchedLower.includes("sql"));
  assert.ok(matchedLower.includes("power bi"));
  assert.ok(matchedLower.includes("dbt"));
  assert.ok(matchedLower.includes("bigquery"));
  assert.ok(missingLower.includes("snowflake"));
  assert.equal(matchedLower.includes("lean"), false);
  assert.equal(matchedLower.includes("sap"), false);
  assert.equal(missingLower.includes("lean"), false);
  assert.equal(missingLower.includes("sap"), false);

  // Work history years extracted accurately (Jan 2020 - Dec 2021 + Jan 2022 - Jan 2026 = 6 yrs)
  assert.equal(dataScore.experienceTimeline.candidateYears, 6);
  assert.equal(dataScore.experienceTimeline.requiredYears, 5);
  assert.equal(dataScore.experienceTimeline.score, 100);

  // Certifications detected for Data domain
  assert.ok(
    dataScore.educationCertifications.matchedCredentials.some((c) => c.toUpperCase().includes("PL-300"))
  );
});

test("Multidimensional match scoring computes 4 dimensions with 0-100 bounds and ITAR/dual-citizenship eligibility", () => {
  const profile: ResumeProfile = {
    id: "prof_1",
    name: "Aerospace Master CV",
    targetRole: "Senior Propulsion Engineer",
    content: `# Jordan Alvarez
Experienced Aerospace Propulsion Engineer in AS9100, CATIA V5, GD&T, and CFD.

## Experience
Senior Propulsion Engineer — AeroMX (Jan 2018 - Present)
- Designed combustion chamber components using CATIA and SolidWorks.
- Executed AS9100 quality audits and GD&T tolerance stackups.

## Education
B.S. Aerospace Engineering (2012 - 2016). Six Sigma Green Belt certified.
`,
    updatedAt: new Date().toISOString(),
  };

  const job: Partial<JobPosting> = {
    id: "job_1",
    title: "Senior Propulsion Engineer",
    company: "Safran",
    location: "Querétaro, MX",
    description:
      "Looking for a Senior Propulsion Engineer with 5+ years experience in AS9100, CATIA, GD&T, and Aerospace degree. ITAR compliance required.",
    keySkillsMatched: ["CATIA", "GD&T", "AS9100"],
    keySkillsMissing: ["Ansys"],
    itarRestricted: true,
  };

  const mxOnlyScore = computeMultidimensionalMatchScore(profile, job, {
    candidateCitizenship: "MX",
  });
  const usPrimaryScore = computeMultidimensionalMatchScore(profile, job, {
    candidateCitizenship: "US",
  });
  const dualMxUsScore = computeMultidimensionalMatchScore(profile, job, {
    candidateCitizenship: "MX",
    secondaryCitizenship: "US",
  });

  assert.ok(mxOnlyScore.overall >= 0 && mxOnlyScore.overall <= 100);
  assert.equal(usPrimaryScore.overall - mxOnlyScore.overall, 20);
  assert.equal(dualMxUsScore.overall, usPrimaryScore.overall);
  assert.equal(mxOnlyScore.itarCleared, false);
  assert.equal(usPrimaryScore.itarCleared, true);
  assert.equal(dualMxUsScore.itarCleared, true);
  assert.ok(mxOnlyScore.technicalSkills.standardsCovered.includes("AS9100"));
  assert.ok(mxOnlyScore.technicalSkills.standardsCovered.includes("GD&T"));
  assert.ok(mxOnlyScore.educationCertifications.matchedCredentials.includes("SIX SIGMA GREEN BELT"));

  // Explicit citizenship requirement check
  const mxJobEligibility = evaluateCandidateJobEligibility(
    { itarRestricted: false, requiresCitizenship: ["MX"] },
    { candidateCitizenship: "MX" }
  );
  assert.equal(mxJobEligibility.eligible, true);

  const usOnlyEligibility = evaluateCandidateJobEligibility(
    { itarRestricted: false, requiresCitizenship: ["US"] },
    { candidateCitizenship: "MX", secondaryCitizenship: null }
  );
  assert.equal(usOnlyEligibility.eligible, false);

  const dualEligibility = evaluateCandidateJobEligibility(
    { itarRestricted: true, requiresCitizenship: ["US"] },
    { candidateCitizenship: "MX", secondaryCitizenship: "US" }
  );
  assert.equal(dualEligibility.eligible, true);
  assert.equal(dualEligibility.itarCleared, true);
});

test("Absent work-history dates produce neutral Experience Timeline score without guessing 4 years", () => {
  const noDatesProfile: ResumeProfile = {
    id: "prof_nodates",
    name: "Summary-Only CV",
    targetRole: "Data Analyst",
    content: `# Luis García
Data Analyst skilled in SQL, Python, Power BI, and ISO 9001:2015 documentation.`,
    updatedAt: "2026-01-01T00:00:00Z",
  };

  const job: Partial<JobPosting> = {
    id: "job_2",
    title: "Data Analyst",
    description: "Seeking a Data Analyst with 5+ years of experience in SQL and Power BI.",
    experienceYears: 5,
  };

  const score = computeMultidimensionalMatchScore(noDatesProfile, job);
  assert.equal(score.experienceTimeline.candidateYears, null);
  assert.equal(score.experienceTimeline.requiredYears, 5);
  assert.equal(score.experienceTimeline.score, 70);
  assert.match(score.experienceTimeline.details, /not detected/i);
  assert.equal(extractRequiredYearsFromJob(job), 5);
});
