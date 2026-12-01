import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { createInMemorySupabaseStore, seedAuthUser } from "./helpers/in-memory-supabase";
import type { TableInsert } from "../src/lib/db-types";
import {
  sanitizeNextPath,
  buildJobTailorPath,
  getPublicJobTailorHref,
  formatAuthErrorMessage,
} from "../src/lib/redirect-next";
import { sanitizeJobDescription } from "../src/lib/job-description";
import {
  clampPaginationLimit,
  queryPublicJobs,
  getPublicJobById,
  handleGetPublicJobs,
} from "../src/lib/public-jobs";
import {
  executeLogin,
  executeGoogleOAuth,
  executeSignup,
  loadCurrentUserInitial,
  handleAuthCallback,
} from "../src/lib/auth-flow";
import {
  handleGetJobSync,
  handlePostJobSync,
} from "../src/lib/jobs-sync-handler";
import { handlePostManualJobEntry } from "../src/lib/manual-job-entry-handler";
import { handleGenerateLlm } from "../src/lib/llm/generate-handler";
import { handleMiddleware } from "../src/lib/middleware-handler";

test("sanitizeNextPath allows safe internal paths and rejects open redirects, bare IDs, and auth loops", () => {
  assert.equal(sanitizeNextPath("/dashboard"), "/dashboard");
  assert.equal(
    sanitizeNextPath("/cv-customizer?jobId=job-55"),
    "/cv-customizer?jobId=job-55"
  );
  assert.equal(sanitizeNextPath("  /jobs/job-55#details  "), "/jobs/job-55#details");

  // Reject open redirects and malformed schemes
  assert.equal(sanitizeNextPath("https://evil.example/phish"), undefined);
  assert.equal(sanitizeNextPath("http://evil.example"), undefined);
  assert.equal(sanitizeNextPath("//evil.example/steal"), undefined);
  assert.equal(sanitizeNextPath("/\\evil.example"), undefined);
  assert.equal(sanitizeNextPath("javascript:alert(1)"), undefined);
  assert.equal(sanitizeNextPath("/dashboard\r\nSet-Cookie: a=1"), undefined);

  // Reject bare IDs without leading slash
  assert.equal(sanitizeNextPath("job-55"), undefined);
  assert.equal(sanitizeNextPath(""), undefined);
  assert.equal(sanitizeNextPath(null), undefined);
  assert.equal(sanitizeNextPath(undefined), undefined);

  // Reject auth loop routes
  assert.equal(sanitizeNextPath("/login"), undefined);
  assert.equal(sanitizeNextPath("/login?next=/dashboard"), undefined);
  assert.equal(sanitizeNextPath("/signup"), undefined);
  assert.equal(sanitizeNextPath("/auth/callback?code=abc"), undefined);
});

test("getPublicJobTailorHref routes signed-in users directly to workspace and preserves validated next path for visitors", () => {
  assert.equal(buildJobTailorPath("job-55"), "/cv-customizer?jobId=job-55");
  assert.equal(
    getPublicJobTailorHref("job-55", true),
    "/cv-customizer?jobId=job-55"
  );
  assert.equal(
    getPublicJobTailorHref("job-55", false),
    "/signup?next=%2Fcv-customizer%3FjobId%3Djob-55"
  );

  // Encoded next param decodes cleanly into a valid internal path
  const visitorUrl = new URL(
    getPublicJobTailorHref("job/with space", false),
    "https://flowfru.local"
  );
  const decodedNext = visitorUrl.searchParams.get("next");
  assert.equal(
    sanitizeNextPath(decodedNext),
    "/cv-customizer?jobId=job%2Fwith%20space"
  );
});

test("formatAuthErrorMessage maps known auth error codes and preserves safe provider messages", () => {
  assert.equal(formatAuthErrorMessage(undefined), null);
  assert.equal(formatAuthErrorMessage("   "), null);
  assert.match(
    formatAuthErrorMessage("missing_credentials") ?? "",
    /email.*password/i
  );
  assert.match(
    formatAuthErrorMessage("invalid_credentials") ?? "",
    /8 characters/i
  );
  assert.equal(
    formatAuthErrorMessage("Invalid login credentials"),
    "Invalid login credentials"
  );
});

test("sanitizeJobDescription strips raw HTML, scripts, and styles while preserving readable paragraphs, lists, Spanish text, and math symbols", () => {
  const html = `
    <style>.hidden { display: none; }</style>
    <script>alert("xss")</script>
    <div>
      <h2>Acerca del rol en Querétaro</h2>
      <p>Buscamos Data Analyst con &lt; 3 años en <strong>SQL &amp; Python</strong>.</p>
      <ul>
        <li>Experiencia con Power BI&nbsp;&mdash; tableros ejecutivos</li>
        <li>Conocimiento de C++ y C# opcional</li>
      </ul>
    </div>
  `;

  const cleaned = sanitizeJobDescription(html);
  assert.ok(!/<\/?[a-z][^>]*>/i.test(cleaned), `expected no raw HTML tags: ${cleaned}`);
  assert.ok(!cleaned.includes("alert("), "must strip script contents");
  assert.ok(!cleaned.includes(".hidden"), "must strip style contents");
  assert.ok(cleaned.includes("Acerca del rol en Querétaro"));
  assert.ok(cleaned.includes("< 3 años"));
  // Check entity decoding and list formatting
  assert.ok(cleaned.includes("SQL & Python"));
  assert.ok(cleaned.includes("• Experiencia con Power BI — tableros ejecutivos"));
  assert.ok(cleaned.includes("• Conocimiento de C++ y C# opcional"));

  // Preserves plain-text angle brackets that are not HTML tags (e.g. "< 5 years")
  assert.equal(
    sanitizeJobDescription("Requires < 5 years experience in SQL & Python"),
    "Requires < 5 years experience in SQL & Python"
  );
  assert.equal(sanitizeJobDescription(null), "");
  assert.equal(sanitizeJobDescription("   "), "");
});

test("clampPaginationLimit safely clamps malformed, negative, zero, and oversized limits", () => {
  assert.equal(clampPaginationLimit(undefined), 50);
  assert.equal(clampPaginationLimit(""), 50);
  assert.equal(clampPaginationLimit("not-a-number"), 50);
  assert.equal(clampPaginationLimit("-10"), 1);
  assert.equal(clampPaginationLimit("0"), 1);
  assert.equal(clampPaginationLimit("25"), 25);
  assert.equal(clampPaginationLimit("500"), 200);
});

test("public job search filters active Job Postings from Supabase by role/title, location/hub/remote, and experience level", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  await service.from("job_postings").insert([
    {
      id: "job-entry-cdmx",
      source: "greenhouse",
      source_url: "https://jobs.example/1",
      title: "Junior Data Analyst",
      company: "Nubank Mexico",
      location: "Mexico City, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      required_skills: ["SQL", "Python"],
      experience_years: 1,
      raw_text: "<p>Entry role in <strong>CDMX</strong></p>",
      status: "active",
      posted_at: "2026-11-20T12:00:00.000Z",
    },
    {
      id: "job-mid-remote",
      source: "lever",
      source_url: "https://jobs.example/2",
      title: "Data Analyst",
      company: "Clip",
      location: "Mexico",
      country_code: "MX",
      sector: "data",
      hub: "remote_mx",
      workplace_type: "remote",
      required_skills: ["SQL", "dbt"],
      experience_years: 3,
      raw_text: "<p>Remote analytics role across Mexico</p>",
      status: "active",
      posted_at: "2026-11-22T12:00:00.000Z",
    },
    {
      id: "job-senior-mty",
      source: "ashby",
      source_url: "https://jobs.example/3",
      title: "Senior Data Engineer",
      company: "Kavak",
      location: "Monterrey, Nuevo León",
      country_code: "MX",
      sector: "data",
      hub: "monterrey",
      workplace_type: "onsite",
      required_skills: ["Python", "Spark"],
      experience_years: 6,
      raw_text: "<p>Senior platform engineering role</p>",
      status: "active",
      posted_at: "2026-11-24T12:00:00.000Z",
    },
    {
      id: "job-closed-data",
      source: "lever",
      source_url: "https://jobs.example/4",
      title: "Data Analyst (Closed)",
      company: "Old Corp",
      location: "Mexico City, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "remote",
      required_skills: ["SQL"],
      experience_years: 2,
      raw_text: "<p>Closed role</p>",
      status: "closed",
      posted_at: "2026-11-25T12:00:00.000Z",
    },
  ]);

  const anon = store.asAnon();

  // Filter by role (excludes closed)
  const dataAnalysts = await queryPublicJobs({ role: "Data Analyst" }, anon);
  assert.equal(dataAnalysts.total, 2);
  assert.deepEqual(
    dataAnalysts.jobs.map((j) => j.id),
    ["job-mid-remote", "job-entry-cdmx"]
  );

  // Filter by location matching hub ("cdmx")
  const cdmxJobs = await queryPublicJobs({ location: "cdmx" }, anon);
  assert.deepEqual(cdmxJobs.jobs.map((j) => j.id), ["job-entry-cdmx"]);

  // Filter by location="remote" matches workplace_type="remote"
  const remoteJobs = await queryPublicJobs({ location: "remote" }, anon);
  assert.deepEqual(remoteJobs.jobs.map((j) => j.id), ["job-mid-remote"]);
  assert.equal(remoteJobs.jobs[0].remote, true);

  // Filter by experience level (aligned with canonical 5-tier landing/dashboard tiers)
  const juniorJobs = await queryPublicJobs({ level: "junior" }, anon);
  assert.deepEqual(juniorJobs.jobs.map((j) => j.id), ["job-mid-remote", "job-entry-cdmx"]);

  const midJobs = await queryPublicJobs({ level: "mid" }, anon);
  assert.deepEqual(midJobs.jobs.map((j) => j.id), ["job-mid-remote"]);

  const seniorJobs = await queryPublicJobs({ level: "senior" }, anon);
  assert.deepEqual(seniorJobs.jobs.map((j) => j.id), ["job-senior-mty"]);

  // HTTP route handler honors role, title alias, location, level, and clamped limit
  const req = new NextRequest(
    "http://localhost:3000/api/jobs?role=Data&location=Monterrey&level=senior&limit=-5"
  );
  const res = await handleGetPublicJobs(req, anon);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.total, 1);
  assert.equal(body.jobs.length, 1);
  assert.equal(body.jobs[0].id, "job-senior-mty");
});

test("getPublicJobById resolves active Job Postings beyond index 50 and sanitizes HTML descriptions", async () => {
  const store = createInMemorySupabaseStore();
  const service = store.asServiceRole();

  const rows: TableInsert<"job_postings">[] = Array.from({ length: 65 }, (_, index) => {
    const num = index + 1;
    const day = String((num % 28) + 1).padStart(2, "0");
    return {
      id: `job-${num}`,
      source: "open-jobs",
      source_url: `https://jobs.example/posting/${num}`,
      title: `Software Engineer #${num}`,
      company: "Mexico Tech Co",
      location: "Guadalajara, Jalisco",
      country_code: "MX",
      sector: "tech",
      hub: "guadalajara",
      workplace_type: "hybrid",
      required_skills: ["TypeScript", "SQL"],
      experience_years: 3,
      raw_text: `<p>Role #${num}</p><script>bad()</script><ul><li>Build APIs</li></ul>`,
      status: "active",
      posted_at: `2026-10-${day}T10:00:00.000Z`,
    };
  });
  rows.push({
    id: "job-closed-99",
    source: "open-jobs",
    source_url: "https://jobs.example/posting/99",
    title: "Closed Engineer",
    company: "Mexico Tech Co",
    location: "Guadalajara, Jalisco",
    country_code: "MX",
    sector: "tech",
    hub: "guadalajara",
    workplace_type: "hybrid",
    required_skills: ["SQL"],
    experience_years: 3,
    raw_text: "<p>No longer open</p>",
    status: "closed",
    posted_at: "2026-10-01T10:00:00.000Z",
  });

  await service.from("job_postings").insert(rows);

  const anon = store.asAnon();
  const job58 = await getPublicJobById("job-58", anon);
  assert.ok(job58, "job #58 beyond first 50 must resolve cleanly");
  assert.equal(job58.id, "job-58");
  assert.equal(job58.title, "Software Engineer #58");
  assert.ok(job58.description?.includes("Role #58"));
  assert.ok(job58.description?.includes("• Build APIs"));
  assert.ok(!job58.description?.includes("<p>"));
  assert.ok(!job58.description?.includes("bad()"));

  const closed = await getPublicJobById("job-closed-99", anon);
  assert.equal(closed, null);

  const missing = await getPublicJobById("does-not-exist", anon);
  assert.equal(missing, null);
});

test("executeLogin surfaces inline errors, preserves validated next path, and blocks open redirects", async () => {
  const store = createInMemorySupabaseStore();
  seedAuthUser(store, {
    email: "ana@flowfru.mx",
    password: "correct-password-123",
    createPublicUser: true,
  });

  // Missing credentials preserves validated next
  const missingForm = new FormData();
  missingForm.set("next", "/cv-customizer?jobId=job-58");
  const missingRes = await executeLogin(missingForm, store.asAnon());
  assert.equal(
    missingRes.redirectTo,
    "/login?error=missing_credentials&next=%2Fcv-customizer%3FjobId%3Djob-58"
  );

  // Wrong password returns inline error and preserves next
  const wrongPwForm = new FormData();
  wrongPwForm.set("email", "ana@flowfru.mx");
  wrongPwForm.set("password", "wrong-pass");
  wrongPwForm.set("next", "/cv-customizer?jobId=job-58");
  const wrongPwRes = await executeLogin(wrongPwForm, store.asAnon());
  const wrongPwUrl = new URL(wrongPwRes.redirectTo, "https://flowfru.local");
  assert.equal(wrongPwUrl.pathname, "/login");
  assert.equal(wrongPwUrl.searchParams.get("error"), "Invalid login credentials");
  assert.equal(wrongPwUrl.searchParams.get("next"), "/cv-customizer?jobId=job-58");

  // Valid login honors safe internal next
  const validForm = new FormData();
  validForm.set("email", "ana@flowfru.mx");
  validForm.set("password", "correct-password-123");
  validForm.set("next", "/cv-customizer?jobId=job-58");
  const validRes = await executeLogin(validForm, store.asAnon());
  assert.equal(validRes.redirectTo, "/cv-customizer?jobId=job-58");

  // Valid login rejects open redirect and falls back to /dashboard
  const evilForm = new FormData();
  evilForm.set("email", "ana@flowfru.mx");
  evilForm.set("password", "correct-password-123");
  evilForm.set("next", "//evil.example/phish");
  const evilRes = await executeLogin(evilForm, store.asAnon());
  assert.equal(evilRes.redirectTo, "/dashboard");
});

test("executeGoogleOAuth forwards validated next into callback URL and strips unsafe targets", async () => {
  const store = createInMemorySupabaseStore();

  const safeForm = new FormData();
  safeForm.set("next", "/cv-customizer?jobId=job-58");
  const safeRes = await executeGoogleOAuth(
    safeForm,
    store.asAnon(),
    "https://flowfru.app"
  );
  assert.ok(safeRes.redirectTo.includes("oauth/google"));
  const redirectParam = new URL(safeRes.redirectTo).searchParams.get("redirect_to");
  assert.equal(
    redirectParam,
    "https://flowfru.app/auth/callback?next=%2Fcv-customizer%3FjobId%3Djob-58"
  );

  const evilForm = new FormData();
  evilForm.set("next", "https://evil.example");
  const evilRes = await executeGoogleOAuth(
    evilForm,
    store.asAnon(),
    "https://flowfru.app"
  );
  const evilRedirectParam = new URL(evilRes.redirectTo).searchParams.get("redirect_to");
  assert.equal(evilRedirectParam, "https://flowfru.app/auth/callback");
});

test("executeSignup creates Supabase users row, stores validated next in onboarding_drafts, and routes to onboarding", async () => {
  const store = createInMemorySupabaseStore();

  // Short password fails cleanly while keeping next
  const badForm = new FormData();
  badForm.set("email", "nuevo@flowfru.mx");
  badForm.set("password", "short");
  badForm.set("next", "/cv-customizer?jobId=job-58");
  const badRes = await executeSignup(badForm, store.asAnon());
  assert.equal(
    badRes.redirectTo,
    "/signup?error=invalid_credentials&next=%2Fcv-customizer%3FjobId%3Djob-58"
  );

  // Valid signup writes public.users + onboarding_drafts in Supabase
  const goodForm = new FormData();
  goodForm.set("name", "Diego Morales");
  goodForm.set("email", "diego@flowfru.mx");
  goodForm.set("password", "securepass123");
  goodForm.set("next", "/cv-customizer?jobId=job-58");
  const client = store.asAnon();
  const goodRes = await executeSignup(goodForm, client);
  assert.equal(
    goodRes.redirectTo,
    "/onboarding/resume?next=%2Fcv-customizer%3FjobId%3Djob-58"
  );
  assert.equal("nextToPersist" in goodRes, false);

  assert.equal(store.tables.users.length, 1);
  assert.equal(store.tables.users[0].email, "diego@flowfru.mx");
  assert.equal(store.tables.onboarding_drafts.length, 1);
  assert.deepEqual(store.tables.onboarding_drafts[0].draft_json, {
    next: "/cv-customizer?jobId=job-58",
  });
});

test("handleAuthCallback routes returning users to next or dashboard and preserves next for new users", async () => {
  const store = createInMemorySupabaseStore();
  const returningUser = seedAuthUser(store, {
    email: "returning@flowfru.mx",
    user_metadata: { full_name: "Sofía Reyes", onboarding_completed: true },
    createPublicUser: true,
  });
  store.oauthCodes.set("code-returning", returningUser.id);

  const newUser = seedAuthUser(store, {
    email: "newbie@flowfru.mx",
    user_metadata: { full_name: "Carlos Vega" },
    createPublicUser: false,
  });
  store.oauthCodes.set("code-new", newUser.id);

  // Missing code
  const missingCodeRes = await handleAuthCallback(
    new NextRequest("http://localhost:3000/auth/callback"),
    store.asAnon()
  );
  assert.equal(missingCodeRes.status, 307);
  assert.equal(
    missingCodeRes.headers.get("location"),
    "http://localhost:3000/login?error=oauth_code_missing"
  );

  // Returning user with no next -> /dashboard (does not repeat onboarding)
  const returningDefaultRes = await handleAuthCallback(
    new NextRequest("http://localhost:3000/auth/callback?code=code-returning"),
    store.asAnon()
  );
  assert.equal(
    returningDefaultRes.headers.get("location"),
    "http://localhost:3000/dashboard"
  );

  // Returning user with valid next -> goes directly to requested job
  const returningNextRes = await handleAuthCallback(
    new NextRequest(
      "http://localhost:3000/auth/callback?code=code-returning&next=%2Fcv-customizer%3FjobId%3Djob-58"
    ),
    store.asAnon()
  );
  assert.equal(
    returningNextRes.headers.get("location"),
    "http://localhost:3000/cv-customizer?jobId=job-58"
  );

  // New user with valid next -> upserts users row, saves next in onboarding_drafts, routes to onboarding
  const newUserRes = await handleAuthCallback(
    new NextRequest(
      "http://localhost:3000/auth/callback?code=code-new&next=%2Fcv-customizer%3FjobId%3Djob-58"
    ),
    store.asAnon()
  );
  assert.equal(
    newUserRes.headers.get("location"),
    "http://localhost:3000/onboarding/resume?next=%2Fcv-customizer%3FjobId%3Djob-58"
  );
  assert.ok(store.tables.users.some((u) => u.id === newUser.id));
  const draft = store.tables.onboarding_drafts.find((d) => d.user_id === newUser.id);
  assert.deepEqual(draft?.draft_json, { next: "/cv-customizer?jobId=job-58" });
  assert.equal(newUserRes.cookies.get("onboarding_draft"), undefined);
});

test("loadCurrentUserInitial resolves real initial from Supabase profiles.full_name, metadata, or email fallback", async () => {
  const store = createInMemorySupabaseStore();
  const userWithProfile = seedAuthUser(store, {
    email: "zeta@flowfru.mx",
    user_metadata: { full_name: "Fallback Name" },
    createPublicUser: true,
  });
  await store.asServiceRole().from("profiles").insert({
    user_id: userWithProfile.id,
    full_name: "Renata Morales",
  });

  const userWithMetadataOnly = seedAuthUser(store, {
    email: "other@flowfru.mx",
    user_metadata: { full_name: "álvaro Ruiz" },
    createPublicUser: true,
  });

  const userWithEmailOnly = seedAuthUser(store, {
    email: "carlos@flowfru.mx",
    user_metadata: {},
    createPublicUser: true,
  });

  const fromProfile = await loadCurrentUserInitial(store.asUser(userWithProfile.id));
  assert.equal(fromProfile.initial, "R");
  assert.equal(fromProfile.displayName, "Renata Morales");

  const fromMeta = await loadCurrentUserInitial(store.asUser(userWithMetadataOnly.id));
  assert.equal(fromMeta.initial, "Á");
  assert.equal(fromMeta.displayName, "álvaro Ruiz");

  const fromEmail = await loadCurrentUserInitial(store.asUser(userWithEmailOnly.id));
  assert.equal(fromEmail.initial, "C");
  assert.equal(fromEmail.displayName, "carlos@flowfru.mx");

  const fromAnon = await loadCurrentUserInitial(store.asAnon());
  assert.equal(fromAnon.initial, "?");
});

test("private API routes enforce Supabase authentication and /api/jobs/sync rejects unauthenticated calls and GET mutations", async () => {
  const store = createInMemorySupabaseStore();
  const authedUser = seedAuthUser(store, {
    email: "member@flowfru.mx",
    createPublicUser: true,
  });

  // 1. GET /api/jobs/sync is disallowed (405)
  const syncGetRes = await handleGetJobSync();
  assert.equal(syncGetRes.status, 405);

  // 2. POST /api/jobs/sync rejects anonymous and wrong bearer tokens without calling runSync
  let syncCalls = 0;
  const fakeRunSync = async () => {
    syncCalls += 1;
    return {
      success: true,
      total: 0,
      sector: null,
      location: null,
      syncedAt: new Date().toISOString(),
      adaptersRun: [],
      jobs: [],
      coverage: { covered: 0, total: 0 },
      errors: [],
    };
  };

  const anonSyncRes = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", { method: "POST" }),
    { supabase: store.asAnon(), cronSecret: "super-secret-cron", runSync: fakeRunSync }
  );
  assert.equal(anonSyncRes.status, 401);
  assert.equal(syncCalls, 0);

  const wrongTokenSyncRes = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", {
      method: "POST",
      headers: { Authorization: "Bearer wrong-secret" },
    }),
    { supabase: store.asAnon(), cronSecret: "super-secret-cron", runSync: fakeRunSync }
  );
  assert.equal(wrongTokenSyncRes.status, 401);
  assert.equal(syncCalls, 0);

  // Valid CRON_SECRET bearer token succeeds
  const cronSyncRes = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", {
      method: "POST",
      headers: { Authorization: "Bearer super-secret-cron" },
    }),
    { supabase: store.asAnon(), cronSecret: "super-secret-cron", runSync: fakeRunSync }
  );
  assert.equal(cronSyncRes.status, 200);
  assert.equal(syncCalls, 1);

  // Authenticated Supabase session succeeds
  const userSyncRes = await handlePostJobSync(
    new NextRequest("http://localhost:3000/api/jobs/sync", { method: "POST" }),
    {
      supabase: store.asUser(authedUser.id),
      cronSecret: "super-secret-cron",
      runSync: fakeRunSync,
    }
  );
  assert.equal(userSyncRes.status, 200);
  assert.equal(syncCalls, 2);

  // 3. POST /api/jobs/manual enforces Supabase authentication
  const manualRequest = () =>
    new NextRequest("http://localhost:3000/api/jobs/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Data Analyst",
        company: "Clip",
        url: "https://jobs.lever.co/clip/data-analyst",
        description: "Mexico City role using SQL and Python",
      }),
    });
  const anonManualRes = await handlePostManualJobEntry(manualRequest(), store.asAnon());
  assert.equal(anonManualRes.status, 401);

  const authedManualRes = await handlePostManualJobEntry(
    manualRequest(),
    store.asUser(authedUser.id)
  );
  assert.equal(authedManualRes.status, 201);

  // 4. POST /api/llm/generate enforces Supabase authentication
  const anonLlmRes = await handleGenerateLlm(
    new NextRequest("http://localhost:3000/api/llm/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "manual" }),
    }),
    store.asAnon()
  );
  assert.equal(anonLlmRes.status, 401);

  const authedLlmRes = await handleGenerateLlm(
    new NextRequest("http://localhost:3000/api/llm/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "manual" }),
    }),
    store.asUser(authedUser.id)
  );
  assert.equal(authedLlmRes.status, 400);
});

test("middleware protects workspace routes and honors validated next path for signed-in users on auth pages", async () => {
  const store = createInMemorySupabaseStore();
  const authedUser = seedAuthUser(store, {
    email: "member@flowfru.mx",
    createPublicUser: true,
  });

  // Signed-out user hitting protected workspace gets redirected to /login with next
  const anonProtectedRes = await handleMiddleware(
    new NextRequest("http://localhost:3000/cv-customizer?jobId=job-58"),
    store.asAnon()
  );
  assert.equal(anonProtectedRes.status, 307);
  assert.equal(
    anonProtectedRes.headers.get("location"),
    "http://localhost:3000/login?next=%2Fcv-customizer%3FjobId%3Djob-58"
  );

  // Signed-in user visiting /signup?next=/cv-customizer?jobId=job-58 lands directly on that job
  const authedSignupWithNext = await handleMiddleware(
    new NextRequest(
      "http://localhost:3000/signup?next=%2Fcv-customizer%3FjobId%3Djob-58"
    ),
    store.asUser(authedUser.id)
  );
  assert.equal(authedSignupWithNext.status, 307);
  assert.equal(
    authedSignupWithNext.headers.get("location"),
    "http://localhost:3000/cv-customizer?jobId=job-58"
  );

  // Signed-in user visiting /login?next=//evil.example falls back to /dashboard
  const authedLoginEvilNext = await handleMiddleware(
    new NextRequest("http://localhost:3000/login?next=//evil.example"),
    store.asUser(authedUser.id)
  );
  assert.equal(authedLoginEvilNext.status, 307);
  assert.equal(
    authedLoginEvilNext.headers.get("location"),
    "http://localhost:3000/dashboard"
  );
});
