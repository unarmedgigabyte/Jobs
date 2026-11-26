import Link from "next/link";
import { notFound } from "next/navigation";
import { PublicHeader } from "@/components/layout/PublicHeader";
import { createClient } from "@/lib/supabase/server";
import { CTA_COMPACT } from "@/lib/cta-styles";
import type { JobPosting } from "@/lib/types";

async function getJob(jobId: string): Promise<JobPosting | null> {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const res = await fetch(`${base}/api/jobs`, { cache: "no-store" });
  const data = await res.json();
  return (data.jobs as JobPosting[]).find((job) => job.id === jobId) ?? null;
}

// The actual auth gate lives here, not on the search results page:
// anyone can browse and read about a role, but "Improve resume, write a
// cover letter & apply" is where signed-out visitors get sent to sign
// up — with this job's id carried through so they land back on it
// afterward (see /signup's "next" field and finishOnboarding()).
export default async function JobDetailPage({
  params,
}: {
  params: Promise<{ jobId: string }>;
}) {
  const { jobId } = await params;
  const job = await getJob(jobId);
  if (!job) notFound();

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const isSignedIn = Boolean(user);
  const ctaHref = isSignedIn ? `/cv-customizer?jobId=${job.id}` : `/signup?next=${job.id}`;

  const allSkills = [...job.keySkillsMatched, ...job.keySkillsMissing];

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#EAF6FF] to-white pb-24">
      <PublicHeader />
      <main className="mx-auto max-w-2xl px-6 md:px-12">
        <Link href="/jobs" className="text-sm text-slate hover:text-ink">
          ← Back to search
        </Link>

        <div className="mt-6 rounded-2xl bg-white p-8 shadow-md shadow-ink/5">
          <h1 className="font-display text-3xl text-ink">{job.title}</h1>
          <p className="mt-2 text-slate">
            {job.company} · {job.location}
            {job.remote ? " · Remote" : ""}
          </p>
          <p className="mt-1 text-xs text-slate">
            via {job.source} · posted {job.postedAt}
          </p>

          {allSkills.length > 0 && (
            <div className="mt-6 flex flex-wrap gap-2">
              {allSkills.map((skill) => (
                <span
                  key={skill}
                  className="rounded-full bg-sky-soft px-2.5 py-1 text-xs text-sky-deep"
                >
                  {skill}
                </span>
              ))}
            </div>
          )}

          <Link href={ctaHref} className={`mt-8 ${CTA_COMPACT}`}>
            Improve resume, write a cover letter &amp; apply
          </Link>
        </div>
      </main>
    </div>
  );
}
