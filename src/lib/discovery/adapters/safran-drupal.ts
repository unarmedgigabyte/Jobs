import { sanitizeJobDescription } from "@/lib/job-description";
import type { AtsAdapter, CompanyEntry, FetchResult, JobAdapter, JobFilter, RawJob } from "../types";
import { ATS_MAX_CONCURRENCY, atsFetch, mapWithConcurrency } from "./ats-http";

// Safran's careers site (safran-group.com/jobs) is NOT on Greenhouse,
// Lever, or Workday — it's a custom career board built on Drupal 10
// (confirmed by fetching the live page and reading its own
// meta-Generator tag). No JSON API, but it's server-rendered HTML
// (not a JS single-page app), so a plain HTTP fetch + parse works —
// no headless browser needed.

const DEFAULT_BASE = "https://www.safran-group.com";
const MAX_PAGES = 40; // ~480 postings at 12/page — a safety cap, not a real limit

export interface SafranAdapterConfig {
  id?: string;
  name?: string;
  sector?: string;
  country?: string;
  baseUrl?: string;
}

export class SafranDrupalJobAdapter implements JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  readonly baseUrl: string;

  constructor(config?: SafranAdapterConfig) {
    this.id = config?.id ?? "safran";
    this.name = config?.name ?? "Safran";
    this.sector = config?.sector ?? "Aerospace";
    this.country = config?.country ?? "Mexico";
    this.baseUrl = config?.baseUrl ?? DEFAULT_BASE;
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    const jobs: RawJob[] = [];
    const seen = new Set<string>();
    const countryTarget = (filter?.country || filter?.location || this.country || "mexico").toLowerCase();
    const pageCap = filter?.limit ? Math.min(Math.ceil(filter.limit / 10), MAX_PAGES) : MAX_PAGES;

    for (let page = 0; page < pageCap; page++) {
      try {
        const res = await atsFetch(filter?.fetchImpl, `${this.baseUrl}/jobs?page=${page}`, {
          headers: { "user-agent": "flowfru-discovery/0.1" },
        });
        if (!res.ok) return { status: "error", message: `HTTP ${res.status} on page ${page}` };
        const html = await res.text();

        // Matches <a href="https://www.safran-group.com/jobs/{country}/...">Title</a>
        const linkPattern =
          /<a href="(https:\/\/www\.safran-group\.com\/jobs\/([^"#/]+)\/[^"#]+)"[^>]*>([^<]+)<\/a>/g;
        let match: RegExpExecArray | null;
        let foundOnThisPage = false;

        while ((match = linkPattern.exec(html)) !== null) {
          const [, url, countrySlug, titleRaw] = match;
          if (countryTarget && !countrySlug.toLowerCase().includes(countryTarget) && !url.toLowerCase().includes(countryTarget)) {
            continue;
          }

          foundOnThisPage = true;
          if (seen.has(url)) continue;
          seen.add(url);

          const title = titleRaw.trim();
          if (filter?.title && !title.toLowerCase().includes(filter.title.toLowerCase())) {
            continue;
          }

          const idMatch = url.match(/-(\d+)$/);
          jobs.push({
            id: idMatch ? idMatch[1] : url,
            title,
            company: this.name,
            location: countrySlug ? countrySlug.charAt(0).toUpperCase() + countrySlug.slice(1) : this.country,
            url,
            departments: [],
            postedAt: null,
            content: null,
            sector: this.sector,
            country: this.country,
          });

          if (filter?.limit && jobs.length >= filter.limit) break;
        }

        if (filter?.limit && jobs.length >= filter.limit) break;
        if (!foundOnThisPage && page > 0) break;
      } catch (err) {
        return { status: "error", message: (err as Error).message };
      }
    }

    const maybeJobs = await mapWithConcurrency(
      jobs,
      ATS_MAX_CONCURRENCY,
      async (job): Promise<RawJob | null> => {
        try {
          const detailRes = await atsFetch(filter?.fetchImpl, job.url, {
            headers: { "user-agent": "flowfru-discovery/0.1" },
          });
          if (!detailRes.ok) return null;
          const detailHtml = await detailRes.text();
          const containerMatch =
            detailHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ??
            detailHtml.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ??
            detailHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
          const contentHtml = (containerMatch?.[1] ?? detailHtml).trim();
          const plainText = sanitizeJobDescription(contentHtml);
          if (plainText.length < 20) return null;
          return { ...job, content: contentHtml };
        } catch {
          return null;
        }
      }
    );

    return { status: "ok", jobs: maybeJobs.filter((j): j is RawJob => j !== null) };
  }
}

export function createSafranAdapter(config?: SafranAdapterConfig): JobAdapter {
  return new SafranDrupalJobAdapter(config);
}

// Legacy AtsAdapter compatibility
export const safranDrupalAdapter: AtsAdapter = {
  name: "safran-drupal",
  async fetchJobs(config: CompanyEntry): Promise<FetchResult> {
    const adapter = new SafranDrupalJobAdapter({
      id: config.company.toLowerCase().replace(/\s+/g, "-"),
      name: config.company,
      sector: config.sector,
      country: config.country,
    });
    return adapter.fetchJobs();
  },
};

