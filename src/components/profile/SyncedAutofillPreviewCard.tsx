"use client";

import { useState } from "react";
import Link from "next/link";
import type { SyncedCareerSnapshot } from "@/lib/structured-resume";
import { buildProfileEditHref, summarizeSyncedCareer } from "@/lib/profile-view";

export interface SyncedAutofillPreviewCardProps {
  syncedResumeId?: string | null;
  syncedCareer?: SyncedCareerSnapshot | null;
}

export function SyncedAutofillPreviewCard({
  syncedResumeId,
  syncedCareer,
}: SyncedAutofillPreviewCardProps) {
  const summary = summarizeSyncedCareer(syncedCareer);
  const [isOpen, setIsOpen] = useState(false);
  const editHref = buildProfileEditHref(syncedResumeId);

  const syncedDateLabel = syncedCareer?.syncedAt
    ? new Date(syncedCareer.syncedAt).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : null;

  return (
    <section className="rounded-3xl border border-line bg-white shadow-md shadow-ink/5">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
        <button
          type="button"
          onClick={() => setIsOpen((open) => !open)}
          aria-expanded={isOpen}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-soft text-sky-deep">
            <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4" aria-hidden="true">
              <path
                d="M4.5 6.5h11M4.5 10h11M4.5 13.5h6.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-ink">
                Synced from Active Resume (Autofill Preview)
              </h2>
              {summary.hasContent && (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                  Ready for autofill
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate">
              {summary.hasContent
                ? [
                    `${summary.skillsCount} skills`,
                    `${summary.experienceCount} ${summary.experienceCount === 1 ? "role" : "roles"}`,
                    `${summary.educationCount} education`,
                    summary.projectsCount > 0 ? `${summary.projectsCount} projects` : null,
                    summary.certificationsCount > 0
                      ? `${summary.certificationsCount} ${summary.certificationsCount === 1 ? "certification" : "certifications"}`
                      : null,
                    syncedDateLabel ? `Synced ${syncedDateLabel}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "No career fields synced yet. Sync any Resume Profile from CV to preview autofill data."}
            </p>
          </div>
          <svg
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            className={`ml-2 h-4 w-4 shrink-0 text-slate transition-transform duration-150 ${
              isOpen ? "rotate-180" : ""
            }`}
          >
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <Link
          href={editHref}
          className="inline-flex items-center gap-1.5 rounded-full border border-sky-deep/30 bg-sky-soft/70 px-4 py-1.5 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
        >
          Edit in CV →
        </Link>
      </div>

      {isOpen && (
        <div className="border-t border-line px-6 py-5">
          {!summary.hasContent || !syncedCareer ? (
            <div className="rounded-2xl border border-dashed border-line bg-surface-raised/50 p-6 text-center">
              <p className="text-sm font-medium text-ink">
                No Active Resume career data synced yet
              </p>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate leading-relaxed">
                Open <strong>CV</strong> and click <strong>Update to profile</strong> from any Resume Profile&apos;s menu (or save a tailored CV) to mirror your structured summary, skills, work experience, education, and projects here.
              </p>
              <Link
                href="/cv-customizer"
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-deep/90"
              >
                Go to CV →
              </Link>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Summary */}
              {syncedCareer.summary && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Professional Summary
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink">
                    {syncedCareer.summary}
                  </p>
                </div>
              )}

              {/* Skills */}
              {syncedCareer.skills.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Skills
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {syncedCareer.skills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-full border border-sky-deep/20 bg-sky-soft/70 px-2.5 py-1 text-xs font-medium text-ink"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Work Experience */}
              {syncedCareer.experience.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Work Experience
                  </h3>
                  <div className="mt-2.5 space-y-3">
                    {syncedCareer.experience.map((entry, idx) => {
                      const endLabel = entry.current
                        ? entry.endDate || "Present"
                        : entry.endDate;
                      const dates = [entry.startDate, endLabel].filter(Boolean).join(" – ");
                      return (
                        <div
                          key={entry.id || `sync-exp-${idx}`}
                          className="rounded-2xl border border-line bg-surface-raised/40 p-4"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="text-sm font-semibold text-ink">
                              {entry.title || "Role"}
                              {entry.company && (
                                <span className="font-normal text-slate">
                                  {" "}
                                  · {entry.company}
                                </span>
                              )}
                            </div>
                            {dates && (
                              <span className="text-xs font-medium text-slate">{dates}</span>
                            )}
                          </div>
                          {entry.location && (
                            <p className="mt-0.5 text-xs text-slate">{entry.location}</p>
                          )}
                          {entry.bullets.length > 0 && (
                            <ul className="mt-2 space-y-1 text-xs leading-relaxed text-ink/90">
                              {entry.bullets.map((bullet, bIdx) => (
                                <li key={bIdx} className="flex items-start gap-2">
                                  <span className="mt-0.5 text-sky-deep">•</span>
                                  <span>{bullet}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Education */}
              {syncedCareer.education.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Education
                  </h3>
                  <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                    {syncedCareer.education.map((entry, idx) => {
                      const degreeField = [entry.degree, entry.field]
                        .filter(Boolean)
                        .join(", ");
                      const dates = [entry.startDate, entry.endDate]
                        .filter(Boolean)
                        .join(" – ");
                      return (
                        <div
                          key={entry.id || `sync-edu-${idx}`}
                          className="rounded-2xl border border-line bg-surface-raised/40 p-4"
                        >
                          <div className="text-sm font-semibold text-ink">
                            {degreeField || entry.school}
                          </div>
                          {degreeField && entry.school && (
                            <div className="mt-0.5 text-xs text-slate">{entry.school}</div>
                          )}
                          <div className="mt-1 flex flex-wrap gap-2 text-xs text-slate">
                            {dates && <span>{dates}</span>}
                            {entry.gpa && <span>· GPA: {entry.gpa}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Projects */}
              {syncedCareer.projects.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Projects
                  </h3>
                  <div className="mt-2.5 space-y-3">
                    {syncedCareer.projects.map((entry, idx) => {
                      const dates = [entry.startDate, entry.endDate]
                        .filter(Boolean)
                        .join(" – ");
                      return (
                        <div
                          key={entry.id || `sync-proj-${idx}`}
                          className="rounded-2xl border border-line bg-surface-raised/40 p-4"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="text-sm font-semibold text-ink">
                              {entry.name}
                              {entry.role && (
                                <span className="font-normal text-slate">
                                  {" "}
                                  · {entry.role}
                                </span>
                              )}
                            </div>
                            {dates && (
                              <span className="text-xs font-medium text-slate">{dates}</span>
                            )}
                          </div>
                          {entry.url && (
                            <p className="mt-0.5 text-xs text-sky-deep">{entry.url}</p>
                          )}
                          {entry.bullets.length > 0 && (
                            <ul className="mt-2 space-y-1 text-xs leading-relaxed text-ink/90">
                              {entry.bullets.map((bullet, bIdx) => (
                                <li key={bIdx} className="flex items-start gap-2">
                                  <span className="mt-0.5 text-sky-deep">•</span>
                                  <span>{bullet}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Certifications */}
              {(syncedCareer.certifications?.length ?? 0) > 0 && (
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                    Certifications
                  </h3>
                  <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                    {(syncedCareer.certifications ?? []).map((entry, idx) => {
                      const dates = [entry.issueDate, entry.expirationDate]
                        .filter(Boolean)
                        .join(" – ");
                      return (
                        <div
                          key={entry.id || `sync-cert-${idx}`}
                          className="rounded-2xl border border-line bg-surface-raised/40 p-4"
                        >
                          <div className="text-sm font-semibold text-ink">
                            {entry.name}
                          </div>
                          {entry.issuer && (
                            <div className="mt-0.5 text-xs text-slate">{entry.issuer}</div>
                          )}
                          <div className="mt-1 flex flex-wrap gap-2 text-xs text-slate">
                            {dates && <span>{dates}</span>}
                            {entry.credentialId && (
                              <span>· ID: {entry.credentialId}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
