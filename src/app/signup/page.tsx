import { signup } from "@/lib/auth-actions";
import { AuthCard } from "@/components/marketing/AuthCard";

export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;

  return (
    <AuthCard
      heading="Create your account"
      subheading="This is a placeholder sign-up for the Phase 1 demo."
      footerText="Already have an account?"
      footerLinkText="Sign in"
      footerHref="/login"
    >
      <form action={signup} className="space-y-3">
        {next && <input type="hidden" name="next" value={next} />}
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
          placeholder="Password"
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
    </AuthCard>
  );
}
