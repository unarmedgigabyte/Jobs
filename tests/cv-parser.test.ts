import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  extractTextFromFile,
  parseCvTextWithHeuristics,
} from "../src/lib/cv-parser";

const FIXTURES_DIR = join(process.cwd(), "tests", "fixtures");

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

test("parseCvTextWithHeuristics preserves Spanish diacritics and extracts punctuation skills", () => {
  const spanishResume = `
María José Núñez
maria.nunez@example.com | +52 442 555 0198 | Querétaro, Mexico

Summary
Senior Data Engineer focused on BI pipelines and backend tooling.

Skills
C++, C#, .NET, Node.js, Power BI, SQL, Python

Work Experience
Analytics Engineer at DataMX (2021 - 2025)

Education
B.S. Computer Science, Tecnológico de Monterrey
  `;

  const result = parseCvTextWithHeuristics(spanishResume);

  assert.equal(result.fullName, "María José Núñez");
  assert.equal(result.city, "Querétaro");
  assert.equal(result.region, "Querétaro");
  assert.equal(result.country, "Mexico");
  for (const expectedSkill of ["C++", "C#", ".NET", "Node.js", "Power BI", "SQL", "Python"]) {
    assert.ok(
      result.skills.includes(expectedSkill),
      `Expected skill "${expectedSkill}" in [${result.skills.join(", ")}]`
    );
  }
});

test("parseCvTextWithHeuristics does not falsely extract .NET from .net email addresses", () => {
  const resumeWithDotNetEmail = `
Ana Sofía Pérez
ana.perez@company.net | Monterrey, Nuevo León

Skills
SQL, Power BI, Python
  `;

  const result = parseCvTextWithHeuristics(resumeWithDotNetEmail);

  assert.equal(result.fullName, "Ana Sofía Pérez");
  assert.equal(result.city, "Monterrey");
  assert.ok(result.skills.includes("SQL"));
  assert.ok(result.skills.includes("Power BI"));
  assert.ok(!result.skills.includes(".NET"), "Should not match .NET inside company.net email");
});

test("extractTextFromFile extracts readable text from real PDF fixture", async () => {
  const pdfBuffer = readFileSync(join(FIXTURES_DIR, "sample-resume.pdf"));
  const text = await extractTextFromFile(pdfBuffer, "sample-resume.pdf");

  assert.ok(text.includes("María José Núñez"), `PDF text missing Spanish name: ${text}`);
  assert.ok(text.includes("Querétaro"), `PDF text missing Querétaro: ${text}`);
  assert.ok(text.includes("C++"), `PDF text missing C++: ${text}`);
  assert.ok(text.includes("Power BI"), `PDF text missing Power BI: ${text}`);

  const parsed = parseCvTextWithHeuristics(text);
  assert.equal(parsed.fullName, "María José Núñez");
  assert.equal(parsed.city, "Querétaro");
  assert.ok(parsed.skills.includes("C++"));
  assert.ok(parsed.skills.includes("C#"));
  assert.ok(parsed.skills.includes(".NET"));
  assert.ok(parsed.skills.includes("Node.js"));
  assert.ok(parsed.skills.includes("Power BI"));
  assert.ok(parsed.skills.includes("SQL"));
});

test("extractTextFromFile extracts readable text from real DOCX fixture", async () => {
  const docxBuffer = readFileSync(join(FIXTURES_DIR, "sample-resume.docx"));
  const text = await extractTextFromFile(docxBuffer, "sample-resume.docx");

  assert.ok(text.includes("María José Núñez"), `DOCX text missing Spanish name: ${text}`);
  assert.ok(text.includes("Querétaro"), `DOCX text missing Querétaro: ${text}`);
  assert.ok(!text.includes("PK\u0003\u0004"), "DOCX extraction must not return raw ZIP bytes");

  const parsed = parseCvTextWithHeuristics(text);
  assert.equal(parsed.fullName, "María José Núñez");
  assert.equal(parsed.city, "Querétaro");
  assert.ok(parsed.skills.includes("C++"));
  assert.ok(parsed.skills.includes("C#"));
  assert.ok(parsed.skills.includes(".NET"));
  assert.ok(parsed.skills.includes("Node.js"));
  assert.ok(parsed.skills.includes("Power BI"));
  assert.ok(parsed.skills.includes("SQL"));
});

test("extractTextFromFile rejects corrupted PDF/DOCX binaries and unsupported formats", async () => {
  const garbage = Buffer.from("not-a-valid-document-binary", "utf-8");

  await assert.rejects(() => extractTextFromFile(garbage, "broken.pdf"));
  await assert.rejects(() => extractTextFromFile(garbage, "broken.docx"));
  await assert.rejects(() => extractTextFromFile(garbage, "photo.png"));
});
