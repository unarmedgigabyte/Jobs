import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  handleCreateResumeProfile,
  handleDeleteResumeProfile,
  handleGetResumeProfile,
  handleListResumeProfiles,
  handleSyncResumeToProfile,
  handleUpdateResumeProfile,
} from "../src/lib/resume-profiles-handler";
import { decryptField, encryptField, isEncryptedField } from "../src/lib/encryption";
import type { StructuredResumeContent } from "../src/lib/structured-resume";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

test("resume profile API rejects unauthenticated requests with 401 and returns empty list with no fictional seed for new users", async () => {
  const store = createInMemorySupabaseStore();
  const anon = store.asAnon();

  const listAnon = await handleListResumeProfiles(
    new Request("http://localhost:3000/api/resumes"),
    { supabase: anon }
  );
  assert.equal(listAnon.status, 401);

  const createAnon = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Data Analyst CV", targetRole: "Data Analyst" }),
    }),
    { supabase: anon }
  );
  assert.equal(createAnon.status, 401);

  const getAnon = await handleGetResumeProfile(
    new Request("http://localhost:3000/api/resumes/prof-1"),
    "prof-1",
    { supabase: anon }
  );
  assert.equal(getAnon.status, 401);

  const patchAnon = await handleUpdateResumeProfile(
    new Request("http://localhost:3000/api/resumes/prof-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Renamed" }),
    }),
    "prof-1",
    { supabase: anon }
  );
  assert.equal(patchAnon.status, 401);

  const deleteAnon = await handleDeleteResumeProfile(
    new Request("http://localhost:3000/api/resumes/prof-1", { method: "DELETE" }),
    "prof-1",
    { supabase: anon }
  );
  assert.equal(deleteAnon.status, 401);

  const user = seedAuthUser(store, {
    email: "sofia.garza@example.com",
    createPublicUser: true,
  });
  const listNewUser = await handleListResumeProfiles(
    new Request("http://localhost:3000/api/resumes"),
    { supabase: store.asUser(user.id) }
  );
  assert.equal(listNewUser.status, 200);
  const body = (await listNewUser.json()) as {
    profiles: unknown[];
    activeProfileId: string | null;
    maxProfiles: number;
  };
  assert.deepEqual(body.profiles, []);
  assert.equal(body.activeProfileId, null);
  assert.equal(body.maxProfiles, 5);
});

test("POST /api/resumes creates cloud Resume Profiles, extracts parsed_skills, and sets first profile as Active Resume", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "sofia.garza@example.com",
    createPublicUser: false,
  });
  const client = store.asUser(user.id);

  // Blank name rejected with 400
  const invalidRes = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "   ", targetRole: "Data Analyst" }),
    }),
    { supabase: client }
  );
  assert.equal(invalidRes.status, 400);

  // First profile becomes Active Resume automatically and extracts skills
  const createFirst = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Data Analyst CV",
        targetRole: "Senior Data Analyst",
        content: "# Sofía Garza\nMonterrey, Mexico\n\n## Skills\n- Python, SQL, Power BI, Tableau\n",
      }),
    }),
    { supabase: client }
  );
  assert.equal(createFirst.status, 201);
  const firstBody = (await createFirst.json()) as {
    profile: {
      id: string;
      name: string;
      targetRole: string;
      isActive: boolean;
      parsedSkills: string[];
    };
    profiles: { id: string; isActive: boolean }[];
    activeProfileId: string | null;
  };
  assert.equal(firstBody.profile.name, "Data Analyst CV");
  assert.equal(firstBody.profile.targetRole, "Senior Data Analyst");
  assert.equal(firstBody.profile.isActive, true);
  assert.ok(firstBody.profile.parsedSkills.includes("Python"));
  assert.ok(firstBody.profile.parsedSkills.includes("SQL"));
  assert.ok(firstBody.profile.parsedSkills.includes("Power BI"));
  assert.equal(firstBody.activeProfileId, firstBody.profile.id);
  assert.equal(firstBody.profiles.length, 1);

  // Second profile defaults to non-active so first remains Active Resume
  const createSecond = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Analytics Engineer CV",
        targetRole: "Analytics Engineer",
      }),
    }),
    { supabase: client }
  );
  assert.equal(createSecond.status, 201);
  const secondBody = (await createSecond.json()) as {
    profile: { id: string; name: string; content: string; isActive: boolean };
    profiles: { id: string; isActive: boolean }[];
    activeProfileId: string | null;
  };
  assert.equal(secondBody.profile.isActive, false);
  assert.equal(secondBody.activeProfileId, firstBody.profile.id);
  assert.ok(!secondBody.profile.content.includes("Jordan Alvarez"));

  // Fresh client (simulating reload / second device) sees persisted state
  const freshList = await handleListResumeProfiles(
    new Request("http://localhost:3000/api/resumes"),
    { supabase: store.asUser(user.id) }
  );
  assert.equal(freshList.status, 200);
  const listed = (await freshList.json()) as {
    profiles: { id: string; isActive: boolean }[];
    activeProfileId: string | null;
  };
  assert.equal(listed.profiles.length, 2);
  assert.equal(listed.activeProfileId, firstBody.profile.id);
  assert.equal(listed.profiles.filter((p) => p.isActive).length, 1);
});

test("GET and PATCH /api/resumes/[id] read, rename, inline-edit content, and preserve single Active Resume invariant", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "diego.morales@example.com",
    createPublicUser: true,
  });
  const client = store.asUser(user.id);

  const createRes = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "BI Analyst CV",
        targetRole: "BI Analyst",
        content: "# Diego Morales\n- SQL, Excel\n",
      }),
    }),
    { supabase: client }
  );
  const created = ((await createRes.json()) as { profile: { id: string } }).profile;

  // Read single profile
  const getRes = await handleGetResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${created.id}`),
    created.id,
    { supabase: client }
  );
  assert.equal(getRes.status, 200);
  const fetched = ((await getRes.json()) as { profile: { id: string; name: string } }).profile;
  assert.equal(fetched.name, "BI Analyst CV");

  // Unknown ID returns 404
  const missingRes = await handleGetResumeProfile(
    new Request("http://localhost:3000/api/resumes/nonexistent-id"),
    "nonexistent-id",
    { supabase: client }
  );
  assert.equal(missingRes.status, 404);

  // Rename + inline-edit content updates parsed_skills automatically
  const patchRes = await handleUpdateResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Lead BI Analyst CV",
        targetRole: "Lead BI & Analytics Engineer",
        content: "# Diego Morales\n## Skills\n- SQL, Python, Power BI, Looker, dbt\n",
      }),
    }),
    created.id,
    { supabase: client }
  );
  assert.equal(patchRes.status, 200);
  const patched = (await patchRes.json()) as {
    profile: {
      name: string;
      targetRole: string;
      content: string;
      parsedSkills: string[];
      isActive: boolean;
    };
  };
  assert.equal(patched.profile.name, "Lead BI Analyst CV");
  assert.equal(patched.profile.targetRole, "Lead BI & Analytics Engineer");
  assert.ok(patched.profile.content.includes("Looker"));
  assert.ok(patched.profile.parsedSkills.includes("Power BI"));
  assert.ok(patched.profile.parsedSkills.includes("Python"));
  assert.equal(patched.profile.isActive, true);

  // Reject empty rename
  const emptyNameRes = await handleUpdateResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "   " }),
    }),
    created.id,
    { supabase: client }
  );
  assert.equal(emptyNameRes.status, 400);

  // Reject directly unsetting Active Resume so user never has zero Active Resumes
  const unsetActiveRes = await handleUpdateResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: false }),
    }),
    created.id,
    { supabase: client }
  );
  assert.equal(unsetActiveRes.status, 400);
});

test("switching Active Resume persists across reloads and exactly one Resume Profile stays active", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "valeria.cruz@example.com",
    createPublicUser: true,
  });

  const c1 = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Data Analyst CV", targetRole: "Data Analyst" }),
    }),
    { supabase: store.asUser(user.id) }
  );
  const p1 = ((await c1.json()) as { profile: { id: string } }).profile;

  const c2 = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Data Engineer CV", targetRole: "Data Engineer" }),
    }),
    { supabase: store.asUser(user.id) }
  );
  const p2 = ((await c2.json()) as { profile: { id: string } }).profile;

  // Activate profile #2
  const switchRes = await handleUpdateResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${p2.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: true }),
    }),
    p2.id,
    { supabase: store.asUser(user.id) }
  );
  assert.equal(switchRes.status, 200);
  const switched = (await switchRes.json()) as {
    profile: { id: string; isActive: boolean };
    profiles: { id: string; isActive: boolean }[];
    activeProfileId: string | null;
  };
  assert.equal(switched.profile.id, p2.id);
  assert.equal(switched.profile.isActive, true);
  assert.equal(switched.activeProfileId, p2.id);
  assert.equal(switched.profiles.filter((p) => p.isActive).length, 1);
  assert.equal(switched.profiles.find((p) => p.id === p1.id)?.isActive, false);

  // Simulate fresh reload / second device
  const reloadRes = await handleListResumeProfiles(
    new Request("http://localhost:3000/api/resumes"),
    { supabase: store.asUser(user.id) }
  );
  const reloaded = (await reloadRes.json()) as {
    profiles: { id: string; isActive: boolean }[];
    activeProfileId: string | null;
  };
  assert.equal(reloaded.activeProfileId, p2.id);
  assert.equal(reloaded.profiles[0]?.id, p2.id);
  assert.equal(reloaded.profiles.filter((p) => p.isActive).length, 1);
});

test("POST /api/resumes enforces the 5-profile DB trigger cap with HTTP 409 on both create and duplicate", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "carlos.mendez@example.com",
    createPublicUser: true,
  });
  const client = store.asUser(user.id);

  let firstId = "";
  for (let i = 1; i <= 4; i++) {
    const res = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: `Resume Variant ${i}`, targetRole: `Role ${i}` }),
      }),
      { supabase: client }
    );
    assert.equal(res.status, 201);
    if (i === 1) {
      firstId = ((await res.json()) as { profile: { id: string } }).profile.id;
    }
  }

  // 5th profile via duplicate succeeds
  const dupRes = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duplicateFromId: firstId }),
    }),
    { supabase: client }
  );
  assert.equal(dupRes.status, 201);
  const dupBody = (await dupRes.json()) as {
    profile: { name: string };
    profiles: unknown[];
  };
  assert.equal(dupBody.profile.name, "Resume Variant 1 (Copy)");
  assert.equal(dupBody.profiles.length, 5);

  // 6th profile creation is blocked by the DB trigger and returns HTTP 409 with actionable message
  const sixthCreate = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Overflow Resume 6", targetRole: "Staff Engineer" }),
    }),
    { supabase: client }
  );
  assert.equal(sixthCreate.status, 409);
  const sixthBody = (await sixthCreate.json()) as {
    error?: string;
    code?: string;
    maxProfiles?: number;
  };
  assert.equal(sixthBody.code, "RESUME_PROFILE_LIMIT_REACHED");
  assert.equal(sixthBody.maxProfiles, 5);
  assert.match(sixthBody.error ?? "", /5 Resume Profiles/i);
  assert.match(sixthBody.error ?? "", /delete or edit/i);

  // 6th profile via duplicate is also blocked with HTTP 409
  const sixthDup = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duplicateFromId: firstId }),
    }),
    { supabase: client }
  );
  assert.equal(sixthDup.status, 409);
  assert.equal(store.tables.resume_profiles.length, 5);
});

test("DELETE /api/resumes/[id] promotes another Resume Profile when deleting Active Resume and leaves empty list when last is deleted", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "ana.torres@example.com",
    createPublicUser: true,
  });
  const client = store.asUser(user.id);

  const p1 = (
    (await (
      await handleCreateResumeProfile(
        new Request("http://localhost:3000/api/resumes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Primary Data CV", targetRole: "Data Analyst" }),
        }),
        { supabase: client }
      )
    ).json()) as { profile: { id: string } }
  ).profile;

  const p2 = (
    (await (
      await handleCreateResumeProfile(
        new Request("http://localhost:3000/api/resumes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Secondary BI CV", targetRole: "BI Analyst" }),
        }),
        { supabase: client }
      )
    ).json()) as { profile: { id: string } }
  ).profile;

  const p3 = (
    (await (
      await handleCreateResumeProfile(
        new Request("http://localhost:3000/api/resumes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Tertiary Python CV", targetRole: "Python Engineer" }),
        }),
        { supabase: client }
      )
    ).json()) as { profile: { id: string } }
  ).profile;

  // Deleting non-active profile keeps p1 as Active Resume
  const delNonActive = await handleDeleteResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${p3.id}`, { method: "DELETE" }),
    p3.id,
    { supabase: client }
  );
  assert.equal(delNonActive.status, 200);
  const afterDel3 = (await delNonActive.json()) as {
    deletedId: string;
    activeProfileId: string | null;
    profiles: { id: string; isActive: boolean }[];
  };
  assert.equal(afterDel3.deletedId, p3.id);
  assert.equal(afterDel3.activeProfileId, p1.id);
  assert.equal(afterDel3.profiles.length, 2);

  // Deleting Active Resume (p1) promotes remaining p2 to is_active: true
  const delActive = await handleDeleteResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${p1.id}`, { method: "DELETE" }),
    p1.id,
    { supabase: client }
  );
  assert.equal(delActive.status, 200);
  const afterDel1 = (await delActive.json()) as {
    deletedId: string;
    activeProfileId: string | null;
    profiles: { id: string; isActive: boolean }[];
  };
  assert.equal(afterDel1.activeProfileId, p2.id);
  assert.equal(afterDel1.profiles.length, 1);
  assert.equal(afterDel1.profiles[0]?.id, p2.id);
  assert.equal(afterDel1.profiles[0]?.isActive, true);

  // Verify promotion persisted in Supabase table
  const persisted = store.tables.resume_profiles.find((row) => row.id === p2.id);
  assert.equal(persisted?.is_active, true);

  // Deleting last remaining profile leaves empty library (no fictional seed respawn)
  const delLast = await handleDeleteResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${p2.id}`, { method: "DELETE" }),
    p2.id,
    { supabase: client }
  );
  assert.equal(delLast.status, 200);
  const afterDelLast = (await delLast.json()) as {
    activeProfileId: string | null;
    profiles: unknown[];
  };
  assert.deepEqual(afterDelLast.profiles, []);
  assert.equal(afterDelLast.activeProfileId, null);

  // Deleting already-deleted id returns 404
  const delMissing = await handleDeleteResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${p2.id}`, { method: "DELETE" }),
    p2.id,
    { supabase: client }
  );
  assert.equal(delMissing.status, 404);
});

test("RLS user isolation prevents cross-user reads, edits, activation, duplication, or deletion and isolates 5-profile quotas", async () => {
  const store = createInMemorySupabaseStore();
  const userA = seedAuthUser(store, {
    email: "user.a@example.com",
    createPublicUser: true,
  });
  const userB = seedAuthUser(store, {
    email: "user.b@example.com",
    createPublicUser: true,
  });

  const clientA = store.asUser(userA.id);
  const clientB = store.asUser(userB.id);

  // User A creates 5 profiles (reaches cap)
  let userAProfileId = "";
  for (let i = 1; i <= 5; i++) {
    const res = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `User A CV ${i}`,
          targetRole: "Data Engineer",
          content: `# User A CV ${i}\n- Python, SQL`,
        }),
      }),
      { supabase: clientA }
    );
    assert.equal(res.status, 201);
    if (i === 1) {
      userAProfileId = ((await res.json()) as { profile: { id: string } }).profile.id;
    }
  }

  // User B lists only their own profiles (empty)
  const listB = await handleListResumeProfiles(
    new Request("http://localhost:3000/api/resumes"),
    { supabase: clientB }
  );
  assert.equal(listB.status, 200);
  const bodyB = (await listB.json()) as { profiles: unknown[] };
  assert.equal(bodyB.profiles.length, 0);

  // User B cannot read, edit, activate, duplicate, or delete User A's profile
  const getAasB = await handleGetResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${userAProfileId}`),
    userAProfileId,
    { supabase: clientB }
  );
  assert.equal(getAasB.status, 404);

  const patchAasB = await handleUpdateResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${userAProfileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Hijacked", isActive: true }),
    }),
    userAProfileId,
    { supabase: clientB }
  );
  assert.equal(patchAasB.status, 404);

  const dupAasB = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duplicateFromId: userAProfileId }),
    }),
    { supabase: clientB }
  );
  assert.equal(dupAasB.status, 404);

  const delAasB = await handleDeleteResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${userAProfileId}`, {
      method: "DELETE",
    }),
    userAProfileId,
    { supabase: clientB }
  );
  assert.equal(delAasB.status, 404);

  // User B has an independent 5-profile quota despite User A being at 5
  const createB = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "User B CV 1", targetRole: "Backend Engineer" }),
    }),
    { supabase: clientB }
  );
  assert.equal(createB.status, 201);

  // Verify User A's profile was untouched
  const verifyA = await handleGetResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${userAProfileId}`),
    userAProfileId,
    { supabase: clientA }
  );
  assert.equal(verifyA.status, 200);
  const profileA = ((await verifyA.json()) as { profile: { name: string } }).profile;
  assert.equal(profileA.name, "User A CV 1");
});

function sampleStructuredResume(overrides: Partial<StructuredResumeContent> = {}): StructuredResumeContent {
  return {
    contact: {
      fullName: "Elena Vázquez",
      email: "elena@example.com",
      phone: "+52 55 1111 2222",
      location: "Mexico City, Mexico",
    },
    summary: "Senior Analytics Engineer focused on Snowflake, dbt, and Python.",
    skills: ["SQL", "Python", "dbt", "Snowflake", "Power BI"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Analytics Engineer",
        company: "Nubank",
        location: "Mexico City, Mexico",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: ["Built core credit-risk dbt models across 10M users."],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Applied Mathematics",
        startDate: "2015",
        endDate: "2019",
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "LatAm Data Quality Suite",
        role: "Author",
        bullets: ["Automated schema drift checks in Python."],
      },
    ],
    ...overrides,
  };
}

test("structuredContent persists on create/update, auto-renders content, and upgrades legacy null rows on read", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "elena@example.com",
    createPublicUser: true,
  });
  const client = store.asUser(user.id);

  // Create with structuredContent only (content omitted -> deterministically generated)
  const createRes = await handleCreateResumeProfile(
    new Request("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Nubank Tailored CV",
        targetRole: "Senior Analytics Engineer",
        structuredContent: sampleStructuredResume(),
      }),
    }),
    { supabase: client }
  );
  assert.equal(createRes.status, 201);
  const createdBody = (await createRes.json()) as {
    profile: {
      id: string;
      content: string;
      parsedSkills: string[];
      structuredContent: StructuredResumeContent;
    };
  };
  assert.ok(createdBody.profile.content.includes("Senior Analytics Engineer | Nubank"));
  assert.ok(createdBody.profile.parsedSkills.includes("dbt"));
  assert.ok(createdBody.profile.parsedSkills.includes("Snowflake"));
  assert.equal(createdBody.profile.structuredContent.experience.length, 1);
  assert.equal(createdBody.profile.structuredContent.experience[0].company, "Nubank");
  assert.notEqual(store.tables.resume_profiles[0].structured_content, null);

  // Seed a legacy row with structured_content = null and verify GET upgrades it cleanly
  const legacyId = "legacy-resume-row-1";
  store.tables.resume_profiles.push({
    id: legacyId,
    user_id: user.id,
    name: "Legacy Flat CV",
    target_role: "BI Analyst",
    content:
      "# Elena Vázquez\n\n## Experience\n### BI Analyst | Clip\n*CDMX | 2020 - 2022*\n- Automated SQL dashboards.\n\n## Education\n- B.S. Economics — ITAM (2015 - 2019)\n",
    structured_content: null,
    parsed_skills: ["SQL"],
    is_active: false,
    is_master: false,
    original_file_path: null,
    style_profile: null,
    has_user_edits: false,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  });

  const legacyGet = await handleGetResumeProfile(
    new Request(`http://localhost:3000/api/resumes/${legacyId}`),
    legacyId,
    { supabase: client }
  );
  assert.equal(legacyGet.status, 200);
  const legacyBody = (await legacyGet.json()) as {
    profile: { structuredContent: StructuredResumeContent };
  };
  assert.equal(legacyBody.profile.structuredContent.experience.length, 1);
  assert.equal(legacyBody.profile.structuredContent.experience[0].company, "Clip");
  assert.equal(legacyBody.profile.structuredContent.education.length, 1);
  assert.equal(legacyBody.profile.structuredContent.education[0].school, "ITAM");
});

test("POST /api/resumes supports atomic 5-CV slot override with activation and Candidate Profile sync in one round-trip", async () => {
  const previousKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "override@example.com",
      createPublicUser: true,
    });
    const otherUser = seedAuthUser(store, {
      email: "other@example.com",
      createPublicUser: true,
    });
    const client = store.asUser(user.id);
    const otherClient = store.asUser(otherUser.id);

    // Seed Candidate Profile with encrypted PII, Citizenship, Apply Scope, Employment Types, and isolated EEO
    const phoneEnc = encryptField("+52 55 9876 5432");
    const addrEnc = encryptField("Av. Reforma 400, CDMX");
    const genderEnc = encryptField("Female");
    store.tables.profiles.push({
      id: "prof-row-1",
      user_id: user.id,
      full_name: "Elena Vázquez",
      headline: "Junior Data Analyst",
      linkedin: "https://linkedin.com/in/elena",
      city: "Mexico City",
      region: "CDMX",
      country: "Mexico",
      primary_citizenship: "MX",
      secondary_citizenship: "ES",
      apply_scope: "specific",
      apply_countries: ["MX", "US"],
      hide_restricted_citizenship_jobs: true,
      employment_types: ["Full-time", "Contract"],
      phone_encrypted: phoneEnc as never,
      address_encrypted: addrEnc as never,
      synced_resume_id: null,
      synced_career_json: null,
      languages_json: [],
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });
    store.tables.eeo_responses.push({
      id: "eeo-row-1",
      user_id: user.id,
      gender_encrypted: genderEnc as never,
      race_ethnicity_encrypted: null,
      veteran_status_encrypted: null,
      disability_status_encrypted: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });

    // Fill all 5 Resume Profile slots
    const createdIds: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const res = await handleCreateResumeProfile(
        new Request("http://localhost:3000/api/resumes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: `Slot ${i}`, targetRole: `Role ${i}` }),
        }),
        { supabase: client }
      );
      assert.equal(res.status, 201);
      const b = (await res.json()) as { profile: { id: string } };
      createdIds.push(b.profile.id);
    }

    // Without overrideProfileId, 6th create still returns 409
    const overflow = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Overflow", targetRole: "Staff Data" }),
      }),
      { supabase: client }
    );
    assert.equal(overflow.status, 409);

    // Other user cannot override user's slot (RLS -> 404)
    const crossUserOverride = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Hijack",
          overrideProfileId: createdIds[2],
        }),
      }),
      { supabase: otherClient }
    );
    assert.equal(crossUserOverride.status, 404);

    // Atomic slot override on slot #3 at 5/5 with isActive=true and syncToProfile=true
    const tailoredStructured = sampleStructuredResume({
      summary: "Tailored for Nubank Staff Analytics Engineer role.",
    });
    const overrideRes = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Nubank - Staff Analytics Engineer",
          targetRole: "Staff Analytics Engineer",
          structuredContent: tailoredStructured,
          overrideProfileId: createdIds[2],
          isActive: true,
          syncToProfile: true,
        }),
      }),
      { supabase: client }
    );
    assert.equal(overrideRes.status, 200);
    const overrideBody = (await overrideRes.json()) as {
      profile: { id: string; name: string; isActive: boolean };
      profiles: Array<{ id: string; isActive: boolean }>;
      activeProfileId: string | null;
      overriddenProfileId: string;
      profileSynced: boolean;
      syncedCareer: { headline: string; summary: string; skills: string[]; experience: unknown[] };
    };

    assert.equal(overrideBody.profile.id, createdIds[2]);
    assert.equal(overrideBody.overriddenProfileId, createdIds[2]);
    assert.equal(overrideBody.profile.name, "Nubank - Staff Analytics Engineer");
    assert.equal(overrideBody.profile.isActive, true);
    assert.equal(overrideBody.activeProfileId, createdIds[2]);
    assert.equal(overrideBody.profiles.length, 5);
    assert.equal(overrideBody.profiles.filter((p) => p.isActive).length, 1);
    assert.equal(overrideBody.profileSynced, true);
    assert.equal(overrideBody.syncedCareer.headline, "Staff Analytics Engineer");

    // Verify Candidate Profile has ONLY career fields synced, leaving PII/Citizenship/Apply Scope/EEO intact
    const profileRow = store.tables.profiles[0];
    assert.equal(profileRow.synced_resume_id, createdIds[2]);
    assert.equal(profileRow.headline, "Staff Analytics Engineer");
    assert.ok(isEncryptedField(profileRow.phone_encrypted));
    assert.ok(isEncryptedField(profileRow.address_encrypted));
    assert.equal(decryptField(profileRow.phone_encrypted), "+52 55 9876 5432");
    assert.equal(decryptField(profileRow.address_encrypted), "Av. Reforma 400, CDMX");
    assert.equal(profileRow.city, "Mexico City");
    assert.equal(profileRow.primary_citizenship, "MX");
    assert.equal(profileRow.secondary_citizenship, "ES");
    assert.deepEqual(profileRow.apply_countries, ["MX", "US"]);
    assert.equal(profileRow.hide_restricted_citizenship_jobs, true);
    assert.deepEqual(profileRow.employment_types, ["Full-time", "Contract"]);
    assert.ok(isEncryptedField(store.tables.eeo_responses[0].gender_encrypted));
    assert.equal(decryptField(store.tables.eeo_responses[0].gender_encrypted), "Female");

    // Deleting the synced Active Resume promotes another profile AND sets profiles.synced_resume_id to NULL (ON DELETE SET NULL)
    const delRes = await handleDeleteResumeProfile(
      new Request(`http://localhost:3000/api/resumes/${createdIds[2]}`, { method: "DELETE" }),
      createdIds[2],
      { supabase: client }
    );
    assert.equal(delRes.status, 200);
    const delBody = (await delRes.json()) as { activeProfileId: string | null; profiles: unknown[] };
    assert.equal(delBody.profiles.length, 4);
    assert.ok(delBody.activeProfileId && delBody.activeProfileId !== createdIds[2]);
    assert.equal(store.tables.profiles[0].synced_resume_id, null);
  } finally {
    if (previousKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = previousKey;
  }
});

test("POST /api/resumes/[id]/sync-profile syncs only career fields and enforces auth + RLS", async () => {
  const previousKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const userA = seedAuthUser(store, { email: "sync-a@example.com", createPublicUser: true });
    const userB = seedAuthUser(store, { email: "sync-b@example.com", createPublicUser: true });

    // Unauthenticated rejected with 401
    const anonSync = await handleSyncResumeToProfile(
      new Request("http://localhost:3000/api/resumes/r1/sync-profile", { method: "POST" }),
      "r1",
      { supabase: store.asAnon() }
    );
    assert.equal(anonSync.status, 401);

    const createRes = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "BBVA Data CV",
          targetRole: "Lead Data Scientist",
          structuredContent: sampleStructuredResume({
            contact: {
              fullName: "Different Name On CV",
              email: "different@example.com",
              phone: "+52 99 0000 0000",
              location: "Guadalajara, Mexico",
            },
          }),
        }),
      }),
      { supabase: store.asUser(userA.id) }
    );
    const resumeId = ((await createRes.json()) as { profile: { id: string } }).profile.id;

    // Seed User A profile with protected fields
    store.tables.profiles.push({
      id: "prof-a",
      user_id: userA.id,
      full_name: "Canonical User A Name",
      headline: "Old Headline",
      linkedin: "https://linkedin.com/in/canonical-a",
      city: "Monterrey",
      region: "Nuevo León",
      country: "Mexico",
      primary_citizenship: "MX",
      secondary_citizenship: "US",
      apply_scope: "worldwide",
      apply_countries: ["MX", "US", "CA"],
      hide_restricted_citizenship_jobs: false,
      employment_types: ["Full-time"],
      phone_encrypted: encryptField("+52 81 3333 4444") as never,
      address_encrypted: encryptField("Calle Real 100") as never,
      synced_resume_id: null,
      synced_career_json: null,
      languages_json: [],
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });

    // Cross-user sync rejected with 404
    const crossSync = await handleSyncResumeToProfile(
      new Request(`http://localhost:3000/api/resumes/${resumeId}/sync-profile`, { method: "POST" }),
      resumeId,
      { supabase: store.asUser(userB.id) }
    );
    assert.equal(crossSync.status, 404);

    // Owner sync succeeds
    const syncRes = await handleSyncResumeToProfile(
      new Request(`http://localhost:3000/api/resumes/${resumeId}/sync-profile`, { method: "POST" }),
      resumeId,
      { supabase: store.asUser(userA.id) }
    );
    assert.equal(syncRes.status, 200);
    const syncBody = (await syncRes.json()) as {
      profileSynced: boolean;
      resumeProfileId: string;
      syncedCareer: { headline: string; skills: string[]; experience: unknown[]; education: unknown[]; projects: unknown[] };
    };
    assert.equal(syncBody.profileSynced, true);
    assert.equal(syncBody.resumeProfileId, resumeId);
    assert.equal(syncBody.syncedCareer.headline, "Lead Data Scientist");
    assert.equal(syncBody.syncedCareer.experience.length, 1);
    assert.equal(syncBody.syncedCareer.education.length, 1);
    assert.equal(syncBody.syncedCareer.projects.length, 1);

    // Protected personal/PII/geo/citizenship/apply_scope fields remain completely untouched
    const prof = store.tables.profiles[0];
    assert.equal(prof.full_name, "Canonical User A Name");
    assert.equal(prof.linkedin, "https://linkedin.com/in/canonical-a");
    assert.equal(prof.city, "Monterrey");
    assert.equal(prof.region, "Nuevo León");
    assert.equal(prof.country, "Mexico");
    assert.equal(prof.primary_citizenship, "MX");
    assert.equal(prof.secondary_citizenship, "US");
    assert.equal(prof.apply_scope, "worldwide");
    assert.deepEqual(prof.apply_countries, ["MX", "US", "CA"]);
    assert.ok(isEncryptedField(prof.phone_encrypted));
    assert.ok(isEncryptedField(prof.address_encrypted));
    assert.equal(decryptField(prof.phone_encrypted), "+52 81 3333 4444");
    assert.equal(decryptField(prof.address_encrypted), "Calle Real 100");
    assert.equal(prof.headline, "Lead Data Scientist");
    assert.equal(prof.synced_resume_id, resumeId);
    // No EEO row created or mutated
    assert.equal(store.tables.eeo_responses.length, 0);
  } finally {
    if (previousKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = previousKey;
  }
});

test("editing Certifications on the Active Resume auto-syncs profiles.synced_career_json while inactive edits do not overwrite it", async () => {
  const previousKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "autosync-cert@example.com",
      createPublicUser: true,
    });
    const client = store.asUser(user.id);

    store.tables.profiles.push({
      id: "prof-autosync-1",
      user_id: user.id,
      full_name: "Protected Full Name",
      headline: "Initial Headline",
      linkedin: "https://linkedin.com/in/protected",
      city: "Mexico City",
      region: "CDMX",
      country: "Mexico",
      primary_citizenship: "MX",
      secondary_citizenship: null,
      apply_scope: "specific",
      apply_countries: ["MX"],
      hide_restricted_citizenship_jobs: false,
      employment_types: ["Full-time"],
      phone_encrypted: encryptField("+52 55 1111 2222") as never,
      address_encrypted: encryptField("Av. Reforma 123") as never,
      synced_resume_id: null,
      synced_career_json: null,
      languages_json: [],
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });

    // Create Active Resume #1 and Inactive Resume #2
    const activeCreate = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Active Data CV",
          targetRole: "Senior Data Engineer",
          isActive: true,
        }),
      }),
      { supabase: client }
    );
    assert.equal(activeCreate.status, 201);
    const activeProfile = (
      (await activeCreate.json()) as {
        profile: { id: string; structuredContent: Record<string, unknown> };
      }
    ).profile;

    const inactiveCreate = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Inactive Backup CV",
          targetRole: "Product Analyst",
          isActive: false,
        }),
      }),
      { supabase: client }
    );
    assert.equal(inactiveCreate.status, 201);
    const inactiveProfile = (
      (await inactiveCreate.json()) as {
        profile: { id: string; structuredContent: Record<string, unknown> };
      }
    ).profile;

    // Edit Certifications on the Active Resume -> must auto-sync to profiles.synced_career_json
    const activePatchRes = await handleUpdateResumeProfile(
      new Request(`http://localhost:3000/api/resumes/${activeProfile.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          structuredContent: {
            ...activeProfile.structuredContent,
            contact: {
              fullName: "CV Contact Name Should Not Overwrite Profile",
              email: "cv@example.com",
              phone: "+52 55 9999 0000",
              location: "Guadalajara",
            },
            certifications: [
              {
                id: "cert-aws-1",
                name: "AWS Certified Data Engineer – Associate",
                issuer: "Amazon Web Services",
                issueDate: "Mar 2025",
                expirationDate: "Expected Mar 2028",
                credentialId: "AWS-DE-777",
              },
            ],
          },
        }),
      }),
      activeProfile.id,
      { supabase: client }
    );
    assert.equal(activePatchRes.status, 200);

    const profAfterActive = store.tables.profiles[0];
    assert.equal(profAfterActive.synced_resume_id, activeProfile.id);
    const syncedAfterActive = profAfterActive.synced_career_json as {
      certifications?: Array<{ name: string; issuer: string; expirationDate?: string }>;
    } | null;
    assert.ok(syncedAfterActive, "Expected profiles.synced_career_json to be populated");
    assert.equal(syncedAfterActive.certifications?.length, 1);
    assert.equal(
      syncedAfterActive.certifications?.[0]?.name,
      "AWS Certified Data Engineer – Associate"
    );
    assert.equal(syncedAfterActive.certifications?.[0]?.expirationDate, "Expected Mar 2028");
    // Contact PII must NEVER be overwritten
    assert.equal(profAfterActive.full_name, "Protected Full Name");
    assert.ok(isEncryptedField(profAfterActive.phone_encrypted));
    assert.ok(isEncryptedField(profAfterActive.address_encrypted));
    assert.equal(decryptField(profAfterActive.phone_encrypted), "+52 55 1111 2222");
    assert.equal(decryptField(profAfterActive.address_encrypted), "Av. Reforma 123");

    // Edit Certifications on the INACTIVE Resume -> must NOT overwrite profiles.synced_career_json
    const inactivePatchRes = await handleUpdateResumeProfile(
      new Request(`http://localhost:3000/api/resumes/${inactiveProfile.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          structuredContent: {
            ...inactiveProfile.structuredContent,
            certifications: [
              {
                id: "cert-inactive-1",
                name: "Inactive Only Certification",
                issuer: "Other Issuer",
                issueDate: "Jan 2024",
              },
            ],
          },
        }),
      }),
      inactiveProfile.id,
      { supabase: client }
    );
    assert.equal(inactivePatchRes.status, 200);

    const profAfterInactive = store.tables.profiles[0];
    assert.equal(profAfterInactive.synced_resume_id, activeProfile.id);
    const syncedAfterInactive = profAfterInactive.synced_career_json as {
      certifications?: Array<{ name: string }>;
    };
    assert.equal(syncedAfterInactive.certifications?.length, 1);
    assert.equal(
      syncedAfterInactive.certifications?.[0]?.name,
      "AWS Certified Data Engineer – Associate"
    );
  } finally {
    if (previousKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = previousKey;
  }
});
