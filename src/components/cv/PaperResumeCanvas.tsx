"use client";

import { memo, useMemo } from "react";
import type { CvDiffEntry, StructuredResumeContent } from "@/lib/types";
import {
  buildDiffHighlightSet,
  isResumeLineHighlighted,
} from "@/lib/cv-diff-highlight";
import {
  resolveStructuredResumeContent,
  type ResumeLanguageEntry,
} from "@/lib/structured-resume";
import {
  PDF_PAGE_DIMENSIONS,
  type PdfStyleProfile,
} from "@/lib/pdf/style-profile";
import {
  buildLetterPreviewDocument,
  type LetterPreviewBlock,
  type LetterPreviewEditTarget,
} from "@/lib/pdf/letter-preview-layout";
import type { CvItemRemovalEvent } from "@/lib/cv-editor-state";

export type CvPreviewZoom = "fit" | "100" | "125";

export interface PaperResumeCanvasProps {
  content: string;
  structuredContent?: StructuredResumeContent | null;
  diffEntries?: CvDiffEntry[];
  projectedLanguages?: readonly ResumeLanguageEntry[];
  styleProfile?: Partial<PdfStyleProfile> | null;
  /** Preview zoom scale: "fit" (container width), "100" (816px Letter), or "125" (1020px). */
  zoom?: CvPreviewZoom;
  /** When supplied, enables direct inline editing on the CV canvas synced with the structured form. */
  onStructuredChange?: (next: StructuredResumeContent) => void;
  /** Optional callback fired when an inline bullet is deleted from the canvas. */
  onItemRemoved?: (event: CvItemRemovalEvent) => void;
}

const EMPTY_DIFF_ENTRIES: CvDiffEntry[] = [];

function splitPair(raw: string): [string, string] {
  const parts = raw.split(/\s+[—–-]\s+|\s*\|\s*/);
  if (parts.length >= 2) {
    return [parts[0].trim(), parts.slice(1).join(" — ").trim()];
  }
  return [raw.trim(), ""];
}

function splitDateRange(raw: string): { start: string; end: string; current: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { start: "", end: "", current: false };
  const parts = trimmed.split(/\s*[–—-]\s*/);
  if (parts.length >= 2) {
    const start = parts[0].trim();
    const end = parts.slice(1).join(" - ").trim();
    return { start, end, current: /^present|current|actual/i.test(end) };
  }
  return { start: trimmed, end: "", current: false };
}

function applyInlineEdit(
  base: StructuredResumeContent,
  target: LetterPreviewEditTarget,
  field: "text" | "heading" | "date" | "subMeta" | "deleteBullet" | "addBullet",
  rawValue: string
): StructuredResumeContent {
  const trimmed = rawValue.replace(/\s+/g, " ").trim();

  if (target.section === "summary") {
    return { ...base, summary: rawValue.trim() };
  }

  if (target.section === "skills") {
    const nextSkills = rawValue
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return { ...base, skills: nextSkills };
  }

  if (target.section === "experience-header") {
    const experience = base.experience.map((entry, idx) => {
      if (idx !== target.entryIndex) return entry;
      if (field === "heading") {
        const [title, company] = splitPair(trimmed);
        return { ...entry, title: title || entry.title, company: company || (trimmed.includes("—") ? "" : entry.company) };
      }
      if (field === "date") {
        const { start, end, current } = splitDateRange(trimmed);
        return { ...entry, startDate: start, endDate: end, current };
      }
      if (field === "subMeta") {
        return { ...entry, location: trimmed };
      }
      return entry;
    });
    return { ...base, experience };
  }

  if (target.section === "experience-bullet") {
    const experience = base.experience.map((entry, idx) => {
      if (idx !== target.entryIndex) return entry;
      const bullets = [...entry.bullets];
      if (field === "deleteBullet") {
        bullets.splice(target.bulletIndex, 1);
      } else if (field === "addBullet") {
        bullets.splice(target.bulletIndex + 1, 0, "New achievement bullet");
      } else {
        if (!trimmed) {
          bullets.splice(target.bulletIndex, 1);
        } else {
          bullets[target.bulletIndex] = trimmed;
        }
      }
      return { ...entry, bullets };
    });
    return { ...base, experience };
  }

  if (target.section === "education-header") {
    const education = base.education.map((entry, idx) => {
      if (idx !== target.entryIndex) return entry;
      if (field === "heading") {
        const [degreeField, school] = splitPair(trimmed);
        const commaParts = degreeField.split(",").map((p) => p.trim());
        const degree = commaParts[0] || entry.degree;
        const fieldOfStudy = commaParts.length > 1 ? commaParts.slice(1).join(", ") : entry.field;
        return {
          ...entry,
          degree,
          field: fieldOfStudy,
          school: school || entry.school,
        };
      }
      if (field === "date") {
        const { start, end } = splitDateRange(trimmed);
        return { ...entry, startDate: start, endDate: end };
      }
      if (field === "subMeta") {
        return { ...entry, gpa: trimmed.replace(/^GPA:\s*/i, "") };
      }
      return entry;
    });
    return { ...base, education };
  }

  if (target.section === "project-header") {
    const projects = base.projects.map((entry, idx) => {
      if (idx !== target.entryIndex) return entry;
      if (field === "heading") {
        const [name, role] = splitPair(trimmed);
        return { ...entry, name: name || entry.name, role: role || entry.role };
      }
      if (field === "date") {
        const { start, end } = splitDateRange(trimmed);
        return { ...entry, startDate: start, endDate: end };
      }
      if (field === "subMeta") {
        return { ...entry, url: trimmed };
      }
      return entry;
    });
    return { ...base, projects };
  }

  if (target.section === "project-bullet") {
    const projects = base.projects.map((entry, idx) => {
      if (idx !== target.entryIndex) return entry;
      const bullets = [...entry.bullets];
      if (field === "deleteBullet") {
        bullets.splice(target.bulletIndex, 1);
      } else if (field === "addBullet") {
        bullets.splice(target.bulletIndex + 1, 0, "New project detail");
      } else {
        if (!trimmed) {
          bullets.splice(target.bulletIndex, 1);
        } else {
          bullets[target.bulletIndex] = trimmed;
        }
      }
      return { ...entry, bullets };
    });
    return { ...base, projects };
  }

  if (target.section === "certification-header") {
    const certifications = (base.certifications ?? []).map((entry, idx) => {
      if (idx !== target.entryIndex) return entry;
      if (field === "heading") {
        const [name, issuer] = splitPair(trimmed);
        return { ...entry, name: name || entry.name, issuer: issuer || entry.issuer };
      }
      if (field === "date") {
        const { start, end } = splitDateRange(trimmed);
        return { ...entry, issueDate: start, expirationDate: end };
      }
      return entry;
    });
    return { ...base, certifications };
  }

  return base;
}

function scaledCqi(
  baseCqi: number,
  minPx: number,
  maxPx: number,
  scale: number,
  maxZoomMultiplier = 1
): string {
  const minVal = (minPx * scale).toFixed(2);
  const cqiVal = (baseCqi * scale).toFixed(3);
  const maxVal = (maxPx * scale * maxZoomMultiplier).toFixed(2);
  return `clamp(${minVal}px, ${cqiVal}cqi, ${maxVal}px)`;
}

function renderBlocks(
  blocks: LetterPreviewBlock[],
  style: PdfStyleProfile,
  changed: Set<string>,
  fontScale: number,
  spacingScale: number,
  maxZoomMultiplier: number,
  editable: boolean,
  commitEdit?: (
    target: LetterPreviewEditTarget,
    field: "text" | "heading" | "date" | "subMeta" | "deleteBullet" | "addBullet",
    value: string
  ) => void
) {
  const isCustomAccent = style.accentColor !== "#0f172a";
  const accentColor = style.accentColor;
  const dividerColor = isCustomAccent ? accentColor : "#cbd5e1";
  const editableClass = editable
    ? "cursor-text rounded-xs transition-colors hover:bg-sky-soft/35 focus:bg-sky-soft/50 focus:outline-none focus:ring-1 focus:ring-sky-deep/40"
    : "";

  return blocks.map((block, idx) => {
    if (block.kind === "entry-spacer") {
      return (
        <div
          key={block.key}
          style={{ height: `${(0.6 * spacingScale).toFixed(2)}cqi` }}
          aria-hidden="true"
        />
      );
    }

    if (block.kind === "section-heading") {
      const headingText =
        style.headingStyle === "clean-bold" ? block.title : block.title.toUpperCase();
      const baseStyle: React.CSSProperties = {
        color: accentColor,
        fontSize: scaledCqi(1.78, 8.5, 14.5, fontScale, maxZoomMultiplier),
        lineHeight: 1.22,
        marginTop: idx === 0 ? 0 : `${(1.45 * spacingScale).toFixed(2)}cqi`,
        marginBottom: `${(0.75 * spacingScale).toFixed(2)}cqi`,
        letterSpacing: style.headingStyle === "clean-bold" ? "0.01em" : "0.05em",
      };

      if (style.headingStyle === "accent-bar") {
        baseStyle.borderLeft = `3.5px solid ${accentColor}`;
        baseStyle.paddingLeft = "1.1cqi";
      } else if (style.headingStyle === "centered") {
        baseStyle.textAlign = "center";
        baseStyle.borderBottom = `1px solid ${dividerColor}`;
        baseStyle.paddingBottom = "0.35cqi";
      } else if (style.headingStyle === "uppercase-rule") {
        baseStyle.borderBottom = `1px solid ${dividerColor}`;
        baseStyle.paddingBottom = "0.35cqi";
      }

      return (
        <h2
          key={block.key}
          style={baseStyle}
          className="min-w-0 font-bold break-words [overflow-wrap:anywhere]"
        >
          {headingText}
        </h2>
      );
    }

    if (block.kind === "entry-header") {
      const isHighlighted =
        Boolean(block.heading) && isResumeLineHighlighted(block.heading, changed);
      const canEdit = editable && Boolean(block.editTarget) && Boolean(commitEdit);
      return (
        <div
          key={block.key}
          className={`min-w-0 ${
            isHighlighted ? "rounded-xs border-l-2 border-emerald-500 bg-emerald-50/80 pl-1" : ""
          }`}
          style={{ marginBottom: `${(0.35 * spacingScale).toFixed(2)}cqi` }}
        >
          {(block.heading || block.dateText) && (
            <div className="flex min-w-0 items-baseline justify-between gap-2">
              {block.heading && (
                <h3
                  contentEditable={canEdit || undefined}
                  suppressContentEditableWarning={canEdit || undefined}
                  onBlur={
                    canEdit && block.editTarget
                      ? (e) =>
                          commitEdit!(
                            block.editTarget!,
                            "heading",
                            e.currentTarget.textContent ?? ""
                          )
                      : undefined
                  }
                  style={{
                    fontSize: scaledCqi(1.65, 8, 13.5, fontScale, maxZoomMultiplier),
                    lineHeight: 1.28,
                    color: "#1e293b",
                  }}
                  className={`min-w-0 flex-1 font-bold break-words [overflow-wrap:anywhere] ${editableClass}`}
                >
                  {block.heading}
                </h3>
              )}
              {block.dateText && (
                <span
                  contentEditable={canEdit || undefined}
                  suppressContentEditableWarning={canEdit || undefined}
                  onBlur={
                    canEdit && block.editTarget
                      ? (e) =>
                          commitEdit!(
                            block.editTarget!,
                            "date",
                            e.currentTarget.textContent ?? ""
                          )
                      : undefined
                  }
                  style={{
                    fontSize: scaledCqi(1.42, 7.2, 11.6, fontScale, maxZoomMultiplier),
                    lineHeight: 1.28,
                    color: style.mutedColor,
                  }}
                  className={`shrink-0 whitespace-nowrap italic ${editableClass}`}
                >
                  {block.dateText}
                </span>
              )}
            </div>
          )}
          {block.subMeta && (
            <p
              contentEditable={canEdit || undefined}
              suppressContentEditableWarning={canEdit || undefined}
              onBlur={
                canEdit && block.editTarget
                  ? (e) =>
                      commitEdit!(
                        block.editTarget!,
                        "subMeta",
                        e.currentTarget.textContent ?? ""
                      )
                  : undefined
              }
              style={{
                fontSize: scaledCqi(1.4, 7.2, 11.4, fontScale, maxZoomMultiplier),
                lineHeight: 1.25,
                color: style.mutedColor,
              }}
              className={`min-w-0 italic break-words [overflow-wrap:anywhere] ${editableClass}`}
            >
              {block.subMeta}
            </p>
          )}
        </div>
      );
    }

    if (block.kind === "bullet") {
      const isHighlighted = isResumeLineHighlighted(block.text, changed);
      const canEdit = editable && Boolean(block.editTarget) && Boolean(commitEdit);
      return (
        <div
          key={block.key}
          className={`group relative flex min-w-0 items-start gap-[0.95cqi] ${
            isHighlighted ? "rounded-xs border-l-2 border-emerald-500 bg-emerald-50/80 pl-1" : ""
          }`}
          style={{
            fontSize: scaledCqi(1.52, 7.6, 12.4, fontScale, maxZoomMultiplier),
            lineHeight: 1.32,
            color: style.textColor,
            paddingLeft: "0.9cqi",
            marginBottom: `${(0.35 * spacingScale).toFixed(2)}cqi`,
          }}
        >
          <span
            aria-hidden="true"
            className="shrink-0 select-none font-bold"
            style={{ color: isCustomAccent ? accentColor : style.textColor }}
          >
            •
          </span>
          <p
            contentEditable={canEdit || undefined}
            suppressContentEditableWarning={canEdit || undefined}
            onBlur={
              canEdit && block.editTarget
                ? (e) =>
                    commitEdit!(
                      block.editTarget!,
                      "text",
                      e.currentTarget.textContent ?? ""
                    )
                : undefined
            }
            className={`min-w-0 flex-1 break-words [overflow-wrap:anywhere] ${editableClass}`}
          >
            {block.text}
          </p>
          {canEdit && block.editTarget && (
            <span className="no-print ml-1 hidden shrink-0 items-center gap-0.5 group-hover:inline-flex">
              <button
                type="button"
                title="Add bullet below"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commitEdit!(block.editTarget!, "addBullet", "")}
                className="rounded border border-line bg-white px-1 py-0.2 text-[9px] font-semibold text-sky-deep hover:bg-sky-soft/60"
              >
                + Bullet
              </button>
              <button
                type="button"
                title="Remove bullet"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commitEdit!(block.editTarget!, "deleteBullet", "")}
                className="rounded border border-line bg-white px-1 py-0.2 text-[9px] font-semibold text-slate hover:border-red-300 hover:text-red-600"
              >
                ✕
              </button>
            </span>
          )}
        </div>
      );
    }

    const isHighlighted = isResumeLineHighlighted(block.text, changed);
    const canEdit = editable && Boolean(block.editTarget) && Boolean(commitEdit);
    return (
      <p
        key={block.key}
        contentEditable={canEdit || undefined}
        suppressContentEditableWarning={canEdit || undefined}
        onBlur={
          canEdit && block.editTarget
            ? (e) =>
                commitEdit!(
                  block.editTarget!,
                  "text",
                  e.currentTarget.textContent ?? ""
                )
            : undefined
        }
        style={{
          fontSize: scaledCqi(1.52, 7.6, 12.4, fontScale, maxZoomMultiplier),
          lineHeight: 1.32,
          color: style.textColor,
          marginBottom: `${(0.55 * spacingScale).toFixed(2)}cqi`,
        }}
        className={`min-w-0 break-words [overflow-wrap:anywhere] ${editableClass} ${
          isHighlighted ? "rounded-xs border-l-2 border-emerald-500 bg-emerald-50/80 pl-1" : ""
        }`}
      >
        {block.text}
      </p>
    );
  });
}

export const PaperResumeCanvas = memo(function PaperResumeCanvas({
  content,
  structuredContent,
  diffEntries = EMPTY_DIFF_ENTRIES,
  projectedLanguages,
  styleProfile,
  zoom = "fit",
  onStructuredChange,
  onItemRemoved,
}: PaperResumeCanvasProps) {
  const resolvedStructured = useMemo(
    () =>
      structuredContent ??
      resolveStructuredResumeContent({
        content,
      }),
    [structuredContent, content]
  );

  const previewDoc = useMemo(
    () =>
      buildLetterPreviewDocument({
        content,
        structuredContent: resolvedStructured,
        projectedLanguages,
        styleProfile,
      }),
    [content, resolvedStructured, projectedLanguages, styleProfile]
  );

  const editable = typeof onStructuredChange === "function";
  const commitEdit = editable
    ? (
        target: LetterPreviewEditTarget,
        field: "text" | "heading" | "date" | "subMeta" | "deleteBullet" | "addBullet",
        value: string
      ) => {
        const isBulletDelete =
          (target.section === "experience-bullet" || target.section === "project-bullet") &&
          (field === "deleteBullet" || (field === "text" && value.replace(/\s+/g, " ").trim().length === 0));
        if (isBulletDelete) {
          onItemRemoved?.({
            kind: "bullet",
            previousStructured: resolvedStructured,
          });
        }
        const updated = applyInlineEdit(resolvedStructured, target, field, value);
        onStructuredChange!(updated);
      }
    : undefined;

  const commitNameEdit = (nextName: string) => {
    if (!onStructuredChange) return;
    const trimmed = nextName.replace(/\s+/g, " ").trim();
    if (!trimmed || trimmed === resolvedStructured.contact.fullName) return;
    onStructuredChange({
      ...resolvedStructured,
      contact: {
        ...resolvedStructured.contact,
        fullName: trimmed,
      },
    });
  };

  const changed = useMemo(() => buildDiffHighlightSet(diffEntries), [diffEntries]);
  const letterDims = PDF_PAGE_DIMENSIONS.letter;
  const fontClass =
    previewDoc.style.fontFamily === "serif"
      ? "font-serif"
      : previewDoc.style.fontFamily === "mono"
        ? "font-mono"
        : "font-sans";
  const isCustomAccent = previewDoc.style.accentColor !== "#0f172a";
  const pageCount = previewDoc.pages.length;
  const maxZoomMultiplier = zoom === "125" ? 1.25 : 1;
  const pageWidthClass =
    zoom === "125"
      ? "w-[1020px] shrink-0"
      : zoom === "100"
        ? "w-[816px] shrink-0"
        : "w-full min-w-0 max-w-[816px]";

  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-5">
      {previewDoc.pages.map((page) => (
        <article
          key={`letter-page-${page.pageNumber}`}
          data-testid="cv-paper-page"
          data-page-number={page.pageNumber}
          data-page-count={pageCount}
          data-page-size="letter"
          data-aspect-ratio={letterDims.aspectRatio}
          data-layout={previewDoc.style.layout}
          data-heading-style={previewDoc.style.headingStyle}
          data-spacing-density={previewDoc.style.spacingDensity ?? "normal"}
          data-font-family={previewDoc.style.fontFamily}
          data-zoom={zoom}
          data-inline-editable={editable ? "true" : "false"}
          style={{
            aspectRatio: letterDims.aspectRatio,
            containerType: "inline-size",
            color: previewDoc.style.textColor,
            fontFamily: previewDoc.fontStack,
            paddingLeft: `${previewDoc.marginXPercent}%`,
            paddingRight: `${previewDoc.marginXPercent}%`,
            paddingTop: `${previewDoc.marginYPercent}%`,
            paddingBottom: `${previewDoc.marginYPercent}%`,
          }}
          className={`resume-preview-document relative ${pageWidthClass} overflow-x-hidden rounded-sm bg-white shadow-xl shadow-ink/10 ring-1 ring-ink/10 ${fontClass}`}
        >
          {page.hasHeader && (previewDoc.fullName || previewDoc.contactLine) && (
            <header
              className={`min-w-0 ${
                previewDoc.headerAlign === "center" ? "text-center" : "text-left"
              }`}
              style={{ marginBottom: `${(1.4 * previewDoc.spacingScale).toFixed(2)}cqi` }}
            >
              {previewDoc.fullName && (
                <h1
                  contentEditable={editable || undefined}
                  suppressContentEditableWarning={editable || undefined}
                  onBlur={
                    editable
                      ? (e) => commitNameEdit(e.currentTarget.textContent ?? "")
                      : undefined
                  }
                  style={{
                    fontSize: scaledCqi(2.8, 12.5, 22.8, previewDoc.fontScale, maxZoomMultiplier),
                    lineHeight: 1.18,
                    color: isCustomAccent ? previewDoc.style.accentColor : "#141821",
                    marginBottom: `${(0.4 * previewDoc.spacingScale).toFixed(2)}cqi`,
                  }}
                  className={`min-w-0 font-bold tracking-tight break-words [overflow-wrap:anywhere] ${
                    editable
                      ? "cursor-text rounded-xs transition-colors hover:bg-sky-soft/35 focus:bg-sky-soft/50 focus:outline-none focus:ring-1 focus:ring-sky-deep/40"
                      : ""
                  }`}
                >
                  {previewDoc.fullName}
                </h1>
              )}
              {previewDoc.contactLine && (
                <p
                  style={{
                    fontSize: scaledCqi(1.42, 7.2, 11.6, previewDoc.fontScale, maxZoomMultiplier),
                    lineHeight: 1.3,
                    color: previewDoc.style.mutedColor,
                  }}
                  className="min-w-0 break-words [overflow-wrap:anywhere]"
                >
                  {previewDoc.contactLine}
                </p>
              )}
            </header>
          )}

          {previewDoc.style.layout === "two-column" ? (
            <div className="grid min-w-0 grid-cols-[minmax(0,34%)_minmax(0,1fr)] items-start gap-[3%]">
              <aside data-testid="cv-paper-sidebar" className="min-w-0">
                {renderBlocks(
                  page.sidebarBlocks,
                  previewDoc.style,
                  changed,
                  previewDoc.fontScale,
                  previewDoc.spacingScale,
                  maxZoomMultiplier,
                  editable,
                  commitEdit
                )}
              </aside>
              <div data-testid="cv-paper-main" className="min-w-0">
                {renderBlocks(
                  page.mainBlocks,
                  previewDoc.style,
                  changed,
                  previewDoc.fontScale,
                  previewDoc.spacingScale,
                  maxZoomMultiplier,
                  editable,
                  commitEdit
                )}
              </div>
            </div>
          ) : (
            <div data-testid="cv-paper-single-column" className="min-w-0">
              {renderBlocks(
                page.singleColumnBlocks,
                previewDoc.style,
                changed,
                previewDoc.fontScale,
                previewDoc.spacingScale,
                maxZoomMultiplier,
                editable,
                commitEdit
              )}
            </div>
          )}
        </article>
      ))}
    </div>
  );
});
