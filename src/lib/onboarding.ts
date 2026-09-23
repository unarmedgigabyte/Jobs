// Plain constant + type only (mirrors the auth.ts / auth-actions.ts
// split) — kept separate from onboarding-actions.ts's "use server"
// boundary so middleware or other non-action code can import the
// constant without pulling in Server Actions.
export const ONBOARDING_COOKIE = "onboarding_draft";

export type OnboardingDraft = {
  next?: string; // job id to return to after onboarding, if any

  // Step 1 — resume
  fullName?: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  skills?: string[];
  workHistory?: string[];
  education?: string[];

  // Step 2 — name & address
  address?: string;
  city?: string;
  region?: string;
  country?: string;

  // Step 3 — basics
  headline?: string;
  linkedin?: string;

  // Step 4 — preferences
  employmentTypes?: string[];
  primaryCitizenship?: string;
  secondaryCitizenship?: string;
  citizenshipStatus?: string;
  hideRestrictedCitizenshipJobs?: boolean;
  applyScope?: "worldwide" | "specific";
  applyCountries?: string;

  // Step 5 — EEO (voluntary self-identification)
  gender?: string;
  raceEthnicity?: string;
  veteranStatus?: string;
  disabilityStatus?: string;
};

export function parseDraft(raw: string | undefined): OnboardingDraft {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as OnboardingDraft;
  } catch {
    return {};
  }
}
