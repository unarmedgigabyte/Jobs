"use client";

import { memo, useMemo } from "react";
import type { CvDiffEntry, StructuredResumeContent } from "@/lib/types";
import {
  buildDiffHighlightSet,
  isResumeLineHighlighted,
} from "@/lib/cv-diff-highlight";
import type { ResumeLanguageEntry } from "@/lib/structured-resume";
import {
  PDF_PAGE_DIMENSIONS,
  type PdfPageSize,
  type PdfStyleProfile,
} from "@/lib/pdf/style-profile";
import {
  buildLetterPreviewDocument,
  type LetterPreviewBlock,
} from "@/lib/pdf/letter-preview-layout";

export interface PaperResumeCanvasProps {
  content: string;
  structuredContent?: StructuredResumeContent | null;
  diffEntries?: CvDiffEntry[];
  projectedLanguages?: readonly ResumeLanguageEntry[];
  /** @deprecated Standardized on US Letter (8.5 × 11) per ADR-0010. */
  pageSize?: PdfPageSize;
  styleProfile?: Partial<PdfStyleProfile> | null;
  /** @deprecated Preview is read-only per ADR-0010; editing happens in the left structured form. */
  onChange?: (content: string) => void;
}

const EMPTY_DIFF_ENTRIES: CvDiffEntry[] = [];

function renderBlocks(
  blocks: LetterPreviewBlock[],
  style: PdfStyleProfile,
  changed: Set<string>
) {
  const isCustomAccent = style.accentColor !== "#0f172a";
  const accentColor = style.accentColor;
  const dividerColor = isCustomAccent ? accentColor : "#cbd5e1";

  return blocks.map((block, idx) => {
    if (block.kind === "entry-spacer") {
      return <div key={block.key} style={{ height: "0.75cqi" }} aria-hidden="true" />;
    }

    if (block.kind === "section-heading") {
      const headingText =
        style.headingStyle === "clean-bold" ? block.title : block.title.toUpperCase();
      const baseStyle: React.CSSProperties = {
        color: accentColor,
        fontSize: "clamp(9px, 1.88cqi, 15.3px)",
        lineHeight: 1.25,
        marginTop: idx === 0 ? 0 : "1.8cqi",
        marginBottom: "0.95cqi",
        letterSpacing: style.headingStyle === "clean-bold" ? "0.01em" : "0.05em",
      };

      if (style.headingStyle === "accent-bar") {
        baseStyle.borderLeft = `3.5px solid ${accentColor}`;
        baseStyle.paddingLeft = "1.2cqi";
      } else if (style.headingStyle === "centered") {
        baseStyle.textAlign = "center";
        baseStyle.borderBottom = `1px solid ${dividerColor}`;
        baseStyle.paddingBottom = "0.45cqi";
      } else if (style.headingStyle === "uppercase-rule") {
        baseStyle.borderBottom = `1px solid ${dividerColor}`;
        baseStyle.paddingBottom = "0.45cqi";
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
      return (
        <div
          key={block.key}
          className={`min-w-0 ${
            isHighlighted ? "rounded-xs border-l-2 border-emerald-500 bg-emerald-50/80 pl-1" : ""
          }`}
          style={{ marginBottom: "0.45cqi" }}
        >
          {block.heading && (
            <h3
              style={{
                fontSize: "clamp(8.5px, 1.72cqi, 14px)",
                lineHeight: 1.3,
                color: "#1e293b",
              }}
              className="min-w-0 font-bold break-words [overflow-wrap:anywhere]"
            >
              {block.heading}
            </h3>
          )}
          {block.meta && (
            <p
              style={{
                fontSize: "clamp(7.5px, 1.47cqi, 12px)",
                lineHeight: 1.3,
                color: style.mutedColor,
              }}
              className="min-w-0 italic break-words [overflow-wrap:anywhere]"
            >
              {block.meta}
            </p>
          )}
        </div>
      );
    }

    if (block.kind === "bullet") {
      const isHighlighted = isResumeLineHighlighted(block.text, changed);
      return (
        <div
          key={block.key}
          className={`flex min-w-0 items-start gap-[1.1cqi] ${
            isHighlighted ? "rounded-xs border-l-2 border-emerald-500 bg-emerald-50/80 pl-1" : ""
          }`}
          style={{
            fontSize: "clamp(8px, 1.55cqi, 12.7px)",
            lineHeight: 1.35,
            color: style.textColor,
            paddingLeft: "1cqi",
            marginBottom: "0.45cqi",
          }}
        >
          <span
            aria-hidden="true"
            className="shrink-0 select-none font-bold"
            style={{ color: isCustomAccent ? accentColor : style.textColor }}
          >
            •
          </span>
          <p className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
            {block.text}
          </p>
        </div>
      );
    }

    const isHighlighted = isResumeLineHighlighted(block.text, changed);
    return (
      <p
        key={block.key}
        style={{
          fontSize: "clamp(8px, 1.55cqi, 12.7px)",
          lineHeight: 1.35,
          color: style.textColor,
          marginBottom: "0.65cqi",
        }}
        className={`min-w-0 break-words [overflow-wrap:anywhere] ${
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
}: PaperResumeCanvasProps) {
  const previewDoc = useMemo(
    () =>
      buildLetterPreviewDocument({
        content,
        structuredContent,
        projectedLanguages,
        styleProfile,
      }),
    [content, structuredContent, projectedLanguages, styleProfile]
  );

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
          data-font-family={previewDoc.style.fontFamily}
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
          className={`resume-preview-document relative w-full min-w-0 max-w-[816px] overflow-x-hidden rounded-sm bg-white shadow-xl shadow-ink/10 ring-1 ring-ink/10 ${fontClass}`}
        >
          <div
            data-testid={page.pageNumber === 1 ? "cv-single-page-guide" : undefined}
            aria-hidden="true"
            className="no-print pointer-events-none absolute right-2.5 top-2 rounded bg-surface-raised/90 px-2 py-0.5 text-[10px] font-medium text-slate ring-1 ring-line/70"
          >
            {pageCount > 1
              ? `US Letter · Page ${page.pageNumber} of ${pageCount}`
              : letterDims.label}
          </div>

          {page.hasHeader && (previewDoc.fullName || previewDoc.contactLine) && (
            <header
              className={`min-w-0 ${
                previewDoc.headerAlign === "center" ? "text-center" : "text-left"
              }`}
              style={{ marginBottom: "1.8cqi" }}
            >
              {previewDoc.fullName && (
                <h1
                  style={{
                    fontSize: "clamp(13px, 2.94cqi, 24px)",
                    lineHeight: 1.2,
                    color: isCustomAccent ? previewDoc.style.accentColor : "#141821",
                    marginBottom: "0.5cqi",
                  }}
                  className="min-w-0 font-bold tracking-tight break-words [overflow-wrap:anywhere]"
                >
                  {previewDoc.fullName}
                </h1>
              )}
              {previewDoc.contactLine && (
                <p
                  style={{
                    fontSize: "clamp(7.5px, 1.47cqi, 12px)",
                    lineHeight: 1.35,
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
            <div className="grid min-w-0 grid-cols-[minmax(0,34%)_minmax(0,1fr)] items-start gap-[3.27%]">
              <aside data-testid="cv-paper-sidebar" className="min-w-0">
                {renderBlocks(page.sidebarBlocks, previewDoc.style, changed)}
              </aside>
              <div data-testid="cv-paper-main" className="min-w-0">
                {renderBlocks(page.mainBlocks, previewDoc.style, changed)}
              </div>
            </div>
          ) : (
            <div data-testid="cv-paper-single-column" className="min-w-0">
              {renderBlocks(page.singleColumnBlocks, previewDoc.style, changed)}
            </div>
          )}
        </article>
      ))}
    </div>
  );
});
