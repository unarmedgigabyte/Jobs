import { loginWithGoogle, signup } from "@/lib/auth-actions";
import { AuthCard } from "@/components/marketing/AuthCard";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { CTA_FULL } from "@/lib/cta-styles";
import { formatAuthErrorMessage, sanitizeNextPath } from "@/lib/redirect-next";

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.44a5.51 5.51 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.57-5.15 3.57-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3a7.17 7.17 0 0 1-10.67-3.77H1.4v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.39 14.32a7.21 7.21 0 0 1 0-4.64V6.59H1.4a12 12 0 0 0 0 10.82l3.99-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.4 6.59l3.99 3.09A7.16 7.16 0 0 1 12 4.75Z"
      />
    </svg>
  );
}

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;
  const safeNext = sanitizeNextPath(next);
  const errorMessage = formatAuthErrorMessage(error);
  const loginHref = safeNext
    ? `/login?next=${encodeURIComponent(safeNext)}`
    : "/login";

  return (
    <AuthCard
      heading="Create your account"
      subheading="Sign up to unlock Match Scores and AI resume tailoring."
      error={errorMessage}
      footerText="Already have an account?"
      footerLinkText="Sign in"
      footerHref={loginHref}
    >
      <form action={loginWithGoogle}>
        <input type="hidden" name="source" value="signup" />
        {safeNext && <input type="hidden" name="next" value={safeNext} />}
        <SubmitButton
          pendingText="Redirecting to Google…"
          className="flex w-full items-center justify-center gap-2.5 rounded-full border border-line bg-white px-6 py-3 text-sm font-semibold text-ink shadow-tactile transition-colors hover:border-sky-deep/30 hover:bg-surface-raised"
        >
          <GoogleIcon />
          <span>Continue with Google</span>
        </SubmitButton>
      </form>

      <div className="my-5 flex items-center gap-3 text-xs text-slate">
        <div className="h-px flex-1 bg-line" />
        <span>or create with email</span>
        <div className="h-px flex-1 bg-line" />
      </div>

      <form action={signup} className="space-y-3">
        {safeNext && <input type="hidden" name="next" value={safeNext} />}
        <input
          type="text"
          name="name"
          placeholder="Full name"
          required
          className="w-full rounded-xl border border-line bg-white px-4 py-3 text-sm text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
        />
        <input
          type="email"
          name="email"
          placeholder="Email"
          required
          className="w-full rounded-xl border border-line bg-white px-4 py-3 text-sm text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
        />
        <input
          type="password"
          name="password"
          placeholder="Password (8+ characters)"
          minLength={8}
          required
          className="w-full rounded-xl border border-line bg-white px-4 py-3 text-sm text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft"
        />
        <SubmitButton pendingText="Creating account…" className={CTA_FULL}>
          Sign up
        </SubmitButton>
      </form>
    </AuthCard>
  );
}
