import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  extractSyncedCareerSnapshot,
  normalizeStructuredResume,
  parseResumeTextToStructured,
  resolveStructuredResumeContent,
  serializeStructuredResumeToMarkdown,
  type StructuredResumeContent,
} from "../src/lib/structured-resume";
import { computeMultidimensionalMatchScore } from "../src/lib/scoring";

test("additive Supabase SQL migration extends resume_profiles and profiles while keeping 6-table schema", () => {
  const migrationPath = join(
    process.cwd(),
    "supabase",
    "migrations",
    "20261127000001_structured_resume_and_profile_sync.sql"
  );
  const sql = readFileSync(migrationPath, "utf8");

  assert.match(sql, /ALTER\s+TABLE\s+resume_profiles\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+structured_content\s+JSONB/i);
  assert.match(sql, /ALTER\s+TABLE\s+profiles\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+synced_resume_id\s+UUID/i);
  assert.match(sql, /REFERENCES\s+resume_profiles\s*\(\s*id\s*\)\s+ON\s+DELETE\s+SET\s+NULL/i);
  assert.match(sql, /ALTER\s+TABLE\s+profiles\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+synced_career_json\s+JSONB/i);
  // Must not introduce a 7th table
  assert.doesNotMatch(sql, /CREATE\s+TABLE/i);
});

test("deterministic bidirectional serializer round-trips StructuredResumeContent cleanly", () => {
  const original: StructuredResumeContent = {
    contact: {
      fullName: "María José Núñez",
      email: "maria.nunez@example.com",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
      linkedin: "https://linkedin.com/in/maria-nunez",
      website: "https://marianunez.dev",
    },
    summary:
      "Senior Analytics Engineer with 6+ years building SQL, Python, dbt, and Power BI platforms for LatAm fintechs.",
    skills: ["SQL", "Python", "dbt", "Power BI", "C++", "C#", ".NET", "Snowflake"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Analytics Engineer",
        company: "Nubank",
        location: "Mexico City, Mexico",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: [
          "Architected dbt Core and Snowflake models serving 140 analysts across CDMX.",
          "Reduced dashboard latency by 45% across credit risk reporting.",
        ],
      },
      {
        id: "exp-2",
        title: "Data Analyst",
        company: "BBVA México",
        location: "Monterrey, Mexico",
        startDate: "Mar 2019",
        endDate: "Dec 2021",
        current: false,
        bullets: [
          "Automated executive Power BI reports in SQL and Python.",
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "Tecnológico de Monterrey",
        degree: "B.S.",
        field: "Computer Science",
        startDate: "2015",
        endDate: "2019",
        gpa: "3.9",
      },
      {
        id: "edu-2",
        school: "UNAM",
        degree: "Diplomado",
        field: "Data Science",
        startDate: "2020",
        endDate: "2021",
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "MX Open Banking ETL",
        role: "Creator",
        startDate: "2023",
        endDate: "2024",
        url: "https://github.com/maria-nunez/open-banking-etl",
        bullets: [
          "Built streaming ingestion pipeline using Python and PostgreSQL.",
        ],
      },
    ],
  };

  const markdown = serializeStructuredResumeToMarkdown(original);
  // Deterministic output
  assert.equal(serializeStructuredResumeToMarkdown(original), markdown);
  assert.ok(markdown.includes("# María José Núñez"));
  assert.ok(markdown.includes("Senior Analytics Engineer | Nubank"));
  assert.ok(markdown.includes("Data Analyst | BBVA México"));
  assert.ok(markdown.includes("Tecnológico de Monterrey"));
  assert.ok(markdown.includes("MX Open Banking ETL"));

  // Round-trip back to structured
  const parsed = parseResumeTextToStructured(markdown);
  assert.equal(parsed.contact.fullName, "María José Núñez");
  assert.equal(parsed.contact.email, "maria.nunez@example.com");
  assert.equal(parsed.contact.phone, "+52 55 1234 5678");
  assert.equal(parsed.contact.location, "Mexico City, Mexico");
  assert.equal(parsed.contact.linkedin, "https://linkedin.com/in/maria-nunez");
  assert.equal(parsed.contact.website, "https://marianunez.dev");
  assert.ok(parsed.summary.includes("Senior Analytics Engineer"));

  for (const skill of ["SQL", "Python", "dbt", "Power BI", "C++", "C#", ".NET", "Snowflake"]) {
    assert.ok(parsed.skills.includes(skill), `Missing skill ${skill} after round-trip`);
  }

  assert.equal(parsed.experience.length, 2);
  assert.equal(parsed.experience[0].title, "Senior Analytics Engineer");
  assert.equal(parsed.experience[0].company, "Nubank");
  assert.equal(parsed.experience[0].location, "Mexico City, Mexico");
  assert.equal(parsed.experience[0].startDate, "Jan 2022");
  assert.equal(parsed.experience[0].endDate, "Present");
  assert.equal(parsed.experience[0].current, true);
  assert.equal(parsed.experience[0].bullets.length, 2);

  assert.equal(parsed.experience[1].title, "Data Analyst");
  assert.equal(parsed.experience[1].company, "BBVA México");
  assert.equal(parsed.experience[1].startDate, "Mar 2019");
  assert.equal(parsed.experience[1].endDate, "Dec 2021");
  assert.equal(parsed.experience[1].current, false);
  assert.equal(parsed.experience[1].bullets.length, 1);

  assert.equal(parsed.education.length, 2);
  assert.equal(parsed.education[0].school, "Tecnológico de Monterrey");
  assert.equal(parsed.education[0].degree, "B.S.");
  assert.equal(parsed.education[0].field, "Computer Science");
  assert.equal(parsed.education[0].startDate, "2015");
  assert.equal(parsed.education[0].endDate, "2019");
  assert.equal(parsed.education[0].gpa, "3.9");

  assert.equal(parsed.education[1].school, "UNAM");
  assert.equal(parsed.education[1].degree, "Diplomado");
  assert.equal(parsed.education[1].field, "Data Science");

  assert.equal(parsed.projects.length, 1);
  assert.equal(parsed.projects[0].name, "MX Open Banking ETL");
  assert.equal(parsed.projects[0].role, "Creator");
  assert.equal(parsed.projects[0].url, "https://github.com/maria-nunez/open-banking-etl");
  assert.equal(parsed.projects[0].bullets.length, 1);
});

test("resolveStructuredResumeContent upgrades legacy flat-markdown Resume Profiles and extracts career snapshot", () => {
  const legacyMarkdown = `# Diego Morales
diego@example.com | +52 55 9999 0000 | CDMX, Mexico

## Summary
BI Developer with 4 years of SQL and Looker experience.

## Technical Skills
SQL, Python, Looker, BigQuery

## Professional Experience
### BI Developer | Clip
*Mexico City, Mexico | Jan 2021 - Present*
- Built self-serve Looker dashboards for merchant growth.

## Education
- B.S. Applied Mathematics — ITAM (2016 - 2020)
`;

  const upgraded = resolveStructuredResumeContent({
    content: legacyMarkdown,
    structuredContent: null,
  });

  assert.equal(upgraded.contact.fullName, "Diego Morales");
  assert.equal(upgraded.experience.length, 1);
  assert.equal(upgraded.experience[0].title, "BI Developer");
  assert.equal(upgraded.experience[0].company, "Clip");
  assert.equal(upgraded.experience[0].current, true);
  assert.equal(upgraded.education.length, 1);
  assert.equal(upgraded.education[0].school, "ITAM");

  const snapshot = extractSyncedCareerSnapshot(upgraded, "Senior BI Developer");
  assert.equal(snapshot.headline, "Senior BI Developer");
  assert.ok(snapshot.summary.includes("BI Developer"));
  assert.ok(snapshot.skills.includes("Looker"));
  assert.equal(snapshot.experience.length, 1);
  assert.equal(snapshot.education.length, 1);
  // Snapshot must NOT contain personal contact PII (phone/email/address)
  assert.equal("contact" in snapshot, false);
  assert.equal("phone" in snapshot, false);
  assert.equal("email" in snapshot, false);
});

test("normalizeStructuredResume sanitizes partial payloads and preserves valid fields", () => {
  assert.equal(normalizeStructuredResume(null), null);
  assert.equal(normalizeStructuredResume("not-an-object"), null);

  const normalized = normalizeStructuredResume({
    contact: { fullName: "  Ana Torres  ", email: "ANA@example.com " },
    summary: "  Data Scientist  ",
    skills: ["SQL", " sql ", "Python", ""],
    experience: [
      {
        title: "Data Scientist",
        company: "Kavak",
        startDate: "Jan 2022",
        endDate: "Present",
        bullets: ["- Built pricing models", "  "],
      },
    ],
    education: [{ school: "UNAM", degree: "M.S.", field: "Statistics" }],
    projects: [],
  });

  assert.ok(normalized);
  assert.equal(normalized.contact.fullName, "Ana Torres");
  assert.equal(normalized.contact.email, "ANA@example.com");
  assert.deepEqual(normalized.skills, ["SQL", "Python"]);
  assert.equal(normalized.experience[0].current, true);
  assert.ok(normalized.experience[0].id.length > 0);
  assert.deepEqual(normalized.experience[0].bullets, ["Built pricing models"]);
});

test("computeMultidimensionalMatchScore evaluates structured Resume Profiles accurately", () => {
  const structured: StructuredResumeContent = {
    contact: {
      fullName: "Sofía Garza",
      email: "sofia@example.com",
      phone: "+52 81 1234 5678",
      location: "Monterrey, Mexico",
    },
    summary: "Senior Data Analyst with 5 years in SQL, Python, dbt, and Power BI.",
    skills: ["SQL", "Python", "dbt", "Power BI", "Snowflake"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst",
        company: "Konfío",
        location: "Mexico City",
        startDate: "Jan 2021",
        endDate: "Present",
        current: true,
        bullets: ["Built Snowflake and dbt pipelines for credit analytics."],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "Tecnológico de Monterrey",
        degree: "B.S.",
        field: "Data Science",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [],
  };

  const score = computeMultidimensionalMatchScore(
    {
      id: "prof-struct",
      name: "Structured Data CV",
      targetRole: "Senior Data Analyst",
      content: "", // Even if flat content is empty, structuredContent must drive scoring
      structuredContent: structured,
      updatedAt: "2026-11-26T00:00:00.000Z",
    },
    {
      id: "job-1",
      title: "Senior Data Analyst",
      company: "Nubank",
      description:
        "Seeking a Senior Data Analyst with 4+ years experience in SQL, Python, dbt, Power BI, and Snowflake. B.S. in Data Science preferred.",
      requiredSkills: ["SQL", "Python", "dbt", "Power BI", "Snowflake"],
      experienceYears: 4,
    },
    { referenceDate: new Date("2026-01-01T00:00:00Z") }
  );

  assert.ok(score.overall >= 80, `Expected high Match Score >= 80, got ${score.overall}`);
  assert.equal(score.technicalSkills.missing.length, 0);
  assert.equal(score.experienceTimeline.candidateYears, 5);
});

test("serializeSyncedCareerSnapshot produces a plain JSON value for profiles.synced_career_json without contact PII", async () => {
  const { serializeSyncedCareerSnapshot } = await import("../src/lib/structured-resume");
  const json = serializeSyncedCareerSnapshot({
    headline: "Data Analyst",
    summary: "SQL and dashboards.",
    skills: ["SQL", "Power BI"],
    experience: [
      { id: "e1", title: "Analyst", company: "BBVA", location: "CDMX", startDate: "2022", endDate: "", current: true, bullets: ["Built KPIs"] },
    ],
    education: [],
    projects: [],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(json)), {
    headline: "Data Analyst",
    summary: "SQL and dashboards.",
    skills: ["SQL", "Power BI"],
    experience: [
      { id: "e1", title: "Analyst", company: "BBVA", location: "CDMX", startDate: "2022", endDate: "", current: true, bullets: ["Built KPIs"] },
    ],
    education: [],
    projects: [],
  });
  assert.equal(JSON.stringify(json).includes("syncedAt"), false);
});
