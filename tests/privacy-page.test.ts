import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import PrivacyPage, { metadata as privacyMetadata } from "../src/app/privacy/page";
import { SideRail } from "../src/components/layout/SideRail";
import { handleMiddleware } from "../src/lib/middleware-handler";
import { InMemorySupabaseStore } from "./helpers/in-memory-supabase";

(globalThis as { React?: typeof React }).React = React;

test("dedicated /privacy page renders complete Privacy Policy with canonical FlowFRU guarantees", () => {
  assert.equal(privacyMetadata.title, "Privacy Policy — FlowFRU");

  const html = renderToStaticMarkup(React.createElement(PrivacyPage));

  assert.match(html, /<h1[^>]*>Privacy Policy<\/h1>/);
  assert.match(html, /AES-256-GCM/);
  assert.match(html, /AI Connection/);
  assert.match(html, /Voluntary EEO Responses/);
  assert.match(html, /Candidate Profile/);
  assert.match(html, /Screening Defaults/);
  assert.match(html, /Browser Extension/);
  assert.match(html, /Application Autofill/);
  assert.match(html, /SHA-256/);
  assert.match(html, /Export My Data|JSON/);
  assert.match(html, /Delete Account|permanently delete/i);
  assert.match(html, /hello@4u\.app/);
  assert.match(html, /href="\/dashboard"/);
  assert.match(html, /href="\/settings"/);
});

test("/privacy route is publicly accessible for both anonymous and authenticated visitors", async () => {
  const store = new InMemorySupabaseStore();
  const anonClient = store.createClient({ role: "anon", userId: null });

  const anonRes = await handleMiddleware(
    new NextRequest("https://flowfru.test/privacy"),
    anonClient as never
  );
  assert.equal(anonRes.status, 200);
  assert.equal(anonRes.headers.get("location"), null);

  const { data: signedUp } = await anonClient.auth.signUp({
    email: "privacy-reader@flowfru.test",
    password: "password123",
  });
  assert.ok(signedUp.user);
  const authClient = store.createClient({
    role: "authenticated",
    userId: signedUp.user.id,
  });

  const authRes = await handleMiddleware(
    new NextRequest("https://flowfru.test/privacy"),
    authClient as never
  );
  assert.equal(authRes.status, 200);
  assert.equal(authRes.headers.get("location"), null);
});

test("SideRail and landing footer link directly to /privacy without auth gating", () => {
  const authRailHtml = renderToStaticMarkup(
    React.createElement(SideRail, { isGuest: false })
  );
  assert.match(authRailHtml, /href="\/privacy"/);
  assert.match(authRailHtml, /Privacy Policy/);

  const guestRailHtml = renderToStaticMarkup(
    React.createElement(SideRail, { isGuest: true })
  );
  assert.match(guestRailHtml, /href="\/privacy"/);
  assert.match(guestRailHtml, /Privacy Policy/);
  assert.ok(
    !guestRailHtml.includes("/signup?next=%2Fprivacy"),
    "Privacy Policy link must remain public in Guest Preview"
  );

  const journeySource = readFileSync(
    join(process.cwd(), "src/components/journey/JourneyScene.tsx"),
    "utf8"
  );
  assert.match(journeySource, /href="\/privacy"/);
  assert.match(journeySource, /Privacy Policy/);
});
