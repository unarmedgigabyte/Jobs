import { CompanyBadge } from "./CompanyBadge";
import { MatchDial } from "@/components/jobs/MatchDial";
import { FreshnessBadge } from "@/components/jobs/FreshnessBadge";
import { getHubName, getSectorById } from "@/lib/sectors";
import type { JobPosting } from "@/lib/types";

export function JobBoardCard({
  job,
  onSelect,
  isGuest = false,
}: {
  job: JobPosting;
  onSelect: () => void;
  isGuest?: boolean;
}) {
  const isClosed = job.status === "closed";
  const hubDisplayName = getHubName(job.hub || job.cluster);
  const sectorDisplayName = job.sector
    ? getSectorById(job.sector)?.name ?? job.sector
    : null;
  const itarCleared = job.multidimensionalScore?.itarCleared;

  return (
    <button
      onClick={onSelect}
      className={`flex w-full items-start gap-4 rounded-2xl bg-white p-5 text-left shadow-md shadow-ink/5 transition-all hover:shadow-lg hover:shadow-ink/10 border ${
        isClosed ? "border-slate/30 opacity-75 bg-surface/50" : "border-line"
      }`}
    >
      <CompanyBadge company={job.company} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={`truncate font-display text-lg ${isClosed ? "text-slate line-through" : "text-ink"}`}>
            {job.title}
          </h3>
          {isClosed && (
            <span className="rounded-full bg-slate/15 px-2.5 py-0.5 text-xs font-semibold text-slate">
              [Closed / Expired]
            </span>
          )}
          <FreshnessBadge verdict={job.freshnessVerdict} />
          {job.itarRestricted &&
            (itarCleared ? (
              <span
                className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider text-emerald-800"
                title="Candidate meets US Person / ITAR eligibility"
              >
                ITAR Eligible
              </span>
            ) : (
              <span
                className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider text-amber-900"
                title="Restricted Citizenship / ITAR Export Control"
              >
                ITAR / US Person
              </span>
            ))}
        </div>

        <p className="mt-1 text-sm text-slate">
          {job.company} · {job.location}
          {hubDisplayName && (
            <span className="ml-1.5 font-medium text-sky-deep">({hubDisplayName})</span>
          )}
        </p>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate">
          {sectorDisplayName && (
            <span className="rounded-md bg-sky-soft/60 px-2 py-0.5 text-2xs font-medium text-sky-deep">
              {sectorDisplayName}
            </span>
          )}
          {job.experienceYears && (
            <span className="rounded-md bg-surface px-2 py-0.5 text-2xs font-medium text-slate">
              {job.experienceYears}+ yrs exp
            </span>
          )}
          <span>posted {job.postedAt}</span>
        </div>
      </div>
      {isGuest ? (
        <span className="shrink-0 rounded-full border border-line bg-surface-raised px-3 py-1 text-[11px] font-semibold text-sky-deep">
          View role →
        </span>
      ) : (
        <MatchDial score={job.matchScore} />
      )}
    </button>
  );
}
