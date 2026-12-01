import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { createInMemorySupabaseStore, seedAuthUser } from "./helpers/in-memory-supabase";
import { handleMiddleware } from "../src/lib/middleware-handler";
import {
  buildGuestAuthHref,
  getGuestGatedHref,
} from "../src/lib/redirect-next";
import {
  executeGoogleOAuth,
  handleAuthCallback,
  loadCurrentUserInitial,
} from "../src/lib/auth-flow";
import {
  EXPERIENCE_TIERS,
  suggestRoles,
  buildLandingDashboardUrl,
  parseDashboardSearchParams,
} from "../src/lib/landing-search";
import { filterAndScoreDashboardJobs } from "../src/lib/dashboard-jobs";
import { loadDashboardData } from "../src/lib/dashboard-loader";
import type { JobPosting } from "../src/lib/types";

test("middleware permits signed-out Guest Preview access on /dashboard while protecting gated workspace routes", async () => {
  const store = createInMemorySupabaseStore();
  const anon = store.asAnon();

  // Signed-out visitor on /dashboard (with landing search query params) passes through in Guest Preview
  const guestDashRes = await handleMiddleware(
    new NextRequest(
      "http://localhost:3000/dashboard?role=Data+Analyst&location=Mexico+City&experience=mid"
    ),
    anon
  );
  assert.equal(guestDashRes.status, 200);
  assert.equal(guestDashRes.headers.get("location"), null);

  // Gated routes under /dashboard/* (Manual Job Entry), /profile, /cv-customizer, /onboarding redirect to /login with ?next=
  const gatedPaths = [
    "/dashboard/add-job",
    "/profile",
    "/cv-customizer?jobId=job-42",
    "/onboarding/resume",
  ];

  for (const path of gatedPaths) {
    const res = await handleMiddleware(
      new NextRequest(`http://localhost:3000${path}`),
      anon
    );
    assert.equal(res.status, 307, `Expected 307 redirect for ${path}`);
    assert.equal(
      res.headers.get("location"),
      `http://localhost:3000/login?next=${encodeURIComponent(path)}`
    );
  }
});

test("middleware redirects legacy /jobs URLs to /dashboard preserving query parameters and jobId", async () => {
  const store = createInMemorySupabaseStore();
  const anon = store.asAnon();
  const authed = seedAuthUser(store, {
    email: "visitor@flowfru.mx",
    createPublicUser: true,
  });

  // Legacy /jobs with search params -> /dashboard preserving query params
  const legacySearchRes = await handleMiddleware(
    new NextRequest(
      "http://localhost:3000/jobs?role=Data+Engineer&location=CDMX&level=senior"
    ),
    anon
  );
  assert.equal(legacySearchRes.status, 307);
  assert.equal(
    legacySearchRes.headers.get("location"),
    "http://localhost:3000/dashboard?role=Data+Engineer&location=CDMX&level=senior"
  );

  // Legacy /jobs/[jobId] -> /dashboard?jobId=... preserving extra params (works for signed-in too)
  const legacyDetailRes = await handleMiddleware(
    new NextRequest("http://localhost:3000/jobs/job-77?role=ML"),
    store.asUser(authed.id)
  );
  assert.equal(legacyDetailRes.status, 307);
  assert.equal(
    legacyDetailRes.headers.get("location"),
    "http://localhost:3000/dashboard?role=ML&jobId=job-77"
  );
});

test("guest gating href builders route Guest Preview actions to signup or login with validated next", () => {
  assert.equal(
    buildGuestAuthHref("/profile"),
    "/signup?next=%2Fprofile"
  );
  assert.equal(
    buildGuestAuthHref("/dashboard/add-job", "login"),
    "/login?next=%2Fdashboard%2Fadd-job"
  );
  assert.equal(
    buildGuestAuthHref("https://evil.example/steal", "signup"),
    "/signup"
  );

  assert.equal(getGuestGatedHref("/cv-customizer", false), "/cv-customizer");
  assert.equal(
    getGuestGatedHref("/cv-customizer", true),
    "/signup?next=%2Fcv-customizer"
  );
  assert.equal(
    getGuestGatedHref("/cv-customizer?jobId=job-42", true, "login"),
    "/login?next=%2Fcv-customizer%3FjobId%3Djob-42"
  );
});

test("Google OAuth preserves source error routing, handles provider cancellation, and routes onboarded profile rows to dashboard", async () => {
  const store = createInMemorySupabaseStore();
  const onboardedByProfile = seedAuthUser(store, {
    email: "profiled@flowfru.mx",
    user_metadata: { full_name: "Lucía Herrera" },
    createPublicUser: true,
  });
  await store.asServiceRole().from("profiles").insert({
    user_id: onboardedByProfile.id,
    full_name: "Lucía Herrera",
  });
  store.oauthCodes.set("code-profiled", onboardedByProfile.id);

  // Google OAuth error initiated from /signup returns to /signup preserving next
  const failingSupabase = {
    ...store.asAnon(),
    auth: {
      ...store.asAnon().auth,
      signInWithOAuth: async () => ({
        data: { url: null },
        error: { message: "provider_disabled" },
      }),
    },
  };
  const signupForm = new FormData();
  signupForm.set("source", "signup");
  signupForm.set("next", "/profile");
  const failedSignupOAuth = await executeGoogleOAuth(
    signupForm,
    failingSupabase,
    "https://flowfru.app"
  );
  assert.equal(
    failedSignupOAuth.redirectTo,
    "/signup?error=provider_disabled&next=%2Fprofile"
  );

  // Provider cancellation (?error=access_denied) redirects to /login with readable error + preserved next
  const cancelledRes = await handleAuthCallback(
    new NextRequest(
      "http://localhost:3000/auth/callback?error=access_denied&error_description=User+cancelled+login&next=%2Fprofile"
    ),
    store.asAnon()
  );
  assert.equal(cancelledRes.status, 307);
  const cancelledUrl = new URL(cancelledRes.headers.get("location")!);
  assert.equal(cancelledUrl.pathname, "/login");
  assert.equal(cancelledUrl.searchParams.get("error"), "User cancelled login");
  assert.equal(cancelledUrl.searchParams.get("next"), "/profile");

  // User with existing profiles row (even without onboarding_completed metadata) routes to /dashboard
  const profiledRes = await handleAuthCallback(
    new NextRequest("http://localhost:3000/auth/callback?code=code-profiled"),
    store.asAnon()
  );
  assert.equal(
    profiledRes.headers.get("location"),
    "http://localhost:3000/dashboard"
  );

  // loadCurrentUserInitial exposes isAuthenticated boolean for AppShell Guest Preview mode
  const anonSession = await loadCurrentUserInitial(store.asAnon());
  assert.equal(anonSession.isAuthenticated, false);
  const authedSession = await loadCurrentUserInitial(
    store.asUser(onboardedByProfile.id)
  );
  assert.equal(authedSession.isAuthenticated, true);
  assert.equal(authedSession.initial, "L");
});

test("landing search helpers provide Data & Tech role autosuggest, 5 experience tiers, and clean /dashboard URLs", () => {
  // Exact 6 options (Any + 5 year-range tiers)
  assert.equal(EXPERIENCE_TIERS.length, 6);
  assert.deepEqual(
    EXPERIENCE_TIERS.map((t) => t.label),
    [
      "Any experience",
      "Internship / Entry (0–1 yrs)",
      "Junior (1–3 yrs)",
      "Mid-level (3–5 yrs)",
      "Senior (5–8 yrs)",
      "Lead / Staff (8+ yrs)",
    ]
  );

  // Prefix-prioritized role suggestions across Data, Analytics, and Tech
  const dataMatches = suggestRoles("data", 6);
  assert.ok(dataMatches.length > 0);
  assert.ok(dataMatches.some((r) => /Data Analyst/i.test(r)));
  assert.ok(dataMatches.some((r) => /Data Engineer/i.test(r)));
  assert.ok(dataMatches[0].toLowerCase().startsWith("data"));

  const techMatches = suggestRoles("full stack", 5);
  assert.ok(techMatches.some((r) => /Full Stack/i.test(r)));

  // URL building omits empty fields and encodes populated filters cleanly
  assert.equal(buildLandingDashboardUrl({}), "/dashboard");
  assert.equal(
    buildLandingDashboardUrl({
      role: "Data Analyst",
      location: "Mexico City, CDMX, Mexico",
      experience: "mid",
    }),
    "/dashboard?role=Data+Analyst&location=Mexico+City%2C+CDMX%2C+Mexico&experience=mid"
  );

  // Parsing dashboard query params supports both canonical params and legacy title/level params
  assert.deepEqual(
    parseDashboardSearchParams({
      title: "BI Analyst",
      location: "Remote",
      level: "senior",
      jobId: "job-42",
    }),
    {
      role: "BI Analyst",
      location: "Remote",
      experience: "senior",
      jobId: "job-42",
    }
  );
});

test("Guest Preview dashboard loads active jobs with isGuest=true and applies location and experience filters", async () => {
  const store = createInMemorySupabaseStore();
  await store.asServiceRole().from("job_postings").insert([
    {
      id: "j-cdmx-mid",
      source: "greenhouse",
      source_url: "https://jobs.example/1",
      title: "Data Analyst",
      company: "Nu Mexico",
      location: "Mexico City, CDMX, Mexico",
      country_code: "MX",
      sector: "data",
      hub: "cdmx",
      workplace_type: "hybrid",
      experience_years: 4,
      raw_text: "<p>Analytics in CDMX</p>",
      status: "active",
    },
    {
      id: "j-remote-lead",
      source: "lever",
      source_url: "https://jobs.example/2",
      title: "Staff Data Engineer",
      company: "Clip",
      location: "Remote - LATAM",
      country_code: "MX",
      sector: "data",
      hub: "remote_mx_latam",
      workplace_type: "remote",
      experience_years: 9,
      raw_text: "<p>Lead data platform architecture</p>",
      status: "active",
    },
    {
      id: "j-spain-jr",
      source: "ashby",
      source_url: "https://jobs.example/3",
      title: "Junior Software Engineer",
      company: "Madrid Tech",
      location: "Madrid, Spain",
      country_code: "ES",
      sector: "tech",
      hub: "other_mx",
      workplace_type: "onsite",
      experience_years: 2,
      raw_text: "<p>Backend TypeScript</p>",
      status: "active",
    },
  ]);

  // Default Mexico/regional Guest Preview load excludes foreign domestic rows at DB level
  const guestData = await loadDashboardData(
    store.asAnon() as unknown as Parameters<typeof loadDashboardData>[0]
  );
  assert.equal(guestData.isGuest, true);
  assert.equal(guestData.profiles.length, 0);
  assert.equal(guestData.jobs.length, 2);

  const cdmxMid = filterAndScoreDashboardJobs(guestData.jobs as JobPosting[], {
    locationQuery: "Mexico City, CDMX, Mexico",
    experienceLevel: "mid",
    candidate: guestData.candidate,
  });
  assert.deepEqual(
    cdmxMid.map((j) => j.id),
    ["j-cdmx-mid"]
  );

  const remoteLead = filterAndScoreDashboardJobs(guestData.jobs as JobPosting[], {
    locationQuery: "Remote",
    experienceLevel: "lead",
    candidate: guestData.candidate,
  });
  assert.deepEqual(
    remoteLead.map((j) => j.id),
    ["j-remote-lead"]
  );

  // Worldwide Guest Preview load includes international domestic postings (e.g. Spain)
  const worldwideGuestData = await loadDashboardData(
    store.asAnon() as unknown as Parameters<typeof loadDashboardData>[0],
    { location: "Worldwide" }
  );
  assert.equal(worldwideGuestData.jobs.length, 3);

  const spainJunior = filterAndScoreDashboardJobs(worldwideGuestData.jobs as JobPosting[], {
    locationQuery: "Madrid, Spain",
    experienceLevel: "junior",
    candidate: worldwideGuestData.candidate,
  });
  assert.deepEqual(
    spainJunior.map((j) => j.id),
    ["j-spain-jr"]
  );
});
