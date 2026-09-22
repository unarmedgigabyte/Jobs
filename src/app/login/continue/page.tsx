import { login } from "@/lib/auth-actions";

const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  apple: "Apple",
};

// The "another screen" Google/Apple buttons take you to. This is a stand-in
// for a real OAuth consent/redirect screen — actually wiring Google or
// Apple sign-in needs a registered app with each provider (client ID,
// redirect URI, etc.), typically through NextAuth.js. Says so plainly
// rather than pretending to be the real thing.
export default async function ContinuePage({
  searchParams,
}: {
  searchParams: Promise<{ provider?: string }>;
}) {
  const { provider } = await searchParams;
  const label = PROVIDER_LABELS[provider ?? ""] ?? "your account";

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-[#8FD0FF] to-[#EAF6FF] px-6">
      <div className="w-full max-w-sm rounded-3xl bg-white p-8 text-center shadow-2xl shadow-ink/10">
        <p className="font-display text-xl text-ink">FlowFRU</p>
        <h1 className="mt-4 font-display text-2xl text-ink">Continue with {label}</h1>
        <p className="mt-2 text-sm text-slate">
          Placeholder screen — real {label} sign-in needs a registered app
          with {label} and a provider like NextAuth.js wired in.
        </p>
        <form action={login} className="mt-6">
          <button
            type="submit"
            className="w-full rounded-full bg-sky px-6 py-4 font-display text-base font-semibold text-ink shadow-[0_8px_22px_rgba(240,169,62,0.5)] transition-all hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(240,169,62,0.6)]"
          >
            Continue as demo user
          </button>
        </form>
      </div>
    </div>
  );
}
