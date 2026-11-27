import Link from "next/link";
import type { ReactNode } from "react";

// Shared shell for /login and /signup — a clean white card floating on
// the same sky-blue backdrop as the landing page, so auth feels
// connected to the journey rather than a plain white form screen.
export function AuthCard({
  heading,
  subheading,
  error,
  children,
  footerText,
  footerLinkText,
  footerHref,
}: {
  heading: string;
  subheading?: string;
  error?: string | null;
  children: ReactNode;
  footerText: string;
  footerLinkText: string;
  footerHref: string;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-[#8FD0FF] to-[#EAF6FF] px-6 py-16">
      <div className="w-full max-w-sm rounded-3xl border border-white/70 bg-white/95 p-8 shadow-2xl shadow-ink/10 backdrop-blur-sm md:p-10">
        <Link
          href="/"
          className="font-display text-2xl font-bold tracking-tight text-ink"
        >
          FlowFRU
        </Link>
        <h1 className="mt-6 font-display text-3xl font-bold tracking-tight text-ink">
          {heading}
        </h1>
        {subheading && <p className="mt-2 text-sm text-slate">{subheading}</p>}

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <div className="mt-6">{children}</div>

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
