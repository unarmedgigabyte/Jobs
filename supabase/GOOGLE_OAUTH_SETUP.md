# Google OAuth Operator Setup Checklist (FlowFRU + Supabase Auth)

Both `/login` and `/signup` wire **Continue with Google** to Supabase Auth OAuth and route callbacks through `/auth/callback` (preserving validated `?next=` targets and sending first-time users to `/onboarding/resume` and returning users to `/dashboard`).

Complete these one-time dashboard steps in Google Cloud Console and Supabase:

## 1. Google Cloud Console (OAuth 2.0 Credentials)

- [ ] Open **Google Cloud Console → APIs & Services → OAuth consent screen** and configure the app (User Type: **External**, scopes: `openid`, `email`, `profile`).
- [ ] Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID** (Application type: **Web application**).
- [ ] Add **Authorized JavaScript origins**:
  - `http://localhost:3000` (local development)
  - `https://<your-production-domain>` (production)
- [ ] Add the Supabase Auth callback as **Authorized redirect URI**:
  - `https://<your-project-ref>.supabase.co/auth/v1/callback`
- [ ] Copy the generated **Client ID** and **Client Secret**.

## 2. Supabase Dashboard (Google Provider & Redirect URLs)

- [ ] Open **Supabase Dashboard → Authentication → Providers → Google**.
- [ ] Toggle **Enable Sign in with Google** ON.
- [ ] Paste the Google **Client ID** and **Client Secret**, then click **Save**.
- [ ] Open **Supabase Dashboard → Authentication → URL Configuration**:
  - Set **Site URL** to your primary app origin (e.g. `https://<your-production-domain>` or `http://localhost:3000` for local dev).
  - Add **Redirect URLs**:
    - `http://localhost:3000/auth/callback`
    - `https://<your-production-domain>/auth/callback`

## 3. Application Environment Variables

Verify `.env.local` (and hosting environment variables) define:

```env
NEXT_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-supabase-anon-key>
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

> Never commit client secrets or service-role keys to git.

## 4. Verification

- [ ] Click **Continue with Google** from `/signup` with a new Google account → completes `/auth/callback` and lands on `/onboarding/resume`.
- [ ] Click **Continue with Google** from `/login` with an onboarded account → lands on `/dashboard` (or the validated `?next=` destination).
- [ ] Cancel the Google consent screen → returns cleanly to `/login` with an inline message instead of an unhandled error.
