# 014: Real Supabase Authentication & Route Gating

**What to build:**
Implement production Supabase SSR authentication with Email/Password and Google OAuth, replacing the temporary demo session cookie (`signal_session`). Configure Next.js server actions and middleware to gate routes: returning authenticated users navigating to login/landing are redirected straight to `/dashboard`, while new sign-ups are routed into the onboarding wizard starting at Step 1 (`/onboarding/resume`).

**Blocked by:** Ticket 025 (Supabase Database Schema & Data Models Migration)

**Status:** ready-for-agent

- [ ] Configure `@supabase/ssr` client for server components, server actions, and middleware
- [ ] Implement email/password and Google OAuth login/signup flows
- [ ] Implement middleware to protect `/dashboard` and route returning users directly to dashboard
- [ ] Route new user registrations directly to `/onboarding/resume`
- [ ] Remove all legacy placeholder session cookie logic (`signal_session`)
