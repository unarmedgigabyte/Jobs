"use client";

import {
  ALLOWED_FEED_PAGE_SIZES,
  buildPaginationTokens,
  type FeedPageSize,
} from "@/lib/feed-pagination";

export interface JobPaginationBarProps {
  position: "top" | "bottom";
  page: number;
  pageSize: FeedPageSize;
  totalCount: number;
  totalPages: number;
  isLoading?: boolean;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextPageSize: FeedPageSize) => void;
}

export function JobPaginationBar({
  position,
  page,
  pageSize,
  totalCount,
  totalPages,
  isLoading = false,
  onPageChange,
  onPageSizeChange,
}: JobPaginationBarProps) {
  if (totalCount <= 0) {
    return null;
  }

  const effectiveTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(effectiveTotalPages, Math.max(1, page));
  const tokens = buildPaginationTokens(safePage, effectiveTotalPages);
  const startItem = (safePage - 1) * pageSize + 1;
  const endItem = Math.min(totalCount, safePage * pageSize);

  const isFirstDisabled = safePage <= 1 || isLoading;
  const isLastDisabled = safePage >= effectiveTotalPages || isLoading;

  const navBtnBase =
    "inline-flex h-7 min-w-7 items-center justify-center rounded-lg border px-2 text-xs font-semibold transition-colors";
  const navBtnIdle =
    "border-line bg-white text-ink hover:border-sky-deep/40 hover:bg-sky-soft/40 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-line disabled:hover:bg-white";
  const navBtnActive =
    "border-sky-deep bg-sky-deep text-white shadow-2xs";

  return (
    <nav
      aria-label={`Job Posting pagination (${position})`}
      data-testid={`job-pagination-${position}`}
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white/95 px-3 py-2 text-xs shadow-2xs"
    >
      <div className="flex flex-wrap items-center gap-2.5 text-slate">
        <span>
          <strong className="text-ink">
            {startItem}–{endItem}
          </strong>{" "}
          of <strong className="text-ink">{totalCount}</strong>
        </span>

        <div
          className="inline-flex items-center gap-1"
          role="group"
          aria-label={`Job Postings per page (${position})`}
        >
          <span className="text-[11px] text-slate">Per page:</span>
          <div className="inline-flex items-center rounded-full border border-line bg-surface-raised/60 p-0.5">
            {ALLOWED_FEED_PAGE_SIZES.map((size) => {
              const active = pageSize === size;
              return (
                <button
                  key={size}
                  type="button"
                  data-testid={`pagination-${position}-size-${size}`}
                  aria-pressed={active}
                  disabled={isLoading}
                  onClick={() => {
                    if (size !== pageSize) {
                      onPageSizeChange(size);
                    }
                  }}
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? "bg-sky-deep text-white"
                      : "text-slate hover:text-ink"
                  } disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  {size}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          aria-label="First page"
          data-testid={`pagination-${position}-first`}
          disabled={isFirstDisabled}
          onClick={() => onPageChange(1)}
          className={`${navBtnBase} ${navBtnIdle}`}
        >
          &lt;&lt;
        </button>
        <button
          type="button"
          aria-label="Previous page"
          data-testid={`pagination-${position}-prev`}
          disabled={isFirstDisabled}
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
          className={`${navBtnBase} ${navBtnIdle}`}
        >
          &lt;
        </button>

        {tokens.map((token, idx) =>
          token === "ellipsis" ? (
            <span
              key={`ellipsis-${idx}`}
              aria-hidden="true"
              className="px-1 text-xs font-semibold text-slate select-none"
            >
              …
            </span>
          ) : (
            <button
              key={token}
              type="button"
              aria-label={`Page ${token}`}
              aria-current={token === safePage ? "page" : undefined}
              data-testid={`pagination-${position}-page-${token}`}
              disabled={isLoading}
              onClick={() => {
                if (token !== safePage) {
                  onPageChange(token);
                }
              }}
              className={`${navBtnBase} ${
                token === safePage ? navBtnActive : navBtnIdle
              }`}
            >
              {token}
            </button>
          )
        )}

        <button
          type="button"
          aria-label="Next page"
          data-testid={`pagination-${position}-next`}
          disabled={isLastDisabled}
          onClick={() =>
            onPageChange(Math.min(effectiveTotalPages, safePage + 1))
          }
          className={`${navBtnBase} ${navBtnIdle}`}
        >
          &gt;
        </button>
        <button
          type="button"
          aria-label="Last page"
          data-testid={`pagination-${position}-last`}
          disabled={isLastDisabled}
          onClick={() => onPageChange(effectiveTotalPages)}
          className={`${navBtnBase} ${navBtnIdle}`}
        >
          &gt;&gt;
        </button>
      </div>
    </nav>
  );
}
