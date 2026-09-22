import type { AtsAdapter, CompanyEntry, FetchResult, JobAdapter, JobFilter, RawJob } from "../types";

// Workday's internal CXS (Candidate Experience System) endpoint. This
// is UNDOCUMENTED but genuinely public — it's the same JSON endpoint
// the careers page's own search UI calls, no login required. A large
// share of large industrial employers (the kind of company that owns
// an aerospace manufacturing plant in Mexico) run their careers site
// on Workday, so this adapter matters even though Greenhouse/Lever
// tend to be more of a startup-world pattern.

const PAGE_SIZE = 20;

type WdJobPosting = {
  title: string;
  externalPath: string;
  locationsText?: string;
  postedOn?: string;
  bulletFields?: string[];
};

type WdListResponse = {
  total: number;
  jobPostings: WdJobPosting[];
};

type WdJobDetail = {
  jobPostingInfo?: {
    jobDescription?: string;
  };
};

export interface WorkdayAdapterConfig {
  id: string;
  name: string;
  sector: string;
  country?: string;
  tenant: string;
  site: string;
  dataCenter?: string;
}

export class WorkdayJobAdapter implements JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  readonly tenant: string;
  readonly site: string;
  readonly dataCenter: string;

  constructor(config: WorkdayAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.sector = config.sector;
    this.country = config.country ?? "Global";
    this.tenant = config.tenant;
    this.site = config.site;
    this.dataCenter = config.dataCenter || "wd1";
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    if (!this.tenant || !this.site) {
      return { status: "error", message: "missing tenant or site" };
    }

    const base = `https://${this.tenant}.${this.dataCenter}.myworkdayjobs.com/wday/cxs/${this.tenant}/${this.site}`;
    const all: WdJobPosting[] = [];
    let offset = 0;
    const searchText = filter?.query || filter?.title || "";

    try {
      for (;;) {
        const res = await fetch(`${base}/jobs`, {
          method: "POST",
          headers: { "content-type": "application/json", "user-agent": "flowfru-discovery/0.1" },
          body: JSON.stringify({ appliedFacets: {}, limit: PAGE_SIZE, offset, searchText }),
        });
        if (res.status === 404) return { status: "gone" };
        if (!res.ok) return { status: "error", message: `HTTP ${res.status}` };

        const body = (await res.json()) as WdListResponse;
        if (!body.jobPostings || body.jobPostings.length === 0) break;
        all.push(...body.jobPostings);
        offset += PAGE_SIZE;
        if (offset >= body.total || (filter?.limit && all.length >= filter.limit)) break;
      }
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }

    const filteredPostings = all.filter((posting) => {
      if (filter?.location) {
        const loc = (posting.locationsText || "").toLowerCase();
        if (!loc.includes(filter.location.toLowerCase())) return false;
      }
      return true;
    });

    const targetList = filter?.limit ? filteredPostings.slice(0, filter.limit) : filteredPostings;

    const jobs: RawJob[] = await Promise.all(
      targetList.map(async (posting) => {
        let description: string | null = null;
        try {
          const detailRes = await fetch(`${base}/job${posting.externalPath}`, {
            headers: { "user-agent": "flowfru-discovery/0.1" },
          });
          if (detailRes.ok) {
            const detail = (await detailRes.json()) as WdJobDetail;
            description = detail.jobPostingInfo?.jobDescription ?? null;
          }
        } catch {
          // ignore single posting detail failure
        }

        return {
          id: posting.externalPath,
          title: posting.title,
          company: this.name,
          location: posting.locationsText ?? null,
          url: `https://${this.tenant}.${this.dataCenter}.myworkdayjobs.com/${this.site}${posting.externalPath}`,
          departments: [],
          postedAt: posting.postedOn ?? null,
          content: description,
          sector: this.sector,
          country: this.country,
        };
      })
    );

    return { status: "ok", jobs };
  }
}

export function createWorkdayAdapter(config: WorkdayAdapterConfig): JobAdapter {
  return new WorkdayJobAdapter(config);
}

// Legacy AtsAdapter compatibility
export const workdayAdapter: AtsAdapter = {
  name: "workday",
  async fetchJobs(config: CompanyEntry): Promise<FetchResult> {
    const { tenant, site } = config.params;
    const dataCenter = config.params.dataCenter || "wd1";
    if (!tenant || !site) {
      return { status: "error", message: "missing params.tenant or params.site" };
    }

    const adapter = new WorkdayJobAdapter({
      id: config.company.toLowerCase().replace(/\s+/g, "-"),
      name: config.company,
      sector: config.sector || "General",
      country: config.country || "Global",
      tenant,
      site,
      dataCenter,
    });
    return adapter.fetchJobs();
  },
};

