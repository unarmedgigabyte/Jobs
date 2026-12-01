"use client";

import { memo, useCallback, useMemo } from "react";
import type { CvDiffEntry } from "@/lib/types";
import {
  buildDiffHighlightSet,
  isResumeLineHighlighted,
} from "@/lib/cv-diff-highlight";
import {
  formatResumeLanguagesSummary,
  type ResumeLanguageEntry,
} from "@/lib/structured-resume";
import { shouldShowProjectedLanguagesFooter } from "@/lib/structured-inputs";

interface PaperResumeCanvasProps {
  content: string;
  diffEntries?: CvDiffEntry[];
  projectedLanguages?: readonly ResumeLanguageEntry[];
  onChange: (content: string) => void;
}

const EMPTY_DIFF_ENTRIES: CvDiffEntry[] = [];

export const PaperResumeCanvas = memo(function PaperResumeCanvas({
  content,
  diffEntries = EMPTY_DIFF_ENTRIES,
  projectedLanguages,
  onChange,
}: PaperResumeCanvasProps) {
  const lines = useMemo(() => content.split("\n"), [content]);

  const changed = useMemo(() => buildDiffHighlightSet(diffEntries), [diffEntries]);
  const showProjectedLanguages = useMemo(
    () => shouldShowProjectedLanguagesFooter(content, projectedLanguages),
    [content, projectedLanguages]
  );
  const projectedLanguagesSummary = useMemo(
    () => (projectedLanguages ? formatResumeLanguagesSummary(projectedLanguages) : ""),
    [projectedLanguages]
  );

  const handleLineChange = useCallback(
    (index: number, newText: string, prefix = "") => {
      const nextLine = prefix ? `${prefix}${newText}` : newText;
      if (nextLine === lines[index]) return;
      const next = [...lines];
      next[index] = nextLine;
      onChange(next.join("\n"));
    },
    [lines, onChange]
  );

  const handleAddBulletAfter = useCallback(
    (index: number) => {
      const next = [...lines];
      next.splice(index + 1, 0, "- New achievement or responsibility bullet point");
      onChange(next.join("\n"));
    },
    [lines, onChange]
  );

  const handleRemoveLine = useCallback(
    (index: number) => {
      const next = [...lines];
      next.splice(index, 1);
      onChange(next.join("\n"));
    },
    [lines, onChange]
  );

  return (
    <div className="flex flex-col items-center">
      {/* Paper Container - Letter / A4 Proportions */}
      <article className="w-full max-w-[800px] min-h-[1050px] bg-white p-8 sm:p-14 text-ink shadow-2xl shadow-ink/15 ring-1 ring-ink/10 rounded-sm font-sans transition-all">
        {lines.map((line, index) => {
          const isChanged = isResumeLineHighlighted(line, changed);
          const isH1 = line.startsWith("# ");
          const isH2 = line.startsWith("## ");
          const isH3 = line.startsWith("### ");
          const isBullet = line.startsWith("- ") || line.startsWith("* ");
          const isDivider = line.trim() === "---";

          // Extract clean text without markdown prefix
          let cleanText = line;
          let prefix = "";
          if (isH1) {
            cleanText = line.slice(2);
            prefix = "# ";
          } else if (isH2) {
            cleanText = line.slice(3);
            prefix = "## ";
          } else if (isH3) {
            cleanText = line.slice(4);
            prefix = "### ";
          } else if (isBullet) {
            cleanText = line.slice(2);
            prefix = "- ";
          }

          if (isDivider) {
            return (
              <div key={`line-${index}`} className="my-3 border-b border-line/60" />
            );
          }

          if (!line.trim()) {
            return <div key={`line-${index}`} className="h-2" />;
          }

          return (
            <div
              key={`line-${index}`}
              className={`group relative rounded px-1 transition-colors ${
                isChanged ? "border-l-4 border-emerald-500 bg-emerald-50/80" : ""
              } hover:bg-sky-soft/40`}
            >
              {isH1 ? (
                <h1
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => {
                    handleLineChange(index, e.currentTarget.textContent || "", prefix);
                  }}
                  className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink outline-none border-b-2 border-ink/10 pb-1 mb-2"
                >
                  {cleanText}
                </h1>
              ) : isH2 ? (
                <h2
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => {
                    handleLineChange(index, e.currentTarget.textContent || "", prefix);
                  }}
                  className="mt-4 mb-2 font-display text-sm sm:text-base font-bold uppercase tracking-wider text-sky-deep border-b border-sky-deep/30 pb-0.5 outline-none"
                >
                  {cleanText}
                </h2>
              ) : isH3 ? (
                <h3
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => {
                    handleLineChange(index, e.currentTarget.textContent || "", prefix);
                  }}
                  className="mt-2 text-sm sm:text-base font-semibold text-ink outline-none"
                >
                  {cleanText}
                </h3>
              ) : isBullet ? (
                <div className="flex items-start gap-2 py-0.5 text-xs sm:text-sm leading-relaxed text-ink/90">
                  <span className="select-none text-sky-deep font-bold leading-5">•</span>
                  <div
                    contentEditable
                    suppressContentEditableWarning
                    onBlur={(e) => {
                      handleLineChange(index, e.currentTarget.textContent || "", prefix);
                    }}
                    className="flex-1 outline-none"
                  >
                    {cleanText}
                  </div>
                </div>
              ) : (
                <p
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => {
                    handleLineChange(index, e.currentTarget.textContent || "", prefix);
                  }}
                  className="py-0.5 text-xs sm:text-sm text-slate leading-relaxed outline-none"
                >
                  {cleanText}
                </p>
              )}

              {/* Action buttons on hover */}
              <div className="no-print absolute right-0 top-0 hidden -translate-y-1/2 items-center gap-1 rounded-md bg-white px-1.5 py-0.5 shadow-md border border-line text-[10px] text-slate group-hover:flex">
                {isBullet && (
                  <button
                    type="button"
                    onClick={() => handleAddBulletAfter(index)}
                    className="hover:text-sky-deep font-bold"
                    title="Add bullet point below"
                  >
                    + Bullet
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleRemoveLine(index)}
                  className="hover:text-red-500 ml-1"
                  title="Remove this line"
                >
                  ✕
                </button>
              </div>
            </div>
          );
        })}

        {showProjectedLanguages && projectedLanguagesSummary && (
          <div className="mt-4 px-1">
            <h2 className="mb-2 border-b border-sky-deep/30 pb-0.5 font-display text-sm font-bold uppercase tracking-wider text-sky-deep sm:text-base">
              Languages
            </h2>
            <p className="py-0.5 text-xs leading-relaxed text-slate sm:text-sm">
              {projectedLanguagesSummary}
            </p>
          </div>
        )}
      </article>
    </div>
  );
});
