import type { Prisma } from "@prisma/client";

// Turns a signed-in user's onboarding preferences (Profile) plus
// whatever they typed into the search bar into a Prisma WHERE clause.
// These are HARD filters, applied before any scoring happens — see
// scoring.ts and the architecture doc's pipeline section for how the
// filtered result set then gets ranked.

export type UserJobPreferences = {
  employmentTypes: string[];
  citizenshipStatus: string;
  hideRestrictedCitizenshipJobs: boolean;
  applyScope: "worldwide" | "specific";
  applyCountries: string; // comma-separated, e.g. "United States, Canada"
};

export type SearchTerms = {
  role?: string;
  location?: string;
};

export function buildJobPostingWhere(
  prefs: UserJobPreferences,
  search: SearchTerms
): Prisma.JobPostingWhereInput {
  const and: Prisma.JobPostingWhereInput[] = [];

  if (prefs.employmentTypes.length > 0) {
    and.push({ employmentType: { in: prefs.employmentTypes } });
  }

  if (prefs.hideRestrictedCitizenshipJobs) {
    // A posting either has no citizenship restriction at all, or its
    // restriction list includes the status the user actually holds.
    and.push({
      OR: [
        { requiresCitizenship: { isEmpty: true } },
        { requiresCitizenship: { has: prefs.citizenshipStatus } },
      ],
    });
  }

  if (prefs.applyScope === "specific" && prefs.applyCountries.trim()) {
    const countries = prefs.applyCountries.split(",").map((c) => c.trim()).filter(Boolean);
    if (countries.length > 0) {
      and.push({ country: { in: countries } });
    }
  }

  if (search.role) {
    and.push({
      OR: [
        { title: { contains: search.role, mode: "insensitive" } },
        { company: { contains: search.role, mode: "insensitive" } },
      ],
    });
  }

  if (search.location) {
    and.push({ location: { contains: search.location, mode: "insensitive" } });
  }

  return and.length > 0 ? { AND: and } : {};
}
