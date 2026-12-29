import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { TailoringSessionDrawer } from "../src/components/cv/TailoringSessionDrawer";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import { generateExtensionToken } from "../src/lib/extension-auth";
import {
  handleAcceptPendingTailoredCv,
  handleGetPendingTailoredCv,
  handlePostExtensionPendingTailoredCv,
} from "../src/lib/pending-tailored-cv-handler";
import { PendingTailoredCvPrompt } from "../src/components/cv/PendingTailoredCvPrompt";
import type { PendingTailoredCvRecord } from "../src/lib/pending-tailored-cv";
import type {
  CloudResumeProfile,
  JobPosting,
  StructuredResumeContent,
} from "../src/lib/types";

(globalThis as { React?: typeof React }).React = React;

function makeWeakBulletStructuredResume(): StructuredResumeContent {
  return {
    contact: {
      fullName: "Sofía Hernández",
      email: "sofia.hernandez@private.mx",
      phone: "+52 55 9876 5432",
      location: "Polanco, CDMX 11560",
      linkedin: "linkedin.com/in/sofia-hernandez",
      website: "https://sofiahernandez.dev",
    },
    summary:
      "Data Analyst delivering SQL and Power BI analytics for Mexico fintech teams.",
    skills: ["SQL", "Python", "Power BI"],
    experience: [
      {
        id: "exp-1",
        title: "Data Analyst",
        company: "Konfío",
        location: "Mexico City, Mexico",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: [
          "Responsible for weekly credit risk dashboards in SQL and Power BI.",
          "Helped with manual reporting tasks for finance stakeholders.",
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "ITAM",
        degree: "B.S.",
        field: "Applied Mathematics",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "CDMX Transit Analytics",
        role: "Creator",
        startDate: "2023",
        endDate: "2023",
        url: "github.com/cdmx/transit-analytics",
        bullets: ["Worked on public transit trip notebooks in Python."],
      },
    ],
    certifications: [
      {
        id: "cert-1",
        name: "dbt Analytics Engineering Certification",
        issuer: "dbt Labs",
        issueDate: "2025",
      },
    ],
    languages: [
      { language: "Spanish", general: "Native" },
      { language: "English", general: "C1" },
    ],
  };
}

function makeCloudProfile(
  overrides: Partial<CloudResumeProfile> = {}
): CloudResumeProfile {
  const structured = overrides.structuredContent ?? makeWeakBulletStructuredResume();
  return {
    id: overrides.id ?? "res-122-base",
    name: overrides.name ?? "Master Data CV",
    targetRole: overrides.targetRole ?? "Data Analyst",
    content: overrides.content ?? "# Sofía Hernández\nData Analyst",
    structuredContent: structured,
    parsedSkills: overrides.parsedSkills ?? structured.skills,
    updatedAt: overrides.updatedAt ?? "2026-12-20T00:00:00.000Z",
    createdAt: overrides.createdAt ?? "2026-12-20T00:00:00.000Z",
    isActive: overrides.isActive ?? true,
    isMaster: overrides.isMaster ?? true,
    hasUserEdits: overrides.hasUserEdits ?? false,
    styleProfile: overrides.styleProfile ?? null,
    ...overrides,
  };
}

function makeTargetJob(overrides: Partial<JobPosting> = {}): JobPosting {
  return {
    id: "job-kavak-122",
    title: "Senior Analytics Engineer",
    company: "Kavak",
    location: "Mexico City, Mexico",
    remote: false,
    workplaceType: "hybrid",
    employmentType: "Full-time",
    countryCode: "MX",
    sector: "data",
    source: "greenhouse",
    postedAt: "2026-12-20T10:00:00.000Z",
    url: "https://boards.greenhouse.io/kavak/jobs/98765",
    matchScore: 68,
    keySkillsMatched: ["SQL", "Python", "Power BI"],
    keySkillsMissing: ["dbt", "Snowflake", "Airflow"],
    requiredSkills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Airflow"],
    description:
      "Own modular dbt transformations on Snowflake, orchestrate Airflow DAGs, and partner with finance leaders on KPI observability.",
    ...overrides,
  };
}

test("Ticket #122 Slice 1: Tailoring Session Step 1 removes the weak-bullets writing card below Match Score and the Deepen with Career Interview button below the job title", () => {
  const profile = makeCloudProfile();
  const job = makeTargetJob();

  const html = renderToStaticMarkup(
    React.createElement(TailoringSessionDrawer, {
      isOpen: true,
      job,
      profiles: [profile],
      activeProfile: profile,
      careerMemories: [],
      onClose: () => {},
    })
  );

  assert.doesNotMatch(
    html,
    /bullets? lacks? concrete metrics or strong verbs/i,
    "Step 1 must NOT render the 'bullets lack concrete metrics or strong verbs' card below Match Score"
  );
  assert.doesNotMatch(
    html,
    /Deepen with Career Interview/i,
    "Step 1 must NOT render the 'Deepen with Career Interview' button"
  );
  // Core Step 1 controls remain intact
  assert.ok(html.includes("Base Resume Profile"));
  assert.ok(html.includes("Keyword Checklist"));
  assert.ok(html.includes("Quick Rewrite"));
  assert.ok(html.includes("Deep Tailor"));
  assert.ok(html.includes("Prompt Your AI"));
  assert.ok(html.includes("Connect API Key"));
});

test("Ticket #122 Slice 2a: Browser Extension upload (< 5 slots) saves directly to resume_profiles, syncs Candidate Profile, persists verified Experience Stories, creates zero pending rows, and returns PDF Review & Apply reviewUrl", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-direct122@flowfru.test",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole();

  const token = generateExtensionToken();
  await serviceClient.from("extension_tokens").insert({
    user_id: alice.id,
    label: "Chrome Right Drawer",
    token_hash: token.hash,
    token_prefix: token.prefix,
  });

  const baseStructured = makeWeakBulletStructuredResume();
  const baseStyle = {
    headingStyle: "uppercase-rule",
    spacingDensity: "relaxed",
  };
  const baseResumeInsert = await serviceClient
    .from("resume_profiles")
    .insert({
      user_id: alice.id,
      name: "Master Data CV",
      target_role: "Data Analyst",
      content: "# Sofía Hernández\nData Analyst",
      structured_content: baseStructured as never,
      parsed_skills: baseStructured.skills,
      style_profile: baseStyle as never,
      is_active: true,
      is_master: true,
    })
    .select("*")
    .single();
  assert.equal(baseResumeInsert.error, null);
  const baseResumeId = baseResumeInsert.data!.id;

  const encryptedPhone = { ciphertext: "enc-phone", iv: "iv1", tag: "tag1" };
  const candidateLanguages = [
    { language: "Spanish", reading: "Native", speaking: "Native", writing: "Native", general: "Native" },
  ];
  await serviceClient.from("profiles").insert({
    user_id: alice.id,
    full_name: "Sofía Hernández",
    phone_encrypted: encryptedPhone as never,
    primary_citizenship: "MX",
    languages_json: candidateLanguages as never,
    synced_resume_id: baseResumeId,
  });

  const rawWebAiOutput = JSON.stringify({
    assistantReply: "Tailored summary, skills, and impact bullets for Kavak.",
    newCareerMemories: [
      {
        kind: "experience_story",
        title: "Credit Risk dbt Incremental Migration",
        linkedCompany: "Konfío",
        linkedRole: "Data Analyst",
        summary: "Migrated nightly SQL credit risk models to incremental dbt on Snowflake.",
        metrics: ["Cut warehouse runtime by 42%"],
        extraNotes: "Directly relevant to high-volume fintech analytics engineering.",
        skills: ["SQL", "dbt", "Snowflake"],
      },
    ],
    tailoredResume: {
      summary: "Analytics Engineer scaling SQL, Python, dbt, and Snowflake models for fintech teams.",
      skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Rust"],
      experience: [
        {
          id: "exp-1",
          title: "Tampered VP Title",
          company: "Tampered Corp",
          bullets: [
            "Architected incremental dbt models on Snowflake, cutting report runtime by 42%.",
          ],
        },
      ],
      education: [
        {
          id: "edu-1",
          school: "Tampered University",
          degree: "PhD",
          field: "Physics",
          startDate: "2010",
          endDate: "2015",
        },
      ],
    },
  });

  const chromeOrigin = "chrome-extension://abcdefghijklmnop";
  const res = await handlePostExtensionPendingTailoredCv(
    new NextRequest("http://localhost:3000/api/extension/pending-tailored-cv", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token.plaintext}`,
        Origin: chromeOrigin,
      },
      body: JSON.stringify({
        rawOutput: rawWebAiOutput,
        sourceProvider: "gemini",
        baseProfileId: baseResumeId,
        selectedKeywords: ["dbt", "Snowflake"],
        job: {
          title: "Senior Analytics Engineer",
          company: "Kavak",
          url: "https://boards.greenhouse.io/kavak/jobs/98765",
        },
      }),
    }),
    { supabase: serviceClient as never }
  );

  assert.equal(res.status, 201);
  const body = (await res.json()) as {
    ok: boolean;
    saved: boolean;
    needsSlotSelection: boolean;
    savedProfile: CloudResumeProfile;
    profiles: CloudResumeProfile[];
    activeProfileId: string;
    profileSynced: boolean;
    savedMemories: Array<{ id: string; status: string; title: string | null }>;
    memoryCount: number;
    reviewUrl: string;
  };

  assert.equal(body.ok, true);
  assert.equal(body.saved, true);
  assert.equal(body.needsSlotSelection, false);
  assert.equal(body.profileSynced, true);
  assert.equal(body.profiles.length, 2);
  assert.equal(body.activeProfileId, body.savedProfile.id);
  assert.equal(body.savedProfile.isActive, true);
  assert.equal(body.savedProfile.name, "Senior Analytics Engineer — Kavak");
  // Base style profile preserved
  assert.equal(body.savedProfile.styleProfile?.headingStyle, "uppercase-rule");
  assert.equal(body.savedProfile.styleProfile?.spacingDensity, "relaxed");
  // Locked fields preserved & ticked keywords allowed while unticked Rust stripped
  assert.equal(body.savedProfile.structuredContent?.contact.fullName, "Sofía Hernández");
  assert.equal(body.savedProfile.structuredContent?.experience[0].company, "Konfío");
  assert.equal(body.savedProfile.structuredContent?.experience[0].title, "Data Analyst");
  assert.equal(body.savedProfile.structuredContent?.education[0].school, "ITAM");
  assert.ok(body.savedProfile.structuredContent?.skills.includes("dbt"));
  assert.ok(body.savedProfile.structuredContent?.skills.includes("Snowflake"));
  assert.equal(body.savedProfile.structuredContent?.skills.includes("Rust"), false);

  // Candidate Profile synced without clobbering PII / Citizenship / Language Proficiency
  const profileRow = store.tables.profiles.find((p) => p.user_id === alice.id)!;
  assert.equal(profileRow.synced_resume_id, body.savedProfile.id);
  assert.deepEqual(profileRow.phone_encrypted, encryptedPhone);
  assert.equal(profileRow.primary_citizenship, "MX");
  assert.deepEqual(profileRow.languages_json, candidateLanguages);

  // Experience Story persisted directly as verified in Career Memory
  assert.equal(body.memoryCount, 1);
  assert.equal(body.savedMemories.length, 1);
  assert.equal(body.savedMemories[0].status, "verified");
  assert.equal(store.tables.career_memories.length, 1);
  assert.equal(store.tables.career_memories[0].status, "verified");

  // ZERO rows left in pending_tailored_cvs (no Yes/No banner!)
  assert.equal(store.tables.pending_tailored_cvs.length, 0);

  // reviewUrl points directly to the editable PDF Review & Apply page
  assert.match(body.reviewUrl, /\/cv-customizer\?/);
  assert.ok(body.reviewUrl.includes(`profileId=${encodeURIComponent(body.savedProfile.id)}`));
  assert.ok(body.reviewUrl.includes("review=tailored"));
  assert.ok(body.reviewUrl.includes("boards.greenhouse.io"));
});

test("Ticket #122 Slice 2b: Browser Extension upload when 5/5 Resume Profile slots are full returns 409 slot-picker payload without mutating profiles, then finalizes on slot selection and returns reviewUrl", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-full122@flowfru.test",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole();

  const token = generateExtensionToken();
  await serviceClient.from("extension_tokens").insert({
    user_id: alice.id,
    label: "Firefox Right Drawer",
    token_hash: token.hash,
    token_prefix: token.prefix,
  });

  const baseStructured = makeWeakBulletStructuredResume();
  const slotIds: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const inserted = await serviceClient
      .from("resume_profiles")
      .insert({
        user_id: alice.id,
        name: `Resume Slot ${i}`,
        target_role: `Role ${i}`,
        content: `# Sofía Hernández\nSlot ${i}`,
        structured_content: baseStructured as never,
        parsed_skills: baseStructured.skills,
        is_active: i === 1,
      })
      .select("id")
      .single();
    slotIds.push(inserted.data!.id);
  }

  const rawWebAiOutput = JSON.stringify({
    assistantReply: "Tailored for Nubank.",
    newCareerMemories: [
      {
        kind: "experience_story",
        title: "Automated Reconciliation Pipeline",
        linkedCompany: "Konfío",
        linkedRole: "Data Analyst",
        summary: "Built Python reconciliation checks for payment batches.",
        metrics: ["Saved 6 hours weekly"],
        skills: ["Python", "SQL"],
      },
    ],
    tailoredResume: {
      summary: "Staff Data Analyst tailored for Nubank fintech operations.",
      skills: ["SQL", "Python", "Power BI"],
    },
  });

  const res = await handlePostExtensionPendingTailoredCv(
    new NextRequest("http://localhost:3000/api/extension/pending-tailored-cv", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token.plaintext}`,
        Origin: "moz-extension://550e8400-e29b-41d4-a716-446655440000",
      },
      body: JSON.stringify({
        rawOutput: rawWebAiOutput,
        sourceProvider: "claude",
        baseProfileId: slotIds[0],
        job: {
          title: "Staff Data Analyst",
          company: "Nubank",
          url: "https://boards.greenhouse.io/nubank/jobs/12345",
        },
      }),
    }),
    { supabase: serviceClient as never }
  );

  assert.equal(res.status, 409);
  const body = (await res.json()) as {
    ok: boolean;
    code: string;
    needsSlotSelection: boolean;
    maxProfiles: number;
    profiles: CloudResumeProfile[];
    activeProfileId: string;
    pending: { id: string; suggestedName: string };
    reviewUrl: string;
  };
  assert.equal(body.code, "RESUME_PROFILE_LIMIT_REACHED");
  assert.equal(body.needsSlotSelection, true);
  assert.equal(body.maxProfiles, 5);
  assert.equal(body.profiles.length, 5);
  assert.equal(body.activeProfileId, slotIds[0]);
  assert.ok(body.pending?.id);

  // Nothing mutated yet in resume_profiles or career_memories
  assert.equal(store.tables.resume_profiles.length, 5);
  assert.equal(store.tables.career_memories.length, 0);
  assert.equal(store.tables.pending_tailored_cvs.length, 1);

  // GET /api/pending-tailored-cv includes profiles so the 5-slot picker can render directly
  const getRes = await handleGetPendingTailoredCv(
    new Request("http://localhost:3000/api/pending-tailored-cv"),
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(getRes.status, 200);
  const getBody = (await getRes.json()) as {
    pending: { id: string } | null;
    profiles?: CloudResumeProfile[];
    activeProfileId?: string | null;
  };
  assert.equal(getBody.pending?.id, body.pending.id);
  assert.equal(getBody.profiles?.length, 5);
  assert.equal(getBody.activeProfileId, slotIds[0]);

  // Candidate picks slot 4 -> finalizes overwrite, syncs profile, persists memory, clears pending, returns reviewUrl
  const chosenSlotId = slotIds[3];
  const acceptRes = await handleAcceptPendingTailoredCv(
    new Request(`http://localhost:3000/api/pending-tailored-cv/${body.pending.id}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrideProfileId: chosenSlotId }),
    }),
    body.pending.id,
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(acceptRes.status, 200);
  const acceptBody = (await acceptRes.json()) as {
    accepted: boolean;
    overriddenProfileId: string;
    savedProfile: CloudResumeProfile;
    savedMemories: Array<{ status: string }>;
    reviewUrl: string;
  };
  assert.equal(acceptBody.accepted, true);
  assert.equal(acceptBody.overriddenProfileId, chosenSlotId);
  assert.equal(acceptBody.savedProfile.id, chosenSlotId);
  assert.equal(acceptBody.savedMemories.length, 1);
  assert.equal(acceptBody.savedMemories[0].status, "verified");
  assert.equal(store.tables.pending_tailored_cvs.length, 0);
  assert.match(acceptBody.reviewUrl, /\/cv-customizer\?/);
  assert.ok(acceptBody.reviewUrl.includes(`profileId=${encodeURIComponent(chosenSlotId)}`));
  assert.ok(acceptBody.reviewUrl.includes("review=tailored"));
});

test("Ticket #122 Slice 3: PendingTailoredCvPrompt removes the main-page Yes/No confirmation banner and renders ONLY the 5-slot overwrite picker when all 5 Resume Profile slots are full", () => {
  const samplePending: PendingTailoredCvRecord = {
    id: "pending-5-slots",
    baseResumeProfileId: "slot-1",
    sourceProvider: "gemini",
    jobPostingId: "job-kavak-122",
    jobTitle: "Senior Analytics Engineer",
    jobCompany: "Kavak",
    suggestedName: "Senior Analytics Engineer — Kavak",
    targetRole: "Senior Analytics Engineer",
    tailoredResume: makeWeakBulletStructuredResume(),
    tailoredMarkdown: "# Sofía Hernández",
    newCareerMemories: [],
    assistantReply: "Tailored for Kavak.",
    resumeChanges: [],
    warnings: [],
    createdAt: "2026-12-20T12:00:00.000Z",
    updatedAt: "2026-12-20T12:00:00.000Z",
  };

  // 1. Null pending -> empty markup
  const emptyHtml = renderToStaticMarkup(
    React.createElement(PendingTailoredCvPrompt, {
      initialPending: null,
      disableAutoDetect: true,
    })
  );
  assert.equal(emptyHtml, "");

  // 2. When 5/5 slots are full -> opens CvSlotReplacementModal directly (NO Yes/No banner!)
  const fiveProfiles = Array.from({ length: 5 }, (_, i) =>
    makeCloudProfile({
      id: `slot-${i + 1}`,
      name: `Resume Slot ${i + 1}`,
      targetRole: `Role ${i + 1}`,
      isActive: i === 0,
    })
  );

  const slotPickerHtml = renderToStaticMarkup(
    React.createElement(PendingTailoredCvPrompt, {
      initialPending: samplePending,
      initialProfiles: fiveProfiles,
      initialActiveProfileId: "slot-1",
      disableAutoDetect: true,
    })
  );

  assert.match(slotPickerHtml, /Replace an Existing Resume Profile/);
  assert.match(slotPickerHtml, /Senior Analytics Engineer — Kavak/);
  assert.match(slotPickerHtml, /Resume Slot 1/);
  assert.match(slotPickerHtml, /Resume Slot 5/);
  assert.match(slotPickerHtml, /Replace Selected CV/);
  // Must NEVER render the legacy main-page Yes/No confirmation banner
  assert.doesNotMatch(slotPickerHtml, />\s*Yes\s*</);
  assert.doesNotMatch(slotPickerHtml, />\s*No\s*</);
  assert.doesNotMatch(slotPickerHtml, /Make this your.*Active Resume/i);

  // 3. Even if initialPending is present with < 5 profiles, never renders a Yes/No banner
  const underCapHtml = renderToStaticMarkup(
    React.createElement(PendingTailoredCvPrompt, {
      initialPending: samplePending,
      initialProfiles: fiveProfiles.slice(0, 2),
      initialActiveProfileId: "slot-1",
      disableAutoDetect: true,
    })
  );
  assert.doesNotMatch(underCapHtml, />\s*Yes\s*</);
  assert.doesNotMatch(underCapHtml, />\s*No\s*</);
  assert.doesNotMatch(underCapHtml, /Make this your.*Active Resume/i);
});

test("Ticket #122 Slice 4: Extension uploadPendingTailoredCv and background controller handle direct 201 auto-save (< 5 slots) with job.url -> reviewUrl AND 409 slot-selection payload (5/5 full)", async () => {
  const { createBackgroundController } = await import(
    "../extension/lib/background-controller.js"
  );
  const { saveConsentState } = await import("../extension/lib/storage.js");
  const { handleGetExtensionHealth } = await import(
    "../src/lib/extension-api-handler"
  );

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "ext-slice4@flowfru.test",
    createPublicUser: true,
  });
  const serviceClient = store.asServiceRole();
  const token = generateExtensionToken();
  await serviceClient.from("extension_tokens").insert({
    user_id: user.id,
    label: "Chrome Extension",
    token_hash: token.hash,
    token_prefix: token.prefix,
  });

  const baseStructured = makeWeakBulletStructuredResume();
  const baseInsert = await serviceClient
    .from("resume_profiles")
    .insert({
      user_id: user.id,
      name: "Master CV",
      target_role: "Data Analyst",
      content: "# Sofía Hernández",
      structured_content: baseStructured as never,
      parsed_skills: baseStructured.skills,
      is_active: true,
    })
    .select("id")
    .single();
  const baseProfileId = baseInsert.data!.id;

  const localData = new Map<string, unknown>();
  const sessionData = new Map<string, unknown>();
  const makeArea = (m: Map<string, unknown>, withAccess = false) => ({
    async get(keys?: string | string[] | null) {
      if (!keys) return Object.fromEntries(m.entries());
      if (typeof keys === "string") return m.has(keys) ? { [keys]: m.get(keys) } : {};
      const out: Record<string, unknown> = {};
      for (const k of keys) if (m.has(k)) out[k] = m.get(k);
      return out;
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) m.set(k, v);
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) m.delete(k);
    },
    async clear() {
      m.clear();
    },
    ...(withAccess ? { setAccessLevel: async () => {} } : {}),
  });

  const createdTabs: Array<{ id: number; url: string; active: boolean; status: string }> = [];
  let nextTabId = 400;
  const chromeApi: any = {
    storage: {
      local: makeArea(localData, false),
      session: makeArea(sessionData, true),
    },
    tabs: {
      create: async ({ url, active = true }: { url: string; active?: boolean }) => {
        const tab = { id: nextTabId++, url, active, status: "loading" };
        createdTabs.push(tab);
        return { ...tab };
      },
      query: async () => [...createdTabs],
    },
  };

  const flowFruOrigin = "http://localhost:3000";
  const extOrigin = "chrome-extension://abcdefghijklmnop";
  const fetchImpl = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const req = new NextRequest(url, {
      method: init?.method || "GET",
      headers: {
        ...(init?.headers as Record<string, string>),
        origin: extOrigin,
      },
      body: init?.body as string | undefined,
    });
    if (url.endsWith("/api/extension/health")) {
      return handleGetExtensionHealth(req, { supabase: serviceClient as never });
    }
    if (url.endsWith("/api/extension/pending-tailored-cv")) {
      return handlePostExtensionPendingTailoredCv(req, {
        supabase: serviceClient as never,
      });
    }
    return new Response("{}", { status: 404 });
  };

  const controller = createBackgroundController({ chromeApi, fetchImpl });
  await saveConsentState(chromeApi, { consentAccepted: true, eeoAutofillOptIn: false });
  const conn = await controller.handleMessage({
    type: "CONNECT_TOKEN",
    payload: { appBaseUrl: flowFruOrigin, token: token.plaintext },
  });
  assert.equal(conn.ok, true);

  // Launch Web AI prompt with job.url preserved in RAM session
  const launch = await controller.handleMessage(
    {
      type: "LAUNCH_WEB_AI_PROMPT",
      payload: {
        requestId: "req-122-1",
        provider: "gemini",
        prompt: "Tailor CV",
        depth: "quick",
        baseProfileId,
        selectedKeywords: ["dbt"],
        job: {
          title: "Senior Analytics Engineer",
          company: "Kavak",
          url: "https://boards.greenhouse.io/kavak/jobs/98765",
        },
      },
    },
    { url: `${flowFruOrigin}/dashboard`, tab: { id: 1, url: `${flowFruOrigin}/dashboard` } }
  );
  assert.equal(launch.ok, true);
  const aiTab = createdTabs[0];

  // 1. Upload with < 5 slots -> direct DB save, reviewUrl includes profileId + jobUrl
  const uploadRes = await controller.handleMessage(
    {
      type: "UPLOAD_PENDING_TAILORED_CV",
      payload: {
        tabId: aiTab.id,
        rawOutput: JSON.stringify({
          assistantReply: "Tailored for Kavak.",
          newCareerMemories: [],
          tailoredResume: {
            summary: "Analytics Engineer using SQL, Python, and dbt.",
            skills: ["SQL", "Python", "Power BI", "dbt"],
          },
        }),
        sourceProvider: "gemini",
        sourceUrl: aiTab.url,
      },
    },
    { tab: { id: aiTab.id, url: aiTab.url } }
  );

  assert.equal(uploadRes.ok, true);
  assert.equal(uploadRes.saved, true);
  assert.equal(uploadRes.needsSlotSelection, false);
  assert.ok(uploadRes.savedProfile?.id);
  assert.ok(uploadRes.reviewUrl?.includes("/cv-customizer?"));
  assert.ok(uploadRes.reviewUrl?.includes("boards.greenhouse.io"));
  assert.equal(store.tables.pending_tailored_cvs.length, 0);

  // 2. Fill remaining 3 slots to hit 5/5 -> next upload returns ok: true, needsSlotSelection: true
  for (let i = 3; i <= 5; i++) {
    await serviceClient.from("resume_profiles").insert({
      user_id: user.id,
      name: `Extra Slot ${i}`,
      target_role: `Role ${i}`,
      content: `# Slot ${i}`,
      structured_content: baseStructured as never,
      parsed_skills: baseStructured.skills,
      is_active: false,
    });
  }

  const fullUploadRes = await controller.handleMessage(
    {
      type: "UPLOAD_PENDING_TAILORED_CV",
      payload: {
        tabId: aiTab.id,
        rawOutput: JSON.stringify({
          assistantReply: "Another tailored CV.",
          newCareerMemories: [],
          tailoredResume: {
            summary: "Staff Analytics Engineer tailored for Kavak.",
            skills: ["SQL", "Python", "Power BI", "dbt"],
          },
        }),
        sourceProvider: "gemini",
        sourceUrl: aiTab.url,
      },
    },
    { tab: { id: aiTab.id, url: aiTab.url } }
  );

  assert.equal(fullUploadRes.ok, true);
  assert.equal(fullUploadRes.saved, false);
  assert.equal(fullUploadRes.needsSlotSelection, true);
  assert.equal(fullUploadRes.code, "RESUME_PROFILE_LIMIT_REACHED");
  assert.equal(fullUploadRes.profiles?.length, 5);
  assert.ok(fullUploadRes.pending?.id);
  assert.equal(store.tables.resume_profiles.length, 5);
  assert.equal(store.tables.pending_tailored_cvs.length, 1);
});

test("Ticket #122 Slice 5a: PdfReviewAndApplyView renders editable US Letter PDF with diff review, consolidated PdfExportBar, Make Primary, Update to Profile, primary Apply link, and hides AI Tweak Chat unless AI Connection is configured", async () => {
  const mod = await import("../src/components/cv/PdfReviewAndApplyView");
  const { PdfReviewAndApplyView, computeTailoredDiffEntries } = mod;

  const baseStructured = makeWeakBulletStructuredResume();
  const tailoredStructured: StructuredResumeContent = {
    ...baseStructured,
    summary:
      "Senior Analytics Engineer scaling SQL, Python, dbt, and Snowflake platforms for fintech leaders.",
    skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake"],
    experience: [
      {
        ...baseStructured.experience[0],
        bullets: [
          "Architected incremental dbt models on Snowflake, cutting credit risk reporting runtime by 42%.",
          "Automated finance reconciliation pipelines in Python and SQL, eliminating 6 hours of weekly manual work.",
        ],
      },
    ],
  };

  const diffEntries = computeTailoredDiffEntries(baseStructured, tailoredStructured);
  assert.ok(diffEntries.length >= 2, "Must compute diff entries for changed summary/bullets");

  const profile = makeCloudProfile({
    id: "saved-tailored-1",
    name: "Senior Analytics Engineer — Kavak",
    targetRole: "Senior Analytics Engineer",
    structuredContent: tailoredStructured,
    parsedSkills: tailoredStructured.skills,
  });
  const job = makeTargetJob();

  // 1. Disconnected (no AI Connection) -> AI Tweak Chat MUST be completely hidden
  const disconnectedHtml = renderToStaticMarkup(
    React.createElement(PdfReviewAndApplyView, {
      profile,
      job,
      tailoredStructured,
      tailoredMarkdown: "# Sofía Hernández\nSenior Analytics Engineer",
      diffEntries,
      isPrimary: false,
      isAiConnected: false,
      onStructuredChange: () => {},
      onMakePrimary: () => {},
      onUpdateToProfile: () => {},
    })
  );

  // Consolidated PdfExportBar from #119 (sans-serif filename input, 3 presets, Download PDF, no Custom)
  assert.ok(disconnectedHtml.includes('data-testid="pdf-filename-input"'));
  assert.match(disconnectedHtml, /data-testid="pdf-filename-input"[^>]*font-sans/);
  assert.doesNotMatch(disconnectedHtml, /data-testid="pdf-filename-input"[^>]*font-mono/);
  assert.ok(disconnectedHtml.includes('data-testid="pdf-filename-preset-name-role"'));
  assert.ok(disconnectedHtml.includes('data-testid="pdf-filename-preset-name-company-role"'));
  assert.ok(disconnectedHtml.includes('data-testid="pdf-filename-preset-name-resume"'));
  assert.equal(disconnectedHtml.includes('data-testid="pdf-filename-preset-custom"'), false);
  assert.ok(disconnectedHtml.includes("Download PDF"));

  // Editable US Letter PDF (inline contentEditable enabled, NOT read-only)
  assert.ok(disconnectedHtml.includes('contenteditable="true"') || disconnectedHtml.includes('contentEditable="true"'));
  assert.doesNotMatch(disconnectedHtml, /Read-only US Letter preview/i);

  // What Changed review summary visible
  assert.match(disconnectedHtml, /What Changed/i);

  // Make Primary, Update to Profile, and primary Apply link to employer URL
  assert.ok(disconnectedHtml.includes('data-testid="pdf-review-make-primary"'));
  assert.match(disconnectedHtml, /Make Primary/);
  assert.ok(disconnectedHtml.includes('data-testid="pdf-review-update-profile"'));
  assert.match(disconnectedHtml, /Update to Profile/);
  assert.ok(disconnectedHtml.includes('data-testid="pdf-review-apply"'));
  assert.ok(disconnectedHtml.includes(`href="${job.url}"`));
  assert.ok(disconnectedHtml.includes('target="_blank"'));

  // Redundant duplicate-save CTA removed
  assert.doesNotMatch(disconnectedHtml, /Use this CV for this job/i);

  // AI Tweak Chat MUST be completely hidden when no AI Connection is configured
  assert.doesNotMatch(disconnectedHtml, /AI Tweak Chat/i);
  assert.doesNotMatch(disconnectedHtml, /AI-editable sections in chat/i);
  assert.doesNotMatch(disconnectedHtml, /Connect AI to continue AI Tweak Chat/i);

  // 2. Connected (AI Connection configured) -> AI Tweak Chat IS rendered
  const connectedHtml = renderToStaticMarkup(
    React.createElement(PdfReviewAndApplyView, {
      profile,
      job,
      tailoredStructured,
      tailoredMarkdown: "# Sofía Hernández\nSenior Analytics Engineer",
      diffEntries,
      isPrimary: true,
      isAiConnected: true,
      selectedSections: ["summary", "skills", "experience", "projects"],
      chatMessages: [],
      onToggleSection: () => {},
      onSendTweak: () => {},
      onStructuredChange: () => {},
      onMakePrimary: () => {},
      onUpdateToProfile: () => {},
    })
  );

  assert.match(connectedHtml, /AI Tweak Chat/);
  assert.ok(connectedHtml.includes('aria-label="AI Tweak Chat instruction"'));
});

test("Ticket #122 Slice 5b: Inline JSON paste in TailoringSessionDrawer (< 5 slots and 5/5 slot picker) saves directly and lands immediately on editable PDF Review & Apply with AI Tweak Chat hidden when disconnected", async () => {
  const { act } = React;
  // @ts-expect-error @types/react-dom is not installed in devDependencies
  const { createRoot } = await import("react-dom/client");
  const { handleCreateResumeProfile } = await import(
    "../src/lib/resume-profiles-handler"
  );
  const { handleImportWebAiOutput } = await import(
    "../src/lib/web-ai-import-handler"
  );
  const { resetByokStatusCacheForTests } = await import(
    "../src/lib/llm/byok-client"
  );
  const { createEmptyByokStatus } = await import("../src/lib/llm/types");

  const prevFetch = globalThis.fetch;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevHTMLElement = (globalThis as { HTMLElement?: unknown }).HTMLElement;
  const prevNavigator = globalThis.navigator;
  const prevActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;

  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetByokStatusCacheForTests();

  class FakeNode {
    nodeType: number;
    nodeName: string;
    tagName: string;
    childNodes: FakeNode[] = [];
    parentNode: FakeNode | null = null;
    ownerDocument: FakeDocument | null = null;
    textContentValue = "";
    style: Record<string, string> = {};
    attributes = new Map<string, string>();
    disabled = false;
    value = "";
    checked = false;
    type = "";
    htmlFor = "";
    className = "";
    id = "";
    href = "";

    constructor(nodeType: number, nodeName: string) {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      this.tagName = nodeName;
    }
    get textContent(): string {
      if (this.nodeType === 3) return this.textContentValue;
      if (this.childNodes.length === 0) return this.textContentValue;
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(v: string) {
      this.textContentValue = String(v ?? "");
      if (this.nodeType === 1) this.childNodes = [];
    }
    get nodeValue(): string {
      return this.textContentValue;
    }
    set nodeValue(v: string) {
      this.textContentValue = String(v ?? "");
    }
    appendChild(child: FakeNode): FakeNode {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child: FakeNode, ref: FakeNode | null): FakeNode {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child: FakeNode): FakeNode {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    setAttribute(name: string, val: string) {
      this.attributes.set(name, String(val));
      if (name === "disabled") this.disabled = true;
      if (name === "id") this.id = String(val);
      if (name === "href") this.href = String(val);
    }
    removeAttribute(name: string) {
      this.attributes.delete(name);
      if (name === "disabled") this.disabled = false;
    }
    getAttribute(name: string): string | null {
      return this.attributes.get(name) ?? null;
    }
    hasAttribute(name: string): boolean {
      return this.attributes.has(name);
    }
    addEventListener() {}
    removeEventListener() {}
    focus() {}
    scrollIntoView() {}
    get options(): FakeNode[] {
      return this.querySelectorAll("option");
    }
    querySelectorAll(tag: string): FakeNode[] {
      const target = tag.toUpperCase();
      const out: FakeNode[] = [];
      const walk = (n: FakeNode) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1 && c.nodeName === target) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }

  class FakeDocument extends FakeNode {
    body: FakeNode;
    activeElement: FakeNode | null = null;
    constructor() {
      super(9, "#document");
      this.body = new FakeNode(1, "BODY");
      this.body.ownerDocument = this;
      this.appendChild(this.body);
    }
    createElement(tag: string): FakeNode {
      const el = new FakeNode(1, tag.toUpperCase());
      el.ownerDocument = this;
      return el;
    }
    createElementNS(_ns: string, tag: string): FakeNode {
      return this.createElement(tag);
    }
    createTextNode(text: string): FakeNode {
      const t = new FakeNode(3, "#text");
      t.ownerDocument = this;
      t.textContentValue = text;
      return t;
    }
    createComment(): FakeNode {
      const c = new FakeNode(8, "#comment");
      c.ownerDocument = this;
      return c;
    }
  }

  const fakeDoc = new FakeDocument();
  const eventTarget = new EventTarget();
  const storageMap = new Map<string, string>();
  const fakeWindow = {
    document: fakeDoc,
    HTMLIFrameElement: class {},
    location: { origin: "https://flowfru.com", pathname: "/dashboard", search: "" },
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
    },
    addEventListener: eventTarget.addEventListener.bind(eventTarget),
    removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
    dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
    postMessage: () => {},
    open: () => null,
  };

  (globalThis as unknown as { document: unknown }).document = fakeDoc;
  (globalThis as unknown as { window: unknown }).window = fakeWindow;
  (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = FakeNode;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async () => {} } },
  });

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "drawer122@flowfru.mx",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);
  const baseStructured = makeWeakBulletStructuredResume();
  const job = makeTargetJob();

  const seedRes = await handleCreateResumeProfile(
    new NextRequest("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Base Analyst CV",
        targetRole: "Data Analyst",
        structuredContent: baseStructured,
        isActive: true,
      }),
    }),
    { supabase }
  );
  const seeded = await seedRes.json();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/byok")) {
      return new Response(JSON.stringify(createEmptyByokStatus()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/web-ai/import")) {
      return handleImportWebAiOutput(
        new NextRequest("http://localhost:3000/api/web-ai/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: String(init?.body ?? "{}"),
        }),
        { supabase }
      );
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const getReactProps = (node: FakeNode): Record<string, unknown> => {
    const key = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
    return key
      ? ((node as unknown as Record<string, Record<string, unknown>>)[key] ?? {})
      : {};
  };

  try {
    const container = fakeDoc.createElement("div");
    fakeDoc.body.appendChild(container);
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(
        React.createElement(TailoringSessionDrawer, {
          isOpen: true,
          job,
          profiles: [seeded.profile],
          activeProfile: seeded.profile,
          careerMemories: [],
          onClose: () => {},
        })
      );
    });

    // Select Quick Rewrite + None of these apply + launch prompt to reveal inline paste
    const quickBtn = fakeDoc.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Quick Rewrite"));
    assert.ok(quickBtn);
    await act(async () => {
      (getReactProps(quickBtn).onClick as () => void)();
    });

    const noneCheckbox = fakeDoc.body
      .querySelectorAll("input")
      .find((inp) => inp.parentNode?.textContent.includes("None of these apply"));
    assert.ok(noneCheckbox);
    await act(async () => {
      (getReactProps(noneCheckbox).onChange as (e: { target: { checked: boolean } }) => void)({
        target: { checked: true },
      });
    });

    const promptBtn = fakeDoc.body
      .querySelectorAll("button")
      .find((b) => b.textContent.trim() === "Prompt Your AI");
    assert.ok(promptBtn);
    await act(async () => {
      (getReactProps(promptBtn).onClick as () => void)();
      await new Promise((r) => setTimeout(r, 1580));
    });

    const pasteTextarea = fakeDoc.body
      .querySelectorAll("textarea")
      .find((t) => t.id === "tailoring-inline-paste-json");
    assert.ok(pasteTextarea);

    await act(async () => {
      (getReactProps(pasteTextarea).onChange as (e: { target: { value: string } }) => void)({
        target: {
          value: JSON.stringify({
            assistantReply: "Tailored summary and skills for Kavak.",
            newCareerMemories: [],
            tailoredResume: {
              summary:
                "Senior Analytics Engineer building SQL and Python pipelines for fintech.",
              skills: ["SQL", "Python", "Power BI"],
            },
          }),
        },
      });
    });

    const saveBtn = fakeDoc.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Save Tailored CV & Memories"));
    assert.ok(saveBtn);
    await act(async () => {
      (getReactProps(saveBtn).onClick as () => void)();
      await new Promise((r) => setTimeout(r, 60));
    });

    // Now on Stage 2: editable PDF Review & Apply!
    const bodyText = fakeDoc.body.textContent;
    assert.ok(bodyText.includes("Download PDF"), "PDF Review & Apply must show Download PDF");
    assert.ok(bodyText.includes("Name - Company - Role"), "Must reuse PdfExportBar naming presets");
    assert.ok(bodyText.includes("Make Primary"), "Must render Make Primary action");
    assert.ok(bodyText.includes("Update to Profile"), "Must render Update to Profile action");
    assert.doesNotMatch(bodyText, /Use this CV for this job/i, "Redundant duplicate-save CTA must be removed");
    assert.doesNotMatch(bodyText, /AI Tweak Chat/i, "AI Tweak Chat must be hidden when no AI Connection is configured");

    const applyAnchor = fakeDoc.body
      .querySelectorAll("a")
      .find((a) => a.getAttribute("data-testid") === "pdf-review-apply");
    assert.ok(applyAnchor, "Primary Apply link must render");
    assert.equal(applyAnchor.getAttribute("href"), job.url);

    await act(async () => {
      root.unmount();
    });
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as unknown as { document: unknown }).document = prevDocument;
    (globalThis as unknown as { window: unknown }).window = prevWindow;
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = prevHTMLElement;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: prevNavigator,
    });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    resetByokStatusCacheForTests();
  }
});

test("Ticket #122 Slice 5c: ResumeProfileManager renders PDF Review & Apply view directly when initialReviewMode is true (arriving from Browser Extension auto-upload)", async () => {
  const { ResumeProfileManager } = await import(
    "../src/components/cv/ResumeProfileManager"
  );
  const profile = makeCloudProfile({
    id: "ext-saved-1",
    name: "Senior Analytics Engineer — Kavak",
    targetRole: "Senior Analytics Engineer",
  });
  const job = makeTargetJob();

  const html = renderToStaticMarkup(
    React.createElement(ResumeProfileManager, {
      initialProfiles: [profile],
      initialActiveProfileId: profile.id,
      initialSelectedProfileId: profile.id,
      initialReviewMode: true,
      targetJob: job,
    })
  );

  assert.ok(html.includes('data-testid="pdf-filename-input"'));
  assert.ok(html.includes('data-testid="pdf-review-make-primary"'));
  assert.ok(html.includes('data-testid="pdf-review-update-profile"'));
  assert.ok(html.includes('data-testid="pdf-review-apply"'));
  assert.ok(html.includes(`href="${job.url}"`));
  assert.doesNotMatch(html, /AI Tweak Chat/i);
});

test("Ticket #122 Slice 5d: Inline JSON paste in TailoringSessionDrawer when 5/5 Resume Profile slots are full prompts for slot selection before overwriting and landing on PDF Review & Apply", async () => {
  const { act } = React;
  // @ts-expect-error @types/react-dom is not installed in devDependencies
  const { createRoot } = await import("react-dom/client");
  const { handleCreateResumeProfile } = await import(
    "../src/lib/resume-profiles-handler"
  );
  const { handleImportWebAiOutput } = await import(
    "../src/lib/web-ai-import-handler"
  );
  const { resetByokStatusCacheForTests } = await import(
    "../src/lib/llm/byok-client"
  );
  const { createEmptyByokStatus } = await import("../src/lib/llm/types");

  const prevFetch = globalThis.fetch;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevHTMLElement = (globalThis as { HTMLElement?: unknown }).HTMLElement;
  const prevNavigator = globalThis.navigator;
  const prevActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;

  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetByokStatusCacheForTests();

  class FakeNode {
    nodeType: number;
    nodeName: string;
    tagName: string;
    childNodes: FakeNode[] = [];
    parentNode: FakeNode | null = null;
    ownerDocument: FakeDocument | null = null;
    textContentValue = "";
    style: Record<string, string> = {};
    attributes = new Map<string, string>();
    disabled = false;
    value = "";
    checked = false;
    type = "";
    htmlFor = "";
    className = "";
    id = "";
    href = "";
    constructor(nodeType: number, nodeName: string) {
      this.nodeType = nodeType;
      this.nodeName = nodeName;
      this.tagName = nodeName;
    }
    get textContent(): string {
      if (this.nodeType === 3) return this.textContentValue;
      if (this.childNodes.length === 0) return this.textContentValue;
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(v: string) {
      this.textContentValue = String(v ?? "");
      if (this.nodeType === 1) this.childNodes = [];
    }
    get nodeValue(): string {
      return this.textContentValue;
    }
    set nodeValue(v: string) {
      this.textContentValue = String(v ?? "");
    }
    appendChild(child: FakeNode): FakeNode {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child: FakeNode, ref: FakeNode | null): FakeNode {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child: FakeNode): FakeNode {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    setAttribute(name: string, val: string) {
      this.attributes.set(name, String(val));
      if (name === "disabled") this.disabled = true;
      if (name === "id") this.id = String(val);
      if (name === "href") this.href = String(val);
    }
    removeAttribute(name: string) {
      this.attributes.delete(name);
      if (name === "disabled") this.disabled = false;
    }
    getAttribute(name: string): string | null {
      return this.attributes.get(name) ?? null;
    }
    hasAttribute(name: string): boolean {
      return this.attributes.has(name);
    }
    addEventListener() {}
    removeEventListener() {}
    focus() {}
    scrollIntoView() {}
    get options(): FakeNode[] {
      return this.querySelectorAll("option");
    }
    querySelectorAll(tag: string): FakeNode[] {
      const target = tag.toUpperCase();
      const out: FakeNode[] = [];
      const walk = (n: FakeNode) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1 && c.nodeName === target) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
  }

  class FakeDocument extends FakeNode {
    body: FakeNode;
    activeElement: FakeNode | null = null;
    constructor() {
      super(9, "#document");
      this.body = new FakeNode(1, "BODY");
      this.body.ownerDocument = this;
      this.appendChild(this.body);
    }
    createElement(tag: string): FakeNode {
      const el = new FakeNode(1, tag.toUpperCase());
      el.ownerDocument = this;
      return el;
    }
    createElementNS(_ns: string, tag: string): FakeNode {
      return this.createElement(tag);
    }
    createTextNode(text: string): FakeNode {
      const t = new FakeNode(3, "#text");
      t.ownerDocument = this;
      t.textContentValue = text;
      return t;
    }
    createComment(): FakeNode {
      const c = new FakeNode(8, "#comment");
      c.ownerDocument = this;
      return c;
    }
  }

  const fakeDoc = new FakeDocument();
  const eventTarget = new EventTarget();
  const fakeWindow = {
    document: fakeDoc,
    HTMLIFrameElement: class {},
    location: { origin: "https://flowfru.com", pathname: "/dashboard", search: "" },
    localStorage: { getItem: () => null, setItem: () => {} },
    addEventListener: eventTarget.addEventListener.bind(eventTarget),
    removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
    dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
    postMessage: () => {},
    open: () => null,
  };
  (globalThis as unknown as { document: unknown }).document = fakeDoc;
  (globalThis as unknown as { window: unknown }).window = fakeWindow;
  (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = FakeNode;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async () => {} } },
  });

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "drawer5slots@flowfru.mx",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);
  const baseStructured = makeWeakBulletStructuredResume();
  const job = makeTargetJob();

  const seededProfiles: CloudResumeProfile[] = [];
  for (let i = 1; i <= 5; i++) {
    const res = await handleCreateResumeProfile(
      new NextRequest("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `Saved Slot ${i}`,
          targetRole: `Role ${i}`,
          structuredContent: baseStructured,
          isActive: i === 1,
        }),
      }),
      { supabase }
    );
    const data = await res.json();
    seededProfiles.push(data.profile);
  }

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/byok")) {
      return new Response(JSON.stringify(createEmptyByokStatus()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("/api/web-ai/import")) {
      return handleImportWebAiOutput(
        new NextRequest("http://localhost:3000/api/web-ai/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: String(init?.body ?? "{}"),
        }),
        { supabase }
      );
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  const getReactProps = (node: FakeNode): Record<string, unknown> => {
    const key = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
    return key
      ? ((node as unknown as Record<string, Record<string, unknown>>)[key] ?? {})
      : {};
  };

  try {
    const container = fakeDoc.createElement("div");
    fakeDoc.body.appendChild(container);
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(
        React.createElement(TailoringSessionDrawer, {
          isOpen: true,
          job,
          profiles: seededProfiles,
          activeProfile: seededProfiles[0],
          careerMemories: [],
          onClose: () => {},
        })
      );
    });

    // Enable Quick Rewrite + None of these apply + trigger inline paste box
    const quickBtn = fakeDoc.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Quick Rewrite"));
    await act(async () => {
      (getReactProps(quickBtn!).onClick as () => void)();
    });
    const noneCheckbox = fakeDoc.body
      .querySelectorAll("input")
      .find((inp) => inp.parentNode?.textContent.includes("None of these apply"));
    await act(async () => {
      (getReactProps(noneCheckbox!).onChange as (e: { target: { checked: boolean } }) => void)({
        target: { checked: true },
      });
    });
    const promptBtn = fakeDoc.body
      .querySelectorAll("button")
      .find((b) => b.textContent.trim() === "Prompt Your AI");
    await act(async () => {
      (getReactProps(promptBtn!).onClick as () => void)();
      await new Promise((r) => setTimeout(r, 1580));
    });

    const pasteTextarea = fakeDoc.body
      .querySelectorAll("textarea")
      .find((t) => t.id === "tailoring-inline-paste-json");
    assert.ok(pasteTextarea);
    await act(async () => {
      (getReactProps(pasteTextarea).onChange as (e: { target: { value: string } }) => void)({
        target: {
          value: JSON.stringify({
            assistantReply: "Tailored for Kavak.",
            newCareerMemories: [],
            tailoredResume: {
              summary: "Analytics Engineer overwriting slot 3.",
              skills: ["SQL", "Python", "Power BI"],
            },
          }),
        },
      });
    });

    // First click prompts for slot selection (5/5 full) WITHOUT overwriting yet
    const saveBtn = fakeDoc.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Save Tailored CV & Memories"));
    assert.ok(saveBtn);
    await act(async () => {
      (getReactProps(saveBtn).onClick as () => void)();
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(
      fakeDoc.body.textContent.includes("All 5/5 Resume Profile slots are full"),
      "Must prompt to choose a slot when all 5 slots are occupied"
    );
    assert.equal(store.tables.resume_profiles[2].name, "Saved Slot 3");

    // Choose Slot 3 radio and confirm overwrite
    const slot3Radio = fakeDoc.body
      .querySelectorAll("input")
      .find((inp) => inp.parentNode?.textContent.includes("Saved Slot 3"));
    assert.ok(slot3Radio);
    await act(async () => {
      (getReactProps(slot3Radio).onChange as () => void)();
    });

    const replaceBtn = fakeDoc.body
      .querySelectorAll("button")
      .find((b) => b.textContent.includes("Replace Selected Slot & Save"));
    assert.ok(replaceBtn);
    await act(async () => {
      (getReactProps(replaceBtn).onClick as () => void)();
      await new Promise((r) => setTimeout(r, 60));
    });

    // Overwrote slot 3 in place (still 5 rows total) and landed on editable PDF Review & Apply!
    assert.equal(store.tables.resume_profiles.length, 5);
    assert.equal(
      store.tables.resume_profiles.find((r) => r.id === seededProfiles[2].id)?.name,
      "Senior Analytics Engineer — Kavak"
    );
    assert.ok(fakeDoc.body.textContent.includes("Download PDF"));
    assert.ok(fakeDoc.body.textContent.includes("Make Primary"));
    assert.ok(fakeDoc.body.textContent.includes("Update to Profile"));
    assert.doesNotMatch(fakeDoc.body.textContent, /AI Tweak Chat/i);

    await act(async () => {
      root.unmount();
    });
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as unknown as { document: unknown }).document = prevDocument;
    (globalThis as unknown as { window: unknown }).window = prevWindow;
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = prevHTMLElement;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: prevNavigator,
    });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    resetByokStatusCacheForTests();
  }
});
