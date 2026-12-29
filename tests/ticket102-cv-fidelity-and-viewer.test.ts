import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { createInMemorySupabaseStore, seedAuthUser } from "./helpers/in-memory-supabase";
import { SUPABASE_MIGRATION_FILES } from "../scripts/setup-supabase-db";
import {
  completeOnboarding,
  readOnboardingDraft,
  saveResumeStepDraft,
} from "../src/lib/onboarding-service";
import {
  handleCreateResumeProfile,
  handleUploadResumeOriginal,
} from "../src/lib/resume-profiles-handler";

/**
 * Builds a minimal valid OOXML .docx ZIP archive (stored or deflated) for tests.
 */
function buildTestZip(entries: Array<{ name: string; content: Buffer | string; deflate?: boolean }>): Buffer {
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
    const raw = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, "utf8");
    const method = entry.deflate ? 8 : 0;
    const data = entry.deflate ? deflateRawSync(raw) : raw;
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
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
    central.writeUInt16LE(method, 10);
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

function buildSampleResumeDocx(): Buffer {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/>
        <w:sz w:val="21"/>
        <w:color w:val="1E293B"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:jc w:val="left"/><w:spacing w:after="80"/></w:pPr>
      <w:r><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:b/><w:sz w:val="36"/><w:color w:val="1D4ED8"/></w:rPr><w:t>Elena Morales</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:spacing w:after="160"/></w:pPr>
      <w:r><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="18"/><w:color w:val="64748B"/></w:rPr><w:t>elena.morales@example.com | +52 55 4444 3333 | Mexico City, Mexico</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="1D4ED8"/></w:pBdr><w:spacing w:before="180" w:after="80"/></w:pPr>
      <w:r><w:rPr><w:b/><w:sz w:val="22"/><w:color w:val="1D4ED8"/></w:rPr><w:t>PROFESSIONAL SUMMARY</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:spacing w:after="120"/></w:pPr>
      <w:r><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="20"/><w:color w:val="1E293B"/></w:rPr><w:t>Senior Data Analyst specializing in SQL, Python, and Power BI.</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="1D4ED8"/></w:pBdr><w:spacing w:before="180" w:after="80"/></w:pPr>
      <w:r><w:rPr><w:b/><w:sz w:val="22"/><w:color w:val="1D4ED8"/></w:rPr><w:t>TECHNICAL SKILLS</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:spacing w:after="120"/></w:pPr>
      <w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t>SQL, Python, Power BI</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="1D4ED8"/></w:pBdr><w:spacing w:before="180" w:after="80"/></w:pPr>
      <w:r><w:rPr><w:b/><w:sz w:val="22"/><w:color w:val="1D4ED8"/></w:rPr><w:t>WORK EXPERIENCE</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:spacing w:after="40"/></w:pPr>
      <w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>Senior Data </w:t></w:r>
      <w:r><w:rPr><w:b/><w:sz w:val="22"/></w:rPr><w:t>Analyst</w:t></w:r>
      <w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t> | Nubank | Jan 2022 - Present</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:ind w:left="360"/><w:spacing w:after="60"/></w:pPr>
      <w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t>- Built automated SQL pipelines reducing reporting latency by 40%.</w:t></w:r>
    </w:p>
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  return buildTestZip([
    { name: "[Content_Types].xml", content: contentTypes, deflate: true },
    { name: "_rels/.rels", content: rels, deflate: true },
    { name: "word/_rels/document.xml.rels", content: docRels, deflate: true },
    { name: "word/styles.xml", content: styles, deflate: true },
    { name: "word/document.xml", content: documentXml, deflate: true },
  ]);
}

test("Slice 1: additive original-.docx migration is registered and onboarding/original upload preserve both .pdf and .docx binaries without clearing file input", async () => {
  // 1. Verify additive migration exists and is registered in SUPABASE_MIGRATION_FILES
  const migrationRel = "supabase/migrations/20261211000002_resume_original_docx_metadata.sql";
  assert.ok(
    (SUPABASE_MIGRATION_FILES as readonly string[]).includes(migrationRel),
    `Expected ${migrationRel} to be registered in SUPABASE_MIGRATION_FILES`
  );
  const migrationSql = readFileSync(join(process.cwd(), migrationRel), "utf8");
  assert.match(migrationSql, /ALTER\s+TABLE\s+resume_profiles/i);
  assert.match(migrationSql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+original_docx_path\s+TEXT/i);
  assert.match(migrationSql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+original_file_mime\s+TEXT/i);
  assert.match(migrationSql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+original_file_name\s+TEXT/i);
  assert.match(migrationSql, /NOTIFY\s+pgrst\s*,\s*'reload schema'/i);

  // 2. Verify ResumeStepForm does NOT clear e.target.value in finally after a successful parse
  const resumeStepSource = readFileSync(
    join(process.cwd(), "src", "components", "onboarding", "ResumeStepForm.tsx"),
    "utf8"
  );
  const finallyBlockMatch = resumeStepSource.match(/finally\s*\{([\s\S]*?)\}/);
  assert.ok(finallyBlockMatch, "Expected finally block in ResumeStepForm handleFile");
  assert.equal(
    finallyBlockMatch[1].includes('e.target.value = ""'),
    false,
    "ResumeStepForm must NOT clear e.target.value in finally after successful file parse, or the form submits an empty file!"
  );
  assert.equal(
    resumeStepSource.includes("file is never stored"),
    false,
    "ResumeStepForm copy should accurately reflect binary preservation"
  );

  // 3. Verify onboarding persists uploaded .docx binary + additive metadata into storage & resume_profiles
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "docx-onboard@example.com",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);
    const docxBytes = buildSampleResumeDocx();
    const docxMime =
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    const step1Form = new FormData();
    step1Form.set("fullName", "Elena Morales");
    step1Form.set("email", "docx-onboard@example.com");
    step1Form.set("resumeFileName", "Elena_Morales_CV.docx");
    step1Form.set(
      "originalPdf",
      new File([new Uint8Array(docxBytes)], "Elena_Morales_CV.docx", { type: docxMime })
    );

    await saveResumeStepDraft(step1Form, { supabase });
    const draft = await readOnboardingDraft({ supabase });
    assert.ok(
      draft.originalDocxPath?.endsWith(".docx"),
      `Expected draft.originalDocxPath to end with .docx, got ${draft.originalDocxPath}`
    );
    assert.equal(draft.originalFilePath, draft.originalDocxPath);
    assert.equal(draft.originalFileMime, docxMime);

    await completeOnboarding(new FormData(), { supabase });
    assert.equal(store.tables.resume_profiles.length, 1);
    const row = store.tables.resume_profiles[0];
    assert.equal(row.original_docx_path, draft.originalDocxPath);
    assert.equal(row.original_file_path, draft.originalFilePath);
    assert.equal(row.original_file_mime, docxMime);
    assert.equal(row.original_file_name, "Elena_Morales_CV.docx");
    assert.equal(row.has_user_edits, false);

    // Downloaded bytes match original .docx byte-for-byte
    const dl = await supabase.storage!
      .from("resume-originals")
      .download(row.original_docx_path as string);
    assert.equal(dl.error, null);
    assert.ok(dl.data);
    assert.deepEqual(Buffer.from(await dl.data.arrayBuffer()), docxBytes);

    // 4. Verify /api/resumes/[id]/original accepts .docx uploads as well as .pdf
    const createRes = await handleCreateResumeProfile(
      new Request("http://localhost/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Docx Workspace Resume",
          targetRole: "Senior Data Analyst",
          content: "# Elena Morales\n\nSenior Data Analyst",
        }),
      }),
      { supabase: supabase as never }
    );
    assert.equal(createRes.status, 201);
    const createdProfileId = ((await createRes.json()) as { profile: { id: string } }).profile.id;

    const uploadForm = new FormData();
    uploadForm.append(
      "file",
      new File([new Uint8Array(docxBytes)], "Elena_Workspace.docx", { type: docxMime })
    );
    const uploadRes = await handleUploadResumeOriginal(
      new Request(`http://localhost/api/resumes/${createdProfileId}/original`, {
        method: "POST",
        body: uploadForm,
      }),
      createdProfileId,
      { supabase: supabase as never }
    );
    assert.equal(uploadRes.status, 200);
    const uploadJson = (await uploadRes.json()) as {
      profile: {
        originalFilePath: string | null;
        originalDocxPath: string | null;
        originalFileMime: string | null;
        originalFileName: string | null;
        hasUserEdits: boolean;
      };
    };
    assert.equal(
      uploadJson.profile.originalDocxPath,
      `${user.id}/${createdProfileId}/original.docx`
    );
    assert.equal(
      uploadJson.profile.originalFilePath,
      `${user.id}/${createdProfileId}/original.docx`
    );
    assert.equal(uploadJson.profile.originalFileMime, docxMime);
    assert.equal(uploadJson.profile.originalFileName, "Elena_Workspace.docx");
    assert.equal(uploadJson.profile.hasUserEdits, false);
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("Slice 2: live CV viewer (PaperResumeCanvas & CvSplitEditor) standardizes on US Letter (8.5 x 11) with style DNA and thin 2-line export card (ADR-0010)", async () => {
  const React = (await import("react")).default;
  (globalThis as { React?: typeof React }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { PaperResumeCanvas } = await import("../src/components/cv/PaperResumeCanvas");
  const { CvSplitEditor } = await import("../src/components/cv/CvSplitEditor");

  const sampleMarkdown = "# Elena Morales\n\n## Summary\nSenior Data Analyst.\n\n## Experience\n### Senior Data Analyst | Nubank\n- Built automated SQL pipelines.";

  // 1. Default US Letter (8.5 x 11)
  const letterHtml = renderToStaticMarkup(
    React.createElement(PaperResumeCanvas, {
      content: sampleMarkdown,
    })
  );
  assert.match(letterHtml, /data-testid="cv-paper-page"/);
  assert.match(letterHtml, /data-page-size="letter"/);
  assert.match(letterHtml, /data-aspect-ratio="8\.5 \/ 11"/);
  assert.match(letterHtml, /aspect-ratio:\s*8\.5\s*\/\s*11/);
  assert.equal(
    letterHtml.includes("min-h-[1050px]"),
    false,
    "PaperResumeCanvas must replace distorted fixed min-h-[1050px] with exact PDF aspect-ratio sizing"
  );
  assert.equal(
    letterHtml.includes('data-testid="cv-single-page-guide"'),
    false,
    "US Letter badge at top of CV canvas must be removed"
  );

  // 2. Style DNA accent/font propagation standardized on US Letter even if styleProfile.pageSize was a4
  const styledHtml = renderToStaticMarkup(
    React.createElement(PaperResumeCanvas, {
      content: sampleMarkdown,
      styleProfile: {
        accentColor: "#1d4ed8",
        textColor: "#1e293b",
        mutedColor: "#64748b",
        fontFamily: "serif",
        layout: "single-column",
        headingStyle: "uppercase-rule",
        pageSize: "a4",
      },
    })
  );
  assert.match(styledHtml, /data-page-size="letter"/);
  assert.match(styledHtml, /data-aspect-ratio="8\.5 \/ 11"/);
  assert.match(styledHtml, /aspect-ratio:\s*8\.5\s*\/\s*11/);
  assert.match(styledHtml, /font-serif/);
  assert.match(styledHtml, /#1d4ed8/i);

  // 3. CvSplitEditor removes Letter/A4 switcher and renders US Letter with style DNA
  const editorHtml = renderToStaticMarkup(
    React.createElement(CvSplitEditor, {
      profile: {
        id: "prof-a4",
        name: "Elena Letter Resume",
        targetRole: "Senior Data Analyst",
        content: sampleMarkdown,
        parsedSkills: ["SQL", "Python"],
        isActive: true,
        isMaster: false,
        styleProfile: {
          accentColor: "#0f766e",
          textColor: "#1e293b",
          mutedColor: "#64748b",
          fontFamily: "sans",
          layout: "single-column",
          headingStyle: "uppercase-rule",
          pageSize: "a4",
        },
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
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
  assert.equal(editorHtml.includes('aria-label="Paper size"'), false);
  assert.match(editorHtml, /data-page-size="letter"/);
  assert.match(editorHtml, /aspect-ratio:\s*8\.5\s*\/\s*11/);
});

/**
 * Builds a synthetic PDF where stream index 0 is an embedded TrueType font stream
 * (plus Metadata and ToUnicode CMap streams) BEFORE the actual /Type /Page /Contents streams.
 */
function buildPdfWithEmbeddedFontStreamFirst(): Buffer {
  const { deflateSync } = require("node:zlib") as typeof import("node:zlib");

  const fakeTtfBytes = Buffer.concat([
    Buffer.from([0x00, 0x01, 0x00, 0x00, 0x00, 0x0c, 0x00, 0x80]),
    Buffer.from("OS/2cmapglyfheadhheaMAXPpostnameGeorgia-EmbeddedFontData", "latin1"),
  ]);
  const compressedFont = deflateSync(fakeTtfBytes);

  const cmapStream = Buffer.from(
    "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\nendcmap\nend\nend\n",
    "latin1"
  );

  const pageStreamPart1 = deflateSync(
    Buffer.from(
      [
        "q",
        "0.059 0.463 0.431 rg",
        "36 740 4 14 re f",
        "BT",
        "/TT0 18 Tf",
        "0.059 0.463 0.431 scn",
        "44 742 Td (ELENA MORALES) Tj",
        "/TT1 10 Tf",
        "0.118 0.161 0.231 rg",
        "1 0 0 1 40 680 Tm (SKILLS) Tj",
        "1 0 0 1 40 660 Tm (SQL, Python, dbt) Tj",
        "1 0 0 1 40 620 Tm (EDUCATION) Tj",
        "1 0 0 1 40 600 Tm (UNAM) Tj",
        "ET",
        "Q",
      ].join("\n"),
      "latin1"
    )
  );

  const pageStreamPart2 = deflateSync(
    Buffer.from(
      [
        "q",
        "0.059 0.463 0.431 RG",
        "BT",
        "/TT0 11 Tf",
        "0.059 0.463 0.431 scn",
        "1 0 0 1 255 680 Tm (EXPERIENCE) Tj",
        "/TT1 10 Tf",
        "0.118 0.161 0.231 rg",
        "1 0 0 1 255 660 Tm (Senior Data Analyst - Nubank) Tj",
        "1 0 0 1 255 640 Tm (Built automated SQL pipelines) Tj",
        "ET",
        "Q",
      ].join("\n"),
      "latin1"
    )
  );

  const parts: Buffer[] = [
    Buffer.from("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n", "latin1"),
    // Stream index 0: Embedded TrueType font stream (/Length1) — MUST be skipped!
    Buffer.from(
      `1 0 obj\n<< /Length ${compressedFont.length} /Length1 ${fakeTtfBytes.length} /Filter /FlateDecode >>\nstream\n`,
      "latin1"
    ),
    compressedFont,
    Buffer.from("\nendstream\nendobj\n", "latin1"),
    // Stream index 1: ToUnicode CMap stream — MUST be skipped!
    Buffer.from(`2 0 obj\n<< /Length ${cmapStream.length} >>\nstream\n`, "latin1"),
    cmapStream,
    Buffer.from("\nendstream\nendobj\n", "latin1"),
    // Fonts using non-/F resource names (/TT0, /TT1) and subset prefixes
    Buffer.from(
      "3 0 obj\n<< /Type /Font /Subtype /TrueType /BaseFont /ABCDEF+Georgia-Bold >>\nendobj\n",
      "latin1"
    ),
    Buffer.from(
      "4 0 obj\n<< /Type /Font /Subtype /TrueType /BaseFont /XYZABC+Georgia >>\nendobj\n",
      "latin1"
    ),
    // Page object referencing multi-part /Contents [6 0 R 7 0 R] and A4 MediaBox
    Buffer.from(
      "5 0 obj\n<< /Type /Page /MediaBox [0 0 595.28 841.89] /Resources << /Font << /TT0 3 0 R /TT1 4 0 R >> >> /Contents [6 0 R 7 0 R] >>\nendobj\n",
      "latin1"
    ),
    // Actual page content stream part 1
    Buffer.from(
      `6 0 obj\n<< /Length ${pageStreamPart1.length} /Filter /FlateDecode >>\nstream\n`,
      "latin1"
    ),
    pageStreamPart1,
    Buffer.from("\nendstream\nendobj\n", "latin1"),
    // Actual page content stream part 2
    Buffer.from(
      `7 0 obj\n<< /Length ${pageStreamPart2.length} /Filter /FlateDecode >>\nstream\n`,
      "latin1"
    ),
    pageStreamPart2,
    Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
  ];

  return Buffer.concat(parts);
}

test("Slice 3: extractPdfStyleProfile inspects actual /Page /Contents streams (skipping embedded font/CMap streams at index 0) to detect font, accent color, 2-column layout, heading style, and A4 page size", async () => {
  const { extractPdfStyleProfile } = await import("../src/lib/pdf/style-dna");

  const pdfWithFontFirst = buildPdfWithEmbeddedFontStreamFirst();
  const style = extractPdfStyleProfile(pdfWithFontFirst);

  assert.equal(style.fontFamily, "serif", `Expected serif from /ABCDEF+Georgia, got ${style.fontFamily}`);
  assert.equal(style.primaryFontName, "Georgia");
  assert.equal(style.accentColor.toLowerCase(), "#0f766e");
  assert.equal(style.layout, "two-column", `Expected two-column from actual page content streams, got ${style.layout}`);
  assert.equal(style.headingStyle, "accent-bar", `Expected accent-bar from colored rect in page content stream, got ${style.headingStyle}`);
  assert.equal(style.pageSize, "a4", `Expected a4 from /MediaBox [0 0 595.28 841.89], got ${style.pageSize}`);
});

test("Slice 4: Tier 2 in-place .docx XML patching preserves styles/fonts/margins/layout verbatim for single-character and bullet edits and renders clean selectable PDF", async () => {
  const mammothModule = await import("mammoth");
  const mammoth = mammothModule.default ?? mammothModule;
  const { PDFParse } = await import("pdf-parse");
  const {
    extractDocxStyleProfile,
    patchDocxInPlace,
    readZipEntries,
    renderPatchedDocxToAtsVectorPdf,
  } = await import("../src/lib/pdf/docx-patcher");

  const originalDocx = buildSampleResumeDocx();
  const originalEntries = readZipEntries(originalDocx);

  // Extract style DNA from DOCX
  const docxStyle = extractDocxStyleProfile(originalDocx);
  assert.equal(docxStyle.fontFamily, "serif");
  assert.equal(docxStyle.primaryFontName, "Georgia");
  assert.equal(docxStyle.accentColor.toLowerCase(), "#1d4ed8");
  assert.equal(docxStyle.pageSize, "letter");
  assert.equal(docxStyle.marginPt, 54);

  // Apply a single-character edit across split XML runs + summary edit + new bullet
  const updatedStructured = {
    contact: {
      fullName: "Elena Morales",
      email: "elena.morales@example.com",
      phone: "+52 55 4444 3333",
      location: "Mexico City, Mexico",
    },
    summary: "Senior Data Analyst specializing in SQL, Python, dbt, and Power BI.",
    skills: ["SQL", "Python", "Power BI", "dbt"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst!",
        company: "Nubank",
        location: "",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: [
          "Built automated SQL pipelines reducing reporting latency by 40%.",
          "Led migration to Snowflake reducing costs by 25%.",
        ],
      },
    ],
    education: [],
    projects: [],
    certifications: [],
  };

  const patched = patchDocxInPlace(originalDocx, updatedStructured);
  assert.ok(patched.appliedEditsCount >= 3, `Expected >= 3 XML edits applied, got ${patched.appliedEditsCount}`);

  // 1. Patched .docx is a valid Word archive readable by mammoth with exact edits
  const extracted = await mammoth.extractRawText({ buffer: patched.buffer });
  assert.ok(extracted.value.includes("Senior Data Analyst!"), `Expected single-char edit in patched docx:\n${extracted.value}`);
  assert.ok(extracted.value.includes("SQL, Python, dbt, and Power BI."), "Expected summary edit in patched docx");
  assert.ok(extracted.value.includes("Led migration to Snowflake reducing costs by 25%."), "Expected cloned bullet in patched docx");

  // 2. Untouched archive parts (styles.xml, [Content_Types].xml, _rels/.rels) stay byte-for-byte identical
  const patchedEntries = readZipEntries(patched.buffer);
  assert.deepEqual(patchedEntries.get("word/styles.xml"), originalEntries.get("word/styles.xml"));
  assert.deepEqual(patchedEntries.get("[Content_Types].xml"), originalEntries.get("[Content_Types].xml"));
  assert.deepEqual(patchedEntries.get("_rels/.rels"), originalEntries.get("_rels/.rels"));

  // 3. Original XML layout, fonts, colors, borders, and margins remain intact in word/document.xml
  const patchedDocXml = patchedEntries.get("word/document.xml")!.toString("utf8");
  assert.ok(patchedDocXml.includes('<w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/>'));
  assert.ok(patchedDocXml.includes('<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/>'));
  assert.ok(patchedDocXml.includes('<w:color w:val="1D4ED8"/>'));
  assert.ok(patchedDocXml.includes('<w:bottom w:val="single" w:sz="6" w:space="4" w:color="1D4ED8"/>'));

  // 4. Rendering patched .docx to PDF preserves selectable edited text, serif font, and accent color
  const pdfDoc = renderPatchedDocxToAtsVectorPdf(patched.buffer, {
    candidateName: "Elena Morales",
  });
  const pdfBytes = Buffer.from(pdfDoc.output("arraybuffer"));
  const rawPdf = pdfBytes.toString("latin1");
  assert.match(rawPdf, /\/F(?:9|10)\s+[\d.]+\s+Tf/, "Expected serif Times font in rendered DOCX PDF");
  assert.match(rawPdf, /0\.11\d*\s+0\.30\d*\s+0\.84\d*\s+(?:rg|RG)/, "Expected #1D4ED8 accent color in rendered DOCX PDF");

  const parser = new PDFParse({ data: pdfBytes });
  try {
    const parsedPdf = await parser.getText();
    assert.ok(parsedPdf.text.includes("Elena Morales"));
    assert.ok(parsedPdf.text.includes("Senior Data Analyst!"));
    assert.ok(parsedPdf.text.includes("Led migration to Snowflake reducing costs by 25%."));
  } finally {
    await parser.destroy();
  }
});

test("Slice 5: Tier 3 style-matched HTML/CSS layout clone honors repaired PDF style DNA (page size, font stack, accent color, 2-column grid, heading style, XSS escaping) and exports matching ATS Vector PDF", async () => {
  const { PDFParse } = await import("pdf-parse");
  const { extractPdfStyleProfile } = await import("../src/lib/pdf/style-dna");
  const {
    buildStyledResumeHtmlClone,
    renderHtmlCloneToAtsVectorPdf,
  } = await import("../src/lib/pdf/html-layout-clone");

  // Extract repaired style DNA from our embedded-font-first A4 2-column Georgia teal PDF
  const repairedStyle = extractPdfStyleProfile(buildPdfWithEmbeddedFontStreamFirst());

  const structured = {
    contact: {
      fullName: "Elena Morales",
      email: "elena@example.com",
      phone: "+52 55 4444 3333",
      location: "Mexico City, Mexico",
    },
    summary: "**Senior Data Analyst** working with `SQL` & <script>alert(1)</script> analytics.",
    skills: ["SQL", "Python", "dbt", "Snowflake"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst",
        company: "Nubank",
        location: "CDMX",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: ["Built **automated** pipelines reducing latency by 40%."],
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
  };

  const clone = buildStyledResumeHtmlClone(structured, {
    styleProfile: repairedStyle,
  });

  assert.equal(clone.pageSize, "letter");
  assert.match(clone.html, /<!DOCTYPE html>/i);
  assert.match(clone.css, /@page\s*\{[^}]*8\.5in\s+11in/);
  assert.match(clone.css, /--cv-accent:\s*#0f766e/i);
  assert.match(clone.css, /--cv-aspect-ratio:\s*8\.5 \/ 11/);
  assert.match(clone.css, /Georgia/);
  assert.match(clone.css, /grid-template-columns/);
  assert.match(clone.css, /border-left:\s*3\.5pt solid var\(--cv-accent\)/);
  assert.match(clone.html, /data-layout="two-column"/);
  assert.match(clone.html, /data-page-size="letter"/);
  assert.match(clone.html, /data-heading-style="accent-bar"/);
  assert.match(clone.html, /data-font-family="serif"/);
  // XSS-safe escaping & zero raw markdown
  assert.equal(clone.html.includes("<script>alert(1)</script>"), false);
  assert.ok(clone.html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.equal(clone.html.includes("**Senior Data Analyst**"), false);
  assert.ok(clone.html.includes("Senior Data Analyst"));

  // Matching ATS Vector PDF output standardizes on US Letter + preserves serif font + teal accent color
  const { doc, htmlClone } = renderHtmlCloneToAtsVectorPdf(structured, {
    styleProfile: repairedStyle,
    candidateName: "Elena Morales",
    jobTitle: "Senior Data Analyst",
  });
  assert.equal(htmlClone.pageSize, "letter");
  assert.ok(
    Math.abs(doc.internal.pageSize.getWidth() - 612) <= 1 &&
      Math.abs(doc.internal.pageSize.getHeight() - 792) <= 1,
    `Expected US Letter page dimensions (612 x 792 pt), got ${doc.internal.pageSize.getWidth()} x ${doc.internal.pageSize.getHeight()}`
  );

  const pdfBytes = Buffer.from(doc.output("arraybuffer"));
  const rawPdf = pdfBytes.toString("latin1");
  assert.match(rawPdf, /\/F(?:9|10)\s+[\d.]+\s+Tf/);
  assert.match(rawPdf, /0\.05\d*\s+0\.46\d*\s+0\.43\d*\s+(?:rg|RG)/);

  const parser = new PDFParse({ data: pdfBytes });
  try {
    const parsedPdf = await parser.getText();
    assert.ok(parsedPdf.text.includes("Elena Morales"));
    assert.ok(parsedPdf.text.includes("Built automated pipelines reducing latency by 40%."));
  } finally {
    await parser.destroy();
  }
});

test("Slice 6: 3-tier export fidelity end-to-end via handleDownloadResumePdf (Tier 1 unedited .pdf passthrough, Tier 2 edited .docx in-place patch + PDF/DOCX export, Tier 3 edited .pdf HTML/CSS clone + ATS Vector PDF)", async () => {
  const mammothModule = await import("mammoth");
  const mammoth = mammothModule.default ?? mammothModule;
  const { PDFParse } = await import("pdf-parse");
  const {
    handleDownloadResumePdf,
    handleUpdateResumeProfile,
  } = await import("../src/lib/resume-profiles-handler");
  const { readZipEntries } = await import("../src/lib/pdf/docx-patcher");

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "three-tier@example.com", createPublicUser: true });
  const supabase = store.asUser(user.id);

  // --- TIER 1 & TIER 3: Uploaded .pdf profile ---
  const originalPdfBytes = buildPdfWithEmbeddedFontStreamFirst();
  const createPdfRes = await handleCreateResumeProfile(
    new Request("http://localhost/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Elena PDF CV",
        targetRole: "Senior Data Analyst",
        content: "# Elena Morales\n\n## Summary\nOriginal summary.",
      }),
    }),
    { supabase: supabase as never }
  );
  assert.equal(createPdfRes.status, 201);
  const pdfProfileId = ((await createPdfRes.json()) as { profile: { id: string } }).profile.id;

  const pdfForm = new FormData();
  pdfForm.append("file", new File([new Uint8Array(originalPdfBytes)], "elena.pdf", { type: "application/pdf" }));
  const pdfUploadRes = await handleUploadResumeOriginal(
    new Request(`http://localhost/api/resumes/${pdfProfileId}/original`, {
      method: "POST",
      body: pdfForm,
    }),
    pdfProfileId,
    { supabase: supabase as never }
  );
  assert.equal(pdfUploadRes.status, 200);

  // Unedited .pdf renders style-matched US Letter ATS Vector PDF (ADR-0010: no Tier-1 raw PDF passthrough)
  const uneditedPdfRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${pdfProfileId}/pdf`),
    pdfProfileId,
    { supabase: supabase as never }
  );
  assert.equal(uneditedPdfRes.status, 200);
  assert.equal(uneditedPdfRes.headers.get("content-type"), "application/pdf");
  assert.equal(uneditedPdfRes.headers.get("x-flowfru-pdf-source"), "vector-styled");
  assert.equal(uneditedPdfRes.headers.get("x-flowfru-export-tier"), "wysiwyg-letter-vector");
  const uneditedPdfBuf = Buffer.from(await uneditedPdfRes.arrayBuffer());
  assert.notDeepEqual(uneditedPdfBuf, originalPdfBytes);
  const rawUnedited = uneditedPdfBuf.toString("latin1");
  assert.match(rawUnedited, /\/F(?:9|10)\s+[\d.]+\s+Tf/);
  assert.match(rawUnedited, /0\.05\d*\s+0\.46\d*\s+0\.43\d*\s+(?:rg|RG)/);

  // Edit the .pdf Resume Profile -> same style-matched US Letter WYSIWYG export
  const editPdfRes = await handleUpdateResumeProfile(
    new Request(`http://localhost/api/resumes/${pdfProfileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: "# Elena Morales\n\n## Summary\nEdited PDF summary with Snowflake & dbt.",
      }),
    }),
    pdfProfileId,
    { supabase: supabase as never }
  );
  assert.equal(editPdfRes.status, 200);

  // HTML clone output standardized on US Letter
  const tier3HtmlRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${pdfProfileId}/pdf?format=html`),
    pdfProfileId,
    { supabase: supabase as never }
  );
  assert.equal(tier3HtmlRes.status, 200);
  assert.match(tier3HtmlRes.headers.get("content-type") ?? "", /text\/html/i);
  assert.equal(tier3HtmlRes.headers.get("x-flowfru-export-tier"), "wysiwyg-letter-html");
  const cloneHtml = await tier3HtmlRes.text();
  assert.match(cloneHtml, /data-page-size="letter"/);
  assert.match(cloneHtml, /data-layout="two-column"/);
  assert.match(cloneHtml, /data-heading-style="accent-bar"/);
  assert.match(cloneHtml, /#0f766e/i);
  assert.match(cloneHtml, /Georgia/);
  assert.ok(cloneHtml.includes("Edited PDF summary with Snowflake &amp; dbt."));

  // Edited ATS Vector PDF output
  const tier3PdfRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${pdfProfileId}/pdf`),
    pdfProfileId,
    { supabase: supabase as never }
  );
  assert.equal(tier3PdfRes.status, 200);
  assert.equal(tier3PdfRes.headers.get("x-flowfru-pdf-source"), "vector-styled");
  assert.equal(tier3PdfRes.headers.get("x-flowfru-export-tier"), "wysiwyg-letter-vector");
  const tier3PdfBuf = Buffer.from(await tier3PdfRes.arrayBuffer());
  assert.notDeepEqual(tier3PdfBuf, originalPdfBytes);
  const rawTier3 = tier3PdfBuf.toString("latin1");
  assert.match(rawTier3, /\/F(?:9|10)\s+[\d.]+\s+Tf/);
  assert.match(rawTier3, /0\.05\d*\s+0\.46\d*\s+0\.43\d*\s+(?:rg|RG)/);

  // --- TIER 2: Uploaded .docx profile ---
  const originalDocxBytes = buildSampleResumeDocx();
  const docxMime =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  const createDocxRes = await handleCreateResumeProfile(
    new Request("http://localhost/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Elena DOCX CV",
        targetRole: "Senior Data Analyst",
        structuredContent: {
          contact: {
            fullName: "Elena Morales",
            email: "elena.morales@example.com",
            phone: "+52 55 4444 3333",
            location: "Mexico City, Mexico",
          },
          summary: "Senior Data Analyst specializing in SQL, Python, and Power BI.",
          skills: ["SQL", "Python", "Power BI"],
          experience: [
            {
              id: "exp-1",
              title: "Senior Data Analyst",
              company: "Nubank",
              location: "",
              startDate: "Jan 2022",
              endDate: "Present",
              current: true,
              bullets: ["Built automated SQL pipelines reducing reporting latency by 40%."],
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
  assert.equal(createDocxRes.status, 201);
  const docxProfileId = ((await createDocxRes.json()) as { profile: { id: string } }).profile.id;

  const docxForm = new FormData();
  docxForm.append("file", new File([new Uint8Array(originalDocxBytes)], "elena.docx", { type: docxMime }));
  const docxUploadRes = await handleUploadResumeOriginal(
    new Request(`http://localhost/api/resumes/${docxProfileId}/original`, {
      method: "POST",
      body: docxForm,
    }),
    docxProfileId,
    { supabase: supabase as never }
  );
  assert.equal(docxUploadRes.status, 200);

  // Unedited .docx PDF download MUST render valid PDF (never stream raw ZIP bytes as application/pdf!)
  const uneditedDocxPdfRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${docxProfileId}/pdf`),
    docxProfileId,
    { supabase: supabase as never }
  );
  assert.equal(uneditedDocxPdfRes.status, 200);
  assert.equal(uneditedDocxPdfRes.headers.get("content-type"), "application/pdf");
  const uneditedDocxPdfBuf = Buffer.from(await uneditedDocxPdfRes.arrayBuffer());
  assert.ok(
    uneditedDocxPdfBuf.subarray(0, 5).toString("latin1") === "%PDF-",
    "Must render valid PDF bytes for .docx original, never stream raw PK ZIP bytes as application/pdf"
  );

  // Edit a single character in the .docx profile -> Tier 2 patches XML in place
  const editDocxRes = await handleUpdateResumeProfile(
    new Request(`http://localhost/api/resumes/${docxProfileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        structuredContent: {
          contact: {
            fullName: "Elena Morales",
            email: "elena.morales@example.com",
            phone: "+52 55 4444 3333",
            location: "Mexico City, Mexico",
          },
          summary: "Senior Data Analyst specializing in SQL, Python, and Power BI.",
          skills: ["SQL", "Python", "Power BI"],
          experience: [
            {
              id: "exp-1",
              title: "Senior Data Analyst!",
              company: "Nubank",
              location: "",
              startDate: "Jan 2022",
              endDate: "Present",
              current: true,
              bullets: ["Built automated SQL pipelines reducing reporting latency by 40%."],
            },
          ],
          education: [],
          projects: [],
          certifications: [],
        },
      }),
    }),
    docxProfileId,
    { supabase: supabase as never }
  );
  assert.equal(editDocxRes.status, 200);

  // Edited .docx PDF download renders style-matched US Letter ATS Vector PDF (ADR-0010)
  const tier2PdfRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${docxProfileId}/pdf`),
    docxProfileId,
    { supabase: supabase as never }
  );
  assert.equal(tier2PdfRes.status, 200);
  assert.equal(tier2PdfRes.headers.get("content-type"), "application/pdf");
  assert.equal(tier2PdfRes.headers.get("x-flowfru-pdf-source"), "vector-styled");
  assert.equal(tier2PdfRes.headers.get("x-flowfru-export-tier"), "wysiwyg-letter-vector");
  const tier2PdfBuf = Buffer.from(await tier2PdfRes.arrayBuffer());
  const tier2Parser = new PDFParse({ data: tier2PdfBuf });
  try {
    const parsed = await tier2Parser.getText();
    assert.ok(parsed.text.includes("Senior Data Analyst!"));
  } finally {
    await tier2Parser.destroy();
  }

  // Tier 2 direct .docx download returns in-place patched Word archive with untouched styles.xml
  const tier2DocxRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${docxProfileId}/pdf?format=docx`),
    docxProfileId,
    { supabase: supabase as never }
  );
  assert.equal(tier2DocxRes.status, 200);
  assert.equal(tier2DocxRes.headers.get("content-type"), docxMime);
  assert.equal(tier2DocxRes.headers.get("x-flowfru-export-tier"), "tier2-docx-patched");
  const tier2DocxBuf = Buffer.from(await tier2DocxRes.arrayBuffer());
  const extractedDocx = await mammoth.extractRawText({ buffer: tier2DocxBuf });
  assert.ok(extractedDocx.value.includes("Senior Data Analyst!"));
  assert.deepEqual(
    readZipEntries(tier2DocxBuf).get("word/styles.xml"),
    readZipEntries(originalDocxBytes).get("word/styles.xml")
  );
});





