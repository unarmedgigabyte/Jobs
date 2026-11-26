import type { AtsAdapter, CompanyEntry, FetchResult, JobAdapter, JobFilter, RawJob } from "../types";
import { ATS_MAX_PAGES, atsFetch, matchesAtsLocationFilter } from "./ats-http";

// Lever's public postings API — no auth, no API key. Confirmed working
// pattern: GET /v0/postings/{site}?mode=json&limit=100&skip={n},
// paginated with skip/limit. `params.site` is the site name from
// jobs.lever.co/{site}.

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  createdAt?: number;
  categories?: {
    location?: string;
    team?: string;
    department?: string;
    allLocations?: string[];
  };
  description?: string;
  descriptionBody?: string;
  lists?: { text: string; content: string }[];
}

const PAGE_SIZE = 100;

function toIso(ms: number | undefined): string | null {
  return typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function buildContent(p: LeverPosting): string | null {
  const parts: string[] = [];
  if (p.description) parts.push(p.description);
  else if (p.descriptionBody) parts.push(p.descriptionBody);
  for (const l of p.lists ?? []) parts.push(`<h3>${l.text}</h3><ul>${l.content}</ul>`);
  const html = parts.filter(Boolean).join("\n");
  return html || null;
}

export interface LeverAdapterConfig {
  id: string;
  name: string;
  sector: string;
  country?: string;
  site: string;
}

export class LeverJobAdapter implements JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  readonly layer = 4 as const;
  readonly site: string;

  constructor(config: LeverAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.sector = config.sector;
    this.country = config.country ?? "Global";
    this.site = config.site;
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    if (!this.site) return { status: "error", message: "missing site" };

    const jobs: RawJob[] = [];
    const titleNeedle = filter?.title?.toLowerCase();
    try {
      for (let page = 0; page < ATS_MAX_PAGES; page += 1) {
        const skip = page * PAGE_SIZE;
        const url = `https://api.lever.co/v0/postings/${encodeURIComponent(this.site)}?mode=json&limit=${PAGE_SIZE}&skip=${skip}`;
        const res = await atsFetch(filter?.fetchImpl, url, {
          headers: { accept: "application/json", "user-agent": "flowfru-discovery/0.1" },
        });
        if (res.status === 404) return { status: "gone" };
        if (!res.ok) return { status: "error", message: `HTTP ${res.status}` };

        const body = (await res.json()) as unknown;
        if (!Array.isArray(body)) {
          return { status: "error", message: "unexpected response shape" };
        }

        // Filter first, then apply the limit, so matching roles on later pages are kept.
        for (const p of body as LeverPosting[]) {
          const cats = p.categories ?? {};
          const departments = [cats.department, cats.team].filter((x): x is string => !!x);
          const location = cats.allLocations?.length ? cats.allLocations.join("; ") : (cats.location ?? null);
          if (
            !matchesAtsLocationFilter({
              filterLocation: filter?.location,
              locationText: location,
              title: p.text,
              url: p.hostedUrl,
            })
          ) {
            continue;
          }
          if (titleNeedle && !p.text.toLowerCase().includes(titleNeedle)) continue;
          jobs.push({
            id: p.id,
            title: p.text,
            company: this.name,
            location,
            url: p.hostedUrl,
            departments,
            postedAt: toIso(p.createdAt),
            content: buildContent(p),
            sector: this.sector,
            country: this.country,
          });
        }
        if (body.length < PAGE_SIZE || (filter?.limit && jobs.length >= filter.limit)) break;
      }

      if (filter?.limit) jobs.length = Math.min(jobs.length, filter.limit);

      return { status: "ok", jobs };
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }
  }
}

export function createLeverAdapter(config: LeverAdapterConfig): JobAdapter {
  return new LeverJobAdapter(config);
}

// Legacy AtsAdapter compatibility
export const leverAdapter: AtsAdapter = {
  name: "lever",
  async fetchJobs(config: CompanyEntry): Promise<FetchResult> {
    const site = config.params.site;
    if (!site) return { status: "error", message: "missing params.site" };

    const adapter = new LeverJobAdapter({
      id: config.company.toLowerCase().replace(/\s+/g, "-"),
      name: config.company,
      sector: config.sector || "General",
      country: config.country || "Global",
      site,
    });
    return adapter.fetchJobs();
  },
};

