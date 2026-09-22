import type { RawJob } from "./types";
import type { JobPosting } from "@/lib/types";
import { detectCluster, detectItarRestrictions, extractYearsOfExperience } from "@/lib/sectors";

// Turns a RawJob (whatever shape an adapter produced) into the
// JobPosting shape the frontend already knows how to render — the same
// contract /api/jobs has always returned, real data or mock.
export function normalizeToJobPosting(job: RawJob, source: string): JobPosting {
  const location = job.location ?? "Not specified";
  const sector = job.sector ?? "aerospace";
  const content = job.content ?? "";
  const fullText = `${job.title} ${location} ${content}`;

  const cluster = detectCluster(location, sector);
  const itarRestricted = detectItarRestrictions(fullText);
  const experienceYears = extractYearsOfExperience(fullText) ?? undefined;

  return {
    id: `${source}_${job.id}`,
    title: job.title,
    company: job.company,
    location,
    remote: location.toLowerCase().includes("remote"),
    source,
    postedAt: job.postedAt ?? "date unknown",
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: [],
    description: job.content ?? undefined,
    url: job.url,
    cluster,
    sector,
    itarRestricted,
    status: "active",
    experienceYears,
  };
}

