import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { TopBar } from "../src/components/layout/TopBar";
import { NAV_ITEMS, SideRail } from "../src/components/layout/SideRail";
import { handleMiddleware } from "../src/lib/middleware-handler";
import { config as middlewareConfig } from "../src/middleware";
import {
  resolveAccountProviderInfo,
  handleAccountPassword,
  handleSignOutAllDevices,
} from "../src/lib/account-settings";
import {
  handleExportAccountData,
  handleClearEeoResponses,
  handleDeleteAccount,
} from "../src/lib/account-data-handler";
import { SettingsWorkspace } from "../src/components/settings/SettingsWorkspace";
import SettingsLoading from "../src/app/(dashboard)/settings/loading";
import { InMemorySupabaseStore } from "./helpers/in-memory-supabase";

(globalThis as { React?: typeof React }).React = React;

test("Slice 1: TopBar Sign Out uses SubmitButton with pendingText 'Signing out...' and preserves resetByokStatusCache", () => {
  const html = renderToStaticMarkup(
    React.createElement(TopBar, {
      userInitial: "A",
      userName: "Ada Lovelace",
      isGuest: false,
    })
  );

  assert.match(html, /type="submit"/);
  assert.match(html, /Sign out/);
  assert.match(html, /disabled:pointer-events-none/);

  const topBarSource = readFileSync(
    join(process.cwd(), "src/components/layout/TopBar.tsx"),
    "utf8"
  );
  assert.match(topBarSource, /SubmitButton/);
  assert.match(topBarSource, /pendingText="Signing out\.\.\."/);
  assert.match(topBarSource, /resetByokStatusCache\(\)/);
});

test("Slice 1: SideRail includes Settings nav item and gates it for guests", () => {
  const settingsItem = NAV_ITEMS.find((item) => item.href === "/settings");
  assert.ok(settingsItem, "NAV_ITEMS must include /settings");
  assert.equal(settingsItem.label, "Settings");
  assert.equal(settingsItem.requiresAuth, true);

  const authHtml = renderToStaticMarkup(
    React.createElement(SideRail, { isGuest: false })
  );
  assert.match(authHtml, /href="\/settings"/);
  assert.match(authHtml, /Settings/);

  const guestHtml = renderToStaticMarkup(
    React.createElement(SideRail, { isGuest: true })
  );
  assert.match(guestHtml, /href="\/signup\?next=%2Fsettings"/);
});

test("Slice 1: middleware protects /settings and /memory routes consistently", async () => {
  assert.ok(
    middlewareConfig.matcher.includes("/settings/:path*"),
    "middleware matcher must include /settings/:path*"
  );
  assert.ok(
    middlewareConfig.matcher.includes("/memory/:path*"),
    "middleware matcher must include /memory/:path*"
  );

  const store = new InMemorySupabaseStore();
  const anonClient = store.createClient({ role: "anon", userId: null });

  for (const path of ["/settings", "/settings/security", "/memory", "/memory/123"]) {
    const req = new NextRequest(`https://flowfru.test${path}`);
    const res = await handleMiddleware(req, anonClient as never);
    assert.equal(res.status, 307, `Expected redirect for unauthenticated ${path}`);
    const location = res.headers.get("location");
    assert.ok(location, "Redirect must include location header");
    const url = new URL(location);
    assert.equal(url.pathname, "/login");
    assert.equal(url.searchParams.get("next"), path);
  }

  const { data: signedUp } = await anonClient.auth.signUp({
    email: "settings-user@flowfru.test",
    password: "password123",
  });
  assert.ok(signedUp.user);
  const authClient = store.createClient({
    role: "authenticated",
    userId: signedUp.user.id,
  });

  for (const path of ["/settings", "/memory"]) {
    const req = new NextRequest(`https://flowfru.test${path}`);
    const res = await handleMiddleware(req, authClient as never);
    assert.equal(res.status, 200, `Expected 200 pass-through for authenticated ${path}`);
  }
});

test("Slice 2: resolveAccountProviderInfo formats email and OAuth provider badges accurately", () => {
  const emailInfo = resolveAccountProviderInfo({
    email: "ada@flowfru.test",
    app_metadata: { provider: "email", providers: ["email"] },
  });
  assert.deepEqual(emailInfo, {
    email: "ada@flowfru.test",
    provider: "email",
    providerLabel: "Email & Password",
    hasPasswordAuth: true,
  });

  const googleInfo = resolveAccountProviderInfo({
    email: "ada@gmail.com",
    app_metadata: { provider: "google", providers: ["google"] },
  });
  assert.deepEqual(googleInfo, {
    email: "ada@gmail.com",
    provider: "google",
    providerLabel: "Google",
    hasPasswordAuth: false,
  });
});

test("Slice 2: handleAccountPassword enforces auth, validates password rules, updates password, and sends reset email", async () => {
  const store = new InMemorySupabaseStore();
  const anonClient = store.createClient({ role: "anon", userId: null });

  const unauthRes = await handleAccountPassword(
    new NextRequest("https://flowfru.test/api/account/password", {
      method: "POST",
      body: JSON.stringify({ mode: "reset" }),
    }),
    { supabase: anonClient as never }
  );
  assert.equal(unauthRes.status, 401);

  const { data: signedUp } = await anonClient.auth.signUp({
    email: "pw-user@flowfru.test",
    password: "oldpassword1",
  });
  assert.ok(signedUp.user);
  const authClient = store.createClient({
    role: "authenticated",
    userId: signedUp.user.id,
  });

  const mismatchRes = await handleAccountPassword(
    new NextRequest("https://flowfru.test/api/account/password", {
      method: "POST",
      body: JSON.stringify({
        mode: "change",
        password: "newpassword1",
        confirmPassword: "differentpassword",
      }),
    }),
    { supabase: authClient as never }
  );
  assert.equal(mismatchRes.status, 400);

  const shortRes = await handleAccountPassword(
    new NextRequest("https://flowfru.test/api/account/password", {
      method: "POST",
      body: JSON.stringify({
        mode: "change",
        password: "short",
        confirmPassword: "short",
      }),
    }),
    { supabase: authClient as never }
  );
  assert.equal(shortRes.status, 400);

  const changeRes = await handleAccountPassword(
    new NextRequest("https://flowfru.test/api/account/password", {
      method: "POST",
      body: JSON.stringify({
        mode: "change",
        password: "newpassword123",
        confirmPassword: "newpassword123",
      }),
    }),
    { supabase: authClient as never }
  );
  assert.equal(changeRes.status, 200);
  const changeBody = (await changeRes.json()) as { updated: boolean };
  assert.equal(changeBody.updated, true);

  // Verify new password actually works via signInWithPassword
  const verifyClient = store.createClient({ role: "anon", userId: null });
  const signInAttempt = await verifyClient.auth.signInWithPassword({
    email: "pw-user@flowfru.test",
    password: "newpassword123",
  });
  assert.equal(signInAttempt.error, null);
  assert.equal(signInAttempt.data.user?.id, signedUp.user.id);

  // Reset password email
  let resetEmailTarget: string | null = null;
  const resetRes = await handleAccountPassword(
    new NextRequest("https://flowfru.test/api/account/password", {
      method: "POST",
      body: JSON.stringify({ mode: "reset" }),
    }),
    {
      supabase: {
        auth: {
          getUser: authClient.auth.getUser,
          updateUser: authClient.auth.updateUser,
          resetPasswordForEmail: async (email: string) => {
            resetEmailTarget = email;
            return { data: {}, error: null };
          },
        },
      },
    }
  );
  assert.equal(resetRes.status, 200);
  assert.equal(resetEmailTarget, "pw-user@flowfru.test");
});

test("Slice 2: handleSignOutAllDevices requires auth and calls global signOut", async () => {
  const store = new InMemorySupabaseStore();
  const anonClient = store.createClient({ role: "anon", userId: null });

  const unauthRes = await handleSignOutAllDevices(
    new NextRequest("https://flowfru.test/api/account/sign-out-all", {
      method: "POST",
    }),
    { supabase: anonClient as never }
  );
  assert.equal(unauthRes.status, 401);

  const { data: signedUp } = await anonClient.auth.signUp({
    email: "signout-all@flowfru.test",
    password: "password123",
  });
  assert.ok(signedUp.user);
  const authClient = store.createClient({
    role: "authenticated",
    userId: signedUp.user.id,
  });

  let capturedScope: string | undefined;
  const okRes = await handleSignOutAllDevices(
    new NextRequest("https://flowfru.test/api/account/sign-out-all", {
      method: "POST",
    }),
    {
      supabase: {
        auth: {
          getUser: authClient.auth.getUser,
          signOut: async (options?: { scope?: "global" | "local" | "others" }) => {
            capturedScope = options?.scope;
            return authClient.auth.signOut();
          },
        },
      },
    }
  );
  assert.equal(okRes.status, 200);
  assert.equal(capturedScope, "global");
  const sessionCheck = await authClient.auth.getUser();
  assert.equal(sessionCheck.data.user, null);
});

test("Slice 3: handleExportAccountData enforces auth and returns complete JSON export without leaking secrets", async () => {
  const store = new InMemorySupabaseStore();
  const anonClient = store.createClient({ role: "anon", userId: null });
  const unauthRes = await handleExportAccountData(
    new NextRequest("https://flowfru.test/api/account/export"),
    { supabase: anonClient as never }
  );
  assert.equal(unauthRes.status, 401);

  const { data: signedUp } = await anonClient.auth.signUp({
    email: "export-user@flowfru.test",
    password: "password123",
  });
  assert.ok(signedUp.user);
  const userId = signedUp.user.id;

  const serviceClient = store.createClient({ role: "service_role" });
  await serviceClient.from("users").insert({
    id: userId,
    email: "export-user@flowfru.test",
    byok_credentials_encrypted: { gemini: { ciphertext: "secret" } },
  });
  await serviceClient.from("profiles").insert({
    user_id: userId,
    full_name: "Ada Lovelace",
    city: "CDMX",
    country: "MX",
    apply_countries: ["MX"],
    employment_types: ["full-time"],
    languages_json: [],
  });
  await serviceClient.from("resume_profiles").insert({
    user_id: userId,
    name: "Data Analyst CV",
    is_active: true,
    content: "Analytical engineer",
    parsed_skills: ["SQL", "Python"],
  });
  await serviceClient.from("career_memories").insert({
    user_id: userId,
    kind: "experience_story",
    title: "Scaled ETL pipeline",
    status: "verified",
  });
  const extJobInsert = await serviceClient
    .from("job_postings")
    .insert({
      title: "Senior Data Engineer",
      company: "Acme MX",
      location: "Mexico City",
      raw_text: "Senior Data Engineer role",
      source_url: "https://example.com/jobs/1",
      source: "external_clipper",
      country_code: "MX",
      workplace_type: "remote",
      status: "active",
      freshness_verdict: "fresh",
      submitted_by_user_id: userId,
    })
    .select("id")
    .single();
  assert.equal(extJobInsert.error, null);
  const jobId = (extJobInsert.data as { id: string }).id;
  await serviceClient.from("user_job_states").insert({
    user_id: userId,
    job_posting_id: jobId,
    is_liked: true,
    is_applied: false,
  });

  const authClient = store.createClient({ role: "authenticated", userId });
  const res = await handleExportAccountData(
    new NextRequest("https://flowfru.test/api/account/export"),
    { supabase: authClient as never }
  );
  assert.equal(res.status, 200);
  assert.match(
    res.headers.get("content-disposition") ?? "",
    /attachment; filename="flowfru-data-export\.json"/
  );

  const rawText = await res.text();
  assert.ok(!rawText.includes("byok_credentials_encrypted"));
  assert.ok(!rawText.includes("secret"));

  const payload = JSON.parse(rawText) as {
    account: { id: string; email: string };
    profile: { full_name: string };
    resumeProfiles: Array<{ name: string }>;
    careerMemories: Array<{ title: string }>;
    externalJobs: Array<{ title: string }>;
    jobStates: Array<{ job_posting_id: string; is_liked: boolean }>;
  };

  assert.equal(payload.account.id, userId);
  assert.equal(payload.account.email, "export-user@flowfru.test");
  assert.equal(payload.profile.full_name, "Ada Lovelace");
  assert.equal(payload.resumeProfiles.length, 1);
  assert.equal(payload.resumeProfiles[0].name, "Data Analyst CV");
  assert.equal(payload.careerMemories.length, 1);
  assert.equal(payload.careerMemories[0].title, "Scaled ETL pipeline");
  assert.equal(payload.externalJobs.length, 1);
  assert.equal(payload.externalJobs[0].title, "Senior Data Engineer");
  assert.equal(payload.jobStates.length, 1);
  assert.equal(payload.jobStates[0].is_liked, true);
});

test("Slice 3: handleClearEeoResponses deletes user's EEO row cleanly", async () => {
  const store = new InMemorySupabaseStore();
  const anonClient = store.createClient({ role: "anon", userId: null });
  const { data: signedUp } = await anonClient.auth.signUp({
    email: "eeo-clear@flowfru.test",
    password: "password123",
  });
  assert.ok(signedUp.user);
  const userId = signedUp.user.id;

  const serviceClient = store.createClient({ role: "service_role" });
  await serviceClient.from("users").insert({ id: userId, email: "eeo-clear@flowfru.test" });
  await serviceClient.from("eeo_responses").insert({
    user_id: userId,
    gender_encrypted: { iv: "a", tag: "b", data: "c" },
  });

  const authClient = store.createClient({ role: "authenticated", userId });
  const res = await handleClearEeoResponses(
    new NextRequest("https://flowfru.test/api/account/clear-eeo", {
      method: "POST",
    }),
    { supabase: authClient as never }
  );
  assert.equal(res.status, 200);
  const remaining = await serviceClient
    .from("eeo_responses")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  assert.equal(remaining.data, null);
});

test("Slice 3: handleDeleteAccount requires typed DELETE confirmation and purges Storage, Postgres rows, and Auth user", async () => {
  const store = new InMemorySupabaseStore();
  const anonClient = store.createClient({ role: "anon", userId: null });
  const { data: signedUp } = await anonClient.auth.signUp({
    email: "delete-me@flowfru.test",
    password: "password123",
  });
  assert.ok(signedUp.user);
  const userId = signedUp.user.id;

  const serviceClient = store.createClient({ role: "service_role" });
  await serviceClient.from("users").insert({ id: userId, email: "delete-me@flowfru.test" });
  await serviceClient.from("profiles").insert({ user_id: userId, full_name: "Delete Me" });
  await serviceClient.from("eeo_responses").insert({ user_id: userId });
  await serviceClient.from("resume_profiles").insert({
    user_id: userId,
    name: "CV",
    content: "Resume content",
    is_active: true,
  });
  await serviceClient.from("career_memories").insert({
    user_id: userId,
    kind: "experience_story",
    title: "Story",
  });
  await serviceClient.from("extension_tokens").insert({
    user_id: userId,
    label: "Chrome",
    token_prefix: "ffru_ext_1234",
    token_hash: "hash1234",
  });
  const extJob = await serviceClient
    .from("job_postings")
    .insert({
      title: "Private Job",
      company: "Acme",
      location: "Remote",
      raw_text: "Private job description",
      source_url: "https://example.com/private",
      source: "external_clipper",
      country_code: "MX",
      workplace_type: "remote",
      status: "active",
      freshness_verdict: "fresh",
      submitted_by_user_id: userId,
    })
    .select("id")
    .single();
  assert.equal(extJob.error, null);
  await serviceClient.from("user_job_states").insert({
    user_id: userId,
    job_posting_id: (extJob.data as { id: string }).id,
    is_liked: true,
    is_applied: false,
  });

  const authClient = store.createClient({ role: "authenticated", userId });

  const badConfirmRes = await handleDeleteAccount(
    new NextRequest("https://flowfru.test/api/account/delete", {
      method: "POST",
      body: JSON.stringify({ confirmation: "delete" }),
    }),
    { supabase: authClient as never, adminSupabase: serviceClient as never }
  );
  assert.equal(badConfirmRes.status, 400);

  const removedFiles: string[] = [];
  let deletedAuthUserId: string | null = null;
  const adminWithStorageAndAuth = Object.assign({}, serviceClient, {
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          deletedAuthUserId = id;
          store.authUsers.delete(id);
          return { data: { user: null }, error: null };
        },
      },
    },
    storage: {
      listBuckets: async () => ({ data: [{ name: "resumes" }], error: null }),
      from: (_bucket: string) => ({
        list: async (prefix: string) => ({
          data: [{ name: "cv.pdf" }],
          error: null,
        }),
        remove: async (paths: string[]) => {
          removedFiles.push(...paths);
          return { data: [], error: null };
        },
      }),
    },
  });

  const okRes = await handleDeleteAccount(
    new NextRequest("https://flowfru.test/api/account/delete", {
      method: "POST",
      body: JSON.stringify({ confirmation: "DELETE" }),
    }),
    {
      supabase: authClient as never,
      adminSupabase: adminWithStorageAndAuth as never,
    }
  );
  assert.equal(okRes.status, 200);
  assert.deepEqual(removedFiles, [`${userId}/cv.pdf`]);
  assert.equal(deletedAuthUserId, userId);
  assert.equal(store.authUsers.has(userId), false);
  assert.equal(store.tables.users.filter((r) => r.id === userId).length, 0);
  assert.equal(store.tables.profiles.filter((r) => r.user_id === userId).length, 0);
  assert.equal(store.tables.eeo_responses.filter((r) => r.user_id === userId).length, 0);
  assert.equal(store.tables.resume_profiles.filter((r) => r.user_id === userId).length, 0);
  assert.equal(store.tables.career_memories.filter((r) => r.user_id === userId).length, 0);
  assert.equal(store.tables.extension_tokens.filter((r) => r.user_id === userId).length, 0);
  assert.equal(store.tables.user_job_states.filter((r) => r.user_id === userId).length, 0);
  assert.equal(
    store.tables.job_postings.filter((r) => r.submitted_by_user_id === userId).length,
    0
  );
});

test("Slice 3b: handleDeleteAccount fallback buckets include resume-originals when listBuckets is unavailable", async () => {
  const store = new InMemorySupabaseStore();
  const anonClient = store.createClient({ role: "anon", userId: null });
  const { data: signedUp } = await anonClient.auth.signUp({
    email: "fallback-buckets@flowfru.test",
    password: "password123",
  });
  assert.ok(signedUp.user);
  const userId = signedUp.user.id;
  const authClient = store.createClient({ role: "authenticated", userId });
  const serviceClient = store.createClient({ role: "service_role" });

  await serviceClient.from("users").insert({ id: userId, email: "fallback-buckets@flowfru.test" });

  const purgedBuckets: string[] = [];
  const adminWithoutListBuckets = Object.assign({}, serviceClient, {
    auth: {
      admin: {
        deleteUser: async (id: string) => {
          store.authUsers.delete(id);
          return { data: { user: null }, error: null };
        },
      },
    },
    storage: {
      from: (bucket: string) => ({
        list: async () => ({ data: [{ name: "orig.pdf" }], error: null }),
        remove: async () => {
          purgedBuckets.push(bucket);
          return { data: [], error: null };
        },
      }),
    },
  });

  const res = await handleDeleteAccount(
    new NextRequest("https://flowfru.test/api/account/delete", {
      method: "POST",
      body: JSON.stringify({ confirmation: "DELETE" }),
    }),
    {
      supabase: authClient as never,
      adminSupabase: adminWithoutListBuckets as never,
    }
  );
  assert.equal(res.status, 200);
  assert.deepEqual(purgedBuckets.sort(), [
    "avatars",
    "exports",
    "resume-originals",
    "resumes",
  ]);
});

test("Slice 4: SettingsWorkspace hides Browser Extension card, links Privacy Policy to /privacy, and shows discreet revoke action only when active tokens exist", () => {
  const htmlWithActiveToken = renderToStaticMarkup(
    React.createElement(SettingsWorkspace, {
      account: {
        email: "ada@flowfru.test",
        provider: "google",
        providerLabel: "Google",
        hasPasswordAuth: false,
      },
      initialExtensionTokens: [
        {
          id: "tok-settings-1",
          label: "Personal Chrome",
          tokenPrefix: "ffru_ext_abcd1234",
          lastUsedAt: null,
          revokedAt: null,
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ],
    })
  );

  assert.match(htmlWithActiveToken, /Account &amp; Security/);
  assert.match(htmlWithActiveToken, /ada@flowfru\.test/);
  assert.match(htmlWithActiveToken, /Google/);
  assert.match(htmlWithActiveToken, /Sign Out of All Devices/);
  assert.match(htmlWithActiveToken, /AI Connection/);
  assert.match(htmlWithActiveToken, /Google Gemini/);
  assert.match(htmlWithActiveToken, /Anthropic/);
  assert.match(htmlWithActiveToken, /OpenAI/);
  assert.equal(/OpenRouter/i.test(htmlWithActiveToken), false);
  assert.match(htmlWithActiveToken, /Privacy &amp; Data/);
  assert.match(htmlWithActiveToken, /Privacy Policy/);
  assert.match(htmlWithActiveToken, /href="\/privacy"/);
  assert.match(htmlWithActiveToken, /Export My Data/);
  assert.match(htmlWithActiveToken, /\/api\/account\/export/);
  assert.match(htmlWithActiveToken, /Clear Voluntary EEO/);
  assert.match(htmlWithActiveToken, /Delete Account/);
  assert.match(htmlWithActiveToken, /placeholder="DELETE"/);

  // Browser Extension management card must be removed from Settings
  assert.ok(!htmlWithActiveToken.includes('id="extension-connection"'));
  assert.ok(!htmlWithActiveToken.includes("Connect Extension"));
  assert.ok(!htmlWithActiveToken.includes("Extension Connection"));
  assert.ok(!htmlWithActiveToken.includes("Personal Chrome"));

  // Discreet revoke action appears inside Privacy & Data when active tokens exist
  assert.match(htmlWithActiveToken, /Revoke Browser Extension access/);

  // When no active tokens exist (empty or only revoked), no revoke link appears
  const htmlNoTokens = renderToStaticMarkup(
    React.createElement(SettingsWorkspace, {
      account: {
        email: "ada@flowfru.test",
        provider: "google",
        providerLabel: "Google",
        hasPasswordAuth: false,
      },
      initialExtensionTokens: [
        {
          id: "tok-revoked-1",
          label: "Old Chrome",
          tokenPrefix: "ffru_ext_00001111",
          lastUsedAt: null,
          revokedAt: "2026-12-02T10:00:00.000Z",
          createdAt: "2026-12-01T10:00:00.000Z",
        },
      ],
    })
  );
  assert.ok(!htmlNoTokens.includes("Revoke Browser Extension"));
  assert.ok(!htmlNoTokens.includes("active Browser Extension"));
  assert.ok(!htmlNoTokens.includes('id="extension-connection"'));

  const loadingHtml = renderToStaticMarkup(React.createElement(SettingsLoading));
  assert.match(loadingHtml, /role="status"/);
  assert.match(loadingHtml, /aria-busy="true"/);
  assert.match(loadingHtml, /animate-pulse/);

  const settingsWorkspaceSource = readFileSync(
    join(process.cwd(), "src/components/settings/SettingsWorkspace.tsx"),
    "utf8"
  );
  assert.ok(
    !settingsWorkspaceSource.includes("ExtensionConnectionCard"),
    "SettingsWorkspace must no longer render ExtensionConnectionCard"
  );

  const profileWorkspaceSource = readFileSync(
    join(process.cwd(), "src/components/profile/ProfileWorkspace.tsx"),
    "utf8"
  );
  assert.ok(
    !profileWorkspaceSource.includes("ExtensionConnectionCard"),
    "ProfileWorkspace must no longer render ExtensionConnectionCard"
  );
});
