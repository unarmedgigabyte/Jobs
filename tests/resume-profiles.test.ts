import test from "node:test";
import assert from "node:assert/strict";
import {
  handleCreateResumeProfile,
  handleDeleteResumeProfile,
  handleGetResumeProfile,
  handleListResumeProfiles,
  handleUpdateResumeProfile,
} from "../src/lib/resume-profiles-handler";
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
