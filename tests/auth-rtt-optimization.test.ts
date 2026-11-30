import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { loadCurrentUserInitial } from "../src/lib/auth-flow";
import { loadDashboardData } from "../src/lib/dashboard-loader";
import { handlePostManualJobEntry } from "../src/lib/manual-job-entry-handler";
import {
  completeOnboarding,
  saveCareerStepDraft,
  saveNameStepDraft,
  saveResumeStepDraft,
} from "../src/lib/onboarding-service";
import {
  loadCandidateProfileAndEeo,
  updateCandidateProfile,
} from "../src/lib/profile-service";
import {
  createResumeProfileRecord,
  listResumeProfiles,
  syncResumeProfileToCandidateProfile,
} from "../src/lib/resume-profiles";
import { runWithRequestAuthScope } from "../src/lib/supabase/server";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
  type InMemorySupabaseClient,
} from "./helpers/in-memory-supabase";

function withMasterKey<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = key;
  return fn().finally(() => {
    if (previous === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = previous;
    }
  });
}

function makeFormData(entries: Record<string, string | string[]>): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    if (Array.isArray(value)) {
      for (const item of value) form.append(key, item);
    } else {
      form.set(key, value);
    }
  }
  return form;
}

function instrumentSupabaseClient(client: InMemorySupabaseClient) {
  let getUserCalls = 0;
  let usersTableCalls = 0;

  const instrumented: InMemorySupabaseClient = {
    get role() {
      return client.role;
    },
    auth: {
      ...client.auth,
      getUser: async () => {
        getUserCalls += 1;
        return client.auth.getUser();
      },
    },
    from: ((table: Parameters<InMemorySupabaseClient["from"]>[0]) => {
      if (table === "users") {
        usersTableCalls += 1;
      }
      return client.from(table);
    }) as InMemorySupabaseClient["from"],
  };

  return {
    client: instrumented,
    get getUserCalls() {
      return getUserCalls;
    },
    get usersTableCalls() {
      return usersTableCalls;
    },
    resetCounts() {
      getUserCalls = 0;
      usersTableCalls = 0;
    },
  };
}

test("Slice 1: authenticated Dashboard, CV, and Profile page renders invoke auth.getUser() at most once per request", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "sofia@flowfru.mx",
    createPublicUser: true,
    user_metadata: { full_name: "Sofía Garza" },
  });
  const spied = instrumentSupabaseClient(store.asUser(user.id));

  // Dashboard render: AppShell (loadCurrentUserInitial) + DashboardPage (loadDashboardData -> listResumeProfiles)
  await runWithRequestAuthScope(async () => {
    const [shell, dashboard] = await Promise.all([
      loadCurrentUserInitial(spied.client as never),
      loadDashboardData(spied.client as never),
    ]);
    assert.equal(shell.isAuthenticated, true);
    assert.equal(dashboard.isGuest, false);
  });
  assert.equal(
    spied.getUserCalls,
    1,
    `Dashboard render should call auth.getUser() once, got ${spied.getUserCalls}`
  );

  // Direct loadDashboardData (without outer scope) must also call auth.getUser() only once
  spied.resetCounts();
  await loadDashboardData(spied.client as never);
  assert.equal(
    spied.getUserCalls,
    1,
    `loadDashboardData alone should call auth.getUser() once, got ${spied.getUserCalls}`
  );

  // Profile render: AppShell + ProfilePage
  spied.resetCounts();
  await runWithRequestAuthScope(async () => {
    await Promise.all([
      loadCurrentUserInitial(spied.client as never),
      loadCandidateProfileAndEeo({ supabase: spied.client }),
    ]);
  });
  assert.equal(
    spied.getUserCalls,
    1,
    `Profile render should call auth.getUser() once, got ${spied.getUserCalls}`
  );

  // CV render: AppShell + CvCustomizerPage (listResumeProfiles)
  spied.resetCounts();
  await runWithRequestAuthScope(async () => {
    await Promise.all([
      loadCurrentUserInitial(spied.client as never),
      listResumeProfiles({ supabase: spied.client }),
    ]);
  });
  assert.equal(
    spied.getUserCalls,
    1,
    `CV render should call auth.getUser() once, got ${spied.getUserCalls}`
  );
});

test("Slice 1: Onboarding step actions, completeOnboarding, updateCandidateProfile, and syncResumeProfile invoke auth.getUser() once per action", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "diego@flowfru.mx",
      createPublicUser: true,
    });
    const spied = instrumentSupabaseClient(store.asUser(user.id));

    await saveResumeStepDraft(
      makeFormData({
        fullName: "Diego Ramírez",
        email: "diego@flowfru.mx",
        summary: "Data Analyst",
        skills: "SQL, Python",
      }),
      { supabase: spied.client }
    );
    assert.equal(spied.getUserCalls, 1, "saveResumeStepDraft must call auth.getUser() once");

    spied.resetCounts();
    await saveNameStepDraft(
      makeFormData({
        fullName: "Diego Ramírez",
        phone: "+52 55 1234 5678",
        address: "Reforma 222",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
      }),
      { supabase: spied.client }
    );
    assert.equal(spied.getUserCalls, 1, "saveNameStepDraft must call auth.getUser() once");

    spied.resetCounts();
    await saveCareerStepDraft(
      makeFormData({
        headline: "Senior Data Analyst",
        primaryCitizenship: "MX",
      }),
      { supabase: spied.client }
    );
    assert.equal(spied.getUserCalls, 1, "saveCareerStepDraft must call auth.getUser() once");

    spied.resetCounts();
    await completeOnboarding(
      makeFormData({
        gender: "Male",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase: spied.client }
    );
    assert.equal(spied.getUserCalls, 1, "completeOnboarding must call auth.getUser() once");

    spied.resetCounts();
    await updateCandidateProfile(
      makeFormData({
        fullName: "Diego Ramírez",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
        primaryCitizenship: "MX",
        applyCountries: "MX",
        gender: "",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase: spied.client }
    );
    assert.equal(spied.getUserCalls, 1, "updateCandidateProfile must call auth.getUser() once");

    const created = await createResumeProfileRecord(
      { name: "Data CV", targetRole: "Data Analyst" },
      { supabase: spied.client }
    );
    spied.resetCounts();
    await syncResumeProfileToCandidateProfile(created.id, { supabase: spied.client });
    assert.equal(
      spied.getUserCalls,
      1,
      "syncResumeProfileToCandidateProfile must call auth.getUser() once"
    );
  });
});

test("Slice 2: intermediate Onboarding steps, Onboarding completion, Profile save, Resume creation, and Manual Job Entry run zero users.upsert() calls when public.users row exists", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "existing@flowfru.mx",
      createPublicUser: true,
    });
    const spied = instrumentSupabaseClient(store.asUser(user.id));

    await saveResumeStepDraft(
      makeFormData({ fullName: "Ana López", email: "existing@flowfru.mx", skills: "SQL" }),
      { supabase: spied.client }
    );
    await saveNameStepDraft(
      makeFormData({
        fullName: "Ana López",
        phone: "+52 55 1111 2222",
        address: "Polanco 100",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
      }),
      { supabase: spied.client }
    );
    await saveCareerStepDraft(
      makeFormData({ headline: "Data Engineer", primaryCitizenship: "MX" }),
      { supabase: spied.client }
    );
    await completeOnboarding(
      makeFormData({ gender: "", raceEthnicity: "", veteranStatus: "", disabilityStatus: "" }),
      { supabase: spied.client }
    );
    await updateCandidateProfile(
      makeFormData({
        fullName: "Ana López",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
        primaryCitizenship: "MX",
        applyCountries: "MX",
        gender: "",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase: spied.client }
    );
    await createResumeProfileRecord(
      { name: "Analytics CV", targetRole: "Data Engineer" },
      { supabase: spied.client }
    );
    const manualRes = await handlePostManualJobEntry(
      new NextRequest("http://localhost:3000/api/jobs/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Data Engineer",
          company: "Clip",
          url: "https://jobs.lever.co/clip/no-upsert-check",
          description: "Build SQL and Python pipelines in Mexico City.",
          location: "Mexico City, Mexico",
        }),
      }),
      spied.client as never
    );
    assert.equal(manualRes.status, 201);

    assert.equal(
      spied.usersTableCalls,
      0,
      `Expected 0 redundant users.upsert() calls when public.users row exists, got ${spied.usersTableCalls}`
    );
  });
});

test("Slice 2: missing public.users row triggers safe single fallback upsert on 23503 FK conflict and succeeds", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    // 1. Onboarding draft fallback
    const store1 = createInMemorySupabaseStore();
    const user1 = seedAuthUser(store1, {
      email: "legacy-onboard@flowfru.mx",
      createPublicUser: false,
    });
    const spied1 = instrumentSupabaseClient(store1.asUser(user1.id));

    await saveNameStepDraft(
      makeFormData({
        fullName: "Legacy User",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
      }),
      { supabase: spied1.client }
    );
    assert.equal(store1.tables.users.length, 1);
    assert.equal(spied1.usersTableCalls, 1, "Fallback should upsert public.users exactly once");

    // Subsequent step must NOT call users.upsert() again now that row exists
    spied1.resetCounts();
    await saveCareerStepDraft(
      makeFormData({ headline: "Analytics Engineer", primaryCitizenship: "MX" }),
      { supabase: spied1.client }
    );
    assert.equal(spied1.usersTableCalls, 0);

    // 2. Profile save fallback
    const store2 = createInMemorySupabaseStore();
    const user2 = seedAuthUser(store2, {
      email: "legacy-profile@flowfru.mx",
      createPublicUser: false,
    });
    const spied2 = instrumentSupabaseClient(store2.asUser(user2.id));

    await updateCandidateProfile(
      makeFormData({
        fullName: "Legacy Profile User",
        city: "Monterrey",
        region: "Nuevo León",
        country: "Mexico",
        primaryCitizenship: "MX",
        applyCountries: "MX",
        gender: "Female",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase: spied2.client }
    );
    assert.equal(store2.tables.users.length, 1);
    assert.equal(store2.tables.profiles.length, 1);
    assert.equal(store2.tables.eeo_responses.length, 1);
    assert.equal(spied2.usersTableCalls, 1, "Profile save fallback should upsert public.users once");

    // 3. Manual Job Entry fallback
    const store3 = createInMemorySupabaseStore();
    const user3 = seedAuthUser(store3, {
      email: "legacy-manual@flowfru.mx",
      createPublicUser: false,
    });
    const spied3 = instrumentSupabaseClient(store3.asUser(user3.id));

    const manualRes = await handlePostManualJobEntry(
      new NextRequest("http://localhost:3000/api/jobs/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Backend Engineer",
          company: "Kavak",
          url: "https://jobs.lever.co/kavak/legacy-fallback-1",
          description: "Build TypeScript services in CDMX.",
          location: "Mexico City, Mexico",
        }),
      }),
      spied3.client as never
    );
    assert.equal(manualRes.status, 201);
    assert.equal(store3.tables.users.length, 1);
    assert.equal(spied3.usersTableCalls, 1, "Manual job entry fallback should upsert public.users once");
  });
});

function createConcurrencyTrackedClient(base: InMemorySupabaseClient) {
  let inFlight = 0;
  let maxConcurrent = 0;
  const activeOps = new Set<string>();
  const overlappedPairs = new Set<string>();

  const recordStart = (label: string) => {
    for (const other of activeOps) {
      overlappedPairs.add([other, label].sort().join(" + "));
    }
    activeOps.add(label);
    inFlight += 1;
    if (inFlight > maxConcurrent) maxConcurrent = inFlight;
  };

  const recordEnd = (label: string) => {
    activeOps.delete(label);
    inFlight -= 1;
  };

  const delayTick = () => new Promise<void>((resolve) => setTimeout(resolve, 15));

  const wrapped: InMemorySupabaseClient = {
    get role() {
      return base.role;
    },
    auth: {
      ...base.auth,
      updateUser: async (attrs) => {
        recordStart("auth.updateUser");
        try {
          await delayTick();
          return await base.auth.updateUser(attrs);
        } finally {
          recordEnd("auth.updateUser");
        }
      },
    },
    from: ((table: Parameters<InMemorySupabaseClient["from"]>[0]) => {
      const builder = base.from(table);
      let opKind = "select";

      const proxy = new Proxy(builder, {
        get(target, prop, receiver) {
          if (prop === "upsert" || prop === "insert" || prop === "update" || prop === "delete") {
            opKind = String(prop);
          }
          if (prop === "then") {
            return (
              onfulfilled?: (value: unknown) => unknown,
              onrejected?: (reason: unknown) => unknown
            ) => {
              const label = `${table}.${opKind}`;
              const run = async () => {
                recordStart(label);
                try {
                  await delayTick();
                  return await target;
                } finally {
                  recordEnd(label);
                }
              };
              return run().then(onfulfilled, onrejected);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          if (typeof value === "function") {
            return (...args: unknown[]) => {
              const ret = value.apply(target, args);
              return ret === target ? proxy : ret;
            };
          }
          return value;
        },
      });
      return proxy;
    }) as InMemorySupabaseClient["from"],
  };

  return {
    client: wrapped,
    get maxConcurrent() {
      return maxConcurrent;
    },
    get overlappedPairs() {
      return overlappedPairs;
    },
  };
}

test("Slice 3: updateCandidateProfile and completeOnboarding parallelize independent database writes", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    // 1. updateCandidateProfile must parallelize profiles.upsert and eeo_responses.upsert
    const store1 = createInMemorySupabaseStore();
    const user1 = seedAuthUser(store1, { email: "parallel-profile@flowfru.mx", createPublicUser: true });
    const tracked1 = createConcurrencyTrackedClient(store1.asUser(user1.id));

    await updateCandidateProfile(
      makeFormData({
        fullName: "Parallel Profile",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
        primaryCitizenship: "MX",
        applyCountries: "MX",
        gender: "Female",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase: tracked1.client }
    );

    assert.ok(
      tracked1.maxConcurrent >= 2,
      `Expected updateCandidateProfile to run writes concurrently, maxConcurrent=${tracked1.maxConcurrent}`
    );
    assert.ok(
      tracked1.overlappedPairs.has("eeo_responses.upsert + profiles.upsert"),
      `Expected profiles.upsert and eeo_responses.upsert to overlap; got ${Array.from(tracked1.overlappedPairs).join(", ")}`
    );

    // 2. completeOnboarding must parallelize profiles.upsert + eeo_responses.upsert
    // AND parallelize onboarding_drafts.delete + auth.updateUser
    const store2 = createInMemorySupabaseStore();
    const user2 = seedAuthUser(store2, { email: "parallel-onboard@flowfru.mx", createPublicUser: true });
    await saveResumeStepDraft(
      makeFormData({ fullName: "Parallel Onboard", email: "parallel-onboard@flowfru.mx", skills: "SQL" }),
      { supabase: store2.asUser(user2.id) }
    );
    const tracked2 = createConcurrencyTrackedClient(store2.asUser(user2.id));

    await completeOnboarding(
      makeFormData({
        gender: "Male",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase: tracked2.client }
    );

    assert.ok(
      tracked2.overlappedPairs.has("eeo_responses.upsert + profiles.upsert"),
      `Expected completeOnboarding profiles.upsert + eeo_responses.upsert to overlap; got ${Array.from(tracked2.overlappedPairs).join(", ")}`
    );
    assert.ok(
      tracked2.overlappedPairs.has("auth.updateUser + onboarding_drafts.delete"),
      `Expected completeOnboarding onboarding_drafts.delete + auth.updateUser to overlap; got ${Array.from(tracked2.overlappedPairs).join(", ")}`
    );
  });
});
