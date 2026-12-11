import test from "node:test";
import assert from "node:assert/strict";
import { parseResumeTextToStructured } from "../src/lib/structured-resume";

test("Slice 1: skills parsing joins wrapped continuation lines, splits bilingual connectors, and preserves genuine compound terms", () => {
  const resumeText = `
Elena Ramírez
elena.ramirez@example.com | Mexico City, Mexico

Technical Skills
Data & Analytics: Python, SQL, Power BI,
and Tableau
Cloud & Engineering: AWS & GCP, Docker or Kubernetes,
Snowflake y Databricks
Idiomas y Ciencia: Estadística e Inteligencia Artificial, R&D, A/B Testing, CI/CD
Frameworks: Python (Pandas,
NumPy) and SQL (PostgreSQL, BigQuery)
  `;

  const parsed = parseResumeTextToStructured(resumeText);

  for (const expected of [
    "Python",
    "SQL",
    "Power BI",
    "Tableau",
    "AWS",
    "GCP",
    "Docker",
    "Kubernetes",
    "Snowflake",
    "Databricks",
    "Estadística",
    "Inteligencia Artificial",
    "R&D",
    "A/B Testing",
    "CI/CD",
    "Python (Pandas, NumPy)",
    "SQL (PostgreSQL, BigQuery)",
  ]) {
    assert.ok(
      parsed.skills.includes(expected),
      `Expected skill "${expected}" in parsed skills: ${JSON.stringify(parsed.skills)}`
    );
  }

  // Must not leave dangling connectors inside skill names
  for (const skill of parsed.skills) {
    assert.ok(
      !/^(?:and|or|y|e|&)\b/i.test(skill),
      `Leading connector leaked into skill: "${skill}"`
    );
    assert.ok(
      !/\b(?:and|or|y|e)\b/i.test(skill.replace(/\([^)]*\)/g, "")),
      `Un-split connector leaked into skill: "${skill}"`
    );
    assert.ok(
      !/\s&\s/.test(skill),
      `Un-split '&' connector leaked into skill: "${skill}"`
    );
  }
});

test("Slice 2: work experience classifies 2-line Company/Role pairs, preserves mid-line date columns, recognizes expanded role nouns, and parses international dates", () => {
  const resumeText = `
Mateo Solís
mateo.solis@example.com | Mexico City, Mexico

Work Experience
Mercado Libre
CTO | 03.2023 - Present
- Led platform engineering across LatAm commerce services.

Acme Labs Inc.    15/06/2021 - 28/02/2023
Co-Founder
- Built seed-stage analytics product from zero to launch.

Nubank | Mexico City, Mexico
Lead DevOps | Jan '20 - May '21
- Automated Kubernetes clusters across AWS regions.

Senior QA | '18 - '19 | Globant
- Built end-to-end Cypress regression test suites.

BBVA México    01.2017 - 12.2017    Technical Recruiter
- Hired 35 data and software engineers across CDMX.

Deloitte
Internal Auditor | 01/03/2015 - 31/12/2016
- Executed SOX IT controls and data governance audits.
  `;

  const parsed = parseResumeTextToStructured(resumeText);

  assert.equal(
    parsed.experience.length,
    6,
    `Expected 6 experience entries, got ${parsed.experience.length}: ${JSON.stringify(parsed.experience)}`
  );

  assert.deepEqual(
    parsed.experience.map((e) => ({
      title: e.title,
      company: e.company,
      location: e.location,
      startDate: e.startDate,
      endDate: e.endDate,
      current: e.current,
    })),
    [
      {
        title: "CTO",
        company: "Mercado Libre",
        location: "",
        startDate: "03.2023",
        endDate: "Present",
        current: true,
      },
      {
        title: "Co-Founder",
        company: "Acme Labs Inc.",
        location: "",
        startDate: "15/06/2021",
        endDate: "28/02/2023",
        current: false,
      },
      {
        title: "Lead DevOps",
        company: "Nubank",
        location: "Mexico City, Mexico",
        startDate: "Jan '20",
        endDate: "May '21",
        current: false,
      },
      {
        title: "Senior QA",
        company: "Globant",
        location: "",
        startDate: "'18",
        endDate: "'19",
        current: false,
      },
      {
        title: "Technical Recruiter",
        company: "BBVA México",
        location: "",
        startDate: "01.2017",
        endDate: "12.2017",
        current: false,
      },
      {
        title: "Internal Auditor",
        company: "Deloitte",
        location: "",
        startDate: "01/03/2015",
        endDate: "31/12/2016",
        current: false,
      },
    ]
  );
});

test("Slice 3: certification parsing splits multi-space columns before collapsing whitespace, ignores parenthesized exam codes, handles 2-line dated blocks, and infers issuers from names", () => {
  const resumeText = `
Sofía Herrera
sofia.herrera@example.com | Guadalajara, Mexico

Certifications
AWS Certified Solutions Architect    Amazon Web Services    2024
Microsoft Certified: Power BI Data Analyst Associate (PL-300)
Azure Fundamentals (AZ-900)
AWS Certified Solutions Architect – Associate (SAA-C03)
SnowPro Core Certification
Databricks Certified Data Engineer Associate (2023)
Certified Analytics Professional | Mar 2023
INFORMS
Google Data Analytics Professional Certificate    2024
Coursera
  `;

  const parsed = parseResumeTextToStructured(resumeText);
  const actual = (parsed.certifications ?? []).map((c) => ({
    name: c.name,
    issuer: c.issuer,
    ...(c.issueDate ? { issueDate: c.issueDate } : {}),
  }));

  assert.deepEqual(actual, [
    {
      name: "AWS Certified Solutions Architect",
      issuer: "Amazon Web Services",
      issueDate: "2024",
    },
    {
      name: "Microsoft Certified: Power BI Data Analyst Associate (PL-300)",
      issuer: "Microsoft",
    },
    {
      name: "Azure Fundamentals (AZ-900)",
      issuer: "Microsoft",
    },
    {
      name: "AWS Certified Solutions Architect – Associate (SAA-C03)",
      issuer: "Amazon Web Services",
    },
    {
      name: "SnowPro Core Certification",
      issuer: "Snowflake",
    },
    {
      name: "Databricks Certified Data Engineer Associate",
      issuer: "Databricks",
      issueDate: "2023",
    },
    {
      name: "Certified Analytics Professional",
      issuer: "INFORMS",
      issueDate: "Mar 2023",
    },
    {
      name: "Google Data Analytics Professional Certificate",
      issuer: "Coursera",
      issueDate: "2024",
    },
  ]);
});

test("Slice 4: parseMonthYearString parses international dates and togglePresentEndDateState preserves and restores exact previous end date", async () => {
  const inputsMod = (await import("../src/lib/structured-inputs")) as typeof import("../src/lib/structured-inputs") & {
    togglePresentEndDateState?: (
      state: { current: boolean; endDate: string },
      rememberedEndDate: string | undefined,
      nextPresent: boolean
    ) => { current: boolean; endDate: string; previousEndDate: string };
  };

  // International date formats in MonthYearPicker parser
  assert.deepEqual(inputsMod.parseMonthYearString("03.2023"), {
    month: "Mar",
    year: "2023",
    status: "none",
  });
  assert.deepEqual(inputsMod.parseMonthYearString("15/06/2021"), {
    month: "Jun",
    year: "2021",
    status: "none",
  });
  assert.deepEqual(inputsMod.parseMonthYearString("Jan '22"), {
    month: "Jan",
    year: "2022",
    status: "none",
  });
  assert.deepEqual(inputsMod.parseMonthYearString("'22"), {
    month: "",
    year: "2022",
    status: "none",
  });

  // Present toggle state helper
  assert.equal(typeof inputsMod.togglePresentEndDateState, "function");
  const togglePresent = inputsMod.togglePresentEndDateState!;

  // 1. Toggle ON remembers previous endDate ("Dec 2023") and switches to Present
  const toggledOn = togglePresent({ current: false, endDate: "Dec 2023" }, undefined, true);
  assert.deepEqual(toggledOn, {
    current: true,
    endDate: "Present",
    previousEndDate: "Dec 2023",
  });

  // 2. Toggle OFF restores exact previous endDate ("Dec 2023")
  const toggledOff = togglePresent(
    { current: toggledOn.current, endDate: toggledOn.endDate },
    toggledOn.previousEndDate,
    false
  );
  assert.deepEqual(toggledOff, {
    current: false,
    endDate: "Dec 2023",
    previousEndDate: "Dec 2023",
  });

  // 3. Repeated toggle ON -> OFF keeps remembering "Dec 2023"
  const toggledOnAgain = togglePresent(
    { current: toggledOff.current, endDate: toggledOff.endDate },
    toggledOff.previousEndDate,
    true
  );
  const toggledOffAgain = togglePresent(
    { current: toggledOnAgain.current, endDate: toggledOnAgain.endDate },
    toggledOnAgain.previousEndDate,
    false
  );
  assert.equal(toggledOffAgain.endDate, "Dec 2023");
  assert.equal(toggledOffAgain.current, false);

  // 4. Editing endDate to "Aug 2024" then toggling ON -> OFF restores "Aug 2024"
  const toggledAfterEditOn = togglePresent(
    { current: false, endDate: "Aug 2024" },
    "Dec 2023",
    true
  );
  assert.equal(toggledAfterEditOn.previousEndDate, "Aug 2024");
  const toggledAfterEditOff = togglePresent(
    { current: true, endDate: "Present" },
    toggledAfterEditOn.previousEndDate,
    false
  );
  assert.equal(toggledAfterEditOff.endDate, "Aug 2024");

  // 5. Role that started as Present with no prior end date unchecks to empty string
  const initialPresentOff = togglePresent({ current: true, endDate: "Present" }, undefined, false);
  assert.deepEqual(initialPresentOff, {
    current: false,
    endDate: "",
    previousEndDate: "",
  });

  // 6. Verify SSR disabled/greyed-out end date in both StructuredResumeForm (CV editor) and ResumeStepForm (onboarding)
  const React = (await import("react")).default;
  (globalThis as { React?: typeof React }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { StructuredResumeForm } = await import("../src/components/cv/StructuredResumeForm");
  const { ResumeStepForm } = await import("../src/components/onboarding/ResumeStepForm");

  const structuredSample = {
    contact: {
      fullName: "Sofía Garza",
      email: "sofia@example.com",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
    },
    summary: "Senior Data Analyst.",
    skills: ["SQL"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst",
        company: "Nubank",
        location: "CDMX",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: ["Built dbt models."],
      },
    ],
    education: [],
    projects: [],
    certifications: [],
  };

  const editorFormHtml = renderToStaticMarkup(
    React.createElement(StructuredResumeForm, {
      value: structuredSample,
      onChange: () => {},
      visibleSections: ["experience"],
    })
  );
  assert.match(editorFormHtml, /aria-pressed="true"[^>]*>Present<\/button>/);
  assert.match(editorFormHtml, /aria-label="End date month"[^>]*disabled=""/);
  assert.match(editorFormHtml, /aria-label="End date year"[^>]*disabled=""/);

  const onboardingHtml = renderToStaticMarkup(
    React.createElement(ResumeStepForm, {
      initialDraft: {
        structuredResume: structuredSample,
      },
    })
  );
  assert.match(onboardingHtml, /aria-pressed="true"[^>]*>Present<\/button>/);
  assert.match(onboardingHtml, /aria-label="End date month"[^>]*disabled=""/);
  assert.match(onboardingHtml, /aria-label="End date year"[^>]*disabled=""/);
});

test("Slice 5: Smart Re-parse with AI button is removed from both CvSplitEditor and ResumeStepForm", async () => {
  const React = (await import("react")).default;
  (globalThis as { React?: typeof React }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { CvSplitEditor } = await import("../src/components/cv/CvSplitEditor");
  const { ResumeStepForm } = await import("../src/components/onboarding/ResumeStepForm");
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");

  const editorHtml = renderToStaticMarkup(
    React.createElement(CvSplitEditor, {
      profile: {
        id: "res-1",
        name: "sofia_cv_v2",
        targetRole: "Senior Data Analyst",
        content: "# Sofía Garza\n## Technical Skills\n- SQL, Python",
        structuredContent: {
          contact: {
            fullName: "Sofía Garza",
            email: "sofia@example.com",
            phone: "+52 55 1234 5678",
            location: "Mexico City, Mexico",
          },
          summary: "Senior Data Analyst.",
          skills: ["SQL", "Python"],
          experience: [],
          education: [],
          projects: [],
          certifications: [],
        },
        parsedSkills: ["SQL", "Python"],
        isActive: true,
        isMaster: true,
        createdAt: "2026-01-10T12:00:00.000Z",
        updatedAt: "2026-02-15T18:30:00.000Z",
      },
      isPrimary: true,
      isSaving: false,
      isMutating: false,
      isSyncingProfile: false,
      onBack: () => {},
      onTitleChange: () => {},
      onTargetRoleChange: () => {},
      onDocumentChange: () => {},
      onSetPrimary: () => {},
      onSyncToProfile: () => {},
    })
  );
  assert.doesNotMatch(editorHtml, /Smart Re-parse/i);

  const onboardingHtml = renderToStaticMarkup(
    React.createElement(ResumeStepForm, {
      initialDraft: {
        rawText: "Sofía Garza\nSenior Data Analyst\nSQL, Python",
        resumeFileName: "sofia_cv.pdf",
        fullName: "Sofía Garza",
      },
    })
  );
  assert.doesNotMatch(onboardingHtml, /Smart Re-parse/i);

  // Also ensure the dead control isn't conditionally hidden behind client-only state in ResumeStepForm
  const resumeStepSource = readFileSync(
    join(process.cwd(), "src", "components", "onboarding", "ResumeStepForm.tsx"),
    "utf8"
  );
  assert.doesNotMatch(resumeStepSource, /Smart Re-parse/i);
});

test("Slice 6: PdfExportBar renders live resolved filenames directly underneath each naming option using contact fullName with profile.name fallback", async () => {
  const React = (await import("react")).default;
  (globalThis as { React?: typeof React }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const pdfBarMod = (await import("../src/components/cv/PdfExportBar")) as typeof import("../src/components/cv/PdfExportBar") & {
    resolvePdfCandidateName?: (profile: {
      name: string;
      structuredContent?: { contact?: { fullName?: string } } | null;
    }) => string;
    buildPdfFilenameOptionPreviews?: (params: {
      candidateName: string;
      company?: string;
      jobTitle?: string;
      customFileName?: string;
    }) => Array<{ value: string; label: string; preview: string }>;
  };

  assert.equal(typeof pdfBarMod.resolvePdfCandidateName, "function");
  assert.equal(typeof pdfBarMod.buildPdfFilenameOptionPreviews, "function");

  const profileWithContactName = {
    id: "res-1",
    name: "sofia_garza_cv_final_v3",
    targetRole: "Senior Data Analyst",
    content: "# Sofía Garza",
    structuredContent: {
      contact: {
        fullName: "Sofía Garza",
        email: "sofia@example.com",
        phone: "+52 55 1234 5678",
        location: "Mexico City, Mexico",
      },
      summary: "Data Analyst.",
      skills: ["SQL"],
      experience: [],
      education: [],
      projects: [],
      certifications: [],
    },
    updatedAt: "2026-02-15T18:30:00.000Z",
  };

  const profileWithoutContactName = {
    ...profileWithContactName,
    name: "Fallback Profile CV",
    structuredContent: {
      ...profileWithContactName.structuredContent,
      contact: {
        ...profileWithContactName.structuredContent.contact,
        fullName: "   ",
      },
    },
  };

  assert.equal(pdfBarMod.resolvePdfCandidateName!(profileWithContactName), "Sofía Garza");
  assert.equal(pdfBarMod.resolvePdfCandidateName!(profileWithoutContactName), "Fallback Profile CV");

  // 1. Render with contact.fullName present and company provided (default: name-company-role)
  const htmlDefault = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile: profileWithContactName,
      company: "Nubank",
      jobTitle: "Staff Data Analyst",
    })
  );

  assert.ok(htmlDefault.includes('id="pdf-template"'), "Expected pdf-template container");

  // Each naming option must display its live resolved filename directly inside its option card
  assert.match(
    htmlDefault,
    /data-template-option="name-role"[\s\S]*?Name - Role - Resume[\s\S]*?Sofía Garza - Staff Data Analyst - Resume\.pdf/
  );
  assert.match(
    htmlDefault,
    /data-template-option="name-company-role"[\s\S]*?aria-checked="true"[\s\S]*?Name - Company - Role[\s\S]*?Sofía Garza - Nubank - Staff Data Analyst\.pdf/
  );
  assert.match(
    htmlDefault,
    /data-template-option="name-resume"[\s\S]*?Name - Resume[\s\S]*?Sofía Garza - Resume\.pdf/
  );
  assert.match(
    htmlDefault,
    /data-template-option="custom"[\s\S]*?Custom[\s\S]*?Sofía Garza - Resume\.pdf/
  );

  // Must NOT use raw uploaded profile.name when contact.fullName is populated
  assert.doesNotMatch(htmlDefault, /sofia_garza_cv_final_v3/);

  // Active filename preview reflects selected option
  assert.match(
    htmlDefault,
    /data-testid="pdf-active-filename"[^>]*>Sofía Garza - Nubank - Staff Data Analyst\.pdf</
  );

  // 2. Switching selected option updates aria-checked and active live filename visibly
  const htmlNameResume = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile: profileWithContactName,
      company: "Nubank",
      jobTitle: "Staff Data Analyst",
      initialTemplate: "name-resume",
    })
  );
  assert.match(
    htmlNameResume,
    /data-template-option="name-resume"[^>]*aria-checked="true"/
  );
  assert.match(
    htmlNameResume,
    /data-testid="pdf-active-filename"[^>]*>Sofía Garza - Resume\.pdf</
  );

  // 3. Selecting custom option updates custom option preview and active filename live
  const htmlCustom = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile: profileWithContactName,
      company: "Nubank",
      jobTitle: "Staff Data Analyst",
      initialTemplate: "custom",
      initialCustomFilename: "Sofia_Nubank_2026",
    })
  );
  assert.match(
    htmlCustom,
    /data-template-option="custom"[\s\S]*?Sofia_Nubank_2026\.pdf/
  );
  assert.match(
    htmlCustom,
    /data-testid="pdf-active-filename"[^>]*>Sofia_Nubank_2026\.pdf</
  );

  // 4. When contact fullName is empty, falls back cleanly to profile.name
  const htmlFallback = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile: profileWithoutContactName,
      jobTitle: "Senior Data Analyst",
    })
  );
  assert.match(
    htmlFallback,
    /data-template-option="name-role"[\s\S]*?Fallback Profile CV - Senior Data Analyst - Resume\.pdf/
  );
});





