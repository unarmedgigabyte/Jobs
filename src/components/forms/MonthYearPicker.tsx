"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  applyMonthYearUpdate,
  getSelectableYears,
  MONTH_OPTIONS,
  parseMonthYearString,
  togglePresentEndDateState,
  type MonthAbbreviation,
} from "@/lib/structured-inputs";

export interface MonthYearPickerProps {
  id?: string;
  label?: string;
  value: string;
  onChange: (nextValue: string) => void;
  statusMode?: "none" | "present" | "expected";
  isStatusActive?: boolean;
  onStatusToggle?: (active: boolean) => void;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
}

export function MonthYearPicker({
  id,
  label,
  value,
  onChange,
  statusMode = "none",
  isStatusActive,
  onStatusToggle,
  compact = false,
  disabled = false,
  className = "",
}: MonthYearPickerProps) {
  const generatedId = useId();
  const baseId = id ?? generatedId;

  const parsed = useMemo(() => parseMonthYearString(value), [value]);
  const [draftMonth, setDraftMonth] = useState<MonthAbbreviation | "">("");
  const [rememberedEndDate, setRememberedEndDate] = useState<string>(() =>
    parsed.status === "present" ? "" : value.trim()
  );

  useEffect(() => {
    if (parsed.month || parsed.year || parsed.status !== "none") {
      setDraftMonth("");
    }
    if (parsed.status !== "present") {
      setRememberedEndDate(value.trim());
    }
  }, [parsed.month, parsed.year, parsed.status, value]);

  const effectiveStatus =
    statusMode === "present"
      ? (isStatusActive ?? parsed.status === "present")
        ? "present"
        : "none"
      : statusMode === "expected"
        ? (isStatusActive ?? parsed.status === "expected")
          ? "expected"
          : "none"
        : parsed.status;

  const isPresent = statusMode === "present" && effectiveStatus === "present";
  const isExpected = statusMode === "expected" && effectiveStatus === "expected";

  const selectedMonth = parsed.month || draftMonth;
  const selectedYear = parsed.year;

  const years = useMemo(
    () => getSelectableYears(new Date().getFullYear(), selectedYear || undefined),
    [selectedYear]
  );

  const handleMonthChange = (nextMonth: MonthAbbreviation | "") => {
    if (!selectedYear) {
      setDraftMonth(nextMonth);
      return;
    }
    setDraftMonth("");
    onChange(
      applyMonthYearUpdate(value, {
        month: nextMonth,
        year: selectedYear,
        status: isExpected ? "expected" : "none",
      })
    );
  };

  const handleYearChange = (nextYear: string) => {
    const activeMonth = parsed.month || draftMonth;
    if (!nextYear) {
      setDraftMonth("");
      onChange(isExpected ? "Expected" : "");
      return;
    }
    setDraftMonth("");
    onChange(
      applyMonthYearUpdate(value, {
        month: activeMonth,
        year: nextYear,
        status: isExpected ? "expected" : "none",
      })
    );
  };

  const handleToggleStatus = () => {
    if (statusMode === "none" || disabled) return;
    const nextActive = statusMode === "present" ? !isPresent : !isExpected;

    if (onStatusToggle) {
      onStatusToggle(nextActive);
      return;
    }

    if (statusMode === "present") {
      const nextState = togglePresentEndDateState(
        { current: isPresent, endDate: value },
        rememberedEndDate,
        nextActive
      );
      setRememberedEndDate(nextState.previousEndDate);
      onChange(nextState.endDate);
      return;
    }

    onChange(
      applyMonthYearUpdate(value, {
        status: nextActive ? "expected" : "none",
      })
    );
  };

  const selectClass = compact
    ? "min-w-0 rounded-xl border border-ink/15 bg-white px-2 py-1.5 text-xs text-ink transition-colors focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft disabled:cursor-not-allowed disabled:bg-surface-raised disabled:text-slate disabled:opacity-60"
    : "min-w-0 rounded-xl border border-ink/15 bg-white px-2.5 py-2.5 text-sm text-ink shadow-tactile transition-colors focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft disabled:cursor-not-allowed disabled:bg-surface-raised/70 disabled:text-slate disabled:opacity-60";

  const labelClass = compact
    ? "text-[11px] font-semibold uppercase tracking-wide text-slate"
    : "text-xs font-medium text-slate";

  return (
    <div className={className}>
      {(label || statusMode !== "none") && (
        <div className="mb-1 flex min-h-6 items-center justify-between gap-2">
          {label ? (
            <label htmlFor={`${baseId}-year`} className={labelClass}>
              {label}
            </label>
          ) : (
            <span />
          )}
          {statusMode !== "none" && (
            <button
              type="button"
              disabled={disabled}
              onClick={handleToggleStatus}
              aria-pressed={statusMode === "present" ? isPresent : isExpected}
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-none transition-colors ${
                (statusMode === "present" && isPresent) ||
                (statusMode === "expected" && isExpected)
                  ? "border-sky-deep bg-sky-soft text-sky-deep"
                  : "border-line bg-white text-slate hover:border-ink/25 hover:text-ink"
              }`}
            >
              {statusMode === "present" ? "Present" : "Expected"}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] gap-1.5">
        <select
          id={`${baseId}-month`}
          aria-label={label ? `${label} month` : "Month"}
          value={isPresent ? "" : selectedMonth}
          disabled={disabled || isPresent}
          onChange={(e) => handleMonthChange(e.target.value as MonthAbbreviation | "")}
          className={selectClass}
        >
          <option value="">Month</option>
          {MONTH_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          id={`${baseId}-year`}
          aria-label={label ? `${label} year` : "Year"}
          value={isPresent ? "" : selectedYear}
          disabled={disabled || isPresent}
          onChange={(e) => handleYearChange(e.target.value)}
          className={selectClass}
        >
          <option value="">{isPresent ? "Present" : "Year"}</option>
          {years.map((year) => (
            <option key={year} value={String(year)}>
              {year}
            </option>
          ))}
        </select>
      </div>

      {parsed.rawFallback && !isPresent && (
        <div className="mt-1 flex items-center justify-between gap-1.5 rounded-lg bg-surface-raised/80 px-2 py-1 text-[11px] text-slate">
          <span className="truncate">
            Saved: <strong className="font-medium text-ink">{parsed.rawFallback}</strong>
          </span>
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Clear saved date"
            className="shrink-0 text-slate hover:text-rose-600"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
