import Link from "next/link";
import type { ReactNode } from "react";

// Shared shell for /login and /signup — a clean white card floating on
// the same sky-blue backdrop as the landing page, so auth feels
// connected to the journey rather than a plain white form screen.
export function AuthCard({
  heading,
  subheading,
  children,
  footerText,
  footerLinkText,
  footerHref,
}: {
  heading: string;
  subheading?: string;
  children: ReactNode;
  footerText: string;
  footerLinkText: string;
  footerHref: string;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-[#8FD0FF] to-[#EAF6FF] px-6 py-16">
      <div className="w-full max-w-sm rounded-3xl bg-white p-8 shadow-2xl shadow-ink/10 md:p-10">
        <Link href="/" className="font-display text-xl text-ink">
          FlowFRU
        </Link>
        <h1 className="mt-6 font-display text-3xl text-ink">{heading}</h1>
        {subheading && <p className="mt-2 text-sm text-slate">{subheading}</p>}

        <div className="mt-8 space-y-3">
          <Link
            href="/login/continue?provider=google"
            className="flex w-full items-center justify-center gap-2 rounded-full border border-ink/15 px-6 py-3 text-sm font-medium text-ink transition-colors hover:bg-surface-raised"
          >
            Continue with Google
          </Link>
          <Link
            href="/login/continue?provider=apple"
            className="flex w-full items-center justify-center gap-2 rounded-full border border-ink/15 px-6 py-3 text-sm font-medium text-ink transition-colors hover:bg-surface-raised"
          >
            Continue with Apple
          </Link>
        </div>

        <div className="my-6 flex items-center gap-3 text-xs text-slate">
          <span className="h-px flex-1 bg-ink/10" />
          or continue with email
          <span className="h-px flex-1 bg-ink/10" />
        </div>

        {children}

        <p className="mt-6 text-center text-sm text-slate">
          {footerText}{" "}
          <Link href={footerHref} className="text-sky-deep hover:underline">
            {footerLinkText}
          </Link>
        </p>
      </div>
    </div>
  );
}
