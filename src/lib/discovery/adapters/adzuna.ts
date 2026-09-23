import type { JobAdapter, JobFilter, FetchResult, RawJob } from "../types";

export interface AdzunaAdapterConfig {
  id?: string;
  appId?: string;
  appKey?: string;
  country?: string;
  sector?: string;
}

export class AdzunaJobAdapter implements JobAdapter {
  readonly id: string;
  readonly name = "Adzuna";
  readonly sector: string;
  readonly country: string;
  private readonly appId?: string;
  private readonly appKey?: string;

  constructor(config: AdzunaAdapterConfig = {}) {
    this.id = config.id ?? "adzuna-mx";
    this.sector = config.sector ?? "General";
    this.country = config.country ?? "Mexico";
    this.appId = config.appId ?? process.env.ADZUNA_APP_ID;
    this.appKey = config.appKey ?? process.env.ADZUNA_APP_KEY;
  }

  async fetchJobs(filter: JobFilter = {}): Promise<FetchResult> {
    if (!this.appId || !this.appKey) return { status: "error", message: "Adzuna credentials not configured" };
    const page = 1;
    const query = encodeURIComponent(filter.query || filter.title || "engineering");
    const endpoint = `https://api.adzuna.com/v1/api/jobs/${this.country === "Mexico" ? "mx" : this.country.toLowerCase()}/search/${page}?app_id=${encodeURIComponent(this.appId)}&app_key=${encodeURIComponent(this.appKey)}&results_per_page=${Math.min(filter.limit ?? 50, 100)}&what=${query}`;
    try {
      const response = await fetch(endpoint, { headers: { accept: "application/json", "user-agent": "needjob-discovery/1.0" } });
      if (!response.ok) return { status: "error", message: `HTTP ${response.status}` };
      const payload = (await response.json()) as { results?: Array<{ id?: string | number; title?: string; company?: { display_name?: string }; location?: { display_name?: string }; redirect_url?: string; created?: string; description?: string }> };
      const jobs: RawJob[] = (payload.results ?? []).map((job) => ({
        id: String(job.id ?? job.redirect_url),
        title: job.title ?? "Engineering role",
        company: job.company?.display_name ?? "Unknown company",
        location: job.location?.display_name ?? null,
        url: job.redirect_url ?? "",
        departments: [],
        postedAt: job.created ?? null,
        content: job.description ?? null,
        sector: this.sector,
        country: this.country,
      }));
      return { status: "ok", jobs };
    } catch (error) {
      return { status: "error", message: (error as Error).message };
    }
  }
}

export function createAdzunaAdapter(config?: AdzunaAdapterConfig): JobAdapter {
  return new AdzunaJobAdapter(config);
}
