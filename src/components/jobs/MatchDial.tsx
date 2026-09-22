// The one deliberately tactile flourish on the page — a hand-set radial
// gauge rather than a generic progress bar, standing in for the "match
// score" that's the whole product's reason to exist.
//
// A score of 0 means "not scored yet" (no CV on file), not "0% match" —
// showing an actual zero would read as a bad match rather than an
// absent one, so that state renders as an empty dashed ring instead.
export function MatchDial({ score }: { score: number }) {
  const radius = 24;
  const circumference = 2 * Math.PI * radius;
  const hasScore = score > 0;
  const offset = circumference * (1 - score / 100);

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative h-14 w-14">
        <svg width="56" height="56" viewBox="0 0 56 56" className="-rotate-90">
          <circle
            cx="28"
            cy="28"
            r={radius}
            fill="none"
            stroke="#E2EBF3"
            strokeWidth="4"
            strokeDasharray={hasScore ? undefined : "4 4"}
          />
          {hasScore && (
            <circle
              cx="28"
              cy="28"
              r={radius}
              fill="none"
              stroke="#1D5FA3"
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={offset}
            />
          )}
        </svg>
        <span className="absolute inset-0 flex items-center justify-center font-display text-base text-ink">
          {hasScore ? score : "—"}
        </span>
      </div>
      <span className="text-xs text-slate">{hasScore ? "match" : "add CV"}</span>
    </div>
  );
}
