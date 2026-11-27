import { getMatchScoreVisual } from "@/lib/match-score-visual";

export type MatchScoreDialSize = "sm" | "md" | "lg";

export interface MatchScoreDialProps {
  /** Dynamic 0-100 Match Score computed against the candidate's Active Resume. */
  score: number;
  /** Visual size preset: sm (compact list cards), md (default cards/detail), lg (Tailoring Session drawer). */
  size?: MatchScoreDialSize;
  /** Whether the candidate currently has an Active Resume (false shows dashed "Add CV" state). */
  hasResume?: boolean;
  /** Show the concise tier label beneath the dial. Defaults to true. */
  showLabel?: boolean;
  /** Optional custom label override (e.g. "Before", "After" in Tailoring Session drawer). */
  label?: string;
  /** Optional positive/negative score delta badge (e.g. +14 in Tailoring Session drawer). */
  delta?: number | null;
  className?: string;
}

const SIZE_METRICS: Record<
  MatchScoreDialSize,
  { box: number; radius: number; stroke: number; numberClass: string; labelClass: string }
> = {
  sm: {
    box: 44,
    radius: 18,
    stroke: 3.5,
    numberClass: "text-xs font-bold",
    labelClass: "text-[10px]",
  },
  md: {
    box: 54,
    radius: 22,
    stroke: 4,
    numberClass: "text-sm font-bold",
    labelClass: "text-[11px]",
  },
  lg: {
    box: 72,
    radius: 30,
    stroke: 5,
    numberClass: "text-xl font-bold",
    labelClass: "text-xs",
  },
};

/**
 * Reusable color-coded red-to-amber-to-green 0-100 Match Score circular dial.
 * Shared between the Job Feed cards, split-pane Job Detail header, and
 * slide-over Tailoring Session drawer (#46).
 */
export function MatchScoreDial({
  score,
  size = "md",
  hasResume,
  showLabel = true,
  label,
  delta = null,
  className = "",
}: MatchScoreDialProps) {
  const visual = getMatchScoreVisual(score, { hasResume });
  const metrics = SIZE_METRICS[size];
  const center = metrics.box / 2;
  const circumference = 2 * Math.PI * metrics.radius;
  const offset = circumference * (1 - visual.score / 100);
  const resolvedLabel = label ?? visual.label;

  return (
    <div
      className={`inline-flex shrink-0 flex-col items-center gap-1 ${className}`.trim()}
      aria-label={
        visual.hasScore
          ? `Match Score ${visual.score} out of 100, ${visual.label}`
          : "Match Score unavailable, add a Resume Profile"
      }
    >
      <div
        className="relative flex items-center justify-center"
        style={{ width: metrics.box, height: metrics.box }}
      >
        <svg
          width={metrics.box}
          height={metrics.box}
          viewBox={`0 0 ${metrics.box} ${metrics.box}`}
          className="-rotate-90"
          aria-hidden="true"
        >
          <circle
            cx={center}
            cy={center}
            r={metrics.radius}
            fill="none"
            stroke={visual.trackColor}
            strokeWidth={metrics.stroke}
            strokeDasharray={visual.hasScore ? undefined : "4 4"}
          />
          {visual.hasScore && (
            <circle
              cx={center}
              cy={center}
              r={metrics.radius}
              fill="none"
              stroke={visual.strokeColor}
              strokeWidth={metrics.stroke}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={offset}
              className="transition-[stroke-dashoffset,stroke] duration-300 ease-out"
            />
          )}
        </svg>
        <span
          className={`absolute inset-0 flex items-center justify-center font-display tabular-nums ${metrics.numberClass}`}
          style={{ color: visual.textColor }}
        >
          {visual.displayValue}
        </span>
      </div>

      {showLabel && (
        <span
          className={`whitespace-nowrap font-semibold leading-none ${metrics.labelClass}`}
          style={{ color: visual.hasScore ? visual.textColor : "#5B6B7C" }}
        >
          {resolvedLabel}
        </span>
      )}

      {typeof delta === "number" && delta !== 0 && (
        <span
          className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
            delta > 0
              ? "bg-emerald-100 text-emerald-800"
              : "bg-red-100 text-red-700"
          }`}
        >
          {delta > 0 ? `+${delta}` : delta}
        </span>
      )}
    </div>
  );
}
