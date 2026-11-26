import test from "node:test";
import assert from "node:assert/strict";
import { parseCvTextWithHeuristics } from "../src/lib/cv-parser";

test("parseCvTextWithHeuristics extracts applicant details, contact, and skills", () => {
  const sampleResume = `
Carlos Hernandez
carlos.hernandez@example.com | +52 55 1234 5678 | Mexico City, Mexico

Summary
Experienced Aerospace Engineer with 6+ years in CAD modeling, CATIA, and structural analysis.

Skills
SolidWorks, CATIA, Python, Project Management, Agile

Work Experience
Senior Design Engineer at Safran
- Led CAD modeling for turbine components
- Reduced structural defects by 15%

Education
B.S. Aerospace Engineering, UNAM
  `;

  const result = parseCvTextWithHeuristics(sampleResume);

  assert.equal(result.fullName, "Carlos Hernandez");
  assert.equal(result.email, "carlos.hernandez@example.com");
  assert.equal(result.phone, "+52 55 1234 5678");
  assert.equal(result.city, "Mexico City");
  assert.equal(result.country, "Mexico");
  assert.ok(result.skills.includes("CATIA"));
  assert.ok(result.skills.includes("Python"));
  assert.ok(result.workHistory.length > 0);
  assert.ok(result.education.length > 0);
});
