import test from "node:test";
import assert from "node:assert/strict";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

test("auth lifecycle models signUp, signInWithPassword, getUser, updateUser, OAuth, and signOut", async () => {
  const store = createInMemorySupabaseStore();
  const client = store.asAnon();

  // Signed-out client returns null user
  const initial = await client.auth.getUser();
  assert.equal(initial.error, null);
  assert.equal(initial.data.user, null);

  // Sign up creates user and establishes authenticated session
  const signedUp = await client.auth.signUp({
    email: "maria.nunez@example.com",
    password: "secure-password-123",
    options: { data: { full_name: "María José Núñez" } },
  });
  assert.equal(signedUp.error, null);
  assert.ok(signedUp.data.user?.id);
  assert.equal(signedUp.data.user?.email, "maria.nunez@example.com");
  assert.equal(signedUp.data.user?.user_metadata.full_name, "María José Núñez");

  // Duplicate sign-up fails
  const duplicate = await store.asAnon().auth.signUp({
    email: "MARIA.NUNEZ@example.com",
    password: "another-password-123",
  });
  assert.ok(duplicate.error);
  assert.equal(duplicate.data.user, null);

  // Update metadata while signed in
  const updated = await client.auth.updateUser({
    data: { onboarding_completed: true },
  });
  assert.equal(updated.error, null);
  assert.equal(updated.data.user?.user_metadata.onboarding_completed, true);
  assert.equal(updated.data.user?.user_metadata.full_name, "María José Núñez");

  // Sign out clears session
  const signedOut = await client.auth.signOut();
  assert.equal(signedOut.error, null);
  assert.equal((await client.auth.getUser()).data.user, null);

  // Wrong password fails
  const badLogin = await client.auth.signInWithPassword({
    email: "maria.nunez@example.com",
    password: "wrong-password",
  });
  assert.ok(badLogin.error);
  assert.equal(badLogin.data.user, null);

  // Valid password restores session
  const goodLogin = await client.auth.signInWithPassword({
    email: "maria.nunez@example.com",
    password: "secure-password-123",
  });
  assert.equal(goodLogin.error, null);
  assert.equal(goodLogin.data.user?.id, signedUp.data.user?.id);

  // OAuth returns redirect URL
  const oauth = await store.asAnon().auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: "http://localhost:3000/auth/callback?next=/dashboard" },
  });
  assert.equal(oauth.error, null);
  assert.equal(oauth.data.provider, "google");
  assert.match(oauth.data.url ?? "", /google/);
  assert.match(oauth.data.url ?? "", /auth%2Fcallback/);

  // Seeded user helper binds a client directly to an existing user
  const seeded = seedAuthUser(store, {
    email: "carlos@example.com",
    password: "password-456",
  });
  const seededClient = store.asUser(seeded.id);
  const seededUser = await seededClient.auth.getUser();
  assert.equal(seededUser.data.user?.id, seeded.id);
});

test("user-owned tables enforce strict per-user RLS and reject cut tables", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, { email: "alice@example.com" });
  const bob = seedAuthUser(store, { email: "bob@example.com" });

  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);
  const anonClient = store.asAnon();
  const serviceClient = store.asServiceRole();

  // Cut tables do not exist
  const legacyApps = await serviceClient.from("applications" as never).select("*");
  assert.equal(legacyApps.error?.code, "42P01");
  const legacyDrafts = await serviceClient.from("cv_drafts" as never).select("*");
  assert.equal(legacyDrafts.error?.code, "42P01");

  // Alice inserts her own users, profiles, eeo_responses, onboarding_drafts rows
  const userInsert = await aliceClient
    .from("users")
    .insert({ id: alice.id, email: alice.email })
    .select()
    .single();
  assert.equal(userInsert.error, null);
  assert.equal(userInsert.data?.id, alice.id);
  assert.equal(userInsert.data?.byok_credentials_encrypted, null);

  const profileInsert = await aliceClient
    .from("profiles")
    .insert({
      user_id: alice.id,
      full_name: "Alice Reyes",
      primary_citizenship: "MX",
      secondary_citizenship: "US",
      hide_restricted_citizenship_jobs: true,
      employment_types: ["full_time"],
      phone_encrypted: { ciphertext: "abc", iv: "def", wrappedKey: "ghi" },
    })
    .select()
    .single();
  assert.equal(profileInsert.error, null);
  assert.deepEqual(profileInsert.data?.apply_countries, ["MX"]);
  assert.equal(profileInsert.data?.apply_scope, "specific");

  const eeoInsert = await aliceClient
    .from("eeo_responses")
    .insert({
      user_id: alice.id,
      gender_encrypted: { ciphertext: "enc-g" },
      race_ethnicity_encrypted: { ciphertext: "enc-r" },
      veteran_status_encrypted: { ciphertext: "enc-v" },
      disability_status_encrypted: { ciphertext: "enc-d" },
    })
    .select()
    .single();
  assert.equal(eeoInsert.error, null);

  const draftInsert = await aliceClient
    .from("onboarding_drafts")
    .upsert({ user_id: alice.id, draft_json: { step: 2, fullName: "Alice" } }, { onConflict: "user_id" })
    .select()
    .single();
  assert.equal(draftInsert.error, null);
  assert.deepEqual(draftInsert.data?.draft_json, { step: 2, fullName: "Alice" });

  // Anon cannot read or insert any user-owned table
  for (const table of ["users", "profiles", "eeo_responses", "onboarding_drafts"] as const) {
    const anonRead = await anonClient.from(table).select("*");
    assert.equal(anonRead.error?.code, "42501");
  }
  const anonWrite = await anonClient.from("users").insert({ id: bob.id, email: bob.email });
  assert.equal(anonWrite.error?.code, "42501");

  // Bob cannot see, spoof-insert, update, or delete Alice's rows
  assert.deepEqual((await bobClient.from("users").select("*")).data, []);
  assert.deepEqual((await bobClient.from("profiles").select("*")).data, []);
  assert.deepEqual((await bobClient.from("eeo_responses").select("*")).data, []);
  assert.deepEqual((await bobClient.from("onboarding_drafts").select("*")).data, []);

  const spoofProfile = await bobClient.from("profiles").insert({
    user_id: alice.id,
    full_name: "Spoofed",
  });
  assert.equal(spoofProfile.error?.code, "42501");

  const bobUpdateAlice = await bobClient
    .from("profiles")
    .update({ full_name: "Hacked" })
    .eq("user_id", alice.id)
    .select();
  assert.equal(bobUpdateAlice.error, null);
  assert.deepEqual(bobUpdateAlice.data, []);

  const bobDeleteAlice = await bobClient
    .from("eeo_responses")
    .delete()
    .eq("user_id", alice.id)
    .select();
  assert.equal(bobDeleteAlice.error, null);
  assert.deepEqual(bobDeleteAlice.data, []);

  // Alice can clear encrypted fields to NULL
  const cleared = await aliceClient
    .from("eeo_responses")
    .update({ gender_encrypted: null })
    .eq("user_id", alice.id)
    .select()
    .single();
  assert.equal(cleared.error, null);
  assert.equal(cleared.data?.gender_encrypted, null);

  // Invalid ISO citizenship rejected with check_violation
  const badIso = await aliceClient
    .from("profiles")
    .update({ primary_citizenship: "Mexico" })
    .eq("user_id", alice.id);
  assert.equal(badIso.error?.code, "23514");

  // Service role bypasses RLS and sees Alice's row
  const serviceRead = await serviceClient.from("profiles").select("*").eq("user_id", alice.id);
  assert.equal(serviceRead.error, null);
  assert.equal(serviceRead.data?.length, 1);
  assert.equal(serviceRead.data?.[0]?.full_name, "Alice Reyes");
});

test("resume_profiles enforces 5-profile cap and single active-resume invariant per user", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, { email: "alice-cv@example.com", createPublicUser: true });
  const bob = seedAuthUser(store, { email: "bob-cv@example.com", createPublicUser: true });
  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);

  // Insert 5 resume profiles for Alice, first marked active
  const createdIds: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const res = await aliceClient
      .from("resume_profiles")
      .insert({
        user_id: alice.id,
        name: `Resume ${i}`,
        target_role: "Data Analyst",
        content: `CV content ${i}`,
        parsed_skills: ["SQL", "Python"],
        is_active: i === 1,
      })
      .select()
      .single();
    assert.equal(res.error, null, `expected resume ${i} to succeed`);
    assert.ok(res.data?.id);
    createdIds.push(res.data!.id);
  }

  // 6th resume for Alice fails with check_violation (23514)
  const sixth = await aliceClient.from("resume_profiles").insert({
    user_id: alice.id,
    name: "Resume 6",
    content: "Overflow CV",
  });
  assert.equal(sixth.error?.code, "23514");
  assert.match(sixth.error?.message ?? "", /5 resume profiles/i);

  // Bob's independent 5-profile quota is unaffected and Bob can activate his own resume
  const bobRes = await bobClient
    .from("resume_profiles")
    .insert({
      user_id: bob.id,
      name: "Bob Primary",
      content: "Bob CV",
      is_active: true,
    })
    .select()
    .single();
  assert.equal(bobRes.error, null);
  assert.equal(bobRes.data?.is_active, true);

  // Activating Resume #3 for Alice automatically deactivates Resume #1
  const activateThird = await aliceClient
    .from("resume_profiles")
    .update({ is_active: true })
    .eq("id", createdIds[2])
    .select()
    .single();
  assert.equal(activateThird.error, null);
  assert.equal(activateThird.data?.is_active, true);

  const aliceActive = await aliceClient
    .from("resume_profiles")
    .select("*")
    .eq("is_active", true);
  assert.equal(aliceActive.error, null);
  assert.equal(aliceActive.data?.length, 1);
  assert.equal(aliceActive.data?.[0]?.id, createdIds[2]);

  // Bob's active resume remains untouched
  const bobActive = await bobClient
    .from("resume_profiles")
    .select("*")
    .eq("is_active", true);
  assert.equal(bobActive.data?.length, 1);
  assert.equal(bobActive.data?.[0]?.id, bobRes.data?.id);

  // Deleting one resume allows Alice to create a replacement (active), clearing #3
  const deleted = await aliceClient
    .from("resume_profiles")
    .delete()
    .eq("id", createdIds[4]);
  assert.equal(deleted.error, null);

  const replacement = await aliceClient
    .from("resume_profiles")
    .insert({
      user_id: alice.id,
      name: "Analytics Engineer CV",
      content: "dbt + SQL",
      is_active: true,
    })
    .select()
    .single();
  assert.equal(replacement.error, null);

  const activeAfterInsert = await aliceClient
    .from("resume_profiles")
    .select("*")
    .eq("is_active", true);
  assert.equal(activeAfterInsert.data?.length, 1);
  assert.equal(activeAfterInsert.data?.[0]?.id, replacement.data?.id);
});

test("job_postings enforces public active reads, write boundaries, unique source_url upsert, and check constraints", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, { email: "alice-jobs@example.com", createPublicUser: true });
  const bob = seedAuthUser(store, { email: "bob-jobs@example.com", createPublicUser: true });

  const serviceClient = store.asServiceRole();
  const anonClient = store.asAnon();
  const aliceClient = store.asUser(alice.id);
  const bobClient = store.asUser(bob.id);

  // Service role ingests 1 active and 1 closed job posting
  const firstSeen = "2026-10-01T10:00:00.000Z";
  const ingestedActive = await serviceClient
    .from("job_postings")
    .insert({
      id: "openjobs_1",
      source: "open-jobs",
      source_url: "https://careers.acme.mx/jobs/data-analyst-1",
      title: "Senior Data Analyst",
      company: "Acme MX",
      location: "CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      raw_text: "SQL, Python, Power BI required.",
      status: "active",
      first_seen_at: firstSeen,
      last_seen_at: firstSeen,
      freshness_verdict: "fresh",
    })
    .select()
    .single();
  assert.equal(ingestedActive.error, null);

  const ingestedClosed = await serviceClient
    .from("job_postings")
    .insert({
      id: "openjobs_2",
      source: "open-jobs",
      source_url: "https://careers.acme.mx/jobs/closed-role",
      title: "Closed BI Role",
      company: "Acme MX",
      location: "Monterrey, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "monterrey",
      workplace_type: "onsite",
      raw_text: "No longer open.",
      status: "closed",
      freshness_verdict: "ghost",
    })
    .select()
    .single();
  assert.equal(ingestedClosed.error, null);

  // Anon and authenticated SELECT see only active postings
  const anonJobs = await anonClient.from("job_postings").select("*");
  assert.equal(anonJobs.error, null);
  assert.equal(anonJobs.data?.length, 1);
  assert.equal(anonJobs.data?.[0]?.id, "openjobs_1");

  const aliceJobs = await aliceClient.from("job_postings").select("*");
  assert.equal(aliceJobs.error, null);
  assert.equal(aliceJobs.data?.length, 1);

  // Service role sees both active and closed postings
  const serviceJobs = await serviceClient.from("job_postings").select("*");
  assert.equal(serviceJobs.data?.length, 2);

  // Anon cannot insert, update, or delete job_postings
  const anonInsert = await anonClient.from("job_postings").insert({
    source: "manual",
    source_url: "https://example.com/anon-job",
    title: "Unauthorized",
    company: "Anon",
    location: "CDMX",
    raw_text: "Blocked",
  });
  assert.equal(anonInsert.error?.code, "42501");

  // Authenticated user cannot insert ingested (null submitted_by_user_id) or spoof another user
  const nullSubmit = await aliceClient.from("job_postings").insert({
    source: "open-jobs",
    source_url: "https://example.com/spoof-system",
    title: "Spoof System",
    company: "Acme",
    location: "CDMX",
    raw_text: "Blocked",
    submitted_by_user_id: null,
  });
  assert.equal(nullSubmit.error?.code, "42501");

  const spoofOther = await aliceClient.from("job_postings").insert({
    source: "manual",
    source_url: "https://example.com/spoof-bob",
    title: "Spoof Bob",
    company: "Acme",
    location: "CDMX",
    raw_text: "Blocked",
    submitted_by_user_id: bob.id,
  });
  assert.equal(spoofOther.error?.code, "42501");

  // Authenticated Manual Job Entry succeeds when submitted_by_user_id === auth.uid()
  const manualJob = await aliceClient
    .from("job_postings")
    .insert({
      source: "manual",
      source_url: "https://www.linkedin.com/jobs/view/99999",
      title: "Analytics Engineer",
      company: "Kavak",
      location: "CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "remote",
      raw_text: "dbt, Snowflake, SQL, Python",
      submitted_by_user_id: alice.id,
    })
    .select()
    .single();
  assert.equal(manualJob.error, null);
  assert.equal(manualJob.data?.submitted_by_user_id, alice.id);

  // Private External Job RLS: Alice sees her own External Job + catalog roles;
  // Bob and anon see only catalog roles (never Alice's External Job).
  const aliceRead = await aliceClient.from("job_postings").select("id");
  assert.ok(aliceRead.data?.some((r) => r.id === manualJob.data!.id));

  const bobRead = await bobClient.from("job_postings").select("id");
  assert.equal(bobRead.data?.some((r) => r.id === manualJob.data!.id), false);
  assert.ok(bobRead.data && bobRead.data.length >= 1, "Bob still sees shared catalog jobs");

  const anonRead = await store.asAnon().from("job_postings").select("id");
  assert.equal(anonRead.data?.some((r) => r.id === manualJob.data!.id), false);
  assert.ok(anonRead.data && anonRead.data.length >= 1, "Anon still sees shared catalog jobs");

  // Bob cannot update or delete Alice's Manual Job Entry or service-role postings
  const bobEdit = await bobClient
    .from("job_postings")
    .update({ title: "Tampered" })
    .eq("id", manualJob.data!.id)
    .select();
  assert.deepEqual(bobEdit.data, []);

  // Duplicate source_url insert fails with 23505
  const dupUrl = await serviceClient.from("job_postings").insert({
    source: "open-jobs",
    source_url: "https://careers.acme.mx/jobs/data-analyst-1",
    title: "Duplicate URL",
    company: "Acme MX",
    location: "CDMX",
    raw_text: "Duplicate",
  });
  assert.equal(dupUrl.error?.code, "23505");

  // Partial unique index on source_url rejects ON CONFLICT (source_url) with 42P10
  const invalidConflict = await serviceClient
    .from("job_postings")
    .upsert(
      {
        source: "open-jobs",
        source_url: "https://careers.acme.mx/jobs/data-analyst-1",
        title: "Should fail 42P10",
        company: "Acme MX",
        location: "CDMX, Mexico",
        raw_text: "SQL",
      },
      { onConflict: "source_url" }
    )
    .select();
  assert.equal(invalidConflict.error?.code, "42P10");

  // Upsert on primary key id updates last_seen_at and preserves first_seen_at
  const laterSeen = "2026-10-15T12:00:00.000Z";
  const upserted = await serviceClient
    .from("job_postings")
    .upsert(
      {
        id: "openjobs_1",
        source: "open-jobs",
        source_url: "https://careers.acme.mx/jobs/data-analyst-1",
        title: "Senior Data Analyst (Updated)",
        company: "Acme MX",
        location: "CDMX, Mexico",
        raw_text: "SQL, Python, Power BI, dbt",
        last_seen_at: laterSeen,
        freshness_verdict: "restamped",
      },
      { onConflict: "id" }
    )
    .select()
    .single();
  assert.equal(upserted.error, null);
  assert.equal(upserted.data?.id, "openjobs_1");
  assert.equal(upserted.data?.first_seen_at, firstSeen);
  assert.equal(upserted.data?.last_seen_at, laterSeen);
  assert.equal(upserted.data?.title, "Senior Data Analyst (Updated)");
  assert.equal(upserted.data?.freshness_verdict, "restamped");

  // Check constraints reject invalid country_code, workplace_type, status, freshness_verdict
  const badCountry = await serviceClient.from("job_postings").insert({
    source: "open-jobs",
    source_url: "https://example.com/bad-country",
    title: "Role",
    company: "Co",
    location: "MX",
    country_code: "MEX",
    raw_text: "desc",
  });
  assert.equal(badCountry.error?.code, "23514");

  const badWorkplace = await serviceClient.from("job_postings").insert({
    source: "open-jobs",
    source_url: "https://example.com/bad-workplace",
    title: "Role",
    company: "Co",
    location: "MX",
    workplace_type: "telecommute" as never,
    raw_text: "desc",
  });
  assert.equal(badWorkplace.error?.code, "23514");

  const badVerdict = await serviceClient.from("job_postings").insert({
    source: "open-jobs",
    source_url: "https://example.com/bad-verdict",
    title: "Role",
    company: "Co",
    location: "MX",
    freshness_verdict: "expired" as never,
    raw_text: "desc",
  });
  assert.equal(badVerdict.error?.code, "23514");
});

test("query builder supports filters (neq, in, ilike, or, lt/lte/gt/gte, is, contains), order, range, limit, count, and single/maybeSingle", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  await service.from("job_postings").insert([
    {
      id: "j1",
      source: "open-jobs",
      source_url: "https://jobs.test/1",
      title: "Senior Data Analyst",
      company: "Clip",
      location: "CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      required_skills: ["SQL", "Python", "Power BI"],
      experience_years: 4,
      raw_text: "Analytics role",
      last_seen_at: "2026-10-10T00:00:00.000Z",
    },
    {
      id: "j2",
      source: "torre",
      source_url: "https://jobs.test/2",
      title: "Analytics Engineer",
      company: "Bitso",
      location: "Remote (Mexico/LatAm)",
      country_code: "MX",
      sector: "data",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      required_skills: ["SQL", "dbt", "Snowflake"],
      experience_years: 3,
      raw_text: "dbt warehouse role",
      last_seen_at: "2026-10-20T00:00:00.000Z",
    },
    {
      id: "j3",
      source: "getonboard",
      source_url: "https://jobs.test/3",
      title: "Backend TypeScript Engineer",
      company: "Nu Mexico",
      location: "Monterrey, Mexico",
      country_code: "MX",
      sector: "tech",
      hub: "monterrey",
      workplace_type: "onsite",
      required_skills: ["TypeScript", "Node.js", "PostgreSQL"],
      experience_years: 5,
      raw_text: "Backend platform",
      last_seen_at: "2026-10-05T00:00:00.000Z",
    },
    {
      id: "j4",
      source: "adzuna",
      source_url: "https://jobs.test/4",
      title: "Junior BI Analyst",
      company: "Femsa",
      location: "Guadalajara, Mexico",
      country_code: "MX",
      sector: "data",
      hub: null,
      workplace_type: "onsite",
      required_skills: ["SQL", "Excel"],
      experience_years: 1,
      raw_text: "Entry level BI",
      last_seen_at: "2026-09-01T00:00:00.000Z",
    },
  ]);

  const anon = store.asAnon();

  // neq + in
  const dataNotHybrid = await anon
    .from("job_postings")
    .select("id, title")
    .in("sector", ["data"])
    .neq("workplace_type", "hybrid")
    .order("id", { ascending: true });
  assert.deepEqual(
    dataNotHybrid.data?.map((r) => r.id),
    ["j2", "j4"]
  );
  // Column projection excludes unrequested columns
  assert.equal("raw_text" in (dataNotHybrid.data?.[0] ?? {}), false);

  // ilike
  const ilikeRes = await anon
    .from("job_postings")
    .select("id")
    .ilike("title", "%analyst%");
  assert.deepEqual(
    ilikeRes.data?.map((r) => r.id).sort(),
    ["j1", "j4"]
  );

  // or
  const orRes = await anon
    .from("job_postings")
    .select("id")
    .or("company.ilike.%bitso%,hub.eq.monterrey")
    .order("id", { ascending: true });
  assert.deepEqual(
    orRes.data?.map((r) => r.id),
    ["j2", "j3"]
  );

  // lt / lte / gt / gte
  const midExp = await anon
    .from("job_postings")
    .select("id")
    .gte("experience_years", 3)
    .lt("experience_years", 5)
    .order("experience_years", { ascending: true });
  assert.deepEqual(
    midExp.data?.map((r) => r.id),
    ["j2", "j1"]
  );

  const staleWindow = await service
    .from("job_postings")
    .select("id")
    .lte("last_seen_at", "2026-10-05T00:00:00.000Z")
    .gt("experience_years", 0)
    .order("id", { ascending: true });
  assert.deepEqual(
    staleWindow.data?.map((r) => r.id),
    ["j3", "j4"]
  );

  // is (null check)
  const nullHub = await anon.from("job_postings").select("id").is("hub", null);
  assert.deepEqual(
    nullHub.data?.map((r) => r.id),
    ["j4"]
  );

  // contains (array containment)
  const sqlAndDbt = await anon
    .from("job_postings")
    .select("id")
    .contains("required_skills", ["SQL", "dbt"]);
  assert.deepEqual(
    sqlAndDbt.data?.map((r) => r.id),
    ["j2"]
  );

  // order + range + exact count (total before slice)
  const paged = await anon
    .from("job_postings")
    .select("id", { count: "exact" })
    .order("last_seen_at", { ascending: false })
    .range(1, 2);
  assert.equal(paged.count, 4);
  assert.deepEqual(
    paged.data?.map((r) => r.id),
    ["j1", "j3"]
  );

  // head: true + count: exact returns null data with total count
  const headCount = await anon
    .from("job_postings")
    .select("*", { count: "exact", head: true })
    .eq("sector", "data");
  assert.equal(headCount.data, null);
  assert.equal(headCount.count, 3);

  // limit
  const limited = await anon
    .from("job_postings")
    .select("id")
    .order("id", { ascending: true })
    .limit(2);
  assert.deepEqual(
    limited.data?.map((r) => r.id),
    ["j1", "j2"]
  );

  // maybeSingle returns null on 0 rows, error on >1 rows; single errors on 0 rows
  const noneMaybe = await anon
    .from("job_postings")
    .select("*")
    .eq("id", "missing")
    .maybeSingle();
  assert.equal(noneMaybe.error, null);
  assert.equal(noneMaybe.data, null);

  const noneSingle = await anon
    .from("job_postings")
    .select("*")
    .eq("id", "missing")
    .single();
  assert.equal(noneSingle.error?.code, "PGRST116");

  const multiMaybe = await anon
    .from("job_postings")
    .select("*")
    .eq("sector", "data")
    .maybeSingle();
  assert.equal(multiMaybe.error?.code, "PGRST116");
});

test("in-memory store handles undefined fields cleanly on upsert/update, unique violations on update, and user cascade deletes", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, { email: "cascade@example.com", createPublicUser: true });
  const service = store.asServiceRole();

  await service.from("profiles").insert({ user_id: alice.id, full_name: "Cascade User" });
  await service.from("resume_profiles").insert({
    user_id: alice.id,
    name: "CV 1",
    content: "content",
    is_active: true,
  });
  await service.from("job_postings").insert([
    {
      id: "u1",
      source: "manual",
      source_url: "https://jobs.test/u1",
      title: "Role 1",
      company: "Co",
      location: "CDMX",
      raw_text: "desc",
      first_seen_at: "2026-10-01T00:00:00.000Z",
      submitted_by_user_id: alice.id,
    },
    {
      id: "u2",
      source: "manual",
      source_url: "https://jobs.test/u2",
      title: "Role 2",
      company: "Co",
      location: "CDMX",
      raw_text: "desc",
      submitted_by_user_id: alice.id,
    },
  ]);

  // Explicit undefined in upsert payload does not erase existing first_seen_at
  const upserted = await service
    .from("job_postings")
    .upsert(
      {
        id: "u1",
        source: "manual",
        source_url: "https://jobs.test/u1",
        title: "Role 1 Updated",
        company: "Co",
        location: "CDMX",
        raw_text: "desc",
        submitted_by_user_id: alice.id,
        first_seen_at: undefined,
      },
      { onConflict: "id" }
    )
    .select()
    .single();
  assert.equal(upserted.error, null);
  assert.equal(upserted.data?.first_seen_at, "2026-10-01T00:00:00.000Z");

  // Updating source_url to collide with another row fails with 23505
  const collide = await service
    .from("job_postings")
    .update({ source_url: "https://jobs.test/u1" })
    .eq("id", "u2");
  assert.equal(collide.error?.code, "23505");

  // Deleting user cascades to profiles/resume_profiles and nulls job_postings.submitted_by_user_id
  await service.from("users").delete().eq("id", alice.id);
  assert.equal((await service.from("profiles").select("*")).data?.length, 0);
  assert.equal((await service.from("resume_profiles").select("*")).data?.length, 0);
  const jobAfterDelete = await service
    .from("job_postings")
    .select("submitted_by_user_id")
    .eq("id", "u1")
    .single();
  assert.equal(jobAfterDelete.data?.submitted_by_user_id, null);
});
