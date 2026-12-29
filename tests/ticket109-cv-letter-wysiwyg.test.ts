import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResumeProfile } from "../src/lib/types";

(globalThis as { React?: typeof React }).React = React;

function makeSampleProfile(overrides: Partial<ResumeProfile> = {}): ResumeProfile {
  return {
    id: "prof-109-1",
    name: "sofia_garza_cv_final_v3",
    targetRole: "Senior Data Analyst",
    content: [
      "# Sofía Garza",
      "sofia@example.com | +52 55 1234 5678 | Mexico City, Mexico",
      "",
      "## Professional Summary",
      "Senior Data Analyst building SQL pipelines and executive BI dashboards.",
      "",
      "## Technical Skills",
      "- SQL, Python, dbt, Power BI, Snowflake",
      "",
      "## Professional Experience",
      "### Senior Data Analyst | Nubank",
      "*Mexico City, Mexico | Jan 2022 - Present*",
      "- Built incremental dbt models cutting query latency by 45%.",
    ].join("\n"),
    structuredContent: {
      contact: {
        fullName: "Sofía Garza",
        email: "sofia@example.com",
        phone: "+52 55 1234 5678",
        location: "Mexico City, Mexico",
      },
      summary: "Senior Data Analyst building SQL pipelines and executive BI dashboards.",
      skills: ["SQL", "Python", "dbt", "Power BI", "Snowflake"],
      experience: [
        {
          id: "exp-1",
          title: "Senior Data Analyst",
          company: "Nubank",
          location: "Mexico City, Mexico",
          startDate: "Jan 2022",
          endDate: "Present",
          current: true,
          bullets: ["Built incremental dbt models cutting query latency by 45%."],
        },
      ],
      education: [
        {
          id: "edu-1",
          school: "Tecnológico de Monterrey",
          degree: "B.S.",
          field: "Applied Mathematics",
          startDate: "2016",
          endDate: "2020",
        },
      ],
      projects: [],
      certifications: [],
    },
    parsedSkills: ["SQL", "Python", "dbt", "Power BI", "Snowflake"],
    isMaster: true,
    updatedAt: "2026-12-15T12:00:00.000Z",
    originalFileMime:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    originalDocxPath: "user-1/prof-109-1/original.docx",
    ...overrides,
  };
}

test("Slice 1: PdfExportBar renders strictly two thin lines (Line 1 editable .pdf filename input, Line 2 preset dropdown + Download PDF) with bidirectional preset/input sync", async () => {
  const pdfBarMod = (await import("../src/components/cv/PdfExportBar")) as typeof import("../src/components/cv/PdfExportBar") & {
    applyFilenamePresetSelection?: (params: {
      nextTemplate: "name-role" | "name-company-role" | "name-resume" | "custom";
      currentInputValue: string;
      candidateName: string;
      company?: string;
      jobTitle?: string;
    }) => {
      template: "name-role" | "name-company-role" | "name-resume" | "custom";
      inputValue: string;
    };
    applyFilenameInputEdit?: (nextValue: string) => {
      template: "custom";
      inputValue: string;
    };
  };

  const profile = makeSampleProfile();

  // 1. SSR markup: strictly two lines, editable input on Line 1, select + Download PDF on Line 2
  const html = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile,
      company: "Nubank",
      jobTitle: "Staff Data Analyst",
    })
  );

  // Line 1: directly editable .pdf filename input prefilled with active preset filename
  assert.match(html, /data-testid="pdf-export-line-1"/);
  assert.match(html, /data-testid="pdf-filename-input"/);
  assert.match(
    html,
    /<input[^>]*data-testid="pdf-filename-input"[^>]*value="Sofía Garza - Nubank - Staff Data Analyst\.pdf"/
  );

  // Line 2: 3 inline filename preset buttons + Download PDF button on the same line (no Custom button)
  assert.match(html, /data-testid="pdf-export-line-2"/);
  assert.match(html, /data-testid="pdf-filename-presets"/);
  assert.equal(html.includes('<select'), false, "Filename format dropdown must be replaced with inline buttons");
  assert.match(html, /data-testid="pdf-filename-preset-name-role"[^>]*>Name - Role<\/button>/);
  assert.match(html, /data-testid="pdf-filename-preset-name-company-role"[^>]*>Name - Company - Role<\/button>/);
  assert.match(html, /data-testid="pdf-filename-preset-name-resume"[^>]*>Name - Resume<\/button>/);
  assert.equal(html.includes('data-testid="pdf-filename-preset-custom"'), false, "Custom preset button must be removed");
  assert.match(html, /Download PDF/);

  // Removed clutter must NOT exist (even when profile has originalDocxPath)
  assert.equal(html.includes('role="radiogroup"'), false, "Must not render old 4-button radio grid");
  assert.equal(html.includes("Preview / Edit Styled Layout"), false, "Must remove Preview / Edit Styled Layout button");
  assert.equal(html.includes("Download Patched .docx"), false, "Must remove Download Patched .docx button");
  assert.equal(html.includes("Letter (8.5×11)"), false, "Must not render Letter/A4 toggle");
  assert.equal(html.includes("A4"), false, "Must not render A4 toggle");
  assert.equal(html.includes("sofia_garza_cv_final_v3"), false, "Must prefer contact.fullName over profile.name");

  // Exactly 4 buttons inside the 2-line bar: 3 filename presets + Download PDF
  const buttons = html.match(/<button\b/g) ?? [];
  assert.equal(buttons.length, 4, `Expected 3 filename preset buttons + Download PDF (4 total), got ${buttons.length}`);

  // 2. Switching initialTemplate updates Line 1 editable filename input value
  const htmlNameResume = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile,
      company: "Nubank",
      jobTitle: "Staff Data Analyst",
      initialTemplate: "name-resume",
    })
  );
  assert.match(
    htmlNameResume,
    /<input[^>]*data-testid="pdf-filename-input"[^>]*value="Sofía Garza - Resume\.pdf"/
  );

  // 3. Custom initial filename renders directly in Line 1 input with .pdf
  const htmlCustom = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile,
      company: "Nubank",
      jobTitle: "Staff Data Analyst",
      initialTemplate: "custom",
      initialCustomFilename: "Sofia_Nubank_2026",
    })
  );
  assert.match(
    htmlCustom,
    /<input[^>]*data-testid="pdf-filename-input"[^>]*value="Sofia_Nubank_2026\.pdf"/
  );

  // 4. Bidirectional sync state transitions
  assert.equal(typeof pdfBarMod.applyFilenamePresetSelection, "function");
  assert.equal(typeof pdfBarMod.applyFilenameInputEdit, "function");

  const afterSelectRole = pdfBarMod.applyFilenamePresetSelection!({
    nextTemplate: "name-role",
    currentInputValue: "Sofía Garza - Nubank - Staff Data Analyst.pdf",
    candidateName: "Sofía Garza",
    company: "Nubank",
    jobTitle: "Staff Data Analyst",
  });
  assert.deepEqual(afterSelectRole, {
    template: "name-role",
    inputValue: "Sofía Garza - Staff Data Analyst - Resume.pdf",
  });

  const afterSelectCustom = pdfBarMod.applyFilenamePresetSelection!({
    nextTemplate: "custom",
    currentInputValue: "Sofía Garza - Staff Data Analyst - Resume.pdf",
    candidateName: "Sofía Garza",
    company: "Nubank",
    jobTitle: "Staff Data Analyst",
  });
  assert.deepEqual(afterSelectCustom, {
    template: "custom",
    inputValue: "Sofía Garza - Staff Data Analyst - Resume.pdf",
  });

  const afterTyping = pdfBarMod.applyFilenameInputEdit!("My_Tailored_CV_2026.pdf");
  assert.deepEqual(afterTyping, {
    template: "custom",
    inputValue: "My_Tailored_CV_2026.pdf",
  });
});

test("Slice 2: CvSplitEditor keeps top workspace bar intact, compresses right export header to the thin 2-line card without Letter/A4 or helper text, and gives preview ~60% width", async () => {
  const { CvSplitEditor } = await import("../src/components/cv/CvSplitEditor");
  const sample = makeSampleProfile({
    id: "prof-109-split",
    name: "Sofía — Analytics CV",
    isActive: false,
    styleProfile: {
      accentColor: "#0f766e",
      textColor: "#1e293b",
      mutedColor: "#64748b",
      fontFamily: "serif",
      layout: "two-column",
      headingStyle: "accent-bar",
      pageSize: "a4",
    },
  });

  const html = renderToStaticMarkup(
    React.createElement(CvSplitEditor, {
      profile: {
        ...sample,
        parsedSkills: sample.parsedSkills ?? [],
        isMaster: Boolean(sample.isMaster),
        isActive: false,
        createdAt: "2026-12-01T00:00:00.000Z",
      },
      isPrimary: false,
      isSaving: false,
      isMutating: false,
      isSyncingProfile: false,
      onBack: () => {},
      onTitleChange: () => {},
      onTargetRoleChange: () => {},
      onDocumentChange: () => {},
      onSetPrimary: () => {},
      onSyncToProfile: () => {},
      onOpenTailor: () => {},
      tailorLabel: "Tailor for Job",
    })
  );

  // Top workspace bar remains intact
  assert.ok(html.includes("Back to CV"), "Top workspace bar must keep Back to CV");
  assert.ok(html.includes("Use as primary"), "Top workspace bar must keep Use as primary");
  assert.ok(html.includes("Saved ·"), "Top workspace bar must keep autosave status");
  assert.ok(html.includes("Tailor for Job"), "Top workspace bar must keep Tailor for Job");
  assert.ok(html.includes("Update to profile"), "Top workspace bar must keep Update to profile");

  // Split grid allocates ~35% left / ~65% right preview width
  assert.match(
    html,
    /data-testid="cv-split-grid"[^>]*class="[^"]*minmax\(0,35fr\)_minmax\(0,65fr\)/,
    "Split editor grid must allocate ~35% left / ~65% right preview width"
  );

  // Right export header is strictly the thin 2-line card (no Letter/A4, no helper text, no HTML/DOCX buttons)
  const headerMatch = html.match(
    /data-testid="cv-details-header"[\s\S]*?data-testid="cv-preview-scroll-container"/
  );
  assert.ok(headerMatch, "Expected cv-details-header above cv-preview-scroll-container");
  const headerHtml = headerMatch[0];

  assert.match(headerHtml, /data-testid="pdf-export-line-1"/);
  assert.match(headerHtml, /data-testid="pdf-export-line-2"/);
  assert.match(headerHtml, /data-testid="pdf-filename-input"/);
  assert.match(headerHtml, /data-testid="pdf-filename-presets"/);
  assert.match(headerHtml, /Download PDF/);

  // US Letter badge must NOT appear at the top of the CV canvas, and inline editing IS active in CvSplitEditor
  assert.equal(html.includes("US Letter (8.5"), false, "Must remove US Letter badge at the top of the CV");
  assert.equal(html.includes('data-testid="cv-single-page-guide"'), false, "Must remove US Letter page badge");
  assert.match(html, /data-inline-editable="true"/);
  assert.match(html, /contenteditable="true"/i);

  assert.equal(headerHtml.includes('aria-label="Paper size"'), false, "Must remove Letter/A4 toggle");
  assert.equal(headerHtml.includes("A4"), false, "Must remove A4 label from export header");
  assert.equal(
    headerHtml.includes("Click any line on the page below to edit directly"),
    false,
    "Must remove inline-paper-edit helper text"
  );
  assert.equal(headerHtml.includes("Preview / Edit Styled Layout"), false);
  assert.equal(headerHtml.includes("Download Patched .docx"), false);
  assert.equal(headerHtml.includes('role="radiogroup"'), false);
});

test("Slice 3: PaperResumeCanvas renders read-only, border-safe, proportionally scaled, style-matched US Letter sheets (1-column & 2-column) and flows long resumes onto page 2+", async () => {
  const { PaperResumeCanvas } = await import("../src/components/cv/PaperResumeCanvas");

  const longUrl =
    "https://portfolio.example.com/analytics/very-long-unbroken-case-study-path-2026-mexico-city-telemetry-dashboard";

  const twoColumnStructured = {
    contact: {
      fullName: "Elena Morales",
      email: "elena.morales@example.com",
      phone: "+52 55 4444 3333",
      location: "Mexico City, Mexico",
      website: longUrl,
    },
    summary: "**Senior Data Analyst** specializing in `SQL`, Python, and Power BI.",
    skills: ["SQL", "Python", "dbt", "Snowflake", "Power BI"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst",
        company: "Nubank",
        location: "Mexico City, Mexico",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: [
          "Built **automated** `dbt` models reducing reporting latency by 40%.",
          `Published public architecture notes at ${longUrl}.`,
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Applied Mathematics",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [],
    certifications: [
      {
        id: "cert-1",
        name: "AWS Certified Data Engineer",
        issuer: "AWS",
        issueDate: "2024",
      },
    ],
  };

  // 1. Two-column serif teal style DNA forced to US Letter (even if styleProfile.pageSize is "a4")
  const twoColHtml = renderToStaticMarkup(
    React.createElement(PaperResumeCanvas, {
      content: "# Elena Morales",
      structuredContent: twoColumnStructured,
      projectedLanguages: [
        { language: "Spanish", general: "Native" },
        { language: "English", general: "C1" },
      ],
      styleProfile: {
        accentColor: "#0f766e",
        textColor: "#1e293b",
        mutedColor: "#64748b",
        fontFamily: "serif",
        primaryFontName: "Georgia",
        layout: "two-column",
        headingStyle: "accent-bar",
        pageSize: "a4",
      },
    })
  );

  // Strictly US Letter aspect ratio & metadata
  assert.match(twoColHtml, /data-testid="cv-paper-page"/);
  assert.match(twoColHtml, /data-page-number="1"/);
  assert.match(twoColHtml, /data-page-size="letter"/);
  assert.match(twoColHtml, /data-aspect-ratio="8\.5 \/ 11"/);
  assert.match(twoColHtml, /aspect-ratio:\s*8\.5\s*\/\s*11/);
  assert.equal(twoColHtml.includes('data-page-size="a4"'), false, "Preview must standardize on US Letter");

  // Strictly read-only: no contentEditable or inline-edit buttons
  assert.equal(/contenteditable/i.test(twoColHtml), false, "US Letter preview must be strictly read-only");
  assert.equal(twoColHtml.includes("+ Bullet"), false, "Preview must not render inline edit controls");

  // Style DNA applied: two-column grid, serif + Georgia, teal accent, accent-bar heading
  assert.match(twoColHtml, /data-layout="two-column"/);
  assert.match(twoColHtml, /data-testid="cv-paper-sidebar"/);
  assert.match(twoColHtml, /data-testid="cv-paper-main"/);
  assert.match(twoColHtml, /font-serif/);
  assert.match(twoColHtml, /Georgia/);
  assert.match(twoColHtml, /#0f766e/i);
  assert.match(twoColHtml, /data-heading-style="accent-bar"/);

  // Border-safe horizontal containment & container-proportional scaling
  assert.match(twoColHtml, /container-type:\s*inline-size/);
  assert.match(twoColHtml, /overflow-x-hidden/);
  assert.match(twoColHtml, /\[overflow-wrap:anywhere\]|overflow-wrap:\s*anywhere|break-words/);

  // Strips inline markdown cleanly (matches ATS Vector PDF)
  assert.equal(twoColHtml.includes("**Senior Data Analyst**"), false);
  assert.equal(twoColHtml.includes("`dbt`"), false);
  assert.ok(twoColHtml.includes("Senior Data Analyst"));
  assert.ok(twoColHtml.includes("Spanish (Native), English (C1)"));

  // 2. Long resume flows cleanly onto 2+ distinct US Letter sheets
  const longStructured = {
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
          `Preview Role ${idx + 1} Bullet ${b + 1}: Architected scalable Snowflake, dbt Core, and Python Airflow pipelines serving 200+ financial analysts and reducing batch SLA runtime by 46% across Mexico City and Monterrey hubs.`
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
        name: "PAGE_TWO_TRAILING_PROJECT_MARKER",
        role: "Author",
        bullets: ["Published open-source SQL lineage analyzer."],
      },
    ],
    certifications: [],
  };

  const multiPageHtml = renderToStaticMarkup(
    React.createElement(PaperResumeCanvas, {
      content: "# Carlos Mendoza",
      structuredContent: longStructured,
      styleProfile: {
        accentColor: "#1d4ed8",
        textColor: "#1e293b",
        mutedColor: "#64748b",
        fontFamily: "sans",
        layout: "single-column",
        headingStyle: "uppercase-rule",
      },
    })
  );

  const pageMatches = multiPageHtml.match(/data-testid="cv-paper-page"/g) ?? [];
  assert.ok(
    pageMatches.length >= 2,
    `Expected long resume to flow onto >= 2 US Letter sheets, got ${pageMatches.length}`
  );
  assert.match(multiPageHtml, /data-page-number="1"/);
  assert.match(multiPageHtml, /data-page-number="2"/);
  assert.ok(multiPageHtml.includes("Preview Role 1 Bullet 1"));
  assert.ok(multiPageHtml.includes("PAGE_TWO_TRAILING_PROJECT_MARKER"));

  // Ensure Page 2 actually carries overflow content (not an empty sheet)
  const page2Split = multiPageHtml.split('data-page-number="2"');
  assert.equal(page2Split.length, 2);
  assert.ok(
    page2Split[1].includes("PAGE_TWO_TRAILING_PROJECT_MARKER"),
    "Trailing project should flow onto page 2+ rather than overflowing page 1"
  );
});

function extractPdfMediaBox(rawPdf: string): { widthPt: number; heightPt: number } | null {
  const match = rawPdf.match(
    /\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/
  );
  if (!match) return null;
  return {
    widthPt: Math.abs(Number(match[3]) - Number(match[1])),
    heightPt: Math.abs(Number(match[4]) - Number(match[2])),
  };
}

test("Slice 4: handleDownloadResumePdf exports 100% WYSIWYG style-matched US Letter ATS Vector PDF for both unedited and edited resumes (no Tier-1 raw PDF passthrough)", async () => {
  const { jsPDF } = await import("jspdf");
  const { PDFParse } = await import("pdf-parse");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );
  const {
    handleCreateResumeProfile,
    handleUploadResumeOriginal,
    handleUpdateResumeProfile,
    handleDownloadResumePdf,
  } = await import("../src/lib/resume-profiles-handler");

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "wysiwyg-109@example.com",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);

  // Build an uploaded A4 2-column serif teal original PDF to verify:
  // (a) style DNA (serif, #0f766e, two-column) is extracted and applied
  // (b) NO raw original bytes passthrough occurs when unedited
  // (c) output is standardized on US Letter (612 x 792 pt) for both unedited and edited
  const origDoc = new jsPDF({ unit: "pt", format: "a4" });
  origDoc.setFont("times", "bold");
  origDoc.setFontSize(18);
  origDoc.setTextColor(15, 118, 110); // #0f766e
  origDoc.text("ELENA MORALES", 40, 60);
  origDoc.setFont("times", "normal");
  origDoc.setFontSize(10);
  origDoc.setTextColor(30, 41, 59);
  origDoc.text("SKILLS", 40, 120);
  origDoc.text("SQL, Python, dbt", 40, 140);
  origDoc.text("EDUCATION", 40, 170);
  origDoc.text("UNAM", 40, 190);
  origDoc.text("EXPERIENCE", 260, 120);
  origDoc.text("Senior Data Analyst - Nubank", 260, 140);
  origDoc.setDrawColor(15, 118, 110);
  origDoc.line(260, 124, 550, 124);
  const originalA4PdfBytes = Buffer.from(origDoc.output("arraybuffer"));

  const createRes = await handleCreateResumeProfile(
    new Request("http://localhost/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Elena Uploaded PDF",
        targetRole: "Senior Data Analyst",
        structuredContent: {
          contact: {
            fullName: "Elena Morales",
            email: "elena@example.com",
            phone: "+52 55 4444 3333",
            location: "Mexico City, Mexico",
          },
          summary: "Original unedited summary from uploaded PDF.",
          skills: ["SQL", "Python", "dbt"],
          experience: [
            {
              id: "exp-1",
              title: "Senior Data Analyst",
              company: "Nubank",
              location: "CDMX",
              startDate: "2022",
              endDate: "Present",
              current: true,
              bullets: ["Built automated SQL reporting pipelines."],
            },
          ],
          education: [
            {
              id: "edu-1",
              school: "UNAM",
              degree: "B.S.",
              field: "Applied Mathematics",
              startDate: "2016",
              endDate: "2020",
            },
          ],
          projects: [],
          certifications: [],
        },
      }),
    }),
    { supabase: supabase as never }
  );
  assert.equal(createRes.status, 201);
  const profileId = ((await createRes.json()) as { profile: { id: string } }).profile.id;

  const uploadForm = new FormData();
  uploadForm.append(
    "file",
    new File([new Uint8Array(originalA4PdfBytes)], "elena-a4.pdf", {
      type: "application/pdf",
    })
  );
  const uploadRes = await handleUploadResumeOriginal(
    new Request(`http://localhost/api/resumes/${profileId}/original`, {
      method: "POST",
      body: uploadForm,
    }),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(uploadRes.status, 200);

  // 1. Unedited PDF download: must NOT passthrough raw A4 original bytes;
  //    must export style-matched US Letter ATS Vector PDF!
  const uneditedRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${profileId}/pdf`),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(uneditedRes.status, 200);
  assert.equal(uneditedRes.headers.get("content-type"), "application/pdf");
  assert.equal(
    uneditedRes.headers.get("x-flowfru-pdf-source"),
    "vector-styled",
    "Unedited uploaded PDF must render style-matched ATS Vector PDF, never raw original passthrough"
  );
  assert.notEqual(
    uneditedRes.headers.get("x-flowfru-export-tier"),
    "tier1-pdf-passthrough"
  );

  const uneditedBuf = Buffer.from(await uneditedRes.arrayBuffer());
  assert.notDeepEqual(
    uneditedBuf,
    originalA4PdfBytes,
    "Downloaded PDF must be generated WYSIWYG US Letter PDF, not raw original A4 bytes"
  );

  const uneditedRaw = uneditedBuf.toString("latin1");
  const uneditedBox = extractPdfMediaBox(uneditedRaw);
  assert.ok(uneditedBox, "Expected MediaBox in unedited exported PDF");
  assert.ok(
    Math.abs(uneditedBox.widthPt - 612) <= 1 && Math.abs(uneditedBox.heightPt - 792) <= 1,
    `Expected US Letter (612 x 792 pt), got ${uneditedBox.widthPt} x ${uneditedBox.heightPt} pt`
  );
  // Preserves extracted serif font + #0f766e teal accent color
  assert.match(uneditedRaw, /\/F(?:9|10)\s+[\d.]+\s+Tf/);
  assert.match(uneditedRaw, /0\.05\d*\s+0\.46\d*\s+0\.43\d*\s+(?:rg|RG)/);

  const uneditedParser = new PDFParse({ data: uneditedBuf });
  try {
    const parsed = await uneditedParser.getText();
    assert.ok(parsed.text.includes("Elena Morales"));
    assert.ok(parsed.text.includes("Original unedited summary from uploaded PDF."));
  } finally {
    await uneditedParser.destroy();
  }

  // 2. Edited PDF download with custom filename from Line 1
  const patchRes = await handleUpdateResumeProfile(
    new Request(`http://localhost/api/resumes/${profileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content:
          "# Elena Morales\n\n## Professional Summary\nEdited summary with Snowflake & dbt Core.\n\n## Technical Skills\n- SQL, Python, dbt, Snowflake",
      }),
    }),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(patchRes.status, 200);

  const editedRes = await handleDownloadResumePdf(
    new Request(
      `http://localhost/api/resumes/${profileId}/pdf?templateFormat=custom&fileName=Elena_Custom_2026.pdf`
    ),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(editedRes.status, 200);
  assert.equal(editedRes.headers.get("x-flowfru-pdf-source"), "vector-styled");
  assert.match(
    editedRes.headers.get("content-disposition") ?? "",
    /Elena_Custom_2026\.pdf/
  );

  const editedBuf = Buffer.from(await editedRes.arrayBuffer());
  const editedRaw = editedBuf.toString("latin1");
  const editedBox = extractPdfMediaBox(editedRaw);
  assert.ok(editedBox, "Expected MediaBox in edited exported PDF");
  assert.ok(
    Math.abs(editedBox.widthPt - 612) <= 1 && Math.abs(editedBox.heightPt - 792) <= 1,
    `Expected US Letter (612 x 792 pt), got ${editedBox.widthPt} x ${editedBox.heightPt} pt`
  );
  assert.match(editedRaw, /\/F(?:9|10)\s+[\d.]+\s+Tf/);
  assert.match(editedRaw, /0\.05\d*\s+0\.46\d*\s+0\.43\d*\s+(?:rg|RG)/);

  const editedParser = new PDFParse({ data: editedBuf });
  try {
    const parsed = await editedParser.getText();
    assert.ok(parsed.text.includes("Elena Morales"));
    assert.ok(parsed.text.includes("Edited summary with Snowflake & dbt Core."));
  } finally {
    await editedParser.destroy();
  }

  // 3. Single-column PDF with right-aligned dates must stay single-column (not false-positive two-column)
  const { extractPdfStyleProfile } = await import("../src/lib/pdf/style-dna");
  const singleColDoc = new jsPDF({ unit: "pt", format: "letter" });
  singleColDoc.setFont("helvetica", "bold");
  singleColDoc.setFontSize(16);
  singleColDoc.text("CARLOS MENDOZA", 40, 50);
  singleColDoc.setFont("helvetica", "normal");
  singleColDoc.setFontSize(9.5);
  singleColDoc.text("Senior Data Analyst - Nubank", 40, 110);
  singleColDoc.text("Jan 2022 - Present", 495, 110);
  singleColDoc.text("Data Analyst - Konfio", 40, 180);
  singleColDoc.text("May 2019 - Dec 2021", 495, 180);
  singleColDoc.text("B.S. Mathematics - UNAM", 40, 260);
  singleColDoc.text("2015 - 2019", 515, 260);
  const singleColStyle = extractPdfStyleProfile(Buffer.from(singleColDoc.output("arraybuffer")));
  assert.equal(
    singleColStyle.layout,
    "single-column",
    "Right-aligned dates on a single-column resume must never trigger two-column layout"
  );
  assert.equal(singleColStyle.baseFontSizePt, 9.5);
});

test("Slice 5 Regression (Spec a.1): Stage 2 TailoringSessionDrawer & TailoringSessionWorkspace render read-only style-matched US Letter PaperResumeCanvas with no dead inline-edit copy or deprecated props", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");

  const paperSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "PaperResumeCanvas.tsx"),
    "utf8"
  );
  const drawerSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "TailoringSessionDrawer.tsx"),
    "utf8"
  );
  const workspaceSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "TailoringSessionWorkspace.tsx"),
    "utf8"
  );

  // PaperResumeCanvas drops deprecated ignored pageSize and onChange props
  assert.doesNotMatch(
    paperSrc,
    /\bpageSize\?:\s*PdfPageSize/,
    "PaperResumeCanvasProps must remove deprecated ignored pageSize prop"
  );
  assert.doesNotMatch(
    paperSrc,
    /\bonChange\?:\s*\(/,
    "PaperResumeCanvasProps must remove deprecated ignored onChange prop"
  );

  // TailoringSessionDrawer removes stale inline-edit prompt & dead handlePaperEdit/onPaperEdit,
  // and forwards structuredContent + styleProfile to PaperResumeCanvas
  assert.equal(
    drawerSrc.includes("Click any heading, line, or bullet directly on the page to edit"),
    false,
    "TailoringSessionDrawer must remove stale inline-edit copy"
  );
  assert.equal(
    drawerSrc.includes("handlePaperEdit"),
    false,
    "TailoringSessionDrawer must remove dead handlePaperEdit handler"
  );
  assert.equal(
    drawerSrc.includes("onPaperEdit"),
    false,
    "TailoringSessionDrawer must remove dead onPaperEdit prop"
  );
  const reviewViewSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "PdfReviewAndApplyView.tsx"),
    "utf8"
  );
  assert.match(
    drawerSrc,
    /<PdfReviewAndApplyView[\s\S]*?tailoredStructured=\{tailoredStructured\}[\s\S]*?styleProfile=\{/,
    "Stage 2 TailoringSessionDrawer must mount PdfReviewAndApplyView with tailoredStructured and styleProfile"
  );
  assert.match(
    reviewViewSrc,
    /<PaperResumeCanvas[\s\S]*?structuredContent=\{tailoredStructured\}[\s\S]*?styleProfile=\{effectiveStyle\}/,
    "PdfReviewAndApplyView PaperResumeCanvas must receive structuredContent and styleProfile"
  );

  // TailoringSessionWorkspace removes stale inline-edit copy & mounts PdfReviewAndApplyView
  assert.equal(
    workspaceSrc.includes("click any bullet to inline-edit"),
    false,
    "TailoringSessionWorkspace must remove stale inline-edit copy"
  );
  assert.equal(
    workspaceSrc.includes("Edit on Paper Canvas"),
    false,
    "TailoringSessionWorkspace must not advertise legacy paper-canvas toggle copy"
  );
  assert.match(
    workspaceSrc,
    /<PdfReviewAndApplyView[\s\S]*?tailoredStructured=\{[\s\S]*?styleProfile=\{/,
    "TailoringSessionWorkspace Stage 2 must mount PdfReviewAndApplyView with tailoredStructured and styleProfile"
  );
});

test("Slice 6 Regression (Spec a.2): handleDownloadResumePdf projects Candidate Profile languages_json into US Letter ATS Vector PDF and HTML export for 100% WYSIWYG parity with CvSplitEditor", async () => {
  const { PDFParse } = await import("pdf-parse");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );
  const {
    handleCreateResumeProfile,
    handleDownloadResumePdf,
  } = await import("../src/lib/resume-profiles-handler");

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "langs-wysiwyg@example.com",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole();
  const supabase = store.asUser(user.id);

  // Seed Candidate Profile Language Proficiency entries in profiles.languages_json
  const profileInsert = await serviceClient.from("profiles").insert({
    user_id: user.id,
    full_name: "Sofía Ramírez",
    languages_json: [
      {
        language: "Spanish",
        reading: "Native",
        speaking: "Native",
        writing: "Native",
        general: "Native",
      },
      {
        language: "English",
        reading: "C1",
        speaking: "C1",
        writing: "C1",
        general: "C1",
      },
      {
        language: "French",
        reading: "B2",
        speaking: "B1",
        writing: "B1",
        general: "B1",
      },
    ],
  });
  assert.equal(profileInsert.error, null);

  // Create Resume Profile with NO explicit languages on structuredContent
  const createRes = await handleCreateResumeProfile(
    new Request("http://localhost/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Sofía Master CV",
        targetRole: "Data Engineer",
        structuredContent: {
          contact: {
            fullName: "Sofía Ramírez",
            email: "langs-wysiwyg@example.com",
            location: "Mexico City, Mexico",
          },
          summary: "Data Engineer specializing in cloud analytics pipelines.",
          skills: ["SQL", "Python", "dbt"],
          experience: [
            {
              id: "exp-1",
              title: "Data Engineer",
              company: "Kavak",
              location: "CDMX",
              startDate: "2022",
              endDate: "Present",
              current: true,
              bullets: ["Built reliable data pipelines in Python and SQL."],
            },
          ],
          education: [],
          projects: [],
          certifications: [],
        },
      }),
    }),
    { supabase: supabase as never }
  );
  assert.equal(createRes.status, 201);
  const profileId = ((await createRes.json()) as { profile: { id: string } }).profile.id;

  // 1. Export ATS Vector PDF and verify projected Candidate Profile languages appear in extracted text
  const pdfRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${profileId}/pdf`),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get("content-type"), "application/pdf");

  const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
  const parser = new PDFParse({ data: pdfBuf });
  try {
    const parsed = await parser.getText();
    assert.ok(
      parsed.text.includes("Spanish (Native)"),
      `Expected projected language "Spanish (Native)" in exported PDF text, got:\n${parsed.text}`
    );
    assert.ok(
      parsed.text.includes("English (C1)"),
      `Expected projected language "English (C1)" in exported PDF text, got:\n${parsed.text}`
    );
    assert.ok(
      parsed.text.includes("French (B1)"),
      `Expected projected language "French (B1)" in exported PDF text, got:\n${parsed.text}`
    );
  } finally {
    await parser.destroy();
  }

  // 2. HTML export also includes the same projected languages
  const htmlRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${profileId}/pdf?format=html`),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(htmlRes.status, 200);
  const htmlText = await htmlRes.text();
  assert.ok(htmlText.includes("Spanish (Native)"));
  assert.ok(htmlText.includes("English (C1)"));
  assert.ok(htmlText.includes("French (B1)"));
});



