import { PublicHeader } from "@/components/layout/PublicHeader";
import { JobFeed } from "@/components/jobs/JobFeed";
import type { JobPosting } from "@/lib/types";

async function getJobs(params: {
  role?: string;
  location?: string;
  level?: string;
}): Promise<JobPosting[]> {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const qs = new URLSearchParams();
  if (params.role) qs.set("role", params.role);
  if (params.location) qs.set("location", params.location);
  if (params.level) qs.set("level", params.level);
  const res = await fetch(`${base}/api/jobs?${qs.toString()}`, { cache: "no-store" });
  const data = await res.json();
  return data.jobs;
}

// Public search results — this is where the bottom search bar's form
// (GlassSearchBar, a plain GET form) lands. Browsing is public; clicking
// into a specific job is where the auth gate actually happens (see
// /jobs/[jobId]).
export default async function JobsSearchPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string; location?: string; level?: string }>;
}) {
  const params = await searchParams;
  const jobs = await getJobs(params);

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#EAF6FF] to-white pb-32">
      <PublicHeader />
      <main className="mx-auto max-w-3xl px-6 py-4 md:px-12">
        <h1 className="font-display text-3xl text-ink">
          {params.role ? `${params.role} roles` : "All roles"}
          {params.location ? ` in ${params.location}` : ""}
        </h1>
        <p className="mt-2 text-slate">
          {jobs.length} match{jobs.length === 1 ? "" : "es"} right now.
        </p>
        <div className="mt-8">
          <JobFeed
            jobs={jobs}
            hrefBuilder={(jobId) => `/jobs/${jobId}`}
            buttonLabel="Improve resume & apply"
          />
        </div>
      </main>
    </div>
  );
}
