import test from "node:test";
import assert from "node:assert/strict";
import { PDFParse } from "pdf-parse";
import {
  formatPdfFilename,
  generateAtsVectorPdf,
  generateStructuredAtsVectorPdf,
} from "../src/lib/pdf/vector-pdf";
import type { StructuredResumeContent } from "../src/lib/structured-resume";

async function extractPdfTextAndPages(doc: ReturnType<typeof generateAtsVectorPdf>) {
  const bytes = new Uint8Array(doc.output("arraybuffer"));
  const parser = new PDFParse({ data: bytes });
  try {
    const result = await parser.getText();
    return {
      text: result.text,
      total: result.total,
      pages: result.pages,
      rawPdf: doc.output(),
    };
  } finally {
    await parser.destroy();
  }
}

/**
 * Extract all absolute Y coordinates (in PDF bottom-left user space, points)
 * of text-drawing operations across every page of a jsPDF document.
 * For Letter size (792 pt height) with 40 pt bottom margin, every visible text
 * baseline must satisfy y >= 40 (never clipped below the bottom margin).
 */
function extractPdfTextYCoordinates(rawPdf: string): number[] {
  const coords: number[] = [];
  // jsPDF writes text position either as "<x> <y> Td" or "1 0 0 1 <x> <y> Tm"
  // inside BT ... ET blocks. Note Td can be relative if multiple Td occur inside
  // one BT..ET, so we track current text matrix Y per BT..ET block.
  const btBlocks = rawPdf.match(/BT[\s\S]*?ET/g) ?? [];
  for (const block of btBlocks) {
    let currentY = 0;
    const ops = block.match(/(?:[-\d.]+\s+){5}[-\d.]+\s+Tm|[-\d.]+\s+[-\d.]+\s+Td|[-\d.]+\s+TL|T\*/g) ?? [];
    let leading = 0;
    for (const op of ops) {
      if (op.endsWith("Tm")) {
        const parts = op.trim().split(/\s+/);
        currentY = Number(parts[5]);
        coords.push(currentY);
      } else if (op.endsWith("Td")) {
        const parts = op.trim().split(/\s+/);
        currentY += Number(parts[1]);
        coords.push(currentY);
      } else if (op.endsWith("TL")) {
        leading = Number(op.trim().split(/\s+/)[0]);
      } else if (op === "T*") {
        currentY -= leading;
        coords.push(currentY);
      }
    }
  }
  return coords;
}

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

test("ATS Vector PDF paginates long multi-page resumes without clipping past bottom margin", async () => {
  const sections: string[] = [
    "# María José Núñez",
    "Mexico City, Mexico | maria@example.com | +52 55 1234 5678",
    "## Summary",
    "Senior Data Analyst with 7 years of experience building SQL pipelines, executive Power BI dashboards, and automated Python analytics workflows across fintech and e-commerce teams in Mexico.",
    "## Experience",
  ];

  for (let roleIdx = 1; roleIdx <= 6; roleIdx++) {
    sections.push(`### Senior Data Analyst ${roleIdx} — FinTech MX (202${roleIdx % 5} - Present)`);
    for (let b = 1; b <= 6; b++) {
      sections.push(
        `- Role ${roleIdx} Bullet ${b}: Architected end-to-end dbt and Snowflake analytical models serving 120 stakeholders, reducing query latency by 48% and automating weekly revenue reconciliation across Mexico and LatAm markets.`
      );
    }
  }
  sections.push("## Education");
  sections.push("B.S. in Applied Mathematics — UNAM, Ciudad de México (FINAL_TRAILING_MARKER)");

  const doc = generateAtsVectorPdf(sections.join("\n"), {
    candidateName: "María José Núñez",
    company: "Mercado Libre",
    jobTitle: "Senior Data Analyst",
  });

  assert.ok(
    doc.getNumberOfPages() > 1,
    `Expected multi-page PDF, got ${doc.getNumberOfPages()} page(s)`
  );

  const { text, total, rawPdf } = await extractPdfTextAndPages(doc);
  assert.equal(total, doc.getNumberOfPages());
  assert.ok(text.includes("Role 1 Bullet 1"), "First bullet should be present in extracted text");
  assert.ok(text.includes("Role 6 Bullet 6"), "Last experience bullet should be present in extracted text");
  assert.ok(text.includes("FINAL_TRAILING_MARKER"), "Trailing education line should not be truncated");

  const yCoords = extractPdfTextYCoordinates(rawPdf);
  assert.ok(yCoords.length > 30, "Should inspect drawn PDF text coordinates");
  const bottomMarginPt = 40;
  const minY = Math.min(...yCoords);
  assert.ok(
    minY >= bottomMarginPt - 1,
    `Expected all text baselines to stay above bottom margin (${bottomMarginPt}pt from page bottom), but found y=${minY}`
  );
});

test("ATS Vector PDF breaks wrapped bullets and paragraphs cleanly across exact page boundaries", async () => {
  // Fill page 1 to just above the bottom margin (~700pt of content) so the next
  // multi-line bullet starts on page 1 and MUST wrap across onto page 2 mid-bullet.
  const fillerLines: string[] = [
    "# Carlos Mendoza",
    "## Experience",
    "### Analytics Engineer — Banorte",
  ];
  // Each single-line bullet takes 16pt (12pt line + 4pt spacing); ~38 bullets puts cursor near y=710pt
  for (let i = 1; i <= 38; i++) {
    fillerLines.push(`- Maintained SQL pipeline job #${i} with automated data quality assertions.`);
  }

  const boundaryBullet =
    "- BOUNDARY_BULLET_START Led cross-functional migration of 85 legacy reporting tables into Snowflake and dbt Core, implementing automated schema-drift alerts, CI data diff tests, incremental partitioning across 4B event rows, cost governance dashboards in Power BI, and SLA monitoring for Mexico finance stakeholders BOUNDARY_BULLET_MIDDLE while mentoring six junior analysts on dimensional modeling, query optimization, and reproducible analytics engineering standards BOUNDARY_BULLET_END.";

  const fillerPage2: string[] = [];
  for (let i = 1; i <= 40; i++) {
    fillerPage2.push(`- Delivered BI dataset #${i} for commercial operations.`);
  }

  const boundaryParagraph =
    "BOUNDARY_PARA_START Additional technical leadership summary covering enterprise data warehouse modernization, BigQuery to Snowflake cost optimization, Python Airflow orchestration, automated reconciliation controls, bilingual executive stakeholder presentations across CDMX and Monterrey offices, and production analytics governance frameworks BOUNDARY_PARA_END.";

  const markdown = [
    ...fillerLines,
    boundaryBullet,
    ...fillerPage2,
    boundaryParagraph,
  ].join("\n");

  const doc = generateAtsVectorPdf(markdown, {
    candidateName: "Carlos Mendoza",
    jobTitle: "Analytics Engineer",
  });

  const { text, pages, rawPdf } = await extractPdfTextAndPages(doc);

  assert.ok(pages.length >= 2, `Expected at least 2 pages, got ${pages.length}`);
  assert.ok(pages[0].text.includes("BOUNDARY_BULLET_START"), "Boundary bullet should start on page 1");
  assert.ok(pages[1].text.includes("BOUNDARY_BULLET_END"), "Wrapped tail of boundary bullet should continue on page 2");
  assert.ok(text.includes("BOUNDARY_BULLET_MIDDLE"), "Middle of boundary bullet should not be clipped");
  assert.ok(text.includes("BOUNDARY_PARA_START"), "Boundary paragraph start should appear");
  assert.ok(text.includes("BOUNDARY_PARA_END"), "Boundary paragraph end should appear");

  const yCoords = extractPdfTextYCoordinates(rawPdf);
  const minY = Math.min(...yCoords);
  const maxY = Math.max(...yCoords);
  assert.ok(minY >= 39, `Text overflowed bottom margin: minY=${minY}`);
  assert.ok(maxY <= 792 - 40 + 1, `Text overflowed top margin: maxY=${maxY}`);
});

test("ATS Vector PDF strips inline and block markdown tokens while preserving Spanish text and technical identifiers", async () => {
  const markdown = `# **María José Núñez**
**Email:** maria_nunez@example.com | *Querétaro, México* | [GitHub](https://github.com/maria-nunez) | [LinkedIn](https://linkedin.com/in/maria-nunez)

---

## **Summary**
***Bilingual Senior Data Analyst*** with __6+ years__ of experience in \`SQL\`, \`Python\`, \`Power BI\`, C++, C#, .NET, and Node.js. Maintained _high-throughput_ \`data_warehouse_v2\` pipelines.

***

## Experience
### **Lead BI Analyst** — *Mercado Libre* (2022 - Present)
#### Key Analytics Initiatives
- Built **automated** \`dbt\` models for \`etl_pipeline_prod\` reducing reporting cycle time by __42%__.
* Partnered with _Finance_ and *Operations* teams using [Looker Dashboards](https://looker.example.com/dashboards).
+ Migrated ~~legacy Excel macros~~ into production Python scripts.
- **Unclosed bold phrase with stray *italic marker

___

## Education
- B.S. in *Data Science* — Tecnológico de Monterrey
`;

  const doc = generateAtsVectorPdf(markdown, {
    candidateName: "María José Núñez",
    company: "Mercado Libre",
    jobTitle: "Senior Data Analyst",
  });

  const { text } = await extractPdfTextAndPages(doc);

  // Clean expected content is preserved
  assert.ok(text.includes("María José Núñez"), "Spanish diacritics in name should be preserved");
  assert.ok(text.includes("Querétaro, México"), "Spanish diacritics in location should be preserved");
  assert.ok(text.includes("Email: maria_nunez@example.com"), "Email with underscore should be preserved intact");
  assert.ok(text.includes("GitHub"), "Markdown link label should be preserved");
  assert.ok(text.includes("LinkedIn"), "Second markdown link label should be preserved");
  assert.ok(text.includes("Bilingual Senior Data Analyst"), "Triple-asterisk bold italic text should be preserved");
  assert.ok(text.includes("6+ years"), "Double-underscore bold text should be preserved");
  assert.ok(text.includes("SQL, Python, Power BI, C++, C#, .NET, and Node.js"), "Inline code & punctuation skills should be preserved");
  assert.ok(text.includes("data_warehouse_v2"), "Underscores inside identifiers should not be stripped");
  assert.ok(text.includes("etl_pipeline_prod"), "Underscores inside pipeline names should not be stripped");
  assert.ok(text.includes("Lead BI Analyst"), "Bold text inside H3 heading should be preserved");
  assert.ok(text.includes("Key Analytics Initiatives"), "H4 heading text should be preserved");
  assert.ok(text.includes("Looker Dashboards"), "Bullet markdown link text should be preserved");
  assert.ok(text.includes("legacy Excel macros"), "Strikethrough inner text should be preserved");
  assert.ok(text.includes("Unclosed bold phrase"), "Text with malformed markdown should still render cleanly");

  // ZERO raw markdown tokens in extracted PDF text
  assert.ok(!text.includes("**"), `Found raw '**' in exported PDF text:\n${text}`);
  assert.ok(!text.includes("*"), `Found raw '*' in exported PDF text:\n${text}`);
  assert.ok(!text.includes("---"), `Found raw '---' in exported PDF text:\n${text}`);
  assert.ok(!text.includes("***"), `Found raw '***' in exported PDF text:\n${text}`);
  assert.ok(!text.includes("___"), `Found raw '___' in exported PDF text:\n${text}`);
  assert.ok(!text.includes("__"), `Found raw '__' in exported PDF text:\n${text}`);
  assert.ok(!text.includes("`"), `Found raw backtick in exported PDF text:\n${text}`);
  assert.ok(!text.includes("]("), `Found raw markdown link syntax in exported PDF text:\n${text}`);
  assert.ok(!text.includes("####"), `Found raw '####' heading marker in exported PDF text:\n${text}`);
  assert.ok(!text.includes("~~"), `Found raw '~~' strikethrough marker in exported PDF text:\n${text}`);
  assert.ok(!text.includes("https://github.com/maria-nunez"), `Found raw markdown link URL instead of clean label:\n${text}`);
});

test("ATS Vector PDF strips nested inline markdown and inline triple-hyphens cleanly", async () => {
  const markdown = `# Ana Sofía Reyes
### [**Senior Data Engineer**](https://example.com/role) --- *Nubank*
- **Built *real-time* SQL pipelines** across **CDMX** and **Monterrey**.
`;
  const doc = generateAtsVectorPdf(markdown, {
    candidateName: "Ana Sofía Reyes",
    company: "Nubank",
    jobTitle: "Senior Data Engineer",
  });
  const { text, rawPdf } = await extractPdfTextAndPages(doc);

  assert.ok(text.includes("Senior Data Engineer"), "Nested bold link heading should preserve text");
  assert.ok(text.includes("Built real-time SQL pipelines across CDMX and Monterrey."), "Nested bold+italic should render cleanly");
  assert.ok(!text.includes("**"), `Unexpected '**' in text:\n${text}`);
  assert.ok(!text.includes("*"), `Unexpected '*' in text:\n${text}`);
  assert.ok(!text.includes("---"), `Unexpected '---' in text:\n${text}`);

  // Metadata should reflect FlowFRU ATS Vector PDF rather than legacy Wayfinder/Aerospace strings
  assert.ok(rawPdf.includes("FlowFRU"), "PDF metadata should credit FlowFRU");
  assert.ok(!rawPdf.includes("Wayfinder"), "PDF metadata should not reference legacy Wayfinder brand");
  assert.ok(!rawPdf.includes("Aerospace"), "PDF metadata should not hardcode Aerospace keywords");
});

test("PDF filename formatting sanitizes unsafe characters across templates and custom edits while preserving Spanish diacritics", () => {
  // Illegal filesystem characters stripped across template fields
  assert.equal(
    formatPdfFilename({
      candidateName: "María José Núñez / Dev*",
      company: 'Nubank: "MX"',
      jobTitle: "Senior Data Analyst | BI?",
      templateFormat: "name-company-role",
    }),
    "María José Núñez Dev - Nubank MX - Senior Data Analyst BI.pdf"
  );

  // name-resume template
  assert.equal(
    formatPdfFilename({
      candidateName: "María José Núñez",
      templateFormat: "name-resume",
    }),
    "María José Núñez - Resume.pdf"
  );

  // Custom filename sanitization (path traversal, illegal chars, uppercase .PDF)
  assert.equal(
    formatPdfFilename({
      candidateName: "María José Núñez",
      fileName: "../secret/My:Custom*Resume?.PDF",
      templateFormat: "custom",
    }),
    "secretMyCustomResume.pdf"
  );

  // Whitespace-only or illegal-only custom name falls back cleanly
  assert.equal(
    formatPdfFilename({
      candidateName: "María José Núñez",
      fileName: "   ///:::   ",
      templateFormat: "custom",
    }),
    "María José Núñez - Resume.pdf"
  );

  // Illegal-only candidate/company/role fields fall back cleanly (never empty segments)
  assert.equal(
    formatPdfFilename({
      candidateName: "///",
      company: "***",
      jobTitle: "???",
      templateFormat: "name-company-role",
    }),
    "Resume - Company - Role.pdf"
  );

  // Default template uses custom fileName if provided, sanitized with .pdf suffix
  assert.equal(
    formatPdfFilename({
      fileName: "  Tailored:Data/Analyst  ",
    }),
    "TailoredDataAnalyst.pdf"
  );
});

test("generateStructuredAtsVectorPdf renders structured Resume Profile with selectable text, Spanish diacritics, and zero raw markdown", async () => {
  const structured: StructuredResumeContent = {
    contact: {
      fullName: "María José Núñez",
      email: "maria_nunez@example.com",
      phone: "+52 55 1234 5678",
      location: "Querétaro, México",
      linkedin: "https://linkedin.com/in/maria-nunez",
      website: "https://marianunez.dev",
    },
    summary:
      "**Senior Analytics Engineer** specializing in `SQL`, `Python`, C++, C#, .NET, and `data_warehouse_v2` platforms.",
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
          "Built **incremental** `dbt` models serving 120 stakeholders across CDMX.",
          "Cut Snowflake query latency by *45%* for credit risk dashboards.",
        ],
      },
      {
        id: "exp-2",
        title: "Data Analyst",
        company: "BBVA México",
        location: "Monterrey, México",
        startDate: "Mar 2019",
        endDate: "Dec 2021",
        current: false,
        bullets: [
          "Automated Power BI executive reports using SQL and Python.",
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
    ],
    projects: [
      {
        id: "proj-1",
        name: "MX Open Banking ETL",
        role: "Lead Maintainer",
        startDate: "2023",
        endDate: "2024",
        url: "https://github.com/maria-nunez/open-banking-etl",
        bullets: ["Engineered real-time financial reconciliation pipeline in Python."],
      },
    ],
  };

  // Both direct helper and overloaded generateAtsVectorPdf accept StructuredResumeContent
  const doc = generateStructuredAtsVectorPdf(structured, {
    company: "Nubank",
    jobTitle: "Senior Analytics Engineer",
  });
  const docOverload = generateAtsVectorPdf(structured, {
    company: "Nubank",
    jobTitle: "Senior Analytics Engineer",
  });
  assert.ok(docOverload.getNumberOfPages() >= 1);

  const { text, rawPdf } = await extractPdfTextAndPages(doc);

  assert.ok(text.includes("María José Núñez"));
  assert.ok(text.includes("maria_nunez@example.com"));
  assert.ok(text.includes("Querétaro, México"));
  assert.ok(text.includes("Senior Analytics Engineer"));
  assert.ok(text.includes("Nubank"));
  assert.ok(text.includes("Jan 2022"));
  assert.ok(text.includes("Present"));
  assert.ok(text.includes("BBVA México"));
  assert.ok(text.includes("Tecnológico de Monterrey"));
  assert.ok(text.includes("GPA: 3.9"));
  assert.ok(text.includes("MX Open Banking ETL"));
  assert.ok(text.includes("C++"));
  assert.ok(text.includes("C#"));
  assert.ok(text.includes(".NET"));
  assert.ok(text.includes("data_warehouse_v2"));

  // Zero raw markdown tokens even when input fields contained markdown syntax
  assert.ok(!text.includes("**"), `Unexpected '**' in structured PDF:\n${text}`);
  assert.ok(!text.includes("*"), `Unexpected '*' in structured PDF:\n${text}`);
  assert.ok(!text.includes("`"), `Unexpected backtick in structured PDF:\n${text}`);
  assert.ok(!text.includes("---"), `Unexpected '---' in structured PDF:\n${text}`);
  assert.ok(rawPdf.includes("FlowFRU"));
});

test("generateStructuredAtsVectorPdf paginates long structured resumes cleanly within page margins", async () => {
  const structured: StructuredResumeContent = {
    contact: {
      fullName: "Carlos Mendoza",
      email: "carlos@example.com",
      phone: "+52 55 8888 9999",
      location: "Mexico City, Mexico",
    },
    summary:
      "Principal Data Engineer with 10+ years designing multi-region data platforms across Mexican financial institutions.",
    skills: ["SQL", "Python", "Snowflake", "dbt", "Airflow", "Spark", "Kafka", "AWS", "Terraform"],
    experience: Array.from({ length: 6 }, (_, idx) => ({
      id: `exp-${idx + 1}`,
      title: `Lead Data Engineer ${idx + 1}`,
      company: `Enterprise Bank MX ${idx + 1}`,
      location: "Mexico City, Mexico",
      startDate: `Jan ${2016 + idx}`,
      endDate: idx === 5 ? "Present" : `Dec ${2016 + idx}`,
      current: idx === 5,
      bullets: Array.from(
        { length: 6 },
        (_, b) =>
          `Structured Role ${idx + 1} Bullet ${b + 1}: Architected scalable Snowflake, dbt Core, and Python Airflow pipelines serving 200+ financial analysts and reducing batch SLA runtime by 46% across Mexico City and Monterrey hubs.`
      ),
    })),
    education: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Applied Mathematics",
        startDate: "2011",
        endDate: "2015",
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "FINAL_STRUCTURED_PROJECT_MARKER",
        role: "Author",
        bullets: ["Published open-source SQL lineage analyzer."],
      },
    ],
  };

  const doc = generateStructuredAtsVectorPdf(structured, {
    jobTitle: "Principal Data Engineer",
  });
  assert.ok(doc.getNumberOfPages() >= 2, `Expected multi-page structured PDF, got ${doc.getNumberOfPages()}`);

  const { text, rawPdf } = await extractPdfTextAndPages(doc);
  assert.ok(text.includes("Structured Role 1 Bullet 1"));
  assert.ok(text.includes("Structured Role 6 Bullet 6"));
  assert.ok(text.includes("FINAL_STRUCTURED_PROJECT_MARKER"));

  const yCoords = extractPdfTextYCoordinates(rawPdf);
  const minY = Math.min(...yCoords);
  const maxY = Math.max(...yCoords);
  assert.ok(minY >= 39, `Structured PDF text overflowed bottom margin: minY=${minY}`);
  assert.ok(maxY <= 792 - 40 + 1, `Structured PDF text overflowed top margin: maxY=${maxY}`);
});

test("generateStructuredAtsVectorPdf renders Certifications section cleanly", async () => {
  const structured: StructuredResumeContent = {
    contact: {
      fullName: "Elena Morales",
      email: "elena@example.com",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
    },
    summary: "Senior Data Analyst.",
    skills: ["SQL", "Power BI"],
    experience: [],
    education: [],
    projects: [],
    certifications: [
      {
        id: "cert-1",
        name: "AWS Certified Data Engineer",
        issuer: "Amazon Web Services",
        issueDate: "Jan 2024",
        expirationDate: "Jan 2027",
        credentialId: "AWS-DE-442",
      },
    ],
  };

  const doc = generateStructuredAtsVectorPdf(structured);
  const { text } = await extractPdfTextAndPages(doc);
  assert.ok(text.includes("CERTIFICATIONS"), `Missing CERTIFICATIONS heading in PDF:\n${text}`);
  assert.ok(text.includes("AWS Certified Data Engineer"));
  assert.ok(text.includes("Amazon Web Services"));
  assert.ok(text.includes("AWS-DE-442"));
  assert.ok(!text.includes("**"));
});

test("generateStructuredAtsVectorPdf projects 4-dimension Language Proficiency cleanly as Language (General)", async () => {
  const structured: StructuredResumeContent = {
    contact: {
      fullName: "Mateo Salgado",
      email: "mateo@example.com",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
    },
    summary: "Analytics Engineer.",
    skills: ["SQL", "Python"],
    experience: [],
    education: [],
    projects: [],
    certifications: [],
  };

  const doc = generateStructuredAtsVectorPdf(structured, {
    candidateLanguages: [
      {
        id: "lang-1",
        language: "Spanish",
        general: "Native",
        reading: "Native",
        speaking: "Native",
        writing: "Native",
      },
      {
        id: "lang-2",
        language: "English",
        general: "C1",
        reading: "C2",
        speaking: "B2",
        writing: "C1",
      },
    ],
  });

  const { text } = await extractPdfTextAndPages(doc);
  assert.ok(text.includes("LANGUAGES"), `Missing LANGUAGES heading in PDF:\n${text}`);
  assert.ok(
    text.includes("Spanish (Native), English (C1)"),
    `Expected concise 'Spanish (Native), English (C1)' in PDF:\n${text}`
  );
  // Must NOT clutter ATS Vector PDF with 4 sub-level dimensions
  assert.ok(!text.includes("Reading"), `Unexpected 'Reading' sub-level in PDF:\n${text}`);
  assert.ok(!text.includes("Speaking"), `Unexpected 'Speaking' sub-level in PDF:\n${text}`);
  assert.ok(!text.includes("Writing"), `Unexpected 'Writing' sub-level in PDF:\n${text}`);
  assert.ok(!text.includes("C2"), `Per-skill override C2 must not leak into concise PDF projection:\n${text}`);
});
