import Link from "next/link";
import { notFound } from "next/navigation";
import { PublicHeader } from "@/components/layout/PublicHeader";
import { FreshnessBadge } from "@/components/jobs/FreshnessBadge";
import { createClient } from "@/lib/supabase/server";
import { CTA_COMPACT } from "@/lib/cta-styles";
import { getPublicJobById, type PublicJobsSupabaseClient } from "@/lib/public-jobs";
import { sanitizeJobDescription } from "@/lib/job-description";
import { getPublicJobTailorHref } from "@/lib/redirect-next";

export default async function JobDetailPage({
  params,
}: {
  params: Promise<{ jobId: string }>;
}) {
  const { jobId } = await params;
  const supabase = await createClient();
  const job = await getPublicJobById(
    jobId,
    supabase as unknown as PublicJobsSupabaseClient
  );
  if (!job) notFound();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isSignedIn = Boolean(user);
  const ctaHref = getPublicJobTailorHref(job.id, isSignedIn);

  const allSkills = [...job.keySkillsMatched, ...job.keySkillsMissing];
  const cleanDescription = sanitizeJobDescription(job.description);

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#EAF6FF] to-white pb-24">
      <PublicHeader />
      <main className="mx-auto max-w-2xl px-6 md:px-12">
        <Link href="/jobs" className="text-sm text-slate hover:text-ink">
          ← Back to search
        </Link>

        <article className="mt-6 rounded-2xl bg-white p-8 shadow-md shadow-ink/5">
          <header>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-3xl text-ink">{job.title}</h1>
              <FreshnessBadge verdict={job.freshnessVerdict} />
              {job.itarRestricted && (
                <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider text-amber-900">
                  ITAR / Citizenship Required
                </span>
              )}
            </div>
            <p className="mt-2 text-slate">
              {job.company} · {job.location}
              {job.remote ? " · Remote" : ""}
            </p>
            <p className="mt-1 text-xs text-slate">
              via {job.source} · posted {job.postedAt}
            </p>
          </header>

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

          {cleanDescription && (
            <section className="mt-8 border-t border-line pt-6">
              <h2 className="text-xs font-medium uppercase tracking-wide text-slate">
                Job Description
              </h2>
              <div className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ink">
                {cleanDescription}
              </div>
            </section>
          )}

          <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-line pt-6">
            <Link href={ctaHref} className={CTA_COMPACT}>
              Tailor Resume
            </Link>
            {job.url && (
              <a
                href={job.url}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-full border border-line px-4 py-2 text-sm font-medium text-slate transition-colors hover:bg-surface hover:text-ink"
              >
                Original Job Posting ↗
              </a>
            )}
          </div>
        </article>
      </main>
    </div>
  );
}
