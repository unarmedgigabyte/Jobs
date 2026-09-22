import type { JobPosting } from "@/lib/types";
import { JobCard } from "./JobCard";

export function JobFeed({
  jobs,
  hrefBuilder,
  buttonLabel,
}: {
  jobs: JobPosting[];
  hrefBuilder?: (jobId: string) => string;
  buttonLabel?: string;
}) {
  if (jobs.length === 0) {
    return (
      <div className="rounded-2xl bg-white py-16 text-center shadow-md shadow-ink/5">
        <p className="font-display text-lg text-ink">No roles match your search yet.</p>
        <p className="mt-2 text-sm text-slate">
          Try widening your location filter or lowering the seniority level.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {jobs.map((job, i) => (
        <JobCard
          key={job.id}
          job={job}
          index={i + 1}
          href={hrefBuilder?.(job.id)}
          buttonLabel={buttonLabel}
        />
      ))}
    </div>
  );
}
