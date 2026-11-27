import { MatchScoreDial, type MatchScoreDialProps } from "./MatchScoreDial";

/**
 * Backward-compatible alias for MatchScoreDial.
 * Prefer importing `MatchScoreDial` directly for new code.
 */
export function MatchDial(props: MatchScoreDialProps) {
  return <MatchScoreDial {...props} />;
}

export { MatchScoreDial, type MatchScoreDialProps };
