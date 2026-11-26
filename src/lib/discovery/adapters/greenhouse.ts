import type { AtsAdapter, CompanyEntry, FetchResult, JobAdapter, JobFilter, RawJob } from "../types";
import { atsFetch, matchesAtsLocationFilter } from "./ats-http";

// Greenhouse's public job-board API — no auth, no API key. Confirmed
// working pattern (verified against elliottdehn/open-jobs' own
// implementation): GET /v1/boards/{slug}/jobs?content=true.
// `params.slug` is the board slug from boards.greenhouse.io/{slug}.

interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string } | null;
  departments?: { name: string }[];
  first_published?: string | null;
  updated_at?: string | null;
  content?: string | null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

export interface GreenhouseAdapterConfig {
  id: string;
  name: string;
  sector: string;
  country?: string;
  slug: string;
}

export class GreenhouseJobAdapter implements JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  readonly layer = 4 as const;
  readonly slug: string;

  constructor(config: GreenhouseAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.sector = config.sector;
    this.country = config.country ?? "Global";
    this.slug = config.slug;
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    if (!this.slug) return { status: "error", message: "missing slug" };

    const url = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(this.slug)}/jobs?content=true`;
    try {
      const res = await atsFetch(filter?.fetchImpl, url, {
        headers: { accept: "application/json", "user-agent": "flowfru-discovery/0.1" },
      });
      if (res.status === 404) return { status: "gone" };
      if (!res.ok) return { status: "error", message: `HTTP ${res.status}` };

      const body = (await res.json()) as { jobs: GhJob[] };
      if (!Array.isArray(body.jobs)) return { status: "error", message: "unexpected response shape" };
      // Location and title filters run before the limit is applied (below).
      let jobs: RawJob[] = body.jobs.map((j) => ({
        id: String(j.id),
        title: j.title,
        company: this.name,
        location: j.location?.name ?? null,
        url: j.absolute_url,
        departments: (j.departments ?? []).map((d) => d.name),
        postedAt: j.first_published ?? j.updated_at ?? null,
        content: j.content ? decodeEntities(j.content) : null,
        sector: this.sector,
        country: this.country,
      }));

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
      if (filter?.limit) {
        jobs = jobs.slice(0, filter.limit);
      }

      return { status: "ok", jobs };
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }
  }
}

export function createGreenhouseAdapter(config: GreenhouseAdapterConfig): JobAdapter {
  return new GreenhouseJobAdapter(config);
}

// Legacy AtsAdapter compatibility
export const greenhouseAdapter: AtsAdapter = {
  name: "greenhouse",
  async fetchJobs(config: CompanyEntry): Promise<FetchResult> {
    const slug = config.params.slug;
    if (!slug) return { status: "error", message: "missing params.slug" };

    const adapter = new GreenhouseJobAdapter({
      id: config.company.toLowerCase().replace(/\s+/g, "-"),
      name: config.company,
      sector: config.sector || "General",
      country: config.country || "Global",
      slug,
    });
    return adapter.fetchJobs();
  },
};

