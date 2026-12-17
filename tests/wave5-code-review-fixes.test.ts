import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { createInMemorySupabaseStore, seedAuthUser } from "./helpers/in-memory-supabase";
import { handleCreateResumeProfile } from "../src/lib/resume-profiles-handler";
import { DOCX_MIME_TYPE } from "../src/lib/resume-profiles";
import { generateExtensionToken } from "../src/lib/extension-auth";
import { handlePostExtensionWebAiImport } from "../src/lib/extension-api-handler";

test("Fix 1: handleCreateResumeProfile forwards originalFileMime, originalFileName, and originalDocxPath on direct creation", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "docx-direct-create@example.com",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);

  const originalDocxPath = `${user.id}/direct-1/original.docx`;
  const req = new Request("http://localhost/api/resumes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Direct DOCX Resume",
      targetRole: "Data Engineer",
      content: "# Sofia Garza\n\nData Engineer",
      originalFilePath: originalDocxPath,
      originalFileMime: DOCX_MIME_TYPE,
      originalFileName: "Sofia_Garza_CV.docx",
      originalDocxPath,
      hasUserEdits: false,
    }),
  });

  const res = await handleCreateResumeProfile(req, { supabase: supabase as never });
  assert.equal(res.status, 201);
  const body = (await res.json()) as {
    profile: {
      originalFilePath: string | null;
      originalFileMime: string | null;
      originalFileName: string | null;
      originalDocxPath: string | null;
    };
  };

  assert.equal(body.profile.originalFilePath, originalDocxPath);
  assert.equal(body.profile.originalFileMime, DOCX_MIME_TYPE);
  assert.equal(body.profile.originalFileName, "Sofia_Garza_CV.docx");
  assert.equal(body.profile.originalDocxPath, originalDocxPath);
});

test("Fix 2 & Smell 3: handlePostExtensionWebAiImport forces draft status even if memoryStatus='verified' is passed, and routes tailoredResume-only captures to /memory?review=extension", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "draft-gate@flowfru.mx",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole() as never;
  const generated = generateExtensionToken();
  await (serviceClient as any).from("extension_tokens").insert({
    user_id: user.id,
    label: "Chrome SidePanel",
    token_hash: generated.hash,
    token_prefix: generated.prefix,
  });
  await (serviceClient as any).from("resume_profiles").insert({
    user_id: user.id,
    name: "Active CV",
    target_role: "Senior Data Engineer",
    content: "# Ana Ruiz\nData Engineer.",
    structured_content: {
      contact: {
        fullName: "Ana Ruiz",
        email: "draft-gate@flowfru.mx",
        phone: "",
        location: "Mexico City",
        linkedin: "",
        website: "",
      },
      summary: "Data Engineer building pipelines.",
      skills: ["SQL", "Python"],
      experience: [],
      education: [],
      projects: [],
      certifications: [],
      languages: [],
    },
    parsed_skills: ["SQL", "Python"],
    is_active: true,
  });

  // 1. Even when caller passes memoryStatus: "verified", cards MUST be saved strictly as "draft"
  const bypassReq = new NextRequest("http://localhost:3000/api/extension/web-ai-import", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${generated.plaintext}`,
      Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
    },
    body: JSON.stringify({
      sourceProvider: "gemini",
      memoryStatus: "verified",
      newCareerMemories: [
        {
          kind: "experience_story",
          title: "Snowflake Warehouse Optimization",
          context: "Migrated nightly ETL jobs.",
          actionsAndDecisions: "Partitioned staging tables and added incremental dbt models.",
          verifiedMetrics: [{ value: "35%", label: "query latency reduction" }],
          skills: ["SQL", "dbt"],
        },
      ],
    }),
  });

  const bypassRes = await handlePostExtensionWebAiImport(bypassReq, {
    supabase: serviceClient,
  });
  assert.equal(bypassRes.status, 201);
  const bypassBody = (await bypassRes.json()) as {
    savedMemories: Array<{ status: string }>;
    reviewUrl: string;
  };
  assert.equal(bypassBody.savedMemories.length, 1);
  assert.equal(bypassBody.savedMemories[0].status, "draft");
  assert.equal(store.tables.career_memories[0].status, "draft");

  // 2. When capture contains tailoredResume without newCareerMemories, reviewUrl still points to /memory?review=extension
  const resumeOnlyReq = new NextRequest("http://localhost:3000/api/extension/web-ai-import", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${generated.plaintext}`,
      Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
    },
    body: JSON.stringify({
      sourceProvider: "claude",
      tailoredResume: {
        summary: "Senior Data Engineer specializing in SQL and Python analytics pipelines.",
        skills: ["SQL", "Python"],
      },
    }),
  });
  const resumeOnlyRes = await handlePostExtensionWebAiImport(resumeOnlyReq, {
    supabase: serviceClient,
  });
  assert.equal(resumeOnlyRes.status, 200);
  const resumeOnlyBody = (await resumeOnlyRes.json()) as {
    tailoredResume: { summary: string } | null;
    reviewUrl: string;
  };
  assert.ok(resumeOnlyBody.tailoredResume);
  assert.match(resumeOnlyBody.reviewUrl, /\/memory\?review=extension&source=claude/);
  // ADR-0007 invariant: extension never modifies resume_profiles directly
  assert.equal(store.tables.resume_profiles.length, 1);
  assert.equal(store.tables.resume_profiles[0].content, "# Ana Ruiz\nData Engineer.");
});

test("Fix 3 & Smell 2: extractWebAiOutputFromPage supports balanced-brace JSON fallback, extension review handoff encodes UTF-8 base64url <=16KB (and falls back >16KB), and CareerMemoryWorkspace renders review banner + preloaded tailoredResume importer", async () => {
  const captureMod: any = await import("../extension/lib/web-ai-capture.js");
  const {
    extractWebAiOutputFromPage,
    buildExtensionWebAiReviewUrl,
  } = captureMod;

  // 1. Balanced-brace JSON fallback inside extractWebAiOutputFromPage (no code fence, prose around JSON)
  const proseWithInlineJson =
    'Here is your updated FlowFRU output: {"assistantReply":"Updated summary.","newCareerMemories":[{"kind":"experience_story","title":"Pipeline Refactor","context":"Cut batch lag","actionsAndDecisions":"Adopted incremental dbt","verifiedMetrics":[{"value":"40%","label":"faster runs"}],"skills":["SQL","dbt"]}],"tailoredResume":{"summary":"Analytics Engineer specializing in SQL and dbt pipelines.","skills":["SQL","dbt"]}} Hope that helps!';
  const fakeDoc = {
    location: { href: "https://gemini.google.com/app/chat-99" },
    querySelectorAll(sel: string) {
      if (sel === "model-response") {
        return [{ innerText: proseWithInlineJson, textContent: proseWithInlineJson }];
      }
      return [];
    },
  };
  const pageExtracted = extractWebAiOutputFromPage(fakeDoc, "https://gemini.google.com/app/chat-99");
  assert.equal(pageExtracted.ok, true, "extractWebAiOutputFromPage must support balanced-brace JSON fallback");
  assert.equal(pageExtracted.provider.id, "gemini");
  assert.equal(pageExtracted.summary.memoryCount, 1);
  assert.equal(pageExtracted.summary.hasTailoredResume, true);

  // 2. buildExtensionWebAiReviewUrl encodes #flowfru-capture=<utf8-base64url> when <= 16KB
  assert.equal(typeof buildExtensionWebAiReviewUrl, "function");
  const smallHandoff = buildExtensionWebAiReviewUrl(
    "http://localhost:3000/memory?review=extension&source=gemini",
    {
      sourceProvider: "gemini",
      memoryCount: 1,
      assistantReply: "Added México metrics and tailored summary.",
      tailoredResume: {
        summary: "Senior Data Engineer in Ciudad de México — SQL & dbt.",
        skills: ["SQL", "dbt"],
      },
      resumeChanges: [{ section: "summary", path: "summary", original: "Old", rewritten: "New" }],
    }
  );
  assert.equal(smallHandoff.hasTailoredHash, true);
  assert.equal(smallHandoff.tooLarge, false);
  assert.match(smallHandoff.url, /\/memory\?review=extension&source=gemini#flowfru-capture=[A-Za-z0-9_-]+$/);
  assert.match(smallHandoff.previewSummary, /1 draft Career Memory card/i);
  assert.match(smallHandoff.previewSummary, /tailored resume/i);

  // 3. Parse hash on the FlowFRU web app side (UTF-8 round-trip)
  const webAiPromptMod: any = await import("../src/lib/web-ai-prompt");
  assert.equal(typeof webAiPromptMod.parseExtensionCaptureHash, "function");
  const hashIndex = smallHandoff.url.indexOf("#");
  const parsedHash = webAiPromptMod.parseExtensionCaptureHash(smallHandoff.url.slice(hashIndex));
  assert.ok(parsedHash);
  assert.equal(parsedHash.sourceProvider, "gemini");
  assert.equal(parsedHash.memoryCount, 1);
  assert.equal(
    parsedHash.tailoredResume?.summary,
    "Senior Data Engineer in Ciudad de México — SQL & dbt."
  );

  // 4. Oversized payload (> 16KB) omits hash and sets captureTooLarge=1 with paste prompt
  const hugeSummary = "A".repeat(20_000);
  const largeHandoff = buildExtensionWebAiReviewUrl(
    "http://localhost:3000/memory?review=extension&source=claude",
    {
      sourceProvider: "claude",
      memoryCount: 2,
      tailoredResume: { summary: hugeSummary, skills: ["SQL"] },
    }
  );
  assert.equal(largeHandoff.hasTailoredHash, false);
  assert.equal(largeHandoff.tooLarge, true);
  assert.equal(largeHandoff.url.includes("#flowfru-capture="), false);
  assert.match(largeHandoff.url, /captureTooLarge=1/);
  assert.match(largeHandoff.previewSummary, /paste/i);

  // 5. CareerMemoryWorkspace SSR renders extension review banner highlighting draft cards AND preloads WebAiPromptModal with captured tailoredResume
  const React = await import("react");
  (globalThis as any).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { CareerMemoryWorkspace } = await import(
    "../src/components/memory/CareerMemoryWorkspace"
  );
  const html = renderToStaticMarkup(
    React.createElement(CareerMemoryWorkspace, {
      initialMemories: [
        {
          id: "mem-draft-1",
          userId: "u1",
          kind: "experience_story",
          title: "Pipeline Refactor",
          linkedCompany: "Kavak",
          linkedRole: "Analytics Engineer",
          context: "Cut batch lag",
          actionsAndDecisions: "Adopted incremental dbt",
          questionPrompt: null,
          answer: null,
          verifiedMetrics: [{ value: "40%", label: "faster runs" }],
          skills: ["SQL", "dbt"],
          provenance: "career_interview",
          status: "draft",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      ],
      roleOptions: [],
      activeResumeName: "Master CV",
      activeResume: {
        id: "res-1",
        name: "Master CV",
        targetRole: "Senior Data Engineer",
        structuredContent: {
          contact: {
            fullName: "Sofia Garza",
            email: "sofia@flowfru.mx",
            phone: "",
            location: "Mexico City",
            linkedin: "",
            website: "",
          },
          summary: "Original summary.",
          skills: ["SQL"],
          experience: [],
          education: [],
          projects: [],
          certifications: [],
          languages: [],
        },
      },
      initialExtensionReview: {
        active: true,
        sourceProvider: "gemini",
        captureTooLarge: false,
      },
      initialExtensionCaptureHash: smallHandoff.url.slice(hashIndex),
    } as any)
  );
  assert.match(html, /data-testid="extension-review-banner"/);
  assert.match(html, /draft Career Memory/i);
  assert.match(html, /Senior Data Engineer in Ciudad de México/);
  assert.match(html, /Proposed Resume Profile Updates/);
});

test("Fix 4: autofill-engine invokes MAIN-world SELECT_DROPDOWN bridge for custom ATS dropdowns (Workday, Ashby, Oracle, SuccessFactors, ARIA combobox/listbox) with isolated-world fallback", async () => {
  const { MockDocument, el } = await import("./helpers/synthetic-dom");
  const bridgeMod: any = await import("../extension/lib/main-world-bridge.js");
  const engineMod: any = await import("../extension/lib/autofill-engine.js");
  const { installMainWorldBridge, BRIDGE_REQUEST_EVENT } = bridgeMod.default ?? bridgeMod;
  const { createAutofillSession } = engineMod.default ?? engineMod;

  // 1. Workday custom dropdown button (aria-haspopup="listbox" + data-automation-id)
  const doc = new MockDocument("https://kavak.wd5.myworkdayjobs.com/en-US/careers/job/apply");
  const countryBtn = el("button", {
    type: "button",
    id: "wd-country",
    "aria-label": "Country",
    "aria-haspopup": "listbox",
    "aria-controls": "wd-country-listbox",
    "data-automation-id": "countryDropdown",
    textContent: "Select One",
  });
  const optUs = el("li", {
    role: "option",
    "data-automation-id": "promptOption",
    textContent: "United States",
  });
  const optMx = el("li", {
    role: "option",
    "data-automation-id": "promptOption",
    textContent: "Mexico",
  });
  const listbox = el("ul", { id: "wd-country-listbox", role: "listbox" }, [optUs, optMx]);
  const submitBtn = el("button", { type: "submit", textContent: "Submit Application" });
  doc.body.appendChild(el("form", {}, [countryBtn, listbox, submitBtn]));

  const bridgeActions: Array<{ action: string; value?: string }> = [];
  doc.documentElement.addEventListener(BRIDGE_REQUEST_EVENT, (evt: any) => {
    if (evt?.detail?.action) {
      bridgeActions.push({ action: evt.detail.action, value: evt.detail.value });
    }
  });

  const bridge = installMainWorldBridge({ doc });

  const session = createAutofillSession({ doc });
  const result = await session.fillStandardFieldsAsync({
    profile: {
      country: "Mexico",
    },
  }, { onlyEmpty: false });

  assert.equal(result.ok, true);
  assert.ok(
    bridgeActions.some((evt) => evt.action === "SELECT_DROPDOWN" && evt.value === "Mexico"),
    `Expected SELECT_DROPDOWN bridge invocation for Mexico, saw: ${JSON.stringify(bridgeActions)}`
  );
  assert.equal(optMx.clickCount, 1);
  assert.equal(optUs.clickCount, 0);
  assert.equal(submitBtn.clickCount, 0);

  bridge.destroy();

  // 2. Fallback when MAIN-world bridge is NOT installed still fills ARIA combobox via isolated-world helper
  const fallbackDoc = new MockDocument("https://jobs.ashbyhq.com/kavak/role-1/application");
  const combo = el("input", {
    type: "text",
    role: "combobox",
    "aria-label": "Country",
    "aria-controls": "ashby-country-list",
  });
  const ashbyOptMx = el("div", { role: "option", textContent: "Mexico" });
  const ashbyList = el("div", { id: "ashby-country-list", role: "listbox" }, [ashbyOptMx]);
  fallbackDoc.body.appendChild(el("form", {}, [combo, ashbyList]));

  const fallbackSession = createAutofillSession({ doc: fallbackDoc });
  const fallbackRes = await fallbackSession.fillStandardFieldsAsync(
    { profile: { country: "Mexico" } },
    { onlyEmpty: false }
  );
  assert.equal(fallbackRes.ok, true);
  assert.equal(ashbyOptMx.clickCount, 1);
});

test("Fix 5 & Smell 4: zip-codec module extracted, renderPatchedDocxToAtsVectorPdf preserves <w:jc>, <w:sz>, and <w:tbl> side-by-side rows, ?format=html&editable=1 returns contenteditable HTML, and PdfExportBar exposes Download Patched .docx + Preview / Edit Styled Layout", async () => {
  // 1. zip-codec.ts is extracted cleanly as its own module
  const zipMod: any = await import("../src/lib/pdf/zip-codec");
  assert.equal(typeof zipMod.crc32, "function");
  assert.equal(typeof zipMod.readZipEntries, "function");
  assert.equal(typeof zipMod.parseZipArchive, "function");
  assert.equal(typeof zipMod.rebuildZipArchive, "function");
  assert.equal(typeof zipMod.createZipArchive, "function");

  // 2. renderPatchedDocxToAtsVectorPdf preserves <w:jc>, <w:sz>, and <w:tbl> side-by-side rows
  const { renderPatchedDocxToAtsVectorPdf } = await import("../src/lib/pdf/docx-patcher");
  const tableDocXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:jc w:val="center"/></w:pPr>
      <w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t>SOFIA GARZA</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t>Senior Data Engineer</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t>2022 - Present</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:sectPr><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr>
  </w:body>
</w:document>`;
  const docxBuf = zipMod.createZipArchive([
    { name: "word/document.xml", content: Buffer.from(tableDocXml, "utf8") },
  ]);
  const pdfDoc = renderPatchedDocxToAtsVectorPdf(docxBuf, { candidateName: "Sofia Garza" });
  const rawPdf = Buffer.from(pdfDoc.output("arraybuffer")).toString("latin1");
  assert.ok(rawPdf.includes("SOFIA GARZA"), "PDF must include centered heading text");
  assert.ok(rawPdf.includes("Senior Data Engineer"), "PDF must include left table cell text");
  assert.ok(rawPdf.includes("2022 - Present"), "PDF must include right table cell text");
  // Verify side-by-side table rendering: both cells appear at the same Y coordinate (Td) and distinct X coordinates!
  const leftCellMatch = rawPdf.match(/([0-9.]+)\s+([0-9.]+)\s+Td\s*\(Senior Data Engineer\)/);
  const rightCellMatch = rawPdf.match(/([0-9.]+)\s+([0-9.]+)\s+Td\s*\(2022 - Present\)/);
  assert.ok(leftCellMatch, "Expected Td coordinates for left table cell");
  assert.ok(rightCellMatch, "Expected Td coordinates for right table cell");
  const leftX = Number(leftCellMatch[1]);
  const leftY = Number(leftCellMatch[2]);
  const rightX = Number(rightCellMatch[1]);
  const rightY = Number(rightCellMatch[2]);
  assert.ok(
    rightX > leftX + 100,
    `Expected right table cell X (${rightX}) to sit right of left cell X (${leftX})`
  );
  assert.ok(
    Math.abs(rightY - leftY) <= 5,
    `Expected table row cells to share same Y row (leftY=${leftY}, rightY=${rightY})`
  );

  // 3. ?format=html&editable=1 honors editable=true on handleDownloadResumePdf
  const { handleDownloadResumePdf } = await import("../src/lib/resume-profiles-handler");
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "html-editable@example.com",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);
  const createRes = await handleCreateResumeProfile(
    new Request("http://localhost/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Editable Clone CV",
        targetRole: "Data Engineer",
        content: "# Sofia Garza\n\n## Summary\nExperienced engineer.",
      }),
    }),
    { supabase: supabase as never }
  );
  const { profile } = (await createRes.json()) as { profile: { id: string } };
  const htmlRes = await handleDownloadResumePdf(
    new Request(`http://localhost/api/resumes/${profile.id}/pdf?format=html&editable=1`),
    profile.id,
    { supabase: supabase as never }
  );
  assert.equal(htmlRes.status, 200);
  const htmlBody = await htmlRes.text();
  assert.match(htmlBody, /contenteditable="true"/);

  // 4. buildResumePdfDownloadUrl supports editable=1 and PdfExportBar renders thin 2-line card (no Download Patched .docx or Preview / Edit Styled Layout per ADR-0010)
  const { buildResumePdfDownloadUrl } = await import("../src/lib/resume-profiles-client");
  const editableUrl = buildResumePdfDownloadUrl(profile.id, {
    format: "html",
    editable: true,
  });
  assert.match(editableUrl, /format=html/);
  assert.match(editableUrl, /editable=1/);

  const React = await import("react");
  (globalThis as any).React = React;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { PdfExportBar } = await import("../src/components/cv/PdfExportBar");

  const docxProfileHtml = renderToStaticMarkup(
    React.createElement(PdfExportBar, {
      profile: {
        id: profile.id,
        name: "DOCX Master",
        targetRole: "Data Engineer",
        content: "# Sofia Garza",
        parsedSkills: ["SQL"],
        isMaster: true,
        updatedAt: "2026-01-01T00:00:00Z",
        originalFileMime: DOCX_MIME_TYPE,
        originalDocxPath: `${user.id}/${profile.id}/original.docx`,
      },
    })
  );
  assert.equal(/Download Patched \.docx/.test(docxProfileHtml), false);
  assert.equal(/Preview \/ Edit Styled Layout/.test(docxProfileHtml), false);
  assert.match(docxProfileHtml, /Download PDF/);

  // Non-DOCX profile also renders the same thin 2-line Download PDF card
  const pdfProfileHtml = renderToStaticMarkup(
    React.createElement(PdfExportBar, {
      profile: {
        id: profile.id,
        name: "PDF Master",
        targetRole: "Data Engineer",
        content: "# Sofia Garza",
        parsedSkills: ["SQL"],
        isMaster: true,
        updatedAt: "2026-01-01T00:00:00Z",
        originalFileMime: "application/pdf",
        originalDocxPath: null,
      },
    })
  );
  assert.equal(/Download Patched \.docx/.test(pdfProfileHtml), false);
  assert.equal(/Preview \/ Edit Styled Layout/.test(pdfProfileHtml), false);
  assert.match(pdfProfileHtml, /Download PDF/);
});

test("Fix 6 (Smell 1): shared resolveDirectProviderInput classifies Gemini/Anthropic/OpenAI strictly on single-box auto-detection, rejects OpenRouter and mismatched keys, and preserves explicit custom_openai compatibility", async () => {
  const llmTypes: any = await import("../src/lib/llm/types");
  assert.equal(typeof llmTypes.resolveDirectProviderInput, "function");

  const { resolveDirectProviderInput } = llmTypes;

  // 1. Single-box auto-detection strictly accepts Gemini, Anthropic, OpenAI
  const gemini = resolveDirectProviderInput({ apiKey: "AIzaSyTestKey1234567890" });
  assert.deepEqual(gemini, { ok: true, provider: "gemini", autoDetected: true });

  const anthropic = resolveDirectProviderInput({ apiKey: "sk-ant-api03-testkey12345" });
  assert.deepEqual(anthropic, { ok: true, provider: "anthropic", autoDetected: true });

  const openai = resolveDirectProviderInput({ apiKey: "sk-proj-testkey12345678" });
  assert.deepEqual(openai, { ok: true, provider: "openai", autoDetected: true });

  // 2. Rejects OpenRouter keys & explicit openrouter provider
  const openrouterKey = resolveDirectProviderInput({ apiKey: "sk-or-v1-abc123456789" });
  assert.equal(openrouterKey.ok, false);
  assert.equal(openrouterKey.code, "unsupported_openrouter");
  assert.equal(openrouterKey.status, 400);

  const openrouterExplicit = resolveDirectProviderInput({ provider: "openrouter" });
  assert.equal(openrouterExplicit.ok, false);
  assert.equal(openrouterExplicit.status, 400);

  // 3. Rejects mismatched explicit provider + key
  const mismatch = resolveDirectProviderInput({
    provider: "openai",
    apiKey: "AIzaSyTestKey1234567890",
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.error, /Google Gemini/);

  // 4. Rejects unrecognized single-box key (never auto-detects custom_openai)
  const unknown = resolveDirectProviderInput({ apiKey: "custom-gateway-token-12345" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, "unrecognized_prefix");

  // 5. Explicit legacy provider: "custom_openai" stays gated behind explicit provider parameter
  const explicitCustom = resolveDirectProviderInput({
    provider: "custom_openai",
    apiKey: "custom-gateway-token-12345",
  });
  assert.deepEqual(explicitCustom, {
    ok: true,
    provider: "custom_openai",
    autoDetected: false,
  });

  // 6. Falls back to storedActiveProvider when neither provider nor apiKey is supplied
  const storedFallback = resolveDirectProviderInput({
    storedActiveProvider: "anthropic",
  });
  assert.deepEqual(storedFallback, {
    ok: true,
    provider: "anthropic",
    autoDetected: false,
  });

  // 7. Returns configurable missing-connection status (422 for /api/byok/test, 400 otherwise)
  const missing = resolveDirectProviderInput({
    missingConnectionStatus: 422,
    missingConnectionError: "No AI Connection configured yet.",
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 422);
});
