import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CloudResumeProfile } from "../src/lib/types";

(globalThis as { React?: typeof React }).React = React;

function makeCloudProfile(overrides: Partial<CloudResumeProfile> = {}): CloudResumeProfile {
  return {
    id: "prof-116-1",
    name: "Sofía Garza — Data Analyst",
    targetRole: "Senior Data Analyst",
    content: "# Sofía Garza\n## Professional Summary\nData Analyst.",
    structuredContent: {
      contact: {
        fullName: "Sofía Garza",
        email: "sofia@example.com",
        phone: "+52 55 1234 5678",
        location: "Mexico City, Mexico",
      },
      summary: "Data Analyst specializing in SQL and dbt.",
      skills: ["SQL", "Python", "dbt"],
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
          school: "ITESM",
          degree: "B.S.",
          field: "Data Science",
          startDate: "2016",
          endDate: "2020",
        },
      ],
      projects: [
        {
          id: "proj-1",
          name: "CDMX Transit Analytics",
          role: "Author",
          startDate: "2023",
          endDate: "2024",
          bullets: ["Analyzed 2M+ transit trips."],
        },
      ],
      certifications: [
        {
          id: "cert-1",
          name: "AWS Certified Data Engineer",
          issuer: "Amazon Web Services",
          issueDate: "2024",
        },
      ],
    },
    parsedSkills: ["SQL", "Python", "dbt"],
    isActive: true,
    isMaster: true,
    createdAt: "2026-01-10T12:00:00.000Z",
    updatedAt: "2026-02-15T18:30:00.000Z",
    ...overrides,
  };
}

test("Slice 1: Monotonic autosave revision guard ignores out-of-order / stale server responses and preserves live local edits", async () => {
  const {
    createCvAutosaveGuardState,
    markLocalProfileEdit,
    markSaveFlushStarted,
    markSaveFlushFinished,
    reconcileServerProfilesPayload,
    hasPendingOrInFlightSave,
  } = await import("../src/lib/cv-editor-state");

  const guard = createCvAutosaveGuardState();
  const baseProfile = makeCloudProfile();
  const secondProfile = makeCloudProfile({
    id: "prof-116-2",
    name: "Secondary CV",
    isActive: false,
    isMaster: false,
  });

  // Edit 1: user types "V1"
  const rev1 = markLocalProfileEdit(guard, baseProfile.id);
  assert.equal(rev1, 1);
  assert.equal(hasPendingOrInFlightSave(guard, baseProfile.id), true);

  // Flush 1 starts for rev1
  const flush1Rev = markSaveFlushStarted(guard, baseProfile.id);
  assert.equal(flush1Rev, 1);

  // Edit 2 arrives while Flush 1 is still in flight (simulating rapid typing across cards/canvas)
  const rev2 = markLocalProfileEdit(guard, baseProfile.id);
  assert.equal(rev2, 2);

  const localProfilesAtRev2: CloudResumeProfile[] = [
    {
      ...baseProfile,
      structuredContent: {
        ...baseProfile.structuredContent!,
        summary: "Updated live summary with trailing space ",
        experience: [
          ...baseProfile.structuredContent!.experience,
          {
            id: "exp-draft-2",
            title: "",
            company: "",
            location: "",
            startDate: "",
            endDate: "",
            current: false,
            bullets: [""],
          },
        ],
      },
    },
    secondProfile,
  ];

  // Stale Flush 1 server response resolves with older "V1" text
  const staleServerProfiles: CloudResumeProfile[] = [
    {
      ...baseProfile,
      structuredContent: {
        ...baseProfile.structuredContent!,
        summary: "Stale V1 summary",
      },
      updatedAt: "2026-02-15T18:31:00.000Z",
    },
    secondProfile,
  ];

  const afterStaleDirect = reconcileServerProfilesPayload({
    localProfiles: localProfilesAtRev2,
    serverProfiles: staleServerProfiles,
    guard,
    responseFor: { profileId: baseProfile.id, revision: flush1Rev },
  });
  assert.equal(afterStaleDirect.applied, false);
  assert.equal(
    afterStaleDirect.profiles[0].structuredContent?.summary,
    "Updated live summary with trailing space ",
    "Stale PATCH response must never revert newer local edits"
  );
  assert.equal(
    afterStaleDirect.profiles[0].structuredContent?.experience.length,
    2,
    "Stale PATCH response must preserve newly added empty draft entries"
  );

  // Stale external broadcast (from updateCloudResumeProfile -> RESUME_PROFILES_CHANGED_EVENT) is also ignored
  const afterStaleBroadcast = reconcileServerProfilesPayload({
    localProfiles: localProfilesAtRev2,
    serverProfiles: staleServerProfiles,
    guard,
    meta: { source: "autosave", profileId: baseProfile.id, revision: flush1Rev },
  });
  assert.equal(afterStaleBroadcast.applied, false);
  assert.equal(
    afterStaleBroadcast.profiles[0].structuredContent?.summary,
    "Updated live summary with trailing space "
  );

  // Flush 1 finishes, but rev2 is still pending -> isSaving must stay true
  markSaveFlushFinished(guard, baseProfile.id, flush1Rev);
  assert.equal(hasPendingOrInFlightSave(guard, baseProfile.id), true);

  // Flush 2 starts and resolves as the latest revision (rev2)
  const flush2Rev = markSaveFlushStarted(guard, baseProfile.id);
  assert.equal(flush2Rev, 2);

  // Server returns persistence-sanitized response (trimmed summary, empty draft stripped, new updatedAt)
  const latestServerProfiles: CloudResumeProfile[] = [
    {
      ...baseProfile,
      structuredContent: {
        ...baseProfile.structuredContent!,
        summary: "Updated live summary with trailing space", // server trimmed trailing space
      },
      updatedAt: "2026-02-15T18:32:00.000Z",
      hasUserEdits: true,
    },
    {
      ...secondProfile,
      name: "Secondary CV (renamed remotely)",
    },
  ];

  const afterLatest = reconcileServerProfilesPayload({
    localProfiles: localProfilesAtRev2,
    serverProfiles: latestServerProfiles,
    guard,
    responseFor: { profileId: baseProfile.id, revision: flush2Rev },
  });
  assert.equal(afterLatest.applied, true);
  assert.equal(afterLatest.profiles[0].updatedAt, "2026-02-15T18:32:00.000Z");
  assert.equal(afterLatest.profiles[0].hasUserEdits, true);
  assert.equal(
    afterLatest.profiles[0].structuredContent?.summary,
    "Updated live summary with trailing space ",
    "Reconciling latest autosave response must keep live local trailing spaces intact"
  );
  assert.equal(
    afterLatest.profiles[0].structuredContent?.experience.length,
    2,
    "Reconciling latest autosave response must keep live local empty draft rows intact"
  );
  assert.equal(
    afterLatest.profiles[1].name,
    "Secondary CV (renamed remotely)",
    "Non-edited profiles should still accept latest server metadata"
  );

  markSaveFlushFinished(guard, baseProfile.id, flush2Rev);
  assert.equal(hasPendingOrInFlightSave(guard, baseProfile.id), false);

  // Out-of-order late arrival of rev1 AFTER rev2 already completed must STILL be rejected
  const afterLateRev1 = reconcileServerProfilesPayload({
    localProfiles: afterLatest.profiles,
    serverProfiles: staleServerProfiles,
    guard,
    responseFor: { profileId: baseProfile.id, revision: flush1Rev },
  });
  assert.equal(afterLateRev1.applied, false);
  assert.equal(
    afterLateRev1.profiles[0].structuredContent?.summary,
    "Updated live summary with trailing space "
  );

  // Once no autosave is pending or in flight, a non-autosave mutation (e.g. tailoring rewrite) applies cleanly
  const externalTailoredProfiles: CloudResumeProfile[] = [
    {
      ...baseProfile,
      structuredContent: {
        ...baseProfile.structuredContent!,
        summary: "Tailored summary from Tailoring Session",
      },
      updatedAt: "2026-02-15T18:35:00.000Z",
    },
    secondProfile,
  ];
  const afterExternalMutation = reconcileServerProfilesPayload({
    localProfiles: afterLatest.profiles,
    serverProfiles: externalTailoredProfiles,
    guard,
  });
  assert.equal(afterExternalMutation.applied, true);
  assert.equal(
    afterExternalMutation.profiles[0].structuredContent?.summary,
    "Tailored summary from Tailoring Session"
  );
});

test("Slice 2: Live draft normalization preserves trailing spaces and empty + Add entries/bullets in CvSplitEditor, while populated entries persist via PATCH", async () => {
  const {
    normalizeStructuredResume,
    resolveStructuredResumeContent,
  } = await import("../src/lib/structured-resume");
  const {
    createEmptyExperienceEntry,
    createEmptyEducationEntry,
    createEmptyProjectEntry,
    createEmptyCertificationEntry,
  } = await import("../src/lib/cv-workspace");
  const { CvSplitEditor } = await import("../src/components/cv/CvSplitEditor");
  const { updateBulletAt, appendEmptyBullet } = await import("../src/lib/cv-editor-state");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );
  const {
    handleCreateResumeProfile,
    handleUpdateResumeProfile,
    handleGetResumeProfile,
  } = await import("../src/lib/resume-profiles-handler");

  const base = makeCloudProfile();
  const draftStructured = {
    ...base.structuredContent!,
    summary: "Senior Data Analyst specializing in SQL ",
    contact: {
      ...base.structuredContent!.contact,
      fullName: "Sofía Garza ",
    },
    experience: [
      {
        ...base.structuredContent!.experience[0],
        bullets: ["Built dbt pipelines ", ""],
      },
      createEmptyExperienceEntry(2),
    ],
    education: [
      ...base.structuredContent!.education,
      createEmptyEducationEntry(2),
    ],
    projects: [
      {
        ...base.structuredContent!.projects[0],
        bullets: ["Analyzed 2M+ trips", ""],
      },
      createEmptyProjectEntry(2),
    ],
    certifications: [
      ...(base.structuredContent!.certifications ?? []),
      createEmptyCertificationEntry(2),
    ],
  };

  // 1. Live mode preserves trailing spaces, empty bullets, and empty draft entries
  const liveResolved = resolveStructuredResumeContent(
    { content: base.content, structuredContent: draftStructured },
    { preserveDrafts: true }
  );
  assert.equal(liveResolved.summary, "Senior Data Analyst specializing in SQL ");
  assert.equal(liveResolved.contact.fullName, "Sofía Garza ");
  assert.equal(liveResolved.experience.length, 2);
  assert.deepEqual(liveResolved.experience[0].bullets, ["Built dbt pipelines ", ""]);
  assert.deepEqual(liveResolved.experience[1].bullets, [""]);
  assert.equal(liveResolved.education.length, 2);
  assert.equal(liveResolved.projects.length, 2);
  assert.deepEqual(liveResolved.projects[0].bullets, ["Analyzed 2M+ trips", ""]);
  assert.equal(liveResolved.certifications?.length, 2);

  // Default persistence mode continues to strip empty drafts and trim
  const persistenceNormalized = normalizeStructuredResume(draftStructured);
  assert.ok(persistenceNormalized);
  assert.equal(persistenceNormalized.summary, "Senior Data Analyst specializing in SQL");
  assert.equal(persistenceNormalized.experience.length, 1);
  assert.deepEqual(persistenceNormalized.experience[0].bullets, ["Built dbt pipelines"]);
  assert.equal(persistenceNormalized.education.length, 1);
  assert.equal(persistenceNormalized.projects.length, 1);
  assert.equal(persistenceNormalized.certifications?.length, 1);

  // 2. CvSplitEditor renders live draft entries & trailing spaces visibly (never stripping on render)
  const html = renderToStaticMarkup(
    React.createElement(CvSplitEditor, {
      profile: {
        ...base,
        structuredContent: draftStructured,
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
  assert.ok(html.includes("Role #2"), "Newly added empty Experience must render visibly");
  assert.ok(html.includes("Education #2"), "Newly added empty Education must render visibly");
  assert.ok(html.includes("Project #2"), "Newly added empty Project must render visibly");
  assert.ok(
    html.includes("Certification #2"),
    "Newly added empty Certification must render visibly"
  );
  assert.ok(
    html.includes("Senior Data Analyst specializing in SQL </textarea>"),
    "Trailing space in summary must not be stripped mid-typing"
  );
  assert.ok(
    html.includes("Built dbt pipelines </textarea>"),
    "Trailing space in bullet must not be stripped mid-typing"
  );

  // 3. Bullet helpers handle entries that start with bullets: []
  assert.deepEqual(updateBulletAt([], 0, "First bullet "), ["First bullet "]);
  assert.deepEqual(appendEmptyBullet([]), ["", ""]);
  assert.deepEqual(appendEmptyBullet(["Existing"]), ["Existing", ""]);

  // 4. HTTP persistence seam: populated newly added entries persist cleanly via PATCH
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "draft-persist-116@example.com",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);

  const createRes = await handleCreateResumeProfile(
    new Request("http://localhost/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Sofía Master",
        targetRole: "Senior Data Analyst",
        structuredContent: base.structuredContent,
      }),
    }),
    { supabase: supabase as never }
  );
  assert.equal(createRes.status, 201);
  const createdId = ((await createRes.json()) as { profile: { id: string } }).profile.id;

  const populatedPayload = {
    ...draftStructured,
    experience: [
      {
        ...draftStructured.experience[0],
        bullets: ["Built dbt pipelines", "Reduced cloud warehouse spend by 30%"],
      },
      {
        ...draftStructured.experience[1],
        title: "Analytics Engineer",
        company: "Clara",
        bullets: ["Designed revenue data marts"],
      },
    ],
    education: [
      draftStructured.education[0],
      {
        ...draftStructured.education[1],
        school: "UNAM",
        degree: "M.S.",
        field: "Statistics",
      },
    ],
    projects: [
      draftStructured.projects[0],
      {
        ...draftStructured.projects[1],
        name: "OpenMetrics",
        bullets: ["Published dbt package"],
      },
    ],
    certifications: [
      draftStructured.certifications![0],
      {
        ...draftStructured.certifications![1],
        name: "dbt Analytics Engineering Certification",
        issuer: "dbt Labs",
      },
    ],
  };

  const patchRes = await handleUpdateResumeProfile(
    new Request(`http://localhost/api/resumes/${createdId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ structuredContent: populatedPayload }),
    }),
    createdId,
    { supabase: supabase as never }
  );
  assert.equal(patchRes.status, 200);

  const getRes = await handleGetResumeProfile(
    new Request(`http://localhost/api/resumes/${createdId}`),
    createdId,
    { supabase: supabase as never }
  );
  assert.equal(getRes.status, 200);
  const fetched = ((await getRes.json()) as { profile: CloudResumeProfile }).profile;
  assert.equal(fetched.structuredContent?.experience.length, 2);
  assert.equal(fetched.structuredContent?.experience[0].bullets.length, 2);
  assert.equal(fetched.structuredContent?.experience[1].company, "Clara");
  assert.equal(fetched.structuredContent?.education.length, 2);
  assert.equal(fetched.structuredContent?.education[1].school, "UNAM");
  assert.equal(fetched.structuredContent?.projects.length, 2);
  assert.equal(fetched.structuredContent?.projects[1].name, "OpenMetrics");
  assert.equal(fetched.structuredContent?.certifications?.length, 2);
  assert.equal(
    fetched.structuredContent?.certifications?.[1].name,
    "dbt Analytics Engineering Certification"
  );
});

test("Slice 3: Clicking + Add on any collapsed section automatically expands that section while preserving other collapsed states", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { expandSectionOnAdd } = await import("../src/lib/cv-editor-state");
  const { StructuredResumeForm } = await import("../src/components/cv/StructuredResumeForm");

  const collapsed = {
    experience: true,
    education: true,
    projects: true,
    certifications: true,
  };

  // Expanding experience on + Add Experience leaves education/projects/certifications collapsed
  const afterAddExp = expandSectionOnAdd(collapsed, "experience");
  assert.equal(afterAddExp.experience, false);
  assert.equal(afterAddExp.education, true);
  assert.equal(afterAddExp.projects, true);
  assert.equal(afterAddExp.certifications, true);

  // Expanding education, projects, certifications works identically
  assert.equal(expandSectionOnAdd(collapsed, "education").education, false);
  assert.equal(expandSectionOnAdd(collapsed, "projects").projects, false);
  assert.equal(expandSectionOnAdd(collapsed, "certifications").certifications, false);

  // Verify all 4 + Add section handlers in StructuredResumeForm expand their collapsed section
  const formSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "StructuredResumeForm.tsx"),
    "utf8"
  );
  assert.match(formSrc, /addExperience[\s\S]*?expandSectionOnAdd\([^)]*"experience"/);
  assert.match(formSrc, /addEducation[\s\S]*?expandSectionOnAdd\([^)]*"education"/);
  assert.match(formSrc, /addProject[\s\S]*?expandSectionOnAdd\([^)]*"projects"/);
  assert.match(formSrc, /addCertification[\s\S]*?expandSectionOnAdd\([^)]*"certifications"/);

  // Verify SSR renders the + Add buttons even when sections start collapsed
  const sample = makeCloudProfile().structuredContent!;
  const collapsedHtml = renderToStaticMarkup(
    React.createElement(StructuredResumeForm, {
      value: sample,
      onChange: () => {},
      initialCollapsedSections: collapsed,
    })
  );
  assert.ok(collapsedHtml.includes("+ Add Experience"));
  assert.ok(collapsedHtml.includes("+ Add Education"));
  assert.ok(collapsedHtml.includes("+ Add Project"));
  assert.ok(collapsedHtml.includes("+ Add Certification"));
  assert.equal(
    collapsedHtml.includes("Role #1"),
    false,
    "Collapsed experience section hides entries until expanded"
  );
});

test("Slice 4: Removing any CV item (skill, bullet, experience, education, project, certification) pushes an immutable Undo snapshot, renders CvUndoToast, restores exact item in place, and persists", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const {
    pushCvUndoEntry,
    popCvUndoEntry,
    formatRemovedItemLabel,
  } = await import("../src/lib/cv-editor-state");
  const { CvUndoToast } = await import("../src/components/cv/CvUndoToast");
  const { createInMemorySupabaseStore, seedAuthUser } = await import(
    "./helpers/in-memory-supabase"
  );
  const {
    handleCreateResumeProfile,
    handleUpdateResumeProfile,
    handleGetResumeProfile,
  } = await import("../src/lib/resume-profiles-handler");

  const original = makeCloudProfile().structuredContent!;
  const allKinds: Array<{
    kind: "skill" | "bullet" | "experience" | "education" | "project" | "certification";
    itemName?: string;
    expectedText: string;
  }> = [
    { kind: "skill", itemName: "Python", expectedText: 'Removed skill "Python"' },
    { kind: "bullet", expectedText: "Removed bullet" },
    {
      kind: "experience",
      itemName: "Senior Data Analyst",
      expectedText: 'Removed experience "Senior Data Analyst"',
    },
    { kind: "education", itemName: "ITESM", expectedText: 'Removed education "ITESM"' },
    {
      kind: "project",
      itemName: "CDMX Transit Analytics",
      expectedText: 'Removed project "CDMX Transit Analytics"',
    },
    {
      kind: "certification",
      itemName: "AWS Certified Data Engineer",
      expectedText: 'Removed certification "AWS Certified Data Engineer"',
    },
  ];

  // 1. Push + pop restores exact deleted items in place and isolates snapshot from later mutations
  let stack: ReturnType<typeof pushCvUndoEntry> = [];
  for (const item of allKinds) {
    assert.equal(formatRemovedItemLabel(item.kind, item.itemName), item.expectedText);
    stack = pushCvUndoEntry(stack, {
      kind: item.kind,
      itemName: item.itemName,
      previousStructured: original,
    });
  }
  assert.equal(stack.length, 6);

  // Mutating original object afterward must NOT corrupt saved undo snapshot
  const mutatedCopy = structuredClone(original);
  mutatedCopy.skills.splice(1, 1); // remove "Python"
  const stackWithRemovedSkill = pushCvUndoEntry([], {
    kind: "skill",
    itemName: "Python",
    previousStructured: original,
  });
  original.skills.push("MutatedLater");
  const popped = popCvUndoEntry(stackWithRemovedSkill);
  assert.ok(popped.entry);
  assert.equal(popped.nextStack.length, 0);
  assert.deepEqual(
    popped.entry.previousStructured.skills,
    ["SQL", "Python", "dbt"],
    "Undo snapshot must be deep-cloned and restore Python at exact original index 1"
  );

  // 2. CvUndoToast renders accessible status toast with Undo button and item label
  const toastHtml = renderToStaticMarkup(
    React.createElement(CvUndoToast, {
      entry: popped.entry,
      onUndo: () => {},
      onDismiss: () => {},
    })
  );
  assert.match(toastHtml, /data-testid="cv-undo-toast"/);
  assert.match(toastHtml, /role="status"/);
  assert.ok(toastHtml.includes('Removed skill &quot;Python&quot;') || toastHtml.includes('Removed skill "Python"'));
  assert.match(toastHtml, /data-testid="cv-undo-button"[^>]*>Undo<\/button>/);

  // Empty/null entry renders nothing
  const emptyToastHtml = renderToStaticMarkup(
    React.createElement(CvUndoToast, {
      entry: null,
      onUndo: () => {},
      onDismiss: () => {},
    })
  );
  assert.equal(emptyToastHtml, "");

  // 3. Verify StructuredResumeForm, PaperResumeCanvas, and CvSplitEditor wire all 6 item removal paths to Undo
  const formSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "StructuredResumeForm.tsx"),
    "utf8"
  );
  for (const kind of ["skill", "experience", "bullet", "education", "project", "certification"]) {
    assert.ok(
      formSrc.includes(`kind: "${kind}"`),
      `StructuredResumeForm must emit onItemRemoved for kind "${kind}"`
    );
  }
  const canvasSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "PaperResumeCanvas.tsx"),
    "utf8"
  );
  assert.ok(
    canvasSrc.includes("onItemRemoved"),
    "PaperResumeCanvas must notify onItemRemoved when bullets are deleted inline"
  );
  const splitSrc = readFileSync(
    path.join(process.cwd(), "src", "components", "cv", "CvSplitEditor.tsx"),
    "utf8"
  );
  assert.ok(splitSrc.includes("CvUndoToast"), "CvSplitEditor must render CvUndoToast");
  assert.ok(splitSrc.includes("onItemRemoved"), "CvSplitEditor must pass onItemRemoved to editors");

  // 4. Persistence seam: deleting then restoring via Undo saves the restored item back to cloud
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "undo-persist-116@example.com",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);
  const initialDoc = makeCloudProfile().structuredContent!;

  const createRes = await handleCreateResumeProfile(
    new Request("http://localhost/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Undo Test CV",
        targetRole: "Senior Data Analyst",
        structuredContent: initialDoc,
      }),
    }),
    { supabase: supabase as never }
  );
  const profileId = ((await createRes.json()) as { profile: { id: string } }).profile.id;

  // Delete certification and save
  const undoAfterCertDelete = pushCvUndoEntry([], {
    kind: "certification",
    itemName: initialDoc.certifications![0].name,
    previousStructured: initialDoc,
  });
  const withoutCert = { ...initialDoc, certifications: [] };
  const delPatchRes = await handleUpdateResumeProfile(
    new Request(`http://localhost/api/resumes/${profileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ structuredContent: withoutCert }),
    }),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(delPatchRes.status, 200);

  // Undo restores certification in place and saves via PATCH
  const { entry: restored } = popCvUndoEntry(undoAfterCertDelete);
  assert.ok(restored);
  const undoPatchRes = await handleUpdateResumeProfile(
    new Request(`http://localhost/api/resumes/${profileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ structuredContent: restored.previousStructured }),
    }),
    profileId,
    { supabase: supabase as never }
  );
  assert.equal(undoPatchRes.status, 200);

  const getRes = await handleGetResumeProfile(
    new Request(`http://localhost/api/resumes/${profileId}`),
    profileId,
    { supabase: supabase as never }
  );
  const fetched = ((await getRes.json()) as { profile: CloudResumeProfile }).profile;
  assert.equal(fetched.structuredContent?.certifications?.length, 1);
  assert.equal(
    fetched.structuredContent?.certifications?.[0].name,
    "AWS Certified Data Engineer"
  );
});

test("Slice 5: Technical Skills autocomplete searches categorized skill taxonomy & bilingual aliases, deduplicates, allows custom entries, and renders accessible combobox in StructuredResumeForm", async () => {
  const {
    SKILL_TAXONOMY_CATEGORIES,
    TECHNICAL_SKILLS_CATALOG,
    DOMAIN_STANDARDS,
  } = await import("../src/lib/skill-taxonomy");
  const {
    searchSkillSuggestions,
    shouldOfferCustomSkill,
    addSkillsWithDeduplication,
  } = await import("../src/lib/skill-autocomplete");
  const { TechnicalSkillsInput } = await import(
    "../src/components/cv/TechnicalSkillsInput"
  );
  const { StructuredResumeForm } = await import(
    "../src/components/cv/StructuredResumeForm"
  );

  // 1. Categorized taxonomy covers every canonical skill and domain standard
  assert.ok(Array.isArray(SKILL_TAXONOMY_CATEGORIES));
  assert.ok(SKILL_TAXONOMY_CATEGORIES.length >= 10);
  const categorizedSet = new Set(
    SKILL_TAXONOMY_CATEGORIES.flatMap((c) => c.skills)
  );
  for (const skill of TECHNICAL_SKILLS_CATALOG) {
    assert.ok(
      categorizedSet.has(skill),
      `Expected TECHNICAL_SKILLS_CATALOG skill "${skill}" to have a category`
    );
  }
  for (const standard of DOMAIN_STANDARDS) {
    assert.ok(
      categorizedSet.has(standard),
      `Expected DOMAIN_STANDARDS skill "${standard}" to have a category`
    );
  }

  // 2. Bilingual & alias search returns canonical skill with category and matchedAlias
  const spanishMl = searchSkillSuggestions("aprendizaje automático", []);
  assert.ok(spanishMl.length > 0);
  assert.equal(spanishMl[0].value, "Machine Learning");
  assert.ok(spanishMl[0].category.length > 0);
  assert.ok(spanishMl[0].matchedAlias);

  const k8sMatches = searchSkillSuggestions("k8s", []);
  assert.ok(k8sMatches.length > 0);
  assert.equal(k8sMatches[0].value, "Kubernetes");

  // Deduplicates already-selected skills from suggestions (case-insensitive)
  const pyMatches = searchSkillSuggestions("python", ["Python", "SQL"]);
  assert.equal(
    pyMatches.some((s) => s.value.toLowerCase() === "python"),
    false,
    "Already-added skills must be excluded from autocomplete suggestions"
  );

  // 3. Custom skill entry offered when not in catalog / existing skills
  const customSuggestions = searchSkillSuggestions("QuantumDuckDBX", ["SQL"]);
  assert.equal(
    shouldOfferCustomSkill("QuantumDuckDBX", customSuggestions, ["SQL"]),
    true
  );
  assert.equal(
    shouldOfferCustomSkill("SQL", [], ["SQL"]),
    false,
    "Must not offer duplicate existing skill as custom"
  );
  assert.equal(
    shouldOfferCustomSkill("Python", searchSkillSuggestions("Python", []), []),
    false,
    "Exact canonical match should not duplicate as custom"
  );

  // 4. Comma/Enter addition deduplicates case-insensitively and preserves custom skills
  const added = addSkillsWithDeduplication(
    ["SQL", "Python"],
    "sql, dbt, QuantumDuckDBX, quantumduckdbx, kubernetes"
  );
  assert.deepEqual(added.added, ["dbt", "QuantumDuckDBX", "Kubernetes"]);
  assert.deepEqual(added.nextSkills, [
    "SQL",
    "Python",
    "dbt",
    "QuantumDuckDBX",
    "Kubernetes",
  ]);

  // 5. Accessible combobox markup renders in TechnicalSkillsInput and inside StructuredResumeForm
  const inputHtml = renderToStaticMarkup(
    React.createElement(TechnicalSkillsInput, {
      existingSkills: ["SQL"],
      onAddSkills: () => {},
      initialQuery: "aprendizaje",
      defaultOpen: true,
    })
  );
  assert.match(inputHtml, /role="combobox"/);
  assert.match(inputHtml, /aria-autocomplete="list"/);
  assert.match(inputHtml, /role="listbox"/);
  assert.match(inputHtml, /role="option"/);
  assert.ok(inputHtml.includes("Machine Learning"));

  const formHtml = renderToStaticMarkup(
    React.createElement(StructuredResumeForm, {
      value: makeCloudProfile().structuredContent!,
      onChange: () => {},
    })
  );
  assert.match(formHtml, /data-testid="technical-skills-input"/);
  assert.match(formHtml, /role="combobox"/);
});
