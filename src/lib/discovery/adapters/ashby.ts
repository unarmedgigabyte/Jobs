import type { AtsAdapter, CompanyEntry, FetchResult, JobAdapter, JobFilter, RawJob } from "../types";
import { atsFetch, matchesAtsLocationFilter } from "./ats-http";

// Ashby's public job-board API: no auth, one request returns every open posting
// with its description. `board` is the slug from jobs.ashbyhq.com/{board}.

interface AshbyJob {
  id: string;
  title: string;
  location?: string | null;
  department?: string | null;
  team?: string | null;
  isListed?: boolean;
  publishedAt?: string | null;
  jobUrl?: string | null;
  applyUrl?: string | null;
  descriptionHtml?: string | null;
  descriptionPlain?: string | null;
}

export interface AshbyAdapterConfig {
  id: string;
  name: string;
  sector: string;
  country?: string;
  board: string;
}

export class AshbyJobAdapter implements JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  readonly layer = 4 as const;
  readonly board: string;

  constructor(config: AshbyAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.sector = config.sector;
    this.country = config.country ?? "Global";
    this.board = config.board;
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    if (!this.board) return { status: "error", message: "missing board" };

    const url = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(this.board)}?includeCompensation=false`;
    try {
      const res = await atsFetch(filter?.fetchImpl, url, {
        headers: { accept: "application/json", "user-agent": "flowfru-discovery/0.1" },
      });
      if (res.status === 404) return { status: "gone" };
      if (!res.ok) return { status: "error", message: `HTTP ${res.status}` };

      const body = (await res.json()) as { jobs?: AshbyJob[] };
      if (!Array.isArray(body.jobs)) return { status: "error", message: "unexpected response shape" };

      let jobs: RawJob[] = body.jobs
        .filter((j) => j.isListed !== false && (j.jobUrl || j.applyUrl))
        .map((j) => ({
          id: j.id,
          title: j.title,
          company: this.name,
          location: j.location ?? null,
          url: (j.jobUrl || j.applyUrl) as string,
          departments: [j.department, j.team].filter((x): x is string => !!x),
          postedAt: j.publishedAt ?? null,
          content: j.descriptionHtml ?? j.descriptionPlain ?? null,
          sector: this.sector,
          country: this.country,
        }));

      // Filter first, limit last, so matching roles are never cut by the limit.
      jobs = jobs.filter((j) =>
        matchesAtsLocationFilter({
          filterLocation: filter?.location,
          locationText: j.location,
          title: j.title,
          url: j.url,
        })
      );
      if (filter?.title) {
        const t = filter.title.toLowerCase();
        jobs = jobs.filter((j) => j.title.toLowerCase().includes(t));
      }
      if (filter?.limit) jobs = jobs.slice(0, filter.limit);

      return { status: "ok", jobs };
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }
  }
}

export function createAshbyAdapter(config: AshbyAdapterConfig): JobAdapter {
  return new AshbyJobAdapter(config);
}

// Legacy AtsAdapter compatibility
export const ashbyAdapter: AtsAdapter = {
  name: "ashby",
  async fetchJobs(config: CompanyEntry): Promise<FetchResult> {
    const board = config.params.board;
    if (!board) return { status: "error", message: "missing params.board" };
    return new AshbyJobAdapter({
      id: config.company.toLowerCase().replace(/\s+/g, "-"),
      name: config.company,
      sector: config.sector || "General",
      country: config.country || "Global",
      board,
    }).fetchJobs();
  },
};
