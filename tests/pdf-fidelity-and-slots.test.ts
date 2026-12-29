import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInMemorySupabaseStore, seedAuthUser } from "./helpers/in-memory-supabase";
import { SUPABASE_MIGRATION_FILES } from "../scripts/setup-supabase-db";

test("Slice 1: additive Wave 3 PDF fidelity migration and setup-supabase-db registration", () => {
  const migrationRel = "supabase/migrations/20261203000003_wave3_resume_pdf_fidelity.sql";
  assert.ok(
    (SUPABASE_MIGRATION_FILES as readonly string[]).includes(migrationRel),
    "SUPABASE_MIGRATION_FILES must include the Wave 3 PDF fidelity migration"
  );

  const sql = readFileSync(join(process.cwd(), migrationRel), "utf8");
  assert.match(sql, /ALTER\s+TABLE\s+resume_profiles/i);
  assert.match(sql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+original_file_path\s+TEXT/i);
  assert.match(sql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+style_profile\s+JSONB/i);
  assert.match(sql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+has_user_edits\s+BOOLEAN/i);
  assert.match(sql, /resume-originals/i);
});

test("Slice 1: in-memory Supabase storage supports user-scoped binary upload, download, and remove", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "pdf-user@example.com", createPublicUser: true });
  const client = store.asUser(user.id);

  const payload = Buffer.from("%PDF-1.4\n%original-bytes\n", "utf8");
  const path = `${user.id}/prof-1/original.pdf`;

  const uploadRes = await client.storage!
    .from("resume-originals")
    .upload(path, payload, { contentType: "application/pdf", upsert: true });
  assert.equal(uploadRes.error, null);
  assert.equal(uploadRes.data?.path, path);

  const downloadRes = await client.storage!.from("resume-originals").download(path);
  assert.equal(downloadRes.error, null);
  assert.ok(downloadRes.data, "Expected downloaded Blob/Buffer");
  const downloadedBytes = Buffer.from(await downloadRes.data.arrayBuffer());
  assert.deepEqual(downloadedBytes, payload);

  // Another user cannot download user A's private storage object
  const otherUser = seedAuthUser(store, { email: "other@example.com", createPublicUser: true });
  const otherClient = store.asUser(otherUser.id);
  const crossUserDownload = await otherClient.storage!.from("resume-originals").download(path);
  assert.ok(crossUserDownload.error, "Cross-user storage download must be denied");

  const removeRes = await client.storage!.from("resume-originals").remove([path]);
  assert.equal(removeRes.error, null);
  const afterRemove = await client.storage!.from("resume-originals").download(path);
  assert.ok(afterRemove.error, "Removed object should not be downloadable");
});

test("Slice 2: extractPdfStyleProfile detects accent color, font family, 2-column layout, and heading style deterministically", async () => {
  const { jsPDF } = await import("jspdf");
  const { extractPdfStyleProfile, DEFAULT_PDF_STYLE_PROFILE } = await import("../src/lib/pdf/style-dna");

  // Build a styled 2-column serif PDF with deep blue accent (#1d4ed8 -> 29, 78, 216)
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  doc.setFont("times", "bold");
  doc.setFontSize(18);
  doc.setTextColor(29, 78, 216);
  doc.text("MARIA NUNEZ", 40, 60);

  // Left column & right column at overlapping y=120..200
  doc.setFont("times", "normal");
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  doc.text("SKILLS", 40, 120);
  doc.text("SQL, Python, dbt", 40, 140);
  doc.text("EDUCATION", 40, 170);
  doc.text("B.S. Data Science", 40, 190);

  doc.text("EXPERIENCE", 260, 120);
  doc.text("Senior Data Analyst - Acme", 260, 140);
  doc.text("Built analytics pipelines", 260, 160);
  doc.setDrawColor(29, 78, 216);
  doc.line(260, 124, 560, 124);

  const buf = Buffer.from(doc.output("arraybuffer"));
  const style = extractPdfStyleProfile(buf);

  assert.equal(style.fontFamily, "serif");
  assert.equal(style.layout, "two-column");
  assert.equal(style.accentColor.toLowerCase(), "#1d4ed8");
  assert.ok(["uppercase-rule", "accent-bar"].includes(style.headingStyle));

  // Fallback on invalid/empty buffer
  const fallback = extractPdfStyleProfile(Buffer.from("not-a-pdf", "utf8"));
  assert.deepEqual(fallback, DEFAULT_PDF_STYLE_PROFILE);
});

test("Slice 2: generateAtsVectorPdf applies styleProfile & styleOverrides (colors, font family, 2-column layout) while keeping text selectable", async () => {
  const { generateAtsVectorPdf } = await import("../src/lib/pdf/vector-pdf");
  const { PDFParse } = await import("pdf-parse");

  const structured = {
    contact: {
      fullName: "Ana Torres",
      email: "ana@example.com",
      phone: "+52 55 9999 0000",
      location: "CDMX, Mexico",
    },
    summary: "Analytics engineer building reliable data platforms.",
    skills: ["SQL", "Python", "dbt"],
    experience: [
      {
        id: "exp-1",
        title: "Analytics Engineer",
        company: "Fintech MX",
        location: "CDMX",
        startDate: "2022",
        endDate: "Present",
        current: true,
        bullets: ["Reduced pipeline latency by 40% across warehouse models."],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Computer Science",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [],
    certifications: [],
  };

  const doc = generateAtsVectorPdf(structured, {
    styleProfile: {
      accentColor: "#1d4ed8",
      textColor: "#1e293b",
      mutedColor: "#64748b",
      fontFamily: "serif",
      layout: "two-column",
      headingStyle: "accent-bar",
    },
    styleOverrides: {
      accentColor: "#0f766e",
    },
  });

  const pdfBytes = Buffer.from(doc.output("arraybuffer"));
  const rawPdf = pdfBytes.toString("latin1");
  // Uses Times font (/F9 Times-Roman, /F10 Times-Bold) in content stream
  assert.match(rawPdf, /\/F(?:9|10)\s+[\d.]+\s+Tf/);
  // Uses overridden teal accent color #0f766e (15/255 ≈ 0.059, 118/255 ≈ 0.463, 110/255 ≈ 0.431)
  assert.match(rawPdf, /0\.05\d*\s+0\.46\d*\s+0\.43\d*\s+(?:rg|RG)/);

  const parser = new PDFParse({ data: pdfBytes });
  const parsed = await parser.getText();
  await parser.destroy();
  assert.match(parsed.text, /Ana Torres/);
  assert.match(parsed.text, /Analytics Engineer/);
  assert.match(parsed.text, /Reduced pipeline latency by 40%/);
});

test("Slice 3: uploading original PDF stores user-scoped binary, and both unedited and edited downloads render style-matched US Letter vector PDF (ADR-0010)", async () => {
  const { jsPDF } = await import("jspdf");
  const {
    handleCreateResumeProfile,
    handleUpdateResumeProfile,
    handleUploadResumeOriginal,
    handleDownloadResumePdf,
  } = await import("../src/lib/resume-profiles-handler");

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "candidate@example.com", createPublicUser: true });
  const otherUser = seedAuthUser(store, { email: "intruder@example.com", createPublicUser: true });
  const supabase = store.asUser(user.id);
  const otherSupabase = store.asUser(otherUser.id);

  // Build a distinctive styled original PDF (serif + blue #1d4ed8 + custom marker comment)
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  doc.setFont("times", "bold");
  doc.setFontSize(18);
  doc.setTextColor(29, 78, 216);
  doc.text("ORIGINAL DESIGNER CV", 40, 60);
  doc.setFont("times", "normal");
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  doc.text("Senior Product Designer", 40, 85);
  const originalPdfBytes = Buffer.from(doc.output("arraybuffer"));

  // 1. Create Resume Profile
  const createReq = new Request("http://localhost/api/resumes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Designer CV",
      targetRole: "Senior Product Designer",
      content: "# ORIGINAL DESIGNER CV\n\nSenior Product Designer",
    }),
  });
  const createRes = await handleCreateResumeProfile(createReq, { supabase: supabase as never });
  assert.equal(createRes.status, 201);
  const createdJson = (await createRes.json()) as { profile: { id: string } };
  const profileId = createdJson.profile.id;

  // 2. Upload original PDF binary
  const formData = new FormData();
  formData.append(
    "file",
    new File([originalPdfBytes], "designer-cv.pdf", { type: "application/pdf" })
  );
  const uploadReq = new Request(`http://localhost/api/resumes/${profileId}/original`, {
    method: "POST",
    body: formData,
  });
  const uploadRes = await handleUploadResumeOriginal(uploadReq, profileId, {
    supabase: supabase as never,
  });
  assert.equal(uploadRes.status, 200);
  const uploadJson = (await uploadRes.json()) as {
    profile: {
      originalFilePath: string | null;
      hasUserEdits: boolean;
      styleProfile: { fontFamily: string; accentColor: string } | null;
    };
  };
  assert.equal(uploadJson.profile.originalFilePath, `${user.id}/${profileId}/original.pdf`);
  assert.equal(uploadJson.profile.hasUserEdits, false);
  assert.equal(uploadJson.profile.styleProfile?.fontFamily, "serif");
  assert.equal(uploadJson.profile.styleProfile?.accentColor, "#1d4ed8");

  // 3. Cross-user download is rejected with 404
  const crossDownload = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${profileId}/pdf`),
    profileId,
    { supabase: otherSupabase as never }
  );
  assert.equal(crossDownload.status, 404);

  // 4. Unedited download renders style-matched US Letter ATS Vector PDF (no Tier-1 raw passthrough per ADR-0010)
  const rawDownloadRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${profileId}/pdf`),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(rawDownloadRes.status, 200);
  assert.equal(rawDownloadRes.headers.get("content-type"), "application/pdf");
  assert.equal(rawDownloadRes.headers.get("x-flowfru-pdf-source"), "vector-styled");
  const downloadedUnedited = Buffer.from(await rawDownloadRes.arrayBuffer());
  assert.notDeepEqual(downloadedUnedited, originalPdfBytes);
  const rawUnedited = downloadedUnedited.toString("latin1");
  assert.match(rawUnedited, /\/F(?:9|10)\s+[\d.]+\s+Tf/);
  assert.match(rawUnedited, /0\.11\d*\s+0\.30\d*\s+0\.84\d*\s+(?:rg|RG)/);

  // 5. Editing the Resume Profile flips hasUserEdits=true and switches download to style-matched vector PDF
  const patchReq = new Request(`http://localhost/api/resumes/${profileId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content: "# ORIGINAL DESIGNER CV\n\n## Summary\n\nUpdated edited summary for FlowFRU.",
    }),
  });
  const patchRes = await handleUpdateResumeProfile(patchReq, profileId, {
    supabase: supabase as never,
  });
  assert.equal(patchRes.status, 200);
  const patchJson = (await patchRes.json()) as { profile: { hasUserEdits: boolean } };
  assert.equal(patchJson.profile.hasUserEdits, true);

  const editedDownloadRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${profileId}/pdf`),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(editedDownloadRes.status, 200);
  assert.equal(editedDownloadRes.headers.get("x-flowfru-pdf-source"), "vector-styled");
  const editedPdfBytes = Buffer.from(await editedDownloadRes.arrayBuffer());
  assert.notDeepEqual(editedPdfBytes, originalPdfBytes);
  // Preserves serif font & #1d4ed8 accent color from extracted style DNA
  const rawEdited = editedPdfBytes.toString("latin1");
  assert.match(rawEdited, /\/F(?:9|10)\s+[\d.]+\s+Tf/);
  assert.match(rawEdited, /0\.11\d*\s+0\.30\d*\s+0\.84\d*\s+(?:rg|RG)/);
});

test("Slice 4: CvSplitEditor removes 'ATS Vector PDF', duplicate CV title input, and duplicate export button while keeping filename selector under CV name", async () => {
  const React = (await import("react")).default;
  (globalThis as { React?: typeof React }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { CvSplitEditor } = await import("../src/components/cv/CvSplitEditor");

  const profile = {
    id: "prof-1",
    name: "María Núñez — Analytics CV",
    targetRole: "Senior Data Analyst",
    content: "# María Núñez\n\n## Summary\nAnalytics engineer.",
    parsedSkills: ["SQL", "Python"],
    isActive: true,
    isMaster: false,
    originalFilePath: "user-1/prof-1/original.pdf",
    hasUserEdits: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  const html = renderToStaticMarkup(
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
      onSetPrimary: () => {},
      onSyncToProfile: () => {},
    })
  );

  const rightPaneMatch = html.match(/data-testid="cv-details-header"[\s\S]*$/);
  assert.ok(rightPaneMatch, "Expected right-hand CV details header");
  assert.equal(
    rightPaneMatch[0].includes("ATS Vector PDF"),
    false,
    "Must remove 'ATS Vector PDF' label from right-hand CV details pane"
  );
  assert.equal(
    html.includes('aria-label="Editable CV title"'),
    false,
    "Must remove duplicate editable CV title input from right pane"
  );
  assert.ok(html.includes("María Núñez — Analytics CV"), "Must display CV name cleanly");
  assert.ok(
    html.includes('data-testid="pdf-filename-presets"'),
    "Must include inline PDF filename preset buttons"
  );

  const exportButtonMatches = html.match(/>(?:Export PDF|Download PDF)</g) ?? [];
  assert.equal(
    exportButtonMatches.length,
    1,
    `Expected exactly 1 PDF download/export button, found ${exportButtonMatches.length}`
  );
});

test("Slice 4: CvManagementTable keeps '+ Upload / New CV' enabled at 5/5 slots and CvSlotReplacementModal lists all 5 slots", async () => {
  const React = (await import("react")).default;
  (globalThis as { React?: typeof React }).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { CvManagementTable } = await import("../src/components/cv/CvManagementTable");
  const { CvSlotReplacementModal } = await import("../src/components/cv/CvSlotReplacementModal");

  const fiveProfiles = Array.from({ length: 5 }, (_, idx) => ({
    id: `prof-${idx + 1}`,
    name: `Resume Slot ${idx + 1}`,
    targetRole: `Role ${idx + 1}`,
    content: `# Resume ${idx + 1}`,
    parsedSkills: ["SQL"],
    isActive: idx === 0,
    isMaster: false,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  }));

  const tableHtml = renderToStaticMarkup(
    React.createElement(CvManagementTable, {
      profiles: fiveProfiles,
      activeProfileId: "prof-1",
      isMutating: false,
      isUploading: false,
      syncingProfileId: null,
      onEdit: () => {},
      onUseAsPrimary: () => {},
      onUpdateToProfile: () => {},
      onExportPdf: () => {},
      onDelete: () => {},
      onTriggerUpload: () => {},
      onOpenNewModal: () => {},
    })
  );

  // Extract the "+ Upload / New CV" button opening tag
  const btnMatch = tableHtml.match(/<button[^>]*><span>\+ Upload \/ New CV<\/span>/);
  assert.ok(btnMatch, "Expected '+ Upload / New CV' button in CvManagementTable");
  assert.equal(
    /\sdisabled(?:=|\s|>)/.test(btnMatch[0]),
    false,
    "'+ Upload / New CV' must remain enabled when 5/5 slots are full"
  );

  const modalHtml = renderToStaticMarkup(
    React.createElement(CvSlotReplacementModal, {
      profiles: fiveProfiles,
      activeProfileId: "prof-1",
      pendingTitle: "New Uploaded CV",
      selectedSlotId: "prof-2",
      isSubmitting: false,
      onSelectSlot: () => {},
      onConfirm: () => {},
      onCancel: () => {},
    })
  );

  assert.ok(modalHtml.includes('role="dialog"'));
  for (let i = 1; i <= 5; i++) {
    assert.ok(modalHtml.includes(`Resume Slot ${i}`), `Modal must list Resume Slot ${i}`);
  }
});
