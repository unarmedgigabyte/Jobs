"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE } from "@/lib/auth";
import { ONBOARDING_COOKIE } from "@/lib/onboarding";

// Placeholder session handling for the Phase 1 demo. This proves out the
// route-gating pattern end to end (see middleware.ts) but is not real
// authentication — no password check, no user table, and the Google/Apple
// buttons don't hit a real OAuth provider yet. Swap for a real provider
// (Auth0/Clerk/NextAuth) per the security framework in the architecture
// doc, §2.2, before this goes near real user data or credentials.

// Accepts FormData so it can be wired directly as a <form action={login}>
// on both the email form and the OAuth "continue" screens. The values
// aren't read yet since there's no real user store to check them against.
// login() is for RETURNING users — straight into the dashboard, no
// onboarding (they've presumably already done it).
export async function login(_formData?: FormData) {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, "demo-session", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });
  redirect("/dashboard");
}

// signup() is for NEW users — goes through the onboarding wizard first
// (resume -> name -> basics -> preferences -> EEO) before landing in the
// dashboard. If a specific job was clicked before signing up (carried
// through as a hidden "next" field, see /signup/page.tsx and
// /jobs/[jobId]/page.tsx), that job id is seeded into the onboarding
// draft so the final step can route back to it instead of the generic
// dashboard.
export async function signup(formData?: FormData) {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, "demo-session", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  });

  const next = formData?.get("next");
  if (next) {
    cookieStore.set(ONBOARDING_COOKIE, JSON.stringify({ next: String(next) }), {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
  }

  redirect("/onboarding/resume");
}

export async function logout() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
  redirect("/");
}
