import Link from "next/link";

// Minimal header for public (signed-out) pages outside the main journey
// scene — job search results and job detail. Same restraint as the
// landing page: wordmark and sign-in only, no nav row.
export function PublicHeader() {
  return (
    <header className="flex items-center justify-between px-6 py-6 md:px-12">
      <Link href="/" className="font-display text-xl text-ink">
        FlowFRU
      </Link>
      <Link href="/login" className="text-sm font-medium text-ink hover:text-sky-deep">
        Sign in
      </Link>
    </header>
  );
}
