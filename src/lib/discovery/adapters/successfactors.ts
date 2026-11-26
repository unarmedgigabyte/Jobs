import type { AtsAdapter, CompanyEntry, FetchResult, JobAdapter, JobFilter, RawJob } from "../types";
import { atsFetch } from "./ats-http";

export interface SuccessFactorsAdapterConfig {
  id: string;
  name: string;
  sector: string;
  country?: string;
  companyId: string;
  siteId?: string;
  locale?: string;
}

type SuccessFactorsJob = {
  jobReqId?: string | number;
  jobTitle?: string;
  jobDescription?: string;
  externalPostedStart?: string;
  startDate?: string;
  location?: { city?: string; state?: string; country?: string } | string;
  jobLocation?: string;
};

function textLocation(job: SuccessFactorsJob): string | null {
  if (typeof job.location === "string") return job.location;
  if (job.location) return [job.location.city, job.location.state, job.location.country].filter(Boolean).join(", ") || null;
  return job.jobLocation || null;
}

export class SuccessFactorsJobAdapter implements JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  readonly companyId: string;
  readonly siteId: string;
  readonly locale: string;

  constructor(config: SuccessFactorsAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.sector = config.sector;
    this.country = config.country ?? "Mexico";
    this.companyId = config.companyId;
    this.siteId = config.siteId ?? "external";
    this.locale = config.locale ?? "en_US";
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    const endpoint = `https://career${this.companyId}.successfactors.com/career?company=${encodeURIComponent(this.companyId)}&site=${encodeURIComponent(this.siteId)}&lang=${encodeURIComponent(this.locale)}&format=json`;
    try {
      const response = await atsFetch(filter?.fetchImpl, endpoint, {
        headers: { accept: "application/json", "user-agent": "flowfru-discovery/1.0" },
      });
      if (response.status === 404) return { status: "gone" };
      if (!response.ok) return { status: "error", message: `HTTP ${response.status}` };
      const payload = (await response.json()) as { jobs?: SuccessFactorsJob[]; d?: { results?: SuccessFactorsJob[] } };
      const sourceJobs = payload.jobs ?? payload.d?.results ?? [];
      let jobs: RawJob[] = sourceJobs.map((job) => ({
        id: String(job.jobReqId ?? `${this.id}-${job.jobTitle ?? "role"}`),
        title: job.jobTitle ?? "Untitled role",
        company: this.name,
        location: textLocation(job),
        url: `https://career${this.companyId}.successfactors.com/career?job=${encodeURIComponent(String(job.jobReqId ?? ""))}`,
        departments: [],
        postedAt: job.externalPostedStart ?? job.startDate ?? null,
        content: job.jobDescription ?? null,
        sector: this.sector,
        country: this.country,
      }));
      if (filter?.location) jobs = jobs.filter((job) => (job.location ?? "").toLowerCase().includes(filter.location!.toLowerCase()));
      if (filter?.title) jobs = jobs.filter((job) => job.title.toLowerCase().includes(filter.title!.toLowerCase()));
      if (filter?.limit) jobs = jobs.slice(0, filter.limit);
      return { status: "ok", jobs };
    } catch (error) {
      return { status: "error", message: (error as Error).message };
    }
  }
}

export function createSuccessFactorsAdapter(config: SuccessFactorsAdapterConfig): JobAdapter {
  return new SuccessFactorsJobAdapter(config);
}

export const successFactorsAdapter: AtsAdapter = {
  name: "successfactors",
  async fetchJobs(config: CompanyEntry): Promise<FetchResult> {
    const companyId = config.params.companyId;
    if (!companyId) return { status: "error", message: "missing params.companyId" };
    return createSuccessFactorsAdapter({
      id: config.company.toLowerCase().replace(/\s+/g, "-"),
      name: config.company,
      sector: config.sector || "General",
      country: config.country || "Global",
      companyId,
      siteId: config.params.siteId,
      locale: config.params.locale,
    }).fetchJobs();
  },
};
