import type { AtsAdapter, CompanyEntry, FetchResult, JobAdapter, JobFilter, RawJob } from "../types";
import { parsePostedDateToIso } from "../normalize";
import { atsFetch, matchesAtsLocationFilter } from "./ats-http";

// Workable's public zero-auth widget API:
// GET https://apply.workable.com/api/v1/widget/accounts/{account}?details=true
// Returns all open postings with full HTML descriptions in a single response.

interface WorkableLocation {
  country?: string;
  city?: string;
  region?: string;
  hidden?: boolean;
}

interface WorkableJob {
  title: string;
  shortcode: string;
  employment_type?: string;
  telecommuting?: boolean;
  department?: string;
  url?: string;
  published_on?: string;
  created_at?: string;
  country?: string;
  city?: string;
  state?: string;
  locations?: WorkableLocation[];
  description?: string;
}

function formatLocationPart(loc: { city?: string; region?: string; state?: string; country?: string }): string {
  return [loc.city, loc.region ?? loc.state, loc.country].filter(Boolean).join(", ");
}

export interface WorkableAdapterConfig {
  id: string;
  name: string;
  sector: string;
  country?: string;
  account: string;
}

export class WorkableJobAdapter implements JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  readonly layer = 4 as const;
  readonly account: string;

  constructor(config: WorkableAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.sector = config.sector;
    this.country = config.country ?? "Global";
    this.account = config.account;
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    if (!this.account) return { status: "error", message: "missing account" };

    const url = `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(this.account)}?details=true`;
    const now = filter?.now ?? new Date();

    try {
      const res = await atsFetch(filter?.fetchImpl, url, {
        headers: { accept: "application/json", "user-agent": "flowfru-discovery/0.1" },
      });
      if (res.status === 404) return { status: "gone" };
      if (!res.ok) return { status: "error", message: `HTTP ${res.status}` };

      const body = (await res.json()) as { jobs?: WorkableJob[] };
      if (!Array.isArray(body.jobs)) {
        return { status: "error", message: "unexpected response shape" };
      }

      let jobs: RawJob[] = body.jobs
        .filter((j) => Boolean(j.title && j.shortcode))
        .map((j) => {
          const visibleLocations = (j.locations ?? [])
            .filter((loc) => !loc.hidden)
            .map(formatLocationPart)
            .filter(Boolean);
          const primaryLocation = formatLocationPart(j);
          const baseLocation = visibleLocations.length > 0 ? visibleLocations.join("; ") : primaryLocation || null;
          const location =
            j.telecommuting && !baseLocation
              ? "Remote"
              : baseLocation;

          return {
            id: j.shortcode,
            title: j.title,
            company: this.name,
            location,
            url: j.url || `https://apply.workable.com/j/${encodeURIComponent(j.shortcode)}`,
            departments: j.department ? [j.department] : [],
            postedAt: parsePostedDateToIso(j.published_on ?? j.created_at ?? null, now),
            content: j.description || null,
            employmentType: j.employment_type ?? null,
            workplaceType: j.telecommuting === true ? "remote" : undefined,
            sector: this.sector,
            country: this.country,
          };
        });

      // Filter location and title before applying limit so matching roles are never dropped.
      jobs = jobs.filter((j) =>
        matchesAtsLocationFilter({
          filterLocation: filter?.location,
          locationText: j.location,
          title: j.title,
          description: j.content,
          url: j.url,
        })
      );
      if (filter?.title) {
        const needle = filter.title.toLowerCase();
        jobs = jobs.filter((j) => j.title.toLowerCase().includes(needle));
      }
      if (filter?.limit) {
        jobs = jobs.slice(0, filter.limit);
      }

      return { status: "ok", jobs };
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }
  }
}

export function createWorkableAdapter(config: WorkableAdapterConfig): JobAdapter {
  return new WorkableJobAdapter(config);
}

// Legacy AtsAdapter compatibility
export const workableAdapter: AtsAdapter = {
  name: "workable",
  async fetchJobs(config: CompanyEntry): Promise<FetchResult> {
    const account = config.params.account || config.params.slug;
    if (!account) return { status: "error", message: "missing params.account" };
    return new WorkableJobAdapter({
      id: config.company.toLowerCase().replace(/\s+/g, "-"),
      name: config.company,
      sector: config.sector || "General",
      country: config.country || "Global",
      account,
    }).fetchJobs();
  },
};
