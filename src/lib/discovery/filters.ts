import type { RawJob } from "./types";

// Deterministic filtering, in the spirit of pinloop's filter engine:
// every dropped posting gets a stated reason, every run reports how
// many survived out of how many came in (coverage), and nothing here
// makes a network call or reads a credential — it's pure functions
// over rows some adapter already fetched.

export type FilterDrop = { id: string; title: string; reason: string };
export type Coverage = { covered: number; total: number };
export type FilterAnswer = {
  survivors: RawJob[];
  dropped: FilterDrop[];
  coverage: Coverage;
};

const ENTRY_LEVEL_SIGNALS = [
  "entry level",
  "entry-level",
  "junior",
  "graduate",
  "recent graduate",
  "new grad",
  "jeune diplômé",
  "jeune diplome",
  "première expérience",
  "premiere experience",
  "recién egresado",
  "recien egresado",
  "recién graduado",
  "associate engineer",
  "0-2 years",
  "0-3 years",
  "1-2 years",
  "1-3 years",
  "1-4 years",
  "2-4 years",
];

const SENIOR_SIGNALS = [
  "senior",
  " sr.",
  " sr ",
  "lead ",
  "principal",
  "staff engineer",
  "director",
  "manager",
  "head of",
  "vp ",
  "5+ years",
  "8+ years",
  "10+ years",
  "more than 5 years",
  "more than 8 years",
];

/**
 * A heuristic, not a certainty — the same "cheap pass" tradeoff as the
 * match-scoring pipeline (scoring.ts): fast keyword matching to cut a
 * large pool down to a plausible shortlist, with the understanding that
 * a genuinely nuanced case (a title with no seniority word at all, or
 * one that mentions "5 years" only as a company-history aside) needs
 * the LLM refinement pass this function deliberately doesn't do.
 */
function experienceLevelReason(job: RawJob): string | undefined {
  const text = `${job.title} ${job.content ?? ""}`.toLowerCase();

  const seniorHit = SENIOR_SIGNALS.find((signal) => text.includes(signal));
  if (seniorHit) {
    return `the experience-level rule: title/description matches a senior-level signal ("${seniorHit.trim()}")`;
  }

  const entryHit = ENTRY_LEVEL_SIGNALS.some((signal) => text.includes(signal));
  if (!entryHit) {
    return "the experience-level rule: no entry-level/recent-graduate/1-4-years signal found in title or description — kept out rather than assumed in, since a posting that says nothing about seniority isn't confirmed to fit";
  }

  return undefined;
}

function locationReason(job: RawJob, requiredLocationSubstring: string): string | undefined {
  if (!requiredLocationSubstring || !requiredLocationSubstring.trim()) return undefined;
  const haystack = `${job.location ?? ""} ${job.url}`.toLowerCase();
  if (!haystack.includes(requiredLocationSubstring.trim().toLowerCase())) {
    return `the location rule: could not confirm "${requiredLocationSubstring}" in the posting's location or URL`;
  }
  return undefined;
}

export type FilterRules = {
  /** Substring that must appear in the location or URL — "mexico" for this phase. */
  locationSubstring: string;
  requireEntryLevelSignal: boolean;
};

export function runDiscoveryFilter(jobs: RawJob[], rules: FilterRules): FilterAnswer {
  const survivors: RawJob[] = [];
  const dropped: FilterDrop[] = [];

  for (const job of jobs) {
    const locationDrop = locationReason(job, rules.locationSubstring);
    if (locationDrop) {
      dropped.push({ id: job.id, title: job.title, reason: locationDrop });
      continue;
    }

    if (rules.requireEntryLevelSignal) {
      const experienceDrop = experienceLevelReason(job);
      if (experienceDrop) {
        dropped.push({ id: job.id, title: job.title, reason: experienceDrop });
        continue;
      }
    }

    survivors.push(job);
  }

  return { survivors, dropped, coverage: { covered: survivors.length, total: jobs.length } };
}
