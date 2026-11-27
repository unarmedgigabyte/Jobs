export type MatchScoreTier =
  | "unscored"
  | "low"
  | "fair"
  | "good"
  | "strong"
  | "excellent";

export interface MatchScoreVisual {
  score: number;
  hasScore: boolean;
  displayValue: string;
  tier: MatchScoreTier;
  label: string;
  strokeColor: string;
  trackColor: string;
  textColor: string;
  badgeBgColor: string;
}

export function getMatchScoreVisual(
  rawScore: number,
  options?: { hasResume?: boolean }
): MatchScoreVisual {
  const finite = Number.isFinite(rawScore) ? Math.round(rawScore) : 0;
  const clamped = Math.max(0, Math.min(100, finite));
  const hasResume = options?.hasResume;
  const hasScore =
    hasResume === false ? false : hasResume === true ? true : clamped > 0;

  if (!hasScore) {
    return {
      score: 0,
      hasScore: false,
      displayValue: "—",
      tier: "unscored",
      label: "Add CV",
      strokeColor: "#CBD5E1",
      trackColor: "#E2EBF3",
      textColor: "#5B6B7C",
      badgeBgColor: "#F2F8FD",
    };
  }

  if (clamped < 40) {
    return {
      score: clamped,
      hasScore: true,
      displayValue: String(clamped),
      tier: "low",
      label: "Low match",
      strokeColor: "#EF4444",
      trackColor: "#FEE2E2",
      textColor: "#B91C1C",
      badgeBgColor: "#FEF2F2",
    };
  }

  if (clamped < 60) {
    return {
      score: clamped,
      hasScore: true,
      displayValue: String(clamped),
      tier: "fair",
      label: "Fair match",
      strokeColor: "#F97316",
      trackColor: "#FFEDD5",
      textColor: "#C2410C",
      badgeBgColor: "#FFF7ED",
    };
  }

  if (clamped < 75) {
    return {
      score: clamped,
      hasScore: true,
      displayValue: String(clamped),
      tier: "good",
      label: "Good match",
      strokeColor: "#D97706",
      trackColor: "#FEF3C7",
      textColor: "#B45309",
      badgeBgColor: "#FFFBEB",
    };
  }

  if (clamped < 90) {
    return {
      score: clamped,
      hasScore: true,
      displayValue: String(clamped),
      tier: "strong",
      label: "Strong match",
      strokeColor: "#10B981",
      trackColor: "#D1FAE5",
      textColor: "#047857",
      badgeBgColor: "#ECFDF5",
    };
  }

  return {
    score: clamped,
    hasScore: true,
    displayValue: String(clamped),
    tier: "excellent",
    label: "Great match",
    strokeColor: "#059669",
    trackColor: "#A7F3D0",
    textColor: "#065F46",
    badgeBgColor: "#D1FAE5",
  };
}
