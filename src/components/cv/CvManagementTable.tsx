"use client";

import { useEffect, useRef, useState } from "react";
import type { CloudResumeProfile } from "@/lib/types";
import { MAX_RESUME_PROFILES } from "@/lib/resume-profiles-client";
import { getCvRowMenuActions, type CvRowMenuActionId } from "@/lib/cv-workspace";

export interface CvManagementTableProps {
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
  isMutating: boolean;
  isUploading: boolean;
  syncingProfileId: string | null;
  onEdit: (id: string) => void;
  onUseAsPrimary: (id: string) => void;
  onUpdateToProfile: (id: string) => void;
  onExportPdf: (profile: CloudResumeProfile) => void;
  onDelete: (profile: CloudResumeProfile) => void;
  onTriggerUpload: () => void;
  onOpenNewModal: () => void;
}

function formatLastUpdated(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function CvManagementTable({
  profiles,
  activeProfileId,
  isMutating,
  isUploading,
  syncingProfileId,
  onEdit,
  onUseAsPrimary,
  onUpdateToProfile,
  onExportPdf,
  onDelete,
  onTriggerUpload,
  onOpenNewModal,
}: CvManagementTableProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<CloudResumeProfile | null>(null);

  const tableContainerRef = useRef<HTMLDivElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);

  const atCap = profiles.length >= MAX_RESUME_PROFILES;

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (openMenuId && tableContainerRef.current && !tableContainerRef.current.contains(target)) {
        setOpenMenuId(null);
      }
      if (addMenuOpen && addMenuRef.current && !addMenuRef.current.contains(target)) {
        setAddMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpenMenuId(null);
        setAddMenuOpen(false);
        setPendingDelete(null);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenuId, addMenuOpen]);

  const handleRowAction = (profile: CloudResumeProfile, actionId: CvRowMenuActionId) => {
    setOpenMenuId(null);
    switch (actionId) {
      case "use_as_primary":
        onUseAsPrimary(profile.id);
        break;
      case "edit_resume_info":
        onEdit(profile.id);
        break;
      case "update_to_profile":
        onUpdateToProfile(profile.id);
        break;
      case "export_pdf":
        onExportPdf(profile);
        break;
      case "delete":
        setPendingDelete(profile);
        break;
    }
  };

  if (profiles.length === 0) {
    return (
      <div className="rounded-3xl border border-line bg-white p-10 text-center shadow-md shadow-ink/5 sm:p-14">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-soft text-sky-deep">
          <svg viewBox="0 0 24 24" fill="none" className="h-7 w-7" aria-hidden="true">
            <path
              d="M7 3.75h6.75L18.75 8.75v11.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.75a1 1 0 0 1 1-1Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path
              d="M13.5 3.75v5h5M9.25 13h5.5M9.25 16.5h3.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <h2 className="font-display text-2xl font-semibold text-ink">
          No Resume Profiles yet
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate leading-relaxed">
          Upload an existing <code className="rounded bg-surface-raised px-1.5 py-0.5 text-xs text-ink">.pdf</code> or{" "}
          <code className="rounded bg-surface-raised px-1.5 py-0.5 text-xs text-ink">.docx</code> resume to parse structured jobs and education automatically, or start a new Resume Profile from scratch.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={isUploading || isMutating}
            onClick={onTriggerUpload}
            className="inline-flex items-center gap-2 rounded-full bg-sky-deep px-6 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky-deep/90 disabled:opacity-50"
          >
            <svg viewBox="0 0 16 16" fill="none" className="h-4 w-4" aria-hidden="true">
              <path
                d="M8 10.5V3m0 0 2.75 2.75M8 3 5.25 5.75M3 12.5h10"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            {isUploading ? "Uploading & Parsing…" : "Upload CV (.pdf / .docx)"}
          </button>
          <button
            type="button"
            disabled={isMutating}
            onClick={onOpenNewModal}
            className="rounded-full border border-line bg-white px-6 py-2.5 text-sm font-semibold text-ink shadow-2xs transition-colors hover:border-sky-deep/40 hover:bg-sky-soft/40 disabled:opacity-50"
          >
            + Create Blank CV
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={tableContainerRef} className="space-y-4">
      {/* Jobright-style Card Shell */}
      <div className="overflow-visible rounded-3xl border border-line bg-white shadow-md shadow-ink/5">
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-6 py-5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-semibold text-ink">Saved Resume Profiles</h2>
            <span className="rounded-full border border-line bg-surface-raised px-2.5 py-0.5 text-xs font-semibold text-slate">
              {profiles.length} / {MAX_RESUME_PROFILES}
            </span>
          </div>

          <div ref={addMenuRef} className="relative flex items-center gap-2">
            <button
              type="button"
              disabled={isUploading || isMutating}
              onClick={() => setAddMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={addMenuOpen}
              className="inline-flex items-center gap-2 rounded-full bg-sky-deep px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-sky-deep/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span>{isUploading ? "Uploading & Parsing…" : "+ Upload / New CV"}</span>
              <svg
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
                className={`h-3.5 w-3.5 transition-transform ${addMenuOpen ? "rotate-180" : ""}`}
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

            {addMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-40 mt-2 w-56 overflow-hidden rounded-2xl border border-line bg-white py-1.5 shadow-xl shadow-ink/10"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onTriggerUpload();
                  }}
                  className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:bg-surface-raised"
                >
                  <svg viewBox="0 0 16 16" fill="none" className="h-4 w-4 text-sky-deep" aria-hidden="true">
                    <path
                      d="M8 10.5V3m0 0 2.75 2.75M8 3 5.25 5.75M3 12.5h10"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <div>
                    <div className="font-semibold text-ink">Upload PDF or DOCX</div>
                    <div className="text-[11px] text-slate">Auto-parse into structured CV</div>
                  </div>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddMenuOpen(false);
                    onOpenNewModal();
                  }}
                  className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-xs font-medium text-ink transition-colors hover:bg-surface-raised"
                >
                  <svg viewBox="0 0 16 16" fill="none" className="h-4 w-4 text-sky-deep" aria-hidden="true">
                    <path
                      d="M8 3.5v9M3.5 8h9"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                  <div>
                    <div className="font-semibold text-ink">Create Blank CV</div>
                    <div className="text-[11px] text-slate">Start from a structured template</div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>

        {atCap && (
          <div className="border-b border-amber-200/80 bg-amber-50/70 px-6 py-2.5 text-xs text-amber-900">
            All {MAX_RESUME_PROFILES} Resume Profile slots are full. Uploading or creating a new CV will let you pick which existing slot to replace.
          </div>
        )}

        {/* Responsive Table */}
        <div className="overflow-x-visible">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-surface-raised/50 text-[11px] font-semibold uppercase tracking-wider text-slate">
                <th className="px-6 py-3.5">Name</th>
                <th className="px-4 py-3.5">Target Role</th>
                <th className="hidden px-4 py-3.5 sm:table-cell">Status</th>
                <th className="hidden px-4 py-3.5 md:table-cell">Last Updated</th>
                <th className="w-16 px-4 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-sm">
              {profiles.map((profile) => {
                const isPrimary =
                  activeProfileId !== null
                    ? profile.id === activeProfileId
                    : Boolean(profile.isActive);
                const actions = getCvRowMenuActions(profile, activeProfileId);
                const isMenuOpen = openMenuId === profile.id;
                const isSyncingThis = syncingProfileId === profile.id;

                return (
                  <tr
                    key={profile.id}
                    onClick={() => onEdit(profile.id)}
                    className="group cursor-pointer transition-colors hover:bg-sky-soft/35"
                  >
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                            isPrimary
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : "border-line bg-surface-raised text-slate"
                          }`}
                        >
                          <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4" aria-hidden="true">
                            <path
                              d="M6 3.5h5.5L15 7v9.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1Z"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinejoin="round"
                            />
                            <path
                              d="M11.5 3.5V7H15M7.75 10.75h4.5M7.75 13.75h3"
                              stroke="currentColor"
                              strokeWidth="1.5"
                              strokeLinecap="round"
                            />
                          </svg>
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-semibold text-ink group-hover:text-sky-deep">
                              {profile.name}
                            </span>
                            {isPrimary && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 sm:hidden">
                                Primary
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-slate">
                            {profile.parsedSkills.length > 0
                              ? `${profile.parsedSkills.slice(0, 4).join(" · ")}${
                                  profile.parsedSkills.length > 4
                                    ? ` +${profile.parsedSkills.length - 4}`
                                    : ""
                                }`
                              : "Click to edit structured sections"}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-4">
                      <span className="inline-flex rounded-full bg-sky-soft/70 px-2.5 py-1 text-xs font-medium text-sky-deep">
                        {profile.targetRole}
                      </span>
                    </td>

                    <td className="hidden px-4 py-4 sm:table-cell">
                      {isPrimary ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                          Primary
                        </span>
                      ) : (
                        <span className="text-xs text-slate">Saved variant</span>
                      )}
                    </td>

                    <td className="hidden px-4 py-4 text-xs text-slate md:table-cell">
                      {formatLastUpdated(profile.updatedAt)}
                    </td>

                    <td
                      className="relative px-4 py-4 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        aria-label={`Actions for ${profile.name}`}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        disabled={isMutating || isSyncingThis}
                        onClick={() =>
                          setOpenMenuId((prev) => (prev === profile.id ? null : profile.id))
                        }
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-slate transition-colors hover:border-line hover:bg-white hover:text-ink focus:border-sky-deep focus:outline-none disabled:opacity-50"
                      >
                        <svg viewBox="0 0 16 16" fill="currentColor" className="h-4 w-4" aria-hidden="true">
                          <circle cx="8" cy="3.25" r="1.25" />
                          <circle cx="8" cy="8" r="1.25" />
                          <circle cx="8" cy="12.75" r="1.25" />
                        </svg>
                      </button>

                      {isMenuOpen && (
                        <div
                          role="menu"
                          className="absolute right-4 top-12 z-40 w-52 overflow-hidden rounded-2xl border border-line bg-white py-1.5 text-left shadow-xl shadow-ink/12"
                        >
                          {actions.map((action) => (
                            <button
                              key={action.id}
                              type="button"
                              role="menuitem"
                              disabled={action.disabled || isMutating || isSyncingThis}
                              onClick={() => handleRowAction(profile, action.id)}
                              className={`flex w-full items-center justify-between gap-2 px-4 py-2 text-xs font-medium transition-colors ${
                                action.disabled
                                  ? "cursor-not-allowed text-slate/45 bg-surface-raised/30"
                                  : action.destructive
                                    ? "text-rose-600 hover:bg-rose-50"
                                    : "text-ink hover:bg-surface-raised"
                              }`}
                            >
                              <span>{action.label}</span>
                              {action.id === "use_as_primary" && action.disabled && (
                                <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700/70">
                                  Active
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {pendingDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-cv-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-2xl">
            <h3 id="delete-cv-title" className="font-display text-lg font-semibold text-ink">
              Delete Resume Profile?
            </h3>
            <p className="mt-2 text-sm text-slate leading-relaxed">
              Delete <strong className="text-ink">&ldquo;{pendingDelete.name}&rdquo;</strong>? This cannot be undone.
              {(activeProfileId === pendingDelete.id || pendingDelete.isActive) &&
                profiles.length > 1 && (
                  <> Your next remaining Resume Profile will automatically become your Active Resume.</>
                )}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="rounded-full border border-line px-4 py-2 text-xs font-semibold text-slate transition-colors hover:bg-surface-raised hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isMutating}
                onClick={() => {
                  const target = pendingDelete;
                  setPendingDelete(null);
                  onDelete(target);
                }}
                className="rounded-full bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-700 disabled:opacity-50"
              >
                Delete CV
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
