import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CareerStepForm } from "../src/components/onboarding/CareerStepForm";
import { OnboardingShell } from "../src/components/onboarding/OnboardingShell";
import { ResumeStepForm } from "../src/components/onboarding/ResumeStepForm";
import { CvSplitEditor } from "../src/components/cv/CvSplitEditor";
import { resolveOnboardingStepRedirect } from "../src/lib/onboarding";
import {
  completeOnboarding,
  readOnboardingDraft,
  saveCareerStepDraft,
  saveEeoStepDraft,
  saveResumeStepDraft,
} from "../src/lib/onboarding-service";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import { randomBytes } from "node:crypto";
import {
  searchBilingualOptions,
  shouldOfferCustomOption,
  TARGET_ROLE_OPTIONS,
} from "../src/lib/structured-inputs";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;

test("Onboarding Step 3 (CareerStepForm) does not render Language Proficiency editor or hidden languageProficiencies input", () => {
  const html = renderToStaticMarkup(
    React.createElement(CareerStepForm, {
      initialDraft: {
        headline: "Senior Data Analyst",
        languageProficiencies: [
          {
            id: "lang-1",
            language: "English",
            general: "C1",
            reading: "C1",
            speaking: "C1",
            writing: "C1",
          },
        ],
      },
    })
  );

  assert.equal(html.includes("Language Proficiency (CEFR)"), false);
  assert.equal(html.includes('name="languageProficiencies"'), false);

  // Step 1 still renders Language Proficiency
  const step1Html = renderToStaticMarkup(
    React.createElement(ResumeStepForm, {
      initialDraft: {
        languageProficiencies: [
          {
            id: "lang-1",
            language: "English",
            general: "C1",
            reading: "C1",
            speaking: "C1",
            writing: "C1",
          },
        ],
      },
    })
  );
  assert.equal(step1Html.includes('name="languageProficiencies"'), true);
});

test("TARGET_ROLE_OPTIONS supports LinkedIn-style job title search, bilingual aliases, and custom free-text titles", () => {
  assert.ok(TARGET_ROLE_OPTIONS.length >= 40);
  const dataMatches = searchBilingualOptions(TARGET_ROLE_OPTIONS, "Analista de Datos");
  assert.ok(dataMatches.some((opt) => opt.value === "Data Analyst"));

  const sreMatches = searchBilingualOptions(TARGET_ROLE_OPTIONS, "SRE");
  assert.ok(sreMatches.some((opt) => opt.value === "Site Reliability Engineer"));

  assert.equal(shouldOfferCustomOption(TARGET_ROLE_OPTIONS, "Data Analyst"), false);
  assert.equal(
    shouldOfferCustomOption(TARGET_ROLE_OPTIONS, "Principal Quantum Architect"),
    true
  );
});

test("Onboarding Step 3 and CvSplitEditor render Target Role as a searchable combobox", () => {
  const step3Html = renderToStaticMarkup(
    React.createElement(CareerStepForm, {
      initialDraft: { headline: "Analytics Engineer" },
    })
  );
  assert.match(step3Html, /role="combobox"[^>]*name="headline"|name="headline"[^>]*role="combobox"/);

  const editorHtml = renderToStaticMarkup(
    React.createElement(CvSplitEditor, {
      profile: {
        id: "res-1",
        name: "My CV",
        targetRole: "Senior Data Analyst",
        content: "# Test",
        parsedSkills: ["SQL"],
        isActive: true,
        isMaster: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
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
  assert.match(editorHtml, /id="cv-editor-role"[^>]*role="combobox"|role="combobox"[^>]*id="cv-editor-role"/);
});

test("OnboardingShell renders all non-current step bubbles (backward and forward) as clickable buttons", () => {
  const step1Shell = renderToStaticMarkup(
    React.createElement(OnboardingShell, {
      step: 1,
      title: "Resume",
      children: React.createElement("form", null, "body"),
    })
  );
  // Steps 2, 3, 4 should be clickable buttons on Step 1
  assert.equal((step1Shell.match(/<button type="button"/g) ?? []).length, 3);
  assert.equal(step1Shell.includes('aria-current="step"'), true);

  const step3Shell = renderToStaticMarkup(
    React.createElement(OnboardingShell, {
      step: 3,
      title: "Career",
      children: React.createElement("form", null, "body"),
    })
  );
  // Steps 1, 2, 4 should be clickable buttons on Step 3
  assert.equal((step3Shell.match(/<button type="button"/g) ?? []).length, 3);
});

test("resolveOnboardingStepRedirect allows only canonical onboarding step paths", () => {
  assert.equal(
    resolveOnboardingStepRedirect("/onboarding/eeo", "/onboarding/name"),
    "/onboarding/eeo"
  );
  assert.equal(
    resolveOnboardingStepRedirect("/onboarding/resume", "/onboarding/name"),
    "/onboarding/resume"
  );
  assert.equal(
    resolveOnboardingStepRedirect("https://evil.example", "/onboarding/name"),
    "/onboarding/name"
  );
  assert.equal(
    resolveOnboardingStepRedirect("/dashboard", "/onboarding/name"),
    "/onboarding/name"
  );
  assert.equal(resolveOnboardingStepRedirect(null, "/onboarding/name"), "/onboarding/name");
});

test("saveEeoStepDraft persists EEO draft without completing onboarding, and Step 3 preserves Step 1 languageProficiencies", async () => {
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "ana@example.com" });
    const supabase = store.asUser(user.id);

    const step1Form = new FormData();
    step1Form.set("fullName", "Ana López");
    step1Form.set(
      "languageProficiencies",
      JSON.stringify([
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
          reading: "C1",
          speaking: "B2",
          writing: "C1",
        },
      ])
    );
    await saveResumeStepDraft(step1Form, { supabase });

    // Step 3 submits without languageProficiencies
    const step3Form = new FormData();
    step3Form.set("headline", "Data Scientist");
    await saveCareerStepDraft(step3Form, { supabase });

    // Step 4 saves draft without completing onboarding
    const step4Form = new FormData();
    step4Form.set("gender", "Female");
    step4Form.set("raceEthnicity", "Hispanic or Latino");
    await saveEeoStepDraft(step4Form, { supabase });

    assert.equal(store.tables.onboarding_drafts.length, 1);
    assert.equal(store.tables.profiles.length, 0);
    assert.equal(store.tables.eeo_responses.length, 0);

    const draft = await readOnboardingDraft({ supabase });
    assert.equal(draft.headline, "Data Scientist");
    assert.equal(draft.gender, "Female");
    assert.equal(draft.raceEthnicity, "Hispanic or Latino");
    assert.equal(draft.languageProficiencies?.length, 2);
    assert.equal(draft.languageProficiencies?.[1].speaking, "B2");
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("saveResumeStepDraft and completeOnboarding persist styleProfile and original PDF into resume_profiles", async () => {
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "pdf-onboard@example.com", createPublicUser: true });
    const supabase = store.asUser(user.id);

    const sampleStyleProfile = {
      version: 1,
      fontFamily: "sans",
      accentColor: "#1d4ed8",
      textColor: "#111827",
      mutedColor: "#4b5563",
      layout: "two-column",
      headingStyle: "uppercase-rule",
      headerAlignment: "left",
      density: "balanced",
      baseFontSizePt: 10,
      marginPt: 36,
    } as const;

    const formHtml = renderToStaticMarkup(
      React.createElement(ResumeStepForm, {
        initialDraft: { styleProfile: sampleStyleProfile },
      })
    );
    assert.match(formHtml, /name="styleProfile"/);
    assert.match(formHtml, /name="originalPdf"/);

    const pdfBytes = Buffer.from("%PDF-1.4\n%fake-onboarding-pdf\n%%EOF");
    const pdfFile = new File([pdfBytes], "sofia-cv.pdf", { type: "application/pdf" });

    const step1Form = new FormData();
    step1Form.set("fullName", "Sofía Garza");
    step1Form.set("email", "pdf-onboard@example.com");
    step1Form.set("resumeFileName", "sofia-cv.pdf");
    step1Form.set("styleProfile", JSON.stringify(sampleStyleProfile));
    step1Form.set("originalPdf", pdfFile);

    await saveResumeStepDraft(step1Form, { supabase });

    const draft = await readOnboardingDraft({ supabase });
    assert.deepEqual(draft.styleProfile, sampleStyleProfile);
    assert.ok(draft.originalFilePath?.startsWith(`${user.id}/`));

    const step4Form = new FormData();
    step4Form.set("gender", "Prefer not to say");
    await completeOnboarding(step4Form, { supabase });

    assert.equal(store.tables.resume_profiles.length, 1);
    const created = store.tables.resume_profiles[0];
    assert.deepEqual(created.style_profile, sampleStyleProfile);
    assert.equal(created.original_file_path, draft.originalFilePath);
    assert.equal(created.has_user_edits, false);

    assert.ok(supabase.storage);
    const { data: downloaded } = await supabase.storage
      .from("resume-originals")
      .download(created.original_file_path as string);
    assert.ok(downloaded);
    const downloadedBuf = Buffer.from(await downloaded.arrayBuffer());
    assert.deepEqual(downloadedBuf, pdfBytes);
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});
