"use client";

import { useMemo, useState } from "react";
import { CompanyBadge } from "./CompanyBadge";
import { CountryFlag } from "@/components/geo";
import { MatchScoreDial } from "@/components/jobs/MatchScoreDial";
import { FreshnessBadge } from "@/components/jobs/FreshnessBadge";
import { getSectorById } from "@/lib/sectors";
import {
  buildDescriptionSnippet,
  formatJobPostedDate,
  getEmploymentTypeLabel,
  getWorkplaceTypeLabel,
} from "@/lib/job-feed-format";
import { isExternalJobPosting } from "@/lib/job-feed-tabs";
import type { JobPosting } from "@/lib/types";

export interface JobBoardCardProps {
  job: JobPosting;
  onSelect: () => void;
  isSelected?: boolean;
  compact?: boolean;
  isGuest?: boolean;
  hasActiveResume?: boolean;
  isLiked?: boolean;
  isApplied?: boolean;
  onToggleLike?: (jobId: string, nextLiked: boolean) => void;
}

export function JobBoardCard({
  job,
  onSelect,
  isSelected = false,
  compact = false,
  isGuest = false,
  hasActiveResume = false,
  isLiked: propIsLiked,
  isApplied: propIsApplied,
  onToggleLike,
}: JobBoardCardProps) {
  const [expanded, setExpanded] = useState(false);

  const isLiked = propIsLiked ?? Boolean(job.isLiked);
  const isApplied = propIsApplied ?? Boolean(job.isApplied);
  const isExternal = isExternalJobPosting(job);

  const isClosed = job.status === "closed";
  const sectorDisplayName = job.sector
    ? getSectorById(job.sector)?.name ?? null
    : null;
  const itarCleared = job.multidimensionalScore?.itarCleared;
  const workplaceLabel = getWorkplaceTypeLabel(job.workplaceType, job.remote);
  const employmentLabel = getEmploymentTypeLabel(job);
  const dateInfo = formatJobPostedDate({
    postedAt: job.postedAt,
    firstSeenAt: job.firstSeenAt,
  });

  const snippetData = useMemo(
    () => buildDescriptionSnippet(job.description, compact ? 115 : 175),
    [job.description, compact]
  );

  const flagCode =
    job.workplaceType === "remote" && !job.countryCode
      ? "Remote"
      : job.countryCode || "MX";

  return (
    <article
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`group relative flex w-full cursor-pointer items-start gap-3.5 rounded-2xl border text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-deep ${
        compact ? "p-3.5" : "p-4 sm:p-5"
      } ${
        isSelected
          ? "border-sky-deep/70 bg-sky-soft/30 shadow-sm ring-1 ring-sky-deep/15"
          : isClosed
            ? "border-slate/25 bg-surface/60 opacity-75 hover:border-slate/40"
            : "border-line bg-white shadow-2xs hover:border-sky-deep/35 hover:bg-surface-raised/35 hover:shadow-md hover:shadow-ink/5"
      }`}
    >
      {isSelected && (
        <span
          aria-hidden="true"
          className="absolute bottom-3 left-0 top-3 w-1 rounded-r-full bg-sky-deep"
        />
      )}

      <CompanyBadge
        company={job.company}
        sourceUrl={job.url}
        size={compact ? "sm" : "md"}
      />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3
            className={`font-display font-semibold leading-snug tracking-tight ${
              compact ? "text-sm" : "text-base"
            } ${
              isClosed
                ? "text-slate line-through"
                : isSelected
                  ? "text-sky-deep"
                  : "text-ink group-hover:text-sky-deep"
            }`}
          >
            {job.title}
          </h3>

          {isClosed && (
            <span className="rounded-full bg-slate/15 px-2 py-0.5 text-[10px] font-semibold text-slate">
              Closed
            </span>
          )}
          <FreshnessBadge verdict={job.freshnessVerdict} />
          {isExternal && (
            <span className="rounded-full border border-sky-deep/25 bg-sky-soft/70 px-2 py-0.5 text-[10px] font-semibold text-sky-deep">
              External
            </span>
          )}
          {isApplied && (
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
              Applied
            </span>
          )}
          {job.itarRestricted &&
            (itarCleared ? (
              <span
                className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800"
                title="Candidate meets US Person / ITAR eligibility"
              >
                ITAR Eligible
              </span>
            ) : (
              <span
                className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900"
                title="Restricted Citizenship / ITAR Export Control"
              >
                ITAR
              </span>
            ))}
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate">
          <span className="font-semibold text-ink/90">{job.company}</span>
          <span aria-hidden="true" className="text-slate/45">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <CountryFlag code={flagCode} size="xs" />
            <span className="truncate max-w-[220px]">{job.location}</span>
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate">
          <span className="rounded-md border border-line/80 bg-surface-raised/70 px-2 py-0.5 font-medium text-ink/80">
            {workplaceLabel}
          </span>
          <span className="rounded-md border border-line/80 bg-white px-2 py-0.5 font-medium text-slate">
            {employmentLabel}
          </span>
          {sectorDisplayName && (
            <span className="rounded-md bg-sky-soft/75 px-2 py-0.5 font-semibold text-sky-deep">
              {sectorDisplayName}
            </span>
          )}
          {typeof job.experienceYears === "number" && job.experienceYears > 0 ? (
            <span className="rounded-md bg-surface-raised px-2 py-0.5 font-medium text-slate">
              {job.experienceYears}+ yrs
            </span>
          ) : job.experienceYears === 0 ? (
            <span className="rounded-md bg-surface-raised px-2 py-0.5 font-medium text-slate">
              Entry / 0 yrs
            </span>
          ) : job.experienceUnlisted ? (
            <span className="rounded-md border border-dashed border-line bg-surface-raised/60 px-2 py-0.5 font-medium text-slate/85">
              Experience unlisted
            </span>
          ) : null}
          <span
            className="ml-auto text-[11px] text-slate/85"
            title={dateInfo.detailLabel}
          >
            {dateInfo.compactLabel}
          </span>
        </div>

        {snippetData.snippet && (
          <div className="mt-2.5 text-xs leading-relaxed text-slate">
            <p className={expanded ? "whitespace-pre-line text-ink/85" : "line-clamp-2"}>
              {expanded ? snippetData.fullText : snippetData.snippet}
            </p>
            {snippetData.isTruncated && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded((prev) => !prev);
                }}
                className="mt-1 inline-flex items-center text-[11px] font-semibold text-sky-deep hover:underline"
              >
                {expanded ? "Show less" : "Read more"}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-col items-end justify-between gap-2 self-stretch pl-1">
        <button
          type="button"
          data-testid="job-card-like-btn"
          aria-label={isLiked ? "Unlike job" : "Like job"}
          aria-pressed={isLiked}
          title={isLiked ? "Remove from Liked" : "Save to Liked"}
          onClick={(e) => {
            e.stopPropagation();
            onToggleLike?.(job.id, !isLiked);
          }}
          className={`flex h-7 w-7 items-center justify-center rounded-full border transition-colors ${
            isLiked
              ? "border-rose-200 bg-rose-50 text-rose-500 hover:bg-rose-100"
              : "border-line bg-white text-slate/65 hover:border-rose-200 hover:text-rose-500"
          }`}
        >
          <svg
            viewBox="0 0 20 20"
            fill={isLiked ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
            className="h-3.5 w-3.5"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M3.172 5.172a4 4 0 0 1 5.656 0L10 6.343l1.172-1.171a4 4 0 1 1 5.656 5.656L10 17.657l-6.828-6.829a4 4 0 0 1 0-5.656Z"
            />
          </svg>
        </button>

        {isGuest ? (
          <span className="rounded-full border border-line bg-surface-raised px-2.5 py-1 text-[11px] font-semibold text-sky-deep transition-colors group-hover:border-sky-deep/40 group-hover:bg-sky-soft/60">
            View →
          </span>
        ) : (
          <div className="flex flex-col items-end gap-1">
            <MatchScoreDial
              score={job.matchScore}
              size={compact ? "sm" : "md"}
              hasResume={hasActiveResume}
              showLabel={!compact}
            />
            {hasActiveResume &&
              job.tailoringPotential &&
              job.tailoringPotential.delta > 0 && (
                <span
                  title={`Tailoring with verified Career Memory covers: ${job.tailoringPotential.coveredMissingSkills.join(", ")}`}
                  className="max-w-[140px] truncate rounded-full border border-sky-deep/25 bg-sky-soft/75 px-2 py-0.5 text-[10px] font-semibold text-sky-deep"
                >
                  +{job.tailoringPotential.delta}% with Career Memory
                </span>
              )}
          </div>
        )}
      </div>
    </article>
  );
}
