import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import { generateExtensionToken, handleExtensionOptions } from "../src/lib/extension-auth";
import {
  handleAcceptPendingTailoredCv,
  handleDismissPendingTailoredCv,
  handleGetPendingTailoredCv,
  handlePostExtensionPendingTailoredCv,
} from "../src/lib/pending-tailored-cv-handler";
import {
  acceptPendingTailoredCvClient,
  createPendingTailoredCvDetector,
  PendingTailoredCvApiError,
} from "../src/lib/pending-tailored-cv-client";
import { PendingTailoredCvPrompt } from "../src/components/cv/PendingTailoredCvPrompt";
import { RESUME_PROFILES_CHANGED_EVENT } from "../src/lib/resume-profiles-client";
import type { PendingTailoredCvRecord } from "../src/lib/pending-tailored-cv";
import type { StructuredResumeContent } from "../src/lib/types";

(globalThis as { React?: typeof React }).React = React;

function makeBaseStructuredResume(): StructuredResumeContent {
  return {
    contact: {
      fullName: "Sofía Hernández",
      email: "sofia.hernandez@private.mx",
      phone: "+52 55 9876 5432",
      location: "Polanco, CDMX 11560",
      linkedin: "linkedin.com/in/sofia-hernandez",
      website: "https://sofiahernandez.dev",
    },
    summary: "Data Analyst delivering SQL and Power BI analytics for fintech teams.",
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
          "Built weekly credit risk dashboards in SQL and Power BI for leadership.",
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
        bullets: ["Analyzed 2M transit trips with Python and SQL."],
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

test("Ticket #112 Slice 1: pending_tailored_cvs migration and in-memory store enforce strict per-user RLS (user_id = auth.uid()) and check constraints", async () => {
  // 1. Verify SQL migration exists and enforces RLS + policies + grants
  const migrationPath = path.join(
    process.cwd(),
    "supabase",
    "migrations",
    "20261215000001_pending_tailored_cvs.sql"
  );
  const sql = readFileSync(migrationPath, "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS pending_tailored_cvs/i);
  assert.match(sql, /ALTER TABLE pending_tailored_cvs ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /USING\s*\(\s*user_id\s*=\s*auth\.uid\(\)\s*\)/i);
  assert.match(sql, /WITH CHECK\s*\(\s*user_id\s*=\s*auth\.uid\(\)\s*\)/i);
  assert.match(sql, /REVOKE ALL ON pending_tailored_cvs FROM anon/i);
  assert.match(
    sql,
    /GRANT SELECT,\s*INSERT,\s*UPDATE,\s*DELETE\s+ON pending_tailored_cvs\s+TO authenticated/i
  );

  // 2. Verify in-memory Supabase enforces per-user RLS on pending_tailored_cvs
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-pending@flowfru.test",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob-pending@flowfru.test",
    createPublicUser: true,
  });

  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);
  const anonClient = store.asAnon();

  const insertRes = await aliceClient
    .from("pending_tailored_cvs" as never)
    .insert({
      user_id: alice.id,
      source_provider: "gemini",
      job_title: "Senior Analytics Engineer",
      job_company: "Kavak",
      suggested_name: "Senior Analytics Engineer — Kavak",
      target_role: "Senior Analytics Engineer",
      tailored_resume_json: { summary: "Tailored summary", skills: ["SQL", "dbt"] },
      tailored_markdown: "# Tailored CV",
      new_career_memories_json: [],
    } as never)
    .select("*")
    .single();

  assert.equal(insertRes.error, null);
  assert.ok(insertRes.data);
  const insertedId = (insertRes.data as { id: string }).id;

  // Alice can read her own pending row
  const aliceRead = await aliceClient
    .from("pending_tailored_cvs" as never)
    .select("*");
  assert.equal(aliceRead.error, null);
  assert.equal((aliceRead.data as unknown[])?.length, 1);

  // Bob cannot see, update, delete, or spoof-insert Alice's pending row
  const bobRead = await bobClient
    .from("pending_tailored_cvs" as never)
    .select("*");
  assert.equal(bobRead.error, null);
  assert.equal((bobRead.data as unknown[])?.length, 0);

  const bobDelete = await bobClient
    .from("pending_tailored_cvs" as never)
    .delete()
    .eq("id", insertedId)
    .select("id");
  assert.equal(bobDelete.error, null);
  assert.equal((bobDelete.data as unknown[])?.length, 0);

  const bobSpoof = await bobClient
    .from("pending_tailored_cvs" as never)
    .insert({
      user_id: alice.id,
      suggested_name: "Spoofed",
      tailored_resume_json: {},
      tailored_markdown: "# Spoof",
    } as never);
  assert.equal(bobSpoof.error?.code, "42501");

  // Anon is denied
  const anonRead = await anonClient
    .from("pending_tailored_cvs" as never)
    .select("*");
  assert.equal(anonRead.error?.code, "42501");

  // Check constraint rejects invalid source_provider
  const badProvider = await aliceClient
    .from("pending_tailored_cvs" as never)
    .insert({
      user_id: alice.id,
      source_provider: "unknown-ai",
      suggested_name: "Invalid",
      tailored_resume_json: {},
      tailored_markdown: "# Bad",
    } as never);
  assert.equal(badProvider.error?.code, "23514");
});

test("Ticket #112 Slice 2: POST /api/extension/pending-tailored-cv validates Web AI JSON with bearer auth, preserves locked fields, and stores pending CV without mutating Resume Profiles or Career Memory", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-upload@flowfru.test",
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

  const baseStructured = makeBaseStructuredResume();
  const baseResumeInsert = await serviceClient
    .from("resume_profiles")
    .insert({
      user_id: alice.id,
      name: "Master Data CV",
      target_role: "Data Analyst",
      content: "# Sofía Hernández\nData Analyst",
      structured_content: baseStructured as never,
      parsed_skills: baseStructured.skills,
      is_active: true,
      is_master: true,
    })
    .select("*")
    .single();
  assert.equal(baseResumeInsert.error, null);
  const baseResumeId = baseResumeInsert.data!.id;

  // 1. CORS OPTIONS preflight allows Firefox/Chrome extension origins and rejects arbitrary web origins
  const firefoxOrigin = "moz-extension://550e8400-e29b-41d4-a716-446655440000";
  const optRes = handleExtensionOptions(
    new NextRequest("http://localhost:3000/api/extension/pending-tailored-cv", {
      method: "OPTIONS",
      headers: { Origin: firefoxOrigin },
    })
  );
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get("Access-Control-Allow-Origin"), firefoxOrigin);

  // 2. Unauthenticated request is rejected with 401
  const unauthRes = await handlePostExtensionPendingTailoredCv(
    new NextRequest("http://localhost:3000/api/extension/pending-tailored-cv", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: firefoxOrigin },
      body: JSON.stringify({ rawOutput: "{}" }),
    }),
    { supabase: serviceClient as never }
  );
  assert.equal(unauthRes.status, 401);

  // 3. Payload missing tailoredResume is rejected with 400
  const noResumeRes = await handlePostExtensionPendingTailoredCv(
    new NextRequest("http://localhost:3000/api/extension/pending-tailored-cv", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token.plaintext}`,
        Origin: firefoxOrigin,
      },
      body: JSON.stringify({
        sourceProvider: "claude",
        newCareerMemories: [
          {
            kind: "experience_story",
            title: "Only memory",
            context: "Migrated data",
            actionsAndDecisions: "Used dbt",
            verifiedMetrics: [],
            skills: ["dbt"],
          },
        ],
      }),
    }),
    { supabase: serviceClient as never }
  );
  assert.equal(noResumeRes.status, 400);
  assert.equal(store.tables.pending_tailored_cvs.length, 0);

  // 4. Valid PII-free Web AI markdown output (contact omitted, attempt to mutate company/education reverted)
  const rawWebAiMarkdown = [
    "Here is your tailored CV:",
    "```json",
    JSON.stringify({
      assistantReply: "Tailored summary and bullets for Kavak Analytics Engineer.",
      newCareerMemories: [
        {
          kind: "experience_story",
          title: "Credit Risk Incremental dbt Migration",
          linkedCompany: "Konfío",
          linkedRole: "Data Analyst",
          context: "Nightly SQL reports missed leadership SLA.",
          actionsAndDecisions: "Moved reporting to incremental dbt models on Snowflake.",
          verifiedMetrics: [{ value: "42%", label: "runtime reduction", timeframe: "Q3 2025" }],
          skills: ["SQL", "dbt", "Snowflake"],
        },
      ],
      tailoredResume: {
        summary: "Analytics Engineer scaling SQL, Python, and dbt models for fintech risk teams.",
        skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake"],
        experience: [
          {
            id: "exp-1",
            title: "VP of Data", // tampered locked title — must be reverted
            company: "Fake Corp", // tampered locked company — must be reverted
            bullets: [
              "Architected incremental dbt models in SQL and Snowflake, cutting report runtime by 42%.",
            ],
          },
        ],
        education: [
          {
            id: "edu-1",
            school: "MIT", // tampered locked education — must be reverted
            degree: "PhD",
            field: "Physics",
            startDate: "2010",
            endDate: "2015",
          },
        ],
      },
    }),
    "```",
  ].join("\n");

  const uploadRes = await handlePostExtensionPendingTailoredCv(
    new NextRequest("http://localhost:3000/api/extension/pending-tailored-cv", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token.plaintext}`,
        Origin: firefoxOrigin,
      },
      body: JSON.stringify({
        rawOutput: rawWebAiMarkdown,
        sourceProvider: "gemini",
        baseProfileId: baseResumeId,
        job: {
          title: "Senior Analytics Engineer",
          company: "Kavak",
        },
      }),
    }),
    { supabase: serviceClient as never }
  );

  assert.equal(uploadRes.status, 201);
  assert.equal(uploadRes.headers.get("Access-Control-Allow-Origin"), firefoxOrigin);
  const body = (await uploadRes.json()) as {
    ok: boolean;
    saved: boolean;
    needsSlotSelection: boolean;
    message: string;
    memoryCount: number;
    savedProfile: {
      id: string;
      name: string;
      targetRole: string;
      isActive: boolean;
      structuredContent: StructuredResumeContent;
    };
    savedMemories: Array<{ title: string | null; status: string }>;
    reviewUrl: string;
  };

  // Ticket #122: < 5 slots saves directly to DB without leaving a pending Yes/No row
  assert.equal(body.ok, true);
  assert.equal(body.saved, true);
  assert.equal(body.needsSlotSelection, false);
  assert.equal(body.message, "Tailored CV saved");
  assert.equal(body.memoryCount, 1);
  assert.equal(body.savedProfile.name, "Senior Analytics Engineer — Kavak");
  assert.equal(body.savedProfile.isActive, true);
  assert.ok(body.reviewUrl.includes("/cv-customizer?"));

  // Locked contact, education, certifications, languages, and employer/title preserved
  assert.equal(body.savedProfile.structuredContent.contact.fullName, "Sofía Hernández");
  assert.equal(body.savedProfile.structuredContent.contact.email, "sofia.hernandez@private.mx");
  assert.equal(body.savedProfile.structuredContent.contact.phone, "+52 55 9876 5432");
  assert.equal(body.savedProfile.structuredContent.experience[0].company, "Konfío");
  assert.equal(body.savedProfile.structuredContent.experience[0].title, "Data Analyst");
  assert.equal(body.savedProfile.structuredContent.education[0].school, "ITAM");
  assert.equal(body.savedProfile.structuredContent.certifications?.[0].name, "dbt Analytics Engineering Certification");
  assert.equal(body.savedProfile.structuredContent.languages?.[0].language, "Spanish");

  // Direct save created the new Resume Profile and verified Career Memory with zero pending rows
  assert.equal(store.tables.resume_profiles.length, 2);
  assert.equal(store.tables.career_memories.length, 1);
  assert.equal(store.tables.career_memories[0].status, "verified");
  assert.equal(store.tables.pending_tailored_cvs.length, 0);
});

test("Ticket #112 Slice 3: GET /api/pending-tailored-cv returns the latest pending CV for the authenticated user and isolates other users", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-get@flowfru.test",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob-get@flowfru.test",
    createPublicUser: true,
  });

  // 1. Unauthenticated request gets 401
  const anonRes = await handleGetPendingTailoredCv(
    new Request("http://localhost:3000/api/pending-tailored-cv"),
    { supabase: store.asAnon() as never }
  );
  assert.equal(anonRes.status, 401);

  // 2. Empty state returns pending: null, pendingCount: 0
  const emptyRes = await handleGetPendingTailoredCv(
    new Request("http://localhost:3000/api/pending-tailored-cv"),
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(emptyRes.status, 200);
  const emptyBody = (await emptyRes.json()) as {
    pending: unknown;
    pendingCount: number;
  };
  assert.equal(emptyBody.pending, null);
  assert.equal(emptyBody.pendingCount, 0);

  // 3. Seed two pending records for Alice with distinct timestamps
  const service = store.asServiceRole();
  const baseStructured = makeBaseStructuredResume();
  await service.from("pending_tailored_cvs").insert({
    user_id: alice.id,
    source_provider: "chatgpt",
    job_title: "Data Analyst",
    job_company: "Clip",
    suggested_name: "Data Analyst — Clip",
    target_role: "Data Analyst",
    tailored_resume_json: baseStructured as never,
    tailored_markdown: "# Older",
    created_at: "2026-12-15T10:00:00.000Z",
    updated_at: "2026-12-15T10:00:00.000Z",
  });
  const latestInsert = await service
    .from("pending_tailored_cvs")
    .insert({
      user_id: alice.id,
      source_provider: "claude",
      job_title: "Staff Data Engineer",
      job_company: "Nubank",
      suggested_name: "Staff Data Engineer — Nubank",
      target_role: "Staff Data Engineer",
      tailored_resume_json: baseStructured as never,
      tailored_markdown: "# Latest",
      created_at: "2026-12-15T12:00:00.000Z",
      updated_at: "2026-12-15T12:00:00.000Z",
    })
    .select("*")
    .single();
  assert.equal(latestInsert.error, null);

  // Alice sees the latest record and pendingCount = 2
  const aliceRes = await handleGetPendingTailoredCv(
    new Request("http://localhost:3000/api/pending-tailored-cv"),
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(aliceRes.status, 200);
  const aliceBody = (await aliceRes.json()) as {
    pending: { id: string; sourceProvider: string; suggestedName: string } | null;
    pendingCount: number;
  };
  assert.equal(aliceBody.pending?.id, latestInsert.data!.id);
  assert.equal(aliceBody.pending?.sourceProvider, "claude");
  assert.equal(aliceBody.pending?.suggestedName, "Staff Data Engineer — Nubank");
  assert.equal(aliceBody.pendingCount, 2);

  // Bob sees nothing (cross-user RLS isolation)
  const bobRes = await handleGetPendingTailoredCv(
    new Request("http://localhost:3000/api/pending-tailored-cv"),
    { supabase: store.asUser(bob.id) as never }
  );
  assert.equal(bobRes.status, 200);
  const bobBody = (await bobRes.json()) as {
    pending: unknown;
    pendingCount: number;
  };
  assert.equal(bobBody.pending, null);
  assert.equal(bobBody.pendingCount, 0);
});

test("Ticket #112 Slice 4a: Clicking Yes re-attaches locked base fields, promotes Active Resume, syncs Candidate Profile preserving PII/Citizenship/Language Proficiency/EEO, verifies Career Memory, and clears pending record", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-accept@flowfru.test",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob-accept@flowfru.test",
    createPublicUser: true,
  });
  const service = store.asServiceRole();

  const encryptedPhone = { ciphertext: "enc-phone-secret", iv: "iv1", wrappedKey: "wk1" };
  const encryptedAddress = { ciphertext: "enc-addr-secret", iv: "iv2", wrappedKey: "wk2" };
  const candidateLanguages = [
    { language: "Spanish", reading: "Native", speaking: "Native", writing: "Native", general: "Native" },
    { language: "English", reading: "C1", speaking: "C1", writing: "C1", general: "C1" },
  ];
  await service.from("profiles").insert({
    user_id: alice.id,
    full_name: "Sofía Hernández",
    headline: "Data Analyst",
    city: "Mexico City",
    country: "MX",
    primary_citizenship: "MX",
    secondary_citizenship: "ES",
    phone_encrypted: encryptedPhone,
    address_encrypted: encryptedAddress,
    languages_json: candidateLanguages as never,
  });

  const encryptedGender = { ciphertext: "enc-eeo-gender", iv: "iv3", wrappedKey: "wk3" };
  await service.from("eeo_responses").insert({
    user_id: alice.id,
    gender_encrypted: encryptedGender,
  });

  const baseStructured = makeBaseStructuredResume();
  const baseResumeInsert = await service
    .from("resume_profiles")
    .insert({
      user_id: alice.id,
      name: "Original Base CV",
      target_role: "Data Analyst",
      content: "# Sofía Hernández\nData Analyst",
      structured_content: baseStructured as never,
      parsed_skills: baseStructured.skills,
      is_active: true,
      is_master: true,
    })
    .select("*")
    .single();
  const baseResumeId = baseResumeInsert.data!.id;

  // Insert a pending record whose stored tailored_resume_json intentionally has empty contact
  // and altered education to prove Yes re-attaches fresh locked fields from the base Resume Profile
  const pendingInsert = await service
    .from("pending_tailored_cvs")
    .insert({
      user_id: alice.id,
      base_resume_profile_id: baseResumeId,
      source_provider: "gemini",
      job_title: "Senior Analytics Engineer",
      job_company: "Kavak",
      suggested_name: "Senior Analytics Engineer — Kavak",
      target_role: "Senior Analytics Engineer",
      tailored_resume_json: {
        contact: { fullName: "", email: "", phone: "", location: "" },
        summary: "Senior Analytics Engineer building dbt & Snowflake models at scale.",
        skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake"],
        experience: [
          {
            id: "exp-1",
            title: "Tampered Title",
            company: "Tampered Co",
            location: "Mars",
            startDate: "2000",
            endDate: "2001",
            current: false,
            bullets: [
              "Architected incremental dbt models on Snowflake, reducing nightly runtime by 42%.",
            ],
          },
        ],
        education: [
          { id: "edu-x", school: "Tampered U", degree: "PhD", field: "X", startDate: "2000", endDate: "2004" },
        ],
        projects: baseStructured.projects,
        certifications: [],
        languages: [],
      } as never,
      tailored_markdown: "# Draft",
      new_career_memories_json: [
        {
          kind: "experience_story",
          title: "Snowflake Incremental dbt Migration",
          linkedCompany: "Konfío",
          linkedRole: "Data Analyst",
          context: "Nightly warehouse runs missed finance SLA.",
          actionsAndDecisions: "Converted full-refresh queries to incremental dbt models.",
          verifiedMetrics: [{ value: "42%", label: "runtime reduction", timeframe: "Q3 2025" }],
          skills: ["dbt", "Snowflake", "SQL"],
          provenance: "career_interview",
          status: "draft",
        },
      ] as never,
    })
    .select("*")
    .single();
  const pendingId = pendingInsert.data!.id;

  // Cross-user isolation: Bob cannot accept Alice's pending CV
  const bobAttempt = await handleAcceptPendingTailoredCv(
    new Request(`http://localhost:3000/api/pending-tailored-cv/${pendingId}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    pendingId,
    { supabase: store.asUser(bob.id) as never }
  );
  assert.equal(bobAttempt.status, 404);
  assert.equal(store.tables.pending_tailored_cvs.length, 1);

  // Alice clicks Yes
  const acceptRes = await handleAcceptPendingTailoredCv(
    new Request(`http://localhost:3000/api/pending-tailored-cv/${pendingId}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    pendingId,
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(acceptRes.status, 200);
  const acceptBody = (await acceptRes.json()) as {
    accepted: boolean;
    pendingId: string;
    savedProfile: {
      id: string;
      name: string;
      isActive: boolean;
      structuredContent: StructuredResumeContent;
    };
    activeProfileId: string;
    profiles: Array<{ id: string; isActive: boolean }>;
    profileSynced: boolean;
    savedMemories: Array<{ id: string; status: string; title: string | null }>;
  };

  assert.equal(acceptBody.accepted, true);
  assert.equal(acceptBody.pendingId, pendingId);
  assert.equal(acceptBody.profileSynced, true);
  assert.equal(acceptBody.savedProfile.isActive, true);
  assert.equal(acceptBody.activeProfileId, acceptBody.savedProfile.id);
  assert.equal(acceptBody.profiles.length, 2);

  // Locked contact, education, certifications, languages, and employer/title re-attached from base Resume Profile
  assert.equal(acceptBody.savedProfile.structuredContent.contact.fullName, "Sofía Hernández");
  assert.equal(acceptBody.savedProfile.structuredContent.contact.email, "sofia.hernandez@private.mx");
  assert.equal(acceptBody.savedProfile.structuredContent.contact.phone, "+52 55 9876 5432");
  assert.equal(acceptBody.savedProfile.structuredContent.experience[0].company, "Konfío");
  assert.equal(acceptBody.savedProfile.structuredContent.experience[0].title, "Data Analyst");
  assert.match(acceptBody.savedProfile.structuredContent.experience[0].bullets[0], /42%/);
  assert.equal(acceptBody.savedProfile.structuredContent.education[0].school, "ITAM");
  assert.equal(
    acceptBody.savedProfile.structuredContent.certifications?.[0].name,
    "dbt Analytics Engineering Certification"
  );
  assert.equal(acceptBody.savedProfile.structuredContent.languages?.[0].language, "Spanish");

  // Previous Active Resume is no longer active
  const oldBase = store.tables.resume_profiles.find((r) => r.id === baseResumeId);
  assert.equal(oldBase?.is_active, false);

  // Candidate Profile synced career fields WITHOUT touching PII, Citizenship, Language Proficiency, or EEO Response
  const syncedProfile = store.tables.profiles.find((p) => p.user_id === alice.id)!;
  assert.equal(syncedProfile.synced_resume_id, acceptBody.savedProfile.id);
  assert.equal(syncedProfile.full_name, "Sofía Hernández");
  assert.deepEqual(syncedProfile.phone_encrypted, encryptedPhone);
  assert.deepEqual(syncedProfile.address_encrypted, encryptedAddress);
  assert.equal(syncedProfile.primary_citizenship, "MX");
  assert.equal(syncedProfile.secondary_citizenship, "ES");
  assert.deepEqual(syncedProfile.languages_json, candidateLanguages);
  const eeoRow = store.tables.eeo_responses.find((e) => e.user_id === alice.id)!;
  assert.deepEqual(eeoRow.gender_encrypted, encryptedGender);

  // Captured Career Memory cards saved as "verified" (even if stored as draft)
  assert.equal(acceptBody.savedMemories.length, 1);
  assert.equal(acceptBody.savedMemories[0].status, "verified");
  assert.equal(acceptBody.savedMemories[0].title, "Snowflake Incremental dbt Migration");
  assert.equal(store.tables.career_memories.length, 1);
  assert.equal(store.tables.career_memories[0].status, "verified");

  // Pending record cleared
  assert.equal(store.tables.pending_tailored_cvs.length, 0);
});

test("Ticket #112 Slice 4b: Clicking Yes when 5/5 Resume Profile slots are full returns 409 for slot picker without clearing pending CV, then succeeds with overrideProfileId", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-5slots@flowfru.test",
    createPublicUser: true,
  });
  const service = store.asServiceRole();
  const baseStructured = makeBaseStructuredResume();

  const resumeIds: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const res = await service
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
    resumeIds.push(res.data!.id);
  }

  const pendingInsert = await service
    .from("pending_tailored_cvs")
    .insert({
      user_id: alice.id,
      base_resume_profile_id: resumeIds[0],
      source_provider: "chatgpt",
      job_title: "Staff Data Analyst",
      job_company: "Mercado Libre",
      suggested_name: "Staff Data Analyst — Mercado Libre",
      target_role: "Staff Data Analyst",
      tailored_resume_json: {
        ...baseStructured,
        summary: "Staff Data Analyst tailored for Mercado Libre.",
      } as never,
      tailored_markdown: "# Tailored MeLi",
      new_career_memories_json: [
        {
          kind: "reusable_answer",
          questionPrompt: "Why Mercado Libre?",
          answer: "I love building high-scale LATAM fintech analytics.",
          verifiedMetrics: [],
          skills: ["SQL"],
          provenance: "career_interview",
          status: "verified",
        },
      ] as never,
    })
    .select("*")
    .single();
  const pendingId = pendingInsert.data!.id;

  // 1. First accept without overrideProfileId returns 409 with all 5 profiles for the picker
  const capRes = await handleAcceptPendingTailoredCv(
    new Request(`http://localhost:3000/api/pending-tailored-cv/${pendingId}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }),
    pendingId,
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(capRes.status, 409);
  const capBody = (await capRes.json()) as {
    code: string;
    maxProfiles: number;
    profiles: Array<{ id: string }>;
    activeProfileId: string;
  };
  assert.equal(capBody.code, "RESUME_PROFILE_LIMIT_REACHED");
  assert.equal(capBody.maxProfiles, 5);
  assert.equal(capBody.profiles.length, 5);
  assert.equal(capBody.activeProfileId, resumeIds[0]);

  // Pending record and Career Memory untouched on 409
  assert.equal(store.tables.pending_tailored_cvs.length, 1);
  assert.equal(store.tables.career_memories.length, 0);

  // 2. Retry with chosen slot 4 (`overrideProfileId`)
  const slotToReplace = resumeIds[3];
  const overrideRes = await handleAcceptPendingTailoredCv(
    new Request(`http://localhost:3000/api/pending-tailored-cv/${pendingId}/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overrideProfileId: slotToReplace }),
    }),
    pendingId,
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(overrideRes.status, 200);
  const overrideBody = (await overrideRes.json()) as {
    accepted: boolean;
    overriddenProfileId: string;
    savedProfile: { id: string; name: string; isActive: boolean };
    activeProfileId: string;
    profiles: Array<{ id: string }>;
    savedMemories: Array<{ status: string }>;
  };
  assert.equal(overrideBody.accepted, true);
  assert.equal(overrideBody.overriddenProfileId, slotToReplace);
  assert.equal(overrideBody.savedProfile.id, slotToReplace);
  assert.equal(overrideBody.savedProfile.name, "Staff Data Analyst — Mercado Libre");
  assert.equal(overrideBody.activeProfileId, slotToReplace);
  assert.equal(overrideBody.profiles.length, 5);
  assert.equal(overrideBody.savedMemories.length, 1);
  assert.equal(overrideBody.savedMemories[0].status, "verified");
  assert.equal(store.tables.pending_tailored_cvs.length, 0);
});

test("Ticket #112 Slice 4c: Clicking No dismisses pending CV without modifying Resume Profiles, Candidate Profile, or Career Memory, and blocks cross-user deletes", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice-dismiss@flowfru.test",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob-dismiss@flowfru.test",
    createPublicUser: true,
  });
  const service = store.asServiceRole();
  const baseStructured = makeBaseStructuredResume();

  const baseResume = await service
    .from("resume_profiles")
    .insert({
      user_id: alice.id,
      name: "Keep Me Active",
      target_role: "Data Analyst",
      content: "# Sofía",
      structured_content: baseStructured as never,
      parsed_skills: baseStructured.skills,
      is_active: true,
    })
    .select("*")
    .single();
  await service.from("profiles").insert({
    user_id: alice.id,
    full_name: "Sofía Hernández",
    headline: "Original Headline",
    synced_resume_id: baseResume.data!.id,
  });

  const pending = await service
    .from("pending_tailored_cvs")
    .insert({
      user_id: alice.id,
      source_provider: "claude",
      suggested_name: "Discard Me",
      target_role: "Data Engineer",
      tailored_resume_json: baseStructured as never,
      tailored_markdown: "# Discard",
      new_career_memories_json: [
        {
          kind: "reusable_answer",
          questionPrompt: "Should not save",
          answer: "Should not save",
          verifiedMetrics: [],
          skills: [],
          provenance: "career_interview",
          status: "verified",
        },
      ] as never,
    })
    .select("*")
    .single();
  const pendingId = pending.data!.id;

  // Bob cannot dismiss Alice's pending CV
  const bobDismiss = await handleDismissPendingTailoredCv(
    new Request(`http://localhost:3000/api/pending-tailored-cv/${pendingId}`, {
      method: "DELETE",
    }),
    pendingId,
    { supabase: store.asUser(bob.id) as never }
  );
  assert.equal(bobDismiss.status, 404);
  assert.equal(store.tables.pending_tailored_cvs.length, 1);

  // Alice clicks No
  const aliceDismiss = await handleDismissPendingTailoredCv(
    new Request(`http://localhost:3000/api/pending-tailored-cv/${pendingId}`, {
      method: "DELETE",
    }),
    pendingId,
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(aliceDismiss.status, 200);
  const dismissBody = (await aliceDismiss.json()) as {
    dismissed: boolean;
    deletedId: string;
  };
  assert.equal(dismissBody.dismissed, true);
  assert.equal(dismissBody.deletedId, pendingId);

  // Pending record removed; nothing else mutated
  assert.equal(store.tables.pending_tailored_cvs.length, 0);
  assert.equal(store.tables.resume_profiles.length, 1);
  assert.equal(store.tables.resume_profiles[0].name, "Keep Me Active");
  assert.equal(store.tables.resume_profiles[0].is_active, true);
  assert.equal(store.tables.profiles[0].headline, "Original Headline");
  assert.equal(store.tables.career_memories.length, 0);
});

test("Ticket #112 Slice 5: FlowFRU auto-detects pending CV on load, focus, visibilitychange, and background refresh; renders single Yes/No prompt; handles 409 slot picker and RESUME_PROFILES_CHANGED_EVENT", async () => {
  const samplePending: PendingTailoredCvRecord = {
    id: "pending-ui-1",
    baseResumeProfileId: "base-1",
    sourceProvider: "gemini",
    jobPostingId: null,
    jobTitle: "Senior Analytics Engineer",
    jobCompany: "Kavak",
    suggestedName: "Senior Analytics Engineer — Kavak",
    targetRole: "Senior Analytics Engineer",
    tailoredResume: makeBaseStructuredResume(),
    tailoredMarkdown: "# Sofía Hernández",
    newCareerMemories: [
      {
        kind: "experience_story",
        title: "Snowflake dbt Migration",
        linkedCompany: "Konfío",
        linkedRole: "Data Analyst",
        summary: "Nightly runs missed SLA.",
        metrics: ["42% faster"],
        extraNotes: "Built incremental dbt models.",
        context: "Nightly runs missed SLA.",
        actionsAndDecisions: "Built incremental dbt models.",
        questionPrompt: null,
        answer: null,
        verifiedMetrics: ["42% faster"],
        skills: ["dbt", "Snowflake"],
        provenance: "career_interview",
        status: "verified",
      },
    ],
    assistantReply: "Tailored summary and bullets for Kavak.",
    resumeChanges: [],
    warnings: [],
    createdAt: "2026-12-15T12:00:00.000Z",
    updatedAt: "2026-12-15T12:00:00.000Z",
  };

  // 1. Detector fires on start (page load), window focus, document visibilitychange (visible), and background refresh
  const winListeners = new Map<string, Set<() => void>>();
  const docListeners = new Map<string, Set<() => void>>();
  let visibilityState: "visible" | "hidden" = "visible";
  const mockWin = {
    addEventListener(type: string, cb: () => void) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: () => void) {
      winListeners.get(type)?.delete(cb);
    },
    emit(type: string) {
      for (const cb of winListeners.get(type) ?? []) cb();
    },
  };
  const mockDoc = {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener(type: string, cb: () => void) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: () => void) {
      docListeners.get(type)?.delete(cb);
    },
    emit(type: string) {
      for (const cb of docListeners.get(type) ?? []) cb();
    },
  };

  let fetchCalls = 0;
  let scheduledIntervalCb: (() => void) | null = null;
  let clearedInterval = false;
  let paused = false;
  const received: Array<PendingTailoredCvRecord | null> = [];

  const detector = createPendingTailoredCvDetector({
    fetchLatest: async () => {
      fetchCalls += 1;
      return { pending: fetchCalls >= 2 ? samplePending : null, pendingCount: fetchCalls >= 2 ? 1 : 0 };
    },
    onPending: (pending) => received.push(pending),
    targetWindow: mockWin,
    targetDocument: mockDoc,
    intervalMs: 15_000,
    isPaused: () => paused,
    setIntervalFn: (cb) => {
      scheduledIntervalCb = cb;
      return 123 as unknown as ReturnType<typeof setInterval>;
    },
    clearIntervalFn: () => {
      clearedInterval = true;
    },
  });

  detector.start();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 1, "must check immediately on page load");
  assert.equal(received.at(-1), null);

  // Tab focus triggers refresh and detects new pending CV
  mockWin.emit("focus");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 2);
  assert.equal(received.at(-1)?.id, samplePending.id);

  // Visibility hidden should NOT fetch; visibility visible SHOULD fetch
  visibilityState = "hidden";
  mockDoc.emit("visibilitychange");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 2);

  visibilityState = "visible";
  mockDoc.emit("visibilitychange");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 3);

  // Background interval tick fetches when visible & unpaused, skips when paused
  assert.ok(scheduledIntervalCb, "must schedule background refresh interval");
  paused = true;
  (scheduledIntervalCb as () => void)();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 3);

  paused = false;
  (scheduledIntervalCb as () => void)();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 4);

  detector.stop();
  assert.equal(clearedInterval, true);
  assert.equal(winListeners.get("focus")?.size ?? 0, 0);
  assert.equal(docListeners.get("visibilitychange")?.size ?? 0, 0);

  // 2. Client accept helper surfaces 409 slot-cap error with profiles AND dispatches RESUME_PROFILES_CHANGED_EVENT on 200
  await assert.rejects(
    () =>
      acceptPendingTailoredCvClient(
        "pending-ui-1",
        {},
        (async () =>
          new Response(
            JSON.stringify({
              error: "All 5 slots full",
              code: "RESUME_PROFILE_LIMIT_REACHED",
              maxProfiles: 5,
              profiles: [{ id: "slot-1", name: "CV 1", isActive: true }],
              activeProfileId: "slot-1",
            }),
            { status: 409, headers: { "Content-Type": "application/json" } }
          )) as unknown as typeof fetch
      ),
    (err: unknown) => {
      assert.ok(err instanceof PendingTailoredCvApiError);
      assert.equal(err.status, 409);
      assert.equal(err.code, "RESUME_PROFILE_LIMIT_REACHED");
      assert.equal(err.profiles?.length, 1);
      assert.equal(err.activeProfileId, "slot-1");
      return true;
    }
  );

  let dispatchedEventPayload: unknown = null;
  const origWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    dispatchEvent(evt: CustomEvent) {
      if (evt.type === RESUME_PROFILES_CHANGED_EVENT) {
        dispatchedEventPayload = evt.detail;
      }
      return true;
    },
  };
  try {
    const res = await acceptPendingTailoredCvClient(
      "pending-ui-1",
      { overrideProfileId: "slot-4" },
      (async () =>
        new Response(
          JSON.stringify({
            accepted: true,
            pendingId: "pending-ui-1",
            savedProfile: { id: "slot-4", name: "Senior Analytics Engineer — Kavak", isActive: true },
            profiles: [{ id: "slot-4", name: "Senior Analytics Engineer — Kavak", isActive: true }],
            activeProfileId: "slot-4",
            maxProfiles: 5,
            profileSynced: true,
            syncedCareer: { headline: "Senior Analytics Engineer", summary: "", skills: [], experience: [], education: [], projects: [], certifications: [] },
            savedMemories: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )) as unknown as typeof fetch
    );
    assert.equal(res.accepted, true);
    assert.ok(dispatchedEventPayload);
    assert.equal(
      (dispatchedEventPayload as { activeProfileId: string }).activeProfileId,
      "slot-4"
    );
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = origWindow;
    }
  }

  // 3. SSR contract for PendingTailoredCvPrompt (#122): empty when null, 5-slot overwrite modal when 5/5 full (NO Yes/No banner)
  const emptyHtml = renderToStaticMarkup(
    React.createElement(PendingTailoredCvPrompt, {
      initialPending: null,
      disableAutoDetect: true,
    })
  );
  assert.equal(emptyHtml, "");

  const fiveSlots = Array.from({ length: 5 }, (_, idx) => ({
    id: `slot-${idx + 1}`,
    name: `Saved CV ${idx + 1}`,
    targetRole: `Role ${idx + 1}`,
    content: "# CV",
    structuredContent: makeBaseStructuredResume(),
    parsedSkills: ["SQL"],
    updatedAt: "2026-12-15T12:00:00.000Z",
    createdAt: "2026-12-15T12:00:00.000Z",
    isActive: idx === 0,
    isMaster: idx === 0,
    hasUserEdits: false,
  }));

  const promptHtml = renderToStaticMarkup(
    React.createElement(PendingTailoredCvPrompt, {
      initialPending: samplePending,
      initialProfiles: fiveSlots,
      initialActiveProfileId: "slot-1",
      disableAutoDetect: true,
    })
  );
  assert.match(promptHtml, /Replace an Existing Resume Profile/);
  assert.match(promptHtml, /Senior Analytics Engineer — Kavak/);
  assert.match(promptHtml, /Replace Selected CV/);
  assert.doesNotMatch(promptHtml, />\s*Yes\s*</);
  assert.doesNotMatch(promptHtml, />\s*No\s*</);

  // 4. AppShell mounts PendingTailoredCvPrompt for authenticated users
  const appShellSource = readFileSync(
    path.join(process.cwd(), "src", "components", "layout", "AppShell.tsx"),
    "utf8"
  );
  assert.match(appShellSource, /PendingTailoredCvPrompt/);
});
