import test from "node:test";
import assert from "node:assert/strict";
import { formatPdfFilename, generateAtsVectorPdf } from "../src/lib/pdf/vector-pdf";

test("PDF filename generator produces standard ATS templates and custom names", () => {
  const nameCompanyRole = formatPdfFilename({
    candidateName: "Jordan Alvarez",
    company: "Safran",
    jobTitle: "Propulsion Engineer",
    templateFormat: "name-company-role",
  });
  assert.equal(nameCompanyRole, "Jordan Alvarez - Safran - Propulsion Engineer.pdf");

  const nameRole = formatPdfFilename({
    candidateName: "Jordan Alvarez",
    jobTitle: "Mechanical Engineer",
    templateFormat: "name-role",
  });
  assert.equal(nameRole, "Jordan Alvarez - Mechanical Engineer - Resume.pdf");

  const custom = formatPdfFilename({
    fileName: "My_Custom_Resume_2026",
    templateFormat: "custom",
  });
  assert.equal(custom, "My_Custom_Resume_2026.pdf");
});

test("Vector PDF generator produces jsPDF document without errors", () => {
  const markdown = `# Jordan Alvarez
## Summary
Experienced Systems Engineer.
## Experience
### Senior Engineer - Bombardier
- Developed flight control integration using DO-178C.
`;
  const doc = generateAtsVectorPdf(markdown, {
    candidateName: "Jordan Alvarez",
    jobTitle: "Systems Engineer",
  });
  assert.ok(doc);
  assert.equal(typeof doc.output, "function");
});
