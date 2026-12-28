import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CloudResumeProfile, ResumeProfile } from "../src/lib/types";

(globalThis as { React?: typeof React }).React = React;

function makeSampleProfile(overrides: Partial<CloudResumeProfile> = {}): CloudResumeProfile {
  return {
    id: "prof-119-1",
    name: "sofia_garza_cv_v3",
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
    isActive: true,
    isMaster: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-15T12:00:00.000Z",
    ...overrides,
  };
}

test("Slice 1: Reusable PdfExportBar renders standard sans-serif filename input (no font-mono), strictly 3 naming preset buttons (no Custom button), Download PDF, and embedded mode", async () => {
  const pdfBarMod = await import("../src/components/cv/PdfExportBar");
  const profile: ResumeProfile = makeSampleProfile();

  const html = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile,
      company: "Nubank",
      jobTitle: "Staff Data Analyst",
    })
  );

  // Filename input uses standard sans-serif font (no font-mono)
  const inputMatch = html.match(/<input[^>]*data-testid="pdf-filename-input"[^>]*>/);
  assert.ok(inputMatch, "Expected pdf-filename-input element");
  assert.equal(
    inputMatch[0].includes("font-mono"),
    false,
    `Filename input must use standard sans-serif font (no font-mono), got: ${inputMatch[0]}`
  );
  assert.match(
    inputMatch[0],
    /value="Sofía Garza - Nubank - Staff Data Analyst\.pdf"/
  );

  // Strictly 3 naming preset buttons (NO Custom button)
  assert.match(html, /data-testid="pdf-filename-preset-name-role"[^>]*>Name - Role<\/button>/);
  assert.match(
    html,
    /data-testid="pdf-filename-preset-name-company-role"[^>]*aria-pressed="true"[^>]*>Name - Company - Role<\/button>/
  );
  assert.match(html, /data-testid="pdf-filename-preset-name-resume"[^>]*>Name - Resume<\/button>/);
  assert.equal(
    html.includes('data-testid="pdf-filename-preset-custom"'),
    false,
    "Custom preset button must be removed"
  );
  assert.equal(
    />Custom<\/button>/.test(html),
    false,
    "Custom button label must not render"
  );

  // Exactly 4 buttons total: 3 presets + Download PDF
  const buttons = html.match(/<button\b/g) ?? [];
  assert.equal(buttons.length, 4, `Expected 3 presets + Download PDF (4 buttons), got ${buttons.length}`);
  assert.match(html, /Download PDF/);

  // Option previews helper also returns strictly the 3 naming presets
  const previews = pdfBarMod.buildPdfFilenameOptionPreviews({
    candidateName: "Sofía Garza",
    company: "Nubank",
    jobTitle: "Staff Data Analyst",
  });
  assert.deepEqual(
    previews.map((p) => p.value),
    ["name-role", "name-company-role", "name-resume"]
  );

  // Direct typing in filename input still switches internally to custom filename cleanly with none of the 3 presets pressed
  const customHtml = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile,
      company: "Nubank",
      jobTitle: "Staff Data Analyst",
      initialTemplate: "custom",
      initialCustomFilename: "Sofia_Nubank_Final",
    })
  );
  assert.match(
    customHtml,
    /data-testid="pdf-filename-input"[^>]*value="Sofia_Nubank_Final\.pdf"/
  );
  assert.equal(
    customHtml.includes('aria-pressed="true"'),
    false,
    "When filename is manually customized, none of the 3 preset buttons should appear pressed"
  );

  // Embedded mode omits outer card border/padding for seamless consolidation inside Resume Details
  const embeddedHtml = renderToStaticMarkup(
    React.createElement(pdfBarMod.PdfExportBar, {
      profile,
      jobTitle: "Senior Data Analyst",
      embedded: true,
    })
  );
  assert.equal(
    embeddedHtml.startsWith('<div class="no-print space-y-2 rounded-xl border'),
    false,
    "Embedded mode should omit outer rounded-xl border wrapper"
  );
  assert.match(embeddedHtml, /data-testid="pdf-filename-input"/);
  assert.match(embeddedHtml, /Download PDF/);
});

test("Slice 2: Full-width /cv-customizer layout, collapsible SideRail, consolidated Resume Details card above US Letter preview (~65% PDF split, Zoom Fit/100%/125%, Split/PDF Only/Cards Only, Section lines & Spacing toggles)", async () => {
  const { SideRail } = await import("../src/components/layout/SideRail");
  const { AppShellFrame } = await import("../src/components/layout/AppShellFrame");
  const { CvSplitEditor } = await import("../src/components/cv/CvSplitEditor");

  // 1. SideRail supports collapsing while staying sticky at viewport height
  const expandedRail = renderToStaticMarkup(
    React.createElement(SideRail, { isGuest: false, collapsed: false })
  );
  assert.match(expandedRail, /<aside[^>]*sticky[^>]*top-0[^>]*h-screen/);
  assert.match(expandedRail, /data-testid="siderail-toggle"/);
  assert.match(expandedRail, /aria-label="Collapse sidebar"/);
  assert.match(expandedRail, /\bw-56\b/);

  const collapsedRail = renderToStaticMarkup(
    React.createElement(SideRail, { isGuest: false, collapsed: true })
  );
  assert.match(collapsedRail, /<aside[^>]*sticky[^>]*top-0[^>]*h-screen/);
  assert.match(collapsedRail, /data-testid="siderail-toggle"/);
  assert.match(collapsedRail, /aria-label="Expand sidebar"/);
  assert.equal(collapsedRail.includes("w-56"), false, "Collapsed SideRail must shrink from w-56");

  // 2. AppShellFrame removes max-w-7xl width cap on /cv-customizer while preserving it on /dashboard
  const cvShellHtml = renderToStaticMarkup(
    React.createElement(
      AppShellFrame,
      {
        isGuest: false,
        userInitial: "S",
        userName: "Sofía Garza",
        pathnameOverride: "/cv-customizer",
      },
      React.createElement("div", null, "CV Workspace")
    )
  );
  const cvMainMatch = cvShellHtml.match(/<main[^>]*>/);
  assert.ok(cvMainMatch, "Expected <main> element in AppShellFrame");
  assert.equal(
    cvMainMatch[0].includes("max-w-7xl"),
    false,
    `/cv-customizer <main> must not cap width at max-w-7xl, got: ${cvMainMatch[0]}`
  );
  assert.match(cvMainMatch[0], /max-w-none|w-full/);

  const dashShellHtml = renderToStaticMarkup(
    React.createElement(
      AppShellFrame,
      {
        isGuest: false,
        userInitial: "S",
        userName: "Sofía Garza",
        pathnameOverride: "/dashboard",
      },
      React.createElement("div", null, "Dashboard")
    )
  );
  const dashMainMatch = dashShellHtml.match(/<main[^>]*>/);
  assert.ok(dashMainMatch, "Expected <main> in dashboard shell");
  assert.ok(
    dashMainMatch[0].includes("max-w-7xl"),
    "Non-CV pages should preserve max-w-7xl container"
  );

  // 3. CvSplitEditor default Split mode: ~65% PDF right pane, consolidated Resume Details card directly above US Letter preview
  const profile = makeSampleProfile({
    styleProfile: {
      accentColor: "#0f172a",
      textColor: "#334155",
      mutedColor: "#64748b",
      fontFamily: "sans",
      layout: "single-column",
      headingStyle: "uppercase-rule",
      spacingDensity: "normal",
    },
  });

  const splitHtml = renderToStaticMarkup(
    React.createElement(CvSplitEditor, {
      profile,
      isPrimary: true,
      isSaving: false,
      isMutating: false,
      isSyncingProfile: false,
      onBack: () => {},
      onTitleChange: () => {},
      onTargetRoleChange: () => {},
      onDocumentChange: () => {},
      onStyleProfileChange: () => {},
      onSetPrimary: () => {},
      onSyncToProfile: () => {},
    })
  );

  // Removed noisy text
  assert.equal(
    splitHtml.includes("Live synced with US Letter preview"),
    false,
    "Must remove 'Live synced with US Letter preview' text"
  );
  assert.equal(
    splitHtml.includes('data-testid="pdf-filename-preset-custom"'),
    false,
    "Must remove Custom preset button"
  );

  // Split grid allocates ~35% left / ~65% right PDF preview pane
  assert.match(
    splitHtml,
    /data-testid="cv-split-grid"[^>]*class="[^"]*minmax\(0,35fr\)_minmax\(0,65fr\)/,
    "Split editor grid must allocate ~35% left / ~65% right PDF pane"
  );

  // View mode switcher: Split | PDF Only | Cards Only
  assert.match(splitHtml, /data-testid="cv-view-mode-switcher"/);
  assert.match(splitHtml, /data-testid="cv-view-mode-split"[^>]*aria-pressed="true"[^>]*>Split<\/button>/);
  assert.match(splitHtml, /data-testid="cv-view-mode-pdf"[^>]*>PDF Only<\/button>/);
  assert.match(splitHtml, /data-testid="cv-view-mode-cards"[^>]*>Cards Only<\/button>/);

  // Zoom controls: Fit | 100% | 125%
  assert.match(splitHtml, /data-testid="cv-zoom-controls"/);
  assert.match(splitHtml, /data-testid="cv-zoom-fit"[^>]*aria-pressed="true"[^>]*>Fit<\/button>/);
  assert.match(splitHtml, /data-testid="cv-zoom-100"[^>]*>100%<\/button>/);
  assert.match(splitHtml, /data-testid="cv-zoom-125"[^>]*>125%<\/button>/);

  // Consolidated Resume Details card sits directly above cv-preview-scroll-container (NOT in left pane)
  const beforeHeader = splitHtml.split('data-testid="cv-details-header"')[0];
  assert.equal(
    beforeHeader.includes("Resume Details"),
    false,
    "Resume Details card must be moved out of the left cards column"
  );
  const headerToPreview = splitHtml.match(
    /data-testid="cv-details-header"[\s\S]*?data-testid="cv-preview-scroll-container"/
  );
  assert.ok(headerToPreview, "Consolidated Resume Details must sit directly above preview container");
  const detailsCardHtml = headerToPreview[0];

  assert.ok(detailsCardHtml.includes("Resume Details"), "Consolidated card must have Resume Details heading");
  assert.ok(detailsCardHtml.includes('id="cv-editor-title"'), "Consolidated card must include CV Name input");
  assert.ok(detailsCardHtml.includes('id="cv-editor-role"'), "Consolidated card must include Target Role combobox");
  assert.match(detailsCardHtml, /data-testid="pdf-filename-input"/);
  assert.equal(
    detailsCardHtml.includes("font-mono"),
    false,
    "Filename input inside Resume Details must use standard sans-serif font"
  );
  assert.match(detailsCardHtml, /data-testid="pdf-filename-preset-name-role"/);
  assert.match(detailsCardHtml, /data-testid="pdf-filename-preset-name-company-role"/);
  assert.match(detailsCardHtml, /data-testid="pdf-filename-preset-name-resume"/);
  assert.match(detailsCardHtml, /Download PDF/);

  // Compact Section lines (On/Off) & Spacing (Compact/Normal/Relaxed) toggles inside Resume Details
  assert.match(detailsCardHtml, /Section lines/);
  assert.match(detailsCardHtml, /data-testid="cv-style-section-lines-on"[^>]*aria-pressed="true"[^>]*>On<\/button>/);
  assert.match(detailsCardHtml, /data-testid="cv-style-section-lines-off"[^>]*>Off<\/button>/);
  assert.match(detailsCardHtml, /Spacing/);
  assert.match(detailsCardHtml, /data-testid="cv-style-spacing-compact"[^>]*>Compact<\/button>/);
  assert.match(detailsCardHtml, /data-testid="cv-style-spacing-normal"[^>]*aria-pressed="true"[^>]*>Normal<\/button>/);
  assert.match(detailsCardHtml, /data-testid="cv-style-spacing-relaxed"[^>]*>Relaxed<\/button>/);

  // Only ONE Download PDF button on the entire editor (redundant export bar removed)
  const downloadButtons = splitHtml.match(/Download PDF/g) ?? [];
  assert.equal(downloadButtons.length, 1, `Expected 1 Download PDF button, got ${downloadButtons.length}`);

  // 4. PDF Only full-page mode hides left structured cards pane and applies 125% zoom cleanly
  const pdfOnlyHtml = renderToStaticMarkup(
    React.createElement(CvSplitEditor, {
      profile,
      isPrimary: true,
      isSaving: false,
      isMutating: false,
      isSyncingProfile: false,
      initialViewMode: "pdf",
      initialZoom: "125",
      onBack: () => {},
      onTitleChange: () => {},
      onTargetRoleChange: () => {},
      onDocumentChange: () => {},
      onStyleProfileChange: () => {},
      onSetPrimary: () => {},
      onSyncToProfile: () => {},
    })
  );
  assert.match(pdfOnlyHtml, /data-testid="cv-view-mode-pdf"[^>]*aria-pressed="true"/);
  assert.equal(
    pdfOnlyHtml.includes('data-testid="cv-cards-pane"'),
    false,
    "PDF Only mode must hide left structured cards pane"
  );
  assert.match(pdfOnlyHtml, /data-testid="cv-preview-scroll-container"/);
  assert.match(pdfOnlyHtml, /data-zoom="125"/);
  assert.match(pdfOnlyHtml, /w-\[1020px\]/);

  // 5. Cards Only full-page mode hides US Letter preview and lets cards fill full width
  const cardsOnlyHtml = renderToStaticMarkup(
    React.createElement(CvSplitEditor, {
      profile,
      isPrimary: true,
      isSaving: false,
      isMutating: false,
      isSyncingProfile: false,
      initialViewMode: "cards",
      onBack: () => {},
      onTitleChange: () => {},
      onTargetRoleChange: () => {},
      onDocumentChange: () => {},
      onStyleProfileChange: () => {},
      onSetPrimary: () => {},
      onSyncToProfile: () => {},
    })
  );
  assert.match(cardsOnlyHtml, /data-testid="cv-view-mode-cards"[^>]*aria-pressed="true"/);
  assert.match(cardsOnlyHtml, /data-testid="cv-cards-pane"/);
  assert.equal(
    cardsOnlyHtml.includes('data-testid="cv-preview-scroll-container"'),
    false,
    "Cards Only mode must hide US Letter preview pane"
  );
});

function buildMinimalZip(
  entries: Array<{ name: string; content: Buffer | string }>
): Buffer {
  const { deflateRawSync } = require("node:zlib") as typeof import("node:zlib");
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(entry.content, "utf8");
    const data = deflateRawSync(raw);
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    localParts.push(local, data);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + data.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function buildDocxWithXml(documentXml: string, stylesXml = ""): Buffer {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
  return buildMinimalZip([
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rels },
    { name: "word/document.xml", content: documentXml },
    {
      name: "word/styles.xml",
      content:
        stylesXml ||
        `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:styles>`,
    },
  ]);
}

test("Slice 3: PDF & DOCX style extraction detects transformed rules, Form XObjects, compressed ObjStm, styles.xml & table borders, preserves spacing/margin floors, and defaults uncertain uploads to uppercase-rule", async () => {
  const { deflateSync } = await import("node:zlib");
  const { extractPdfStyleProfile } = await import("../src/lib/pdf/style-dna");
  const { extractDocxStyleProfile } = await import("../src/lib/pdf/docx-patcher");

  // 1. PDF with CTM-transformed horizontal rule (flipped Y-axis + 0.75 scale) AND relative Td bullet indents (18pt)
  const transformedStream = deflateSync(
    Buffer.from(
      [
        "q",
        "0.75 0 0 -0.75 0 792 cm",
        "0.2 0.2 0.2 RG",
        "56 180 m 760 180 l s",
        "Q",
        "BT",
        "/F1 10 Tf",
        "44 700 Td (EXPERIENCE) Tj",
        "18 -14 Td (Built SQL pipelines) Tj",
        "0 -14 Td (Led analytics team) Tj",
        "ET",
      ].join("\n"),
      "latin1"
    )
  );
  const transformedPdf = Buffer.concat([
    Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Font /BaseFont /Helvetica >>\nendobj\n", "latin1"),
    Buffer.from(
      "2 0 obj\n<< /Type /Page /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents 3 0 R >>\nendobj\n",
      "latin1"
    ),
    Buffer.from(`3 0 obj\n<< /Length ${transformedStream.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
    transformedStream,
    Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
  ]);

  const transformedStyle = extractPdfStyleProfile(transformedPdf);
  assert.equal(
    transformedStyle.headingStyle,
    "uppercase-rule",
    `Expected transformed path rule to detect uppercase-rule, got ${transformedStyle.headingStyle}`
  );
  assert.ok(
    (transformedStyle.marginPt ?? 0) >= 38,
    `Relative Td bullet indent (18pt) must NOT crush marginPt below 38pt, got ${transformedStyle.marginPt}`
  );

  // 2. PDF with horizontal divider thin rect inside a compressed Form XObject (/Subtype /Form)
  const formXObjStream = deflateSync(
    Buffer.from(
      [
        "q",
        "0.118 0.251 0.686 rg",
        "40 620 532 -0.8 re f",
        "Q",
      ].join("\n"),
      "latin1"
    )
  );
  const pageCallingForm = deflateSync(
    Buffer.from(
      [
        "BT",
        "/F1 10 Tf",
        "42 640 Td (PROFESSIONAL EXPERIENCE) Tj",
        "0 -16 Td (Senior Data Analyst - Nubank) Tj",
        "0 -16 Td (Built dbt models) Tj",
        "0 -16 Td (Automated Snowflake warehouse) Tj",
        "0 -16 Td (Delivered executive BI reports) Tj",
        "ET",
        "/Fm0 Do",
      ].join("\n"),
      "latin1"
    )
  );
  const formXObjPdf = Buffer.concat([
    Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Font /BaseFont /Inter-Regular >>\nendobj\n", "latin1"),
    Buffer.from(
      `2 0 obj\n<< /Type /XObject /Subtype /Form /BBox [0 0 612 792] /Length ${formXObjStream.length} /Filter /FlateDecode >>\nstream\n`,
      "latin1"
    ),
    formXObjStream,
    Buffer.from("\nendstream\nendobj\n", "latin1"),
    Buffer.from(
      "3 0 obj\n<< /Type /Page /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> /XObject << /Fm0 2 0 R >> >> /Contents 4 0 R >>\nendobj\n",
      "latin1"
    ),
    Buffer.from(`4 0 obj\n<< /Length ${pageCallingForm.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
    pageCallingForm,
    Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
  ]);

  const formXObjStyle = extractPdfStyleProfile(formXObjPdf);
  assert.equal(formXObjStyle.headingStyle, "uppercase-rule");
  assert.equal(
    formXObjStyle.spacingDensity,
    "relaxed",
    `Expected 16pt leading on 10pt body text to detect relaxed spacing, got ${formXObjStyle.spacingDensity}`
  );

  // 3. Plain-text PDF with NO divider rules (uncertain detection) defaults to uppercase-rule
  const plainStream = deflateSync(
    Buffer.from(
      "BT /F1 10 Tf 40 700 Td (SOFIA GARZA) Tj 0 -13 Td (EXPERIENCE) Tj 0 -13 Td (Analyst at Nubank) Tj ET",
      "latin1"
    )
  );
  const plainPdf = Buffer.concat([
    Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Font /BaseFont /Helvetica >>\nendobj\n", "latin1"),
    Buffer.from(
      "2 0 obj\n<< /Type /Page /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents 3 0 R >>\nendobj\n",
      "latin1"
    ),
    Buffer.from(`3 0 obj\n<< /Length ${plainStream.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
    plainStream,
    Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
  ]);
  const plainStyle = extractPdfStyleProfile(plainPdf);
  assert.equal(
    plainStyle.headingStyle,
    "uppercase-rule",
    `Uncertain PDF upload must default to uppercase-rule, got ${plainStyle.headingStyle}`
  );

  // 4. DOCX with bottom border defined ONLY in word/styles.xml -> detects uppercase-rule
  const stylesBorderDocx = buildDocxWithXml(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>EXPERIENCE</w:t></w:r></w:p>
      <w:p><w:r><w:t>Senior Data Analyst</w:t></w:r></w:p>
      <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:left="720"/></w:sectPr>
    </w:body></w:document>`,
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:style w:type="paragraph" w:styleId="Heading2">
        <w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:color="1D4ED8"/></w:pBdr></w:pPr>
      </w:style>
    </w:styles>`
  );
  const stylesBorderProfile = extractDocxStyleProfile(stylesBorderDocx);
  assert.equal(stylesBorderProfile.headingStyle, "uppercase-rule");
  assert.equal(stylesBorderProfile.marginPt, 36);

  // 5. DOCX with table bottom border (<w:tcBorders>) -> detects uppercase-rule
  const tableBorderDocx = buildDocxWithXml(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      <w:tbl><w:tr><w:tc><w:tcPr><w:tcBorders><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/></w:tcBorders></w:tcPr><w:p><w:r><w:t>SKILLS</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
    </w:body></w:document>`
  );
  assert.equal(extractDocxStyleProfile(tableBorderDocx).headingStyle, "uppercase-rule");

  // 6. DOCX with white shading (#FFFFFF), no borders (uncertain), tight margin (18pt), and relaxed spacing
  const uncertainDocx = buildDocxWithXml(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      <w:p><w:pPr><w:shd w:val="clear" w:fill="FFFFFF"/><w:spacing w:line="360" w:after="200"/></w:pPr><w:r><w:t>EXPERIENCE</w:t></w:r></w:p>
      <w:p><w:pPr><w:spacing w:line="360" w:after="200"/></w:pPr><w:r><w:t>Senior Analyst at Nubank</w:t></w:r></w:p>
      <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:left="360"/></w:sectPr>
    </w:body></w:document>`
  );
  const uncertainDocxStyle = extractDocxStyleProfile(uncertainDocx);
  assert.equal(
    uncertainDocxStyle.headingStyle,
    "uppercase-rule",
    `White shading + uncertain DOCX must default to uppercase-rule (never accent-bar or clean-bold), got ${uncertainDocxStyle.headingStyle}`
  );
  assert.ok(
    (uncertainDocxStyle.marginPt ?? 0) >= 32,
    `Tight DOCX margin (18pt) must respect comfortable margin floor >= 32pt, got ${uncertainDocxStyle.marginPt}`
  );
  assert.equal(
    uncertainDocxStyle.spacingDensity,
    "relaxed",
    `Generous DOCX spacing (w:line=360, w:after=200) must detect relaxed spacingDensity, got ${uncertainDocxStyle.spacingDensity}`
  );
});

function countVectorHorizontalRules(rawPdf: string): number {
  // jsPDF draws horizontal divider lines via `x1 y1 m x2 y2 l S` (or newline-separated)
  const matches = rawPdf.match(
    /[\d.]+\s+([\d.]+)\s+m\s+[\d.]+\s+\1\s+l\s+S/g
  );
  return matches?.length ?? 0;
}

function getLowestTextY(rawPdf: string): number {
  const ys: number[] = [];
  const btBlocks = rawPdf.match(/BT[\s\S]*?ET/g) ?? [];
  for (const block of btBlocks) {
    let curY = 0;
    const ops =
      block.match(/(?:[-\d.]+\s+){5}[-\d.]+\s+Tm|[-\d.]+\s+[-\d.]+\s+Td/g) ?? [];
    for (const op of ops) {
      const parts = op.trim().split(/\s+/);
      if (op.endsWith("Tm")) {
        curY = Number(parts[5]);
        ys.push(curY);
      } else {
        curY += Number(parts[1]);
        ys.push(curY);
      }
    }
  }
  return ys.length > 0 ? Math.min(...ys) : 792;
}

test("Slice 4: Section lines and Spacing toggles update live US Letter preview and exported ATS Vector PDF identically (and persist via PATCH / GET /pdf)", async () => {
  const { buildLetterPreviewDocument } = await import(
    "../src/lib/pdf/letter-preview-layout"
  );
  const { PaperResumeCanvas } = await import(
    "../src/components/cv/PaperResumeCanvas"
  );
  const { generateStructuredAtsVectorPdf } = await import(
    "../src/lib/pdf/vector-pdf"
  );
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );
  const {
    handleCreateResumeProfile,
    handleUpdateResumeProfile,
    handleDownloadResumePdf,
  } = await import("../src/lib/resume-profiles-handler");

  const profile = makeSampleProfile();
  const structured = profile.structuredContent!;

  // 1. Live preview spacingDensity parity & comfortable margin floor (never crushed below 32pt)
  const compactDoc = buildLetterPreviewDocument({
    content: profile.content,
    structuredContent: structured,
    styleProfile: {
      headingStyle: "uppercase-rule",
      spacingDensity: "compact",
      marginPt: 18, // tiny uploaded margin must be floored to >= 32pt
    },
  });
  const normalDoc = buildLetterPreviewDocument({
    content: profile.content,
    structuredContent: structured,
    styleProfile: {
      headingStyle: "uppercase-rule",
      spacingDensity: "normal",
    },
  });
  const relaxedDoc = buildLetterPreviewDocument({
    content: profile.content,
    structuredContent: structured,
    styleProfile: {
      headingStyle: "uppercase-rule",
      spacingDensity: "relaxed",
    },
  });

  assert.ok(
    compactDoc.marginPt >= 32,
    `Preview must enforce comfortable margin floor >= 32pt, got ${compactDoc.marginPt}`
  );
  assert.ok(
    compactDoc.spacingScale < normalDoc.spacingScale &&
      normalDoc.spacingScale < relaxedDoc.spacingScale,
    `Expected compact (${compactDoc.spacingScale}) < normal (${normalDoc.spacingScale}) < relaxed (${relaxedDoc.spacingScale})`
  );

  // 2. Section lines toggle updates PaperResumeCanvas (border-bottom on/off + heading casing)
  const linesOnHtml = renderToStaticMarkup(
    React.createElement(PaperResumeCanvas, {
      content: profile.content,
      structuredContent: structured,
      styleProfile: { headingStyle: "uppercase-rule", spacingDensity: "relaxed" },
    })
  );
  assert.match(linesOnHtml, /data-heading-style="uppercase-rule"/);
  assert.match(linesOnHtml, /data-spacing-density="relaxed"/);
  assert.match(linesOnHtml, /border-bottom:1px solid/);
  assert.ok(linesOnHtml.includes("PROFESSIONAL EXPERIENCE"));

  const linesOffHtml = renderToStaticMarkup(
    React.createElement(PaperResumeCanvas, {
      content: profile.content,
      structuredContent: structured,
      styleProfile: { headingStyle: "clean-bold", spacingDensity: "compact" },
    })
  );
  assert.match(linesOffHtml, /data-heading-style="clean-bold"/);
  assert.match(linesOffHtml, /data-spacing-density="compact"/);
  assert.equal(linesOffHtml.includes("border-bottom:1px solid"), false);
  assert.ok(linesOffHtml.includes("Professional Experience"));

  // 3. Exported ATS Vector PDF mirrors both Section lines (divider lines drawn vs omitted) and Spacing (compact < normal < relaxed vertical spread)
  const pdfLinesOn = generateStructuredAtsVectorPdf(structured, {
    styleProfile: { headingStyle: "uppercase-rule", spacingDensity: "normal" },
  }).output();
  const pdfLinesOff = generateStructuredAtsVectorPdf(structured, {
    styleProfile: { headingStyle: "clean-bold", spacingDensity: "normal" },
  }).output();

  assert.ok(
    countVectorHorizontalRules(pdfLinesOn) >= 3,
    `Expected >= 3 horizontal divider rules when headingStyle=uppercase-rule, got ${countVectorHorizontalRules(pdfLinesOn)}`
  );
  assert.equal(
    countVectorHorizontalRules(pdfLinesOff),
    0,
    `Expected 0 horizontal divider rules when headingStyle=clean-bold, got ${countVectorHorizontalRules(pdfLinesOff)}`
  );

  const pdfCompact = generateStructuredAtsVectorPdf(structured, {
    styleProfile: { headingStyle: "uppercase-rule", spacingDensity: "compact", marginPt: 18 },
  }).output();
  const pdfNormal = generateStructuredAtsVectorPdf(structured, {
    styleProfile: { headingStyle: "uppercase-rule", spacingDensity: "normal" },
  }).output();
  const pdfRelaxed = generateStructuredAtsVectorPdf(structured, {
    styleProfile: { headingStyle: "uppercase-rule", spacingDensity: "relaxed" },
  }).output();

  // In PDF bottom-left coordinates (792pt top -> 0pt bottom), MORE vertical spacing pushes the final line LOWER (smaller Y)
  const lowestCompactY = getLowestTextY(pdfCompact);
  const lowestNormalY = getLowestTextY(pdfNormal);
  const lowestRelaxedY = getLowestTextY(pdfRelaxed);
  assert.ok(
    lowestRelaxedY < lowestNormalY && lowestNormalY < lowestCompactY,
    `Expected relaxed spacing (${lowestRelaxedY}) to span further down page than normal (${lowestNormalY}) and compact (${lowestCompactY})`
  );

  // 4. HTTP handler seam: PATCH persists styleProfile & GET /pdf honors both saved styleProfile and query overrides
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "style-parity-119@example.com",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);

  const createRes = await handleCreateResumeProfile(
    new Request("http://localhost/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Style Parity CV",
        targetRole: "Senior Data Analyst",
        structuredContent: structured,
      }),
    }),
    { supabase: supabase as never }
  );
  assert.equal(createRes.status, 201);
  const profileId = ((await createRes.json()) as { profile: { id: string } }).profile.id;

  // Toggle Section lines Off + Spacing Relaxed via PATCH
  const patchRes = await handleUpdateResumeProfile(
    new Request(`http://localhost/api/resumes/${profileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        styleProfile: {
          headingStyle: "clean-bold",
          spacingDensity: "relaxed",
        },
      }),
    }),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(patchRes.status, 200);
  const patchedJson = (await patchRes.json()) as { profile: CloudResumeProfile };
  assert.equal(patchedJson.profile.styleProfile?.headingStyle, "clean-bold");
  assert.equal(patchedJson.profile.styleProfile?.spacingDensity, "relaxed");

  // Downloading PDF with persisted styleProfile omits divider rules and uses relaxed spacing
  const savedStylePdfRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${profileId}/pdf`),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(savedStylePdfRes.status, 200);
  const savedStylePdfRaw = Buffer.from(await savedStylePdfRes.arrayBuffer()).toString("latin1");
  assert.equal(countVectorHorizontalRules(savedStylePdfRaw), 0);

  // Explicit query override (?headingStyle=uppercase-rule&spacingDensity=compact) takes effect immediately
  const overridePdfRes = await handleDownloadResumePdf(
    new Request(
      `http://localhost/api/resumes/${profileId}/pdf?headingStyle=uppercase-rule&spacingDensity=compact`
    ),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(overridePdfRes.status, 200);
  const overridePdfRaw = Buffer.from(await overridePdfRes.arrayBuffer()).toString("latin1");
  assert.ok(countVectorHorizontalRules(overridePdfRaw) >= 3);
  assert.ok(
    getLowestTextY(savedStylePdfRaw) < getLowestTextY(overridePdfRaw),
    "Saved relaxed PDF must have more vertical spacing than compact query-override PDF"
  );
});
