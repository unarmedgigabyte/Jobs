import { loginWithGoogle, signup } from "@/lib/auth-actions";
import { AuthCard } from "@/components/marketing/AuthCard";
import { formatAuthErrorMessage, sanitizeNextPath } from "@/lib/redirect-next";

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
      subheading="Sign up to match and tailor your resume."
      error={errorMessage}
      footerText="Already have an account?"
      footerLinkText="Sign in"
      footerHref={loginHref}
    >
      <form action={signup} className="space-y-3">
        {safeNext && <input type="hidden" name="next" value={safeNext} />}
        <input
          type="text"
          name="name"
          placeholder="Full name"
          required
          className="w-full rounded-xl border border-ink/15 px-4 py-3 text-sm text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none"
        />
        <input
          type="email"
          name="email"
          placeholder="Email"
          required
          className="w-full rounded-xl border border-ink/15 px-4 py-3 text-sm text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none"
        />
        <input
          type="password"
          name="password"
          placeholder="Password (8+ characters)"
          minLength={8}
          required
          className="w-full rounded-xl border border-ink/15 px-4 py-3 text-sm text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none"
        />
        <button
          type="submit"
          className="w-full rounded-full bg-sky px-6 py-4 font-display text-base font-semibold text-ink shadow-[0_8px_22px_rgba(240,169,62,0.5)] transition-all hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(240,169,62,0.6)]"
        >
          Sign up
        </button>
      </form>
      <form action={loginWithGoogle} className="mt-3">
        {safeNext && <input type="hidden" name="next" value={safeNext} />}
        <button
          type="submit"
          className="w-full rounded-full border border-ink/15 px-6 py-3 text-sm font-semibold text-ink hover:bg-surface"
        >
          Continue with Google
        </button>
      </form>
    </AuthCard>
  );
}
