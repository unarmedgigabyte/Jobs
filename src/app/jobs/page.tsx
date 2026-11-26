import { PublicHeader } from "@/components/layout/PublicHeader";
import { JobFeed } from "@/components/jobs/JobFeed";
import { queryPublicJobs } from "@/lib/public-jobs";

export default async function JobsSearchPage({
  searchParams,
}: {
  searchParams: Promise<{
    role?: string;
    title?: string;
    location?: string;
    level?: string;
    limit?: string;
    offset?: string;
  }>;
}) {
  const params = await searchParams;
  const roleLabel = params.role?.trim() || params.title?.trim() || "";
  const locationLabel = params.location?.trim() || "";
  const { jobs, total } = await queryPublicJobs({
    role: params.role,
    title: params.title,
    location: params.location,
    level: params.level,
    limit: params.limit,
    offset: params.offset,
  });

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#EAF6FF] to-white pb-32">
      <PublicHeader />
      <main className="mx-auto max-w-3xl px-6 py-4 md:px-12">
        <h1 className="font-display text-3xl text-ink">
          {roleLabel ? `${roleLabel} roles` : "All roles"}
          {locationLabel ? ` in ${locationLabel}` : ""}
        </h1>
        <p className="mt-2 text-slate">
          {total} match{total === 1 ? "" : "es"} right now.
        </p>
        <div className="mt-8">
          <JobFeed
            jobs={jobs}
            hrefBuilder={(jobId) => `/jobs/${jobId}`}
            buttonLabel="View & Tailor Resume"
          />
        </div>
      </main>
    </div>
  );
}
