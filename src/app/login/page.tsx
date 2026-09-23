import { login, loginWithGoogle } from "@/lib/auth-actions";
import { AuthCard } from "@/components/marketing/AuthCard";

export default function LoginPage() {
  return (
    <AuthCard
      heading="Welcome back"
      subheading="Sign in to continue your job search."
      footerText="Don't have an account?"
      footerLinkText="Sign up"
      footerHref="/signup"
    >
      <form action={login} className="space-y-3">
        <input type="hidden" name="next" value="/dashboard" />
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
          placeholder="Password"
          required
          className="w-full rounded-xl border border-ink/15 px-4 py-3 text-sm text-ink placeholder:text-slate focus:border-sky-deep focus:outline-none"
        />
        <button
          type="submit"
          className="w-full rounded-full bg-sky px-6 py-4 font-display text-base font-semibold text-ink shadow-[0_8px_22px_rgba(240,169,62,0.5)] transition-all hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(240,169,62,0.6)]"
        >
          Sign in
        </button>
      </form>
      <form action={loginWithGoogle} className="mt-3">
        <button type="submit" className="w-full rounded-full border border-ink/15 px-6 py-3 text-sm font-semibold text-ink hover:bg-surface">
          Continue with Google
        </button>
      </form>
    </AuthCard>
  );
}
