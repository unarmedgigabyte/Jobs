import Link from "next/link";
import type { JobPosting } from "@/lib/types";
import { MatchScoreDial } from "./MatchScoreDial";

// Index is a real rank in a ranked feed, so the numbering earns its
// place here — unlike a decorative 01/02/03 on non-sequential content.
// Floating rounded card instead of a hairline-divider row, to match the
// "cards on a sky" language used across the rest of the app now.
//
// `href` makes the action button a real link instead of an inert button
// — used differently depending on context: public search results link
// to /jobs/[jobId] (job detail, gated to auth from there), the
// authenticated dashboard links straight to /cv-customizer?jobId=...
export function JobCard({
  job,
  index,
  href,
  buttonLabel = "Tailor CV for this role",
}: {
  job: JobPosting;
  index: number;
  href?: string;
  buttonLabel?: string;
}) {
  return (
    <article className="rounded-2xl bg-white p-6 shadow-md shadow-ink/5">
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <div className="flex items-baseline gap-3">
            <span className="font-display text-sm text-slate">
              {String(index).padStart(2, "0")}
            </span>
            <h3 className="truncate font-display text-xl text-ink">{job.title}</h3>
          </div>
          <p className="mt-1 text-sm text-slate">
            {job.company} · {job.location}
            {job.remote ? " · Remote" : ""}
          </p>

          {(job.keySkillsMatched.length > 0 || job.keySkillsMissing.length > 0) && (
            <div className="mt-4 flex flex-wrap gap-2">
              {job.keySkillsMatched.map((skill) => (
                <span
                  key={skill}
                  className="rounded-full bg-sky-soft px-2.5 py-1 text-xs text-sky-deep"
                >
                  {skill}
                </span>
              ))}
              {job.keySkillsMissing.map((skill) => (
                <span
                  key={skill}
                  className="rounded-full border border-ink/10 px-2.5 py-1 text-xs text-slate"
                >
                  {skill} not yet on your CV
                </span>
              ))}
            </div>
          )}

          <div className="mt-4 flex items-center gap-4">
            {href ? (
              <Link
                href={href}
                className="rounded-full bg-ink px-4 py-2 text-sm text-white transition-opacity hover:opacity-90"
              >
                {buttonLabel}
              </Link>
            ) : (
              <button className="rounded-full bg-ink px-4 py-2 text-sm text-white transition-opacity hover:opacity-90">
                {buttonLabel}
              </button>
            )}
            <span className="text-xs text-slate">
              via {job.source} · posted {job.postedAt}
            </span>
          </div>
        </div>

        <MatchScoreDial score={job.matchScore} />
      </div>
    </article>
  );
}
