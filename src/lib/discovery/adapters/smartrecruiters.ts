import type { WorkplaceType } from "@/lib/db-types";
import type { AtsAdapter, CompanyEntry, FetchResult, JobAdapter, JobFilter, RawJob } from "../types";
import { parsePostedDateToIso } from "../normalize";
import {
  ATS_MAX_CONCURRENCY,
  ATS_MAX_PAGES,
  atsFetch,
  mapWithConcurrency,
  matchesAtsLocationFilter,
} from "./ats-http";

// SmartRecruiters public zero-auth postings API:
// List:   GET https://api.smartrecruiters.com/v1/companies/{companyId}/postings?limit=100&offset={n}
// Detail: GET https://api.smartrecruiters.com/v1/companies/{companyId}/postings/{id}

const PAGE_SIZE = 100;

interface SrLocation {
  fullLocation?: string;
  city?: string;
  region?: string;
  country?: string;
  remote?: boolean;
  hybrid?: boolean;
}

interface SrPosting {
  id: string;
  name: string;
  company?: { identifier?: string; name?: string };
  releasedDate?: string | null;
  location?: SrLocation | null;
  department?: { id?: string; label?: string } | null;
  typeOfEmployment?: { id?: string; label?: string } | null;
}

interface SrPageResponse {
  offset?: number;
  limit?: number;
  totalFound?: number;
  content?: SrPosting[];
}

interface SrDetailResponse {
  postingUrl?: string;
  releasedDate?: string | null;
  location?: SrLocation | null;
  department?: { label?: string } | null;
  typeOfEmployment?: { label?: string } | null;
  jobAd?: {
    sections?: Record<string, { title?: string; text?: string }>;
  };
}

function formatSrLocation(loc?: SrLocation | null): string | null {
  if (!loc) return null;
  if (loc.fullLocation && loc.fullLocation.trim()) return loc.fullLocation.trim();
  const parts = [loc.city, loc.region, loc.country?.toUpperCase()].filter(Boolean);
  if (parts.length === 0) return loc.remote ? "Remote" : null;
  const joined = parts.join(", ");
  return loc.remote && !/remote/i.test(joined) ? `${joined} (Remote)` : joined;
}

function inferSrWorkplaceType(loc?: SrLocation | null): WorkplaceType | undefined {
  if (!loc) return undefined;
  if (loc.remote === true) return "remote";
  if (loc.hybrid === true) return "hybrid";
  return undefined;
}

function renderSrSections(sections?: Record<string, { title?: string; text?: string }>): string | null {
  if (!sections) return null;
  const html = Object.values(sections)
    .filter((section) => Boolean(section && section.text))
    .map((section) =>
      section.title ? `<h3>${section.title}</h3>\n${section.text}` : String(section.text)
    )
    .join("\n");
  return html || null;
}

export interface SmartRecruitersAdapterConfig {
  id: string;
  name: string;
  sector: string;
  country?: string;
  companyId: string;
}

export class SmartRecruitersJobAdapter implements JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  readonly layer = 4 as const;
  readonly companyId: string;

  constructor(config: SmartRecruitersAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.sector = config.sector;
    this.country = config.country ?? "Global";
    this.companyId = config.companyId;
  }

  async fetchJobs(filter?: JobFilter): Promise<FetchResult> {
    if (!this.companyId) return { status: "error", message: "missing companyId" };

    const base = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(this.companyId)}/postings`;
    const matched: SrPosting[] = [];
    const seenIds = new Set<string>();
    const titleNeedle = filter?.title?.toLowerCase();
    const now = filter?.now ?? new Date();

    try {
      for (let page = 0; page < ATS_MAX_PAGES; page += 1) {
        const offset = page * PAGE_SIZE;
        const res = await atsFetch(
          filter?.fetchImpl,
          `${base}?limit=${PAGE_SIZE}&offset=${offset}`,
          {
            headers: { accept: "application/json", "user-agent": "flowfru-discovery/0.1" },
          }
        );
        if (res.status === 404) return { status: "gone" };
        if (!res.ok) return { status: "error", message: `HTTP ${res.status}` };

        const body = (await res.json()) as SrPageResponse;
        if (!Array.isArray(body.content)) {
          return { status: "error", message: "unexpected response shape" };
        }
        if (body.content.length === 0) break;

        for (const posting of body.content) {
          const id = String(posting.id ?? "").trim();
          if (!id || seenIds.has(id)) continue;
          seenIds.add(id);

          const locationText = formatSrLocation(posting.location);
          const companySlug = posting.company?.identifier || this.companyId;
          const fallbackUrl = `https://jobs.smartrecruiters.com/${encodeURIComponent(companySlug)}/${encodeURIComponent(id)}`;

          if (
            !matchesAtsLocationFilter({
              filterLocation: filter?.location,
              locationText,
              title: posting.name,
              url: fallbackUrl,
            })
          ) {
            continue;
          }
          if (titleNeedle && !posting.name.toLowerCase().includes(titleNeedle)) {
            continue;
          }

          matched.push(posting);
        }

        const total = typeof body.totalFound === "number" ? body.totalFound : offset + body.content.length;
        if (
          offset + PAGE_SIZE >= total ||
          body.content.length < PAGE_SIZE ||
          (filter?.limit && matched.length >= filter.limit)
        ) {
          break;
        }
      }
    } catch (err) {
      return { status: "error", message: (err as Error).message };
    }

    const targetList = filter?.limit ? matched.slice(0, filter.limit) : matched;

    const maybeJobs = await mapWithConcurrency(
      targetList,
      ATS_MAX_CONCURRENCY,
      async (posting): Promise<RawJob | null> => {
        const id = String(posting.id);
        const companySlug = posting.company?.identifier || this.companyId;
        let description: string | null = null;
        let detailUrl: string | null = null;
        let detailReleasedDate: string | null = null;
        let detailLocation: SrLocation | null | undefined;
        let detailDepartment: string | null = null;
        let detailEmploymentType: string | null = null;

        try {
          const detailRes = await atsFetch(
            filter?.fetchImpl,
            `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(companySlug)}/postings/${encodeURIComponent(id)}`,
            {
              headers: { accept: "application/json", "user-agent": "flowfru-discovery/0.1" },
            }
          );
          if (!detailRes.ok) {
            return null;
          }
          const detail = (await detailRes.json()) as SrDetailResponse;
          description = renderSrSections(detail.jobAd?.sections);
          detailUrl = detail.postingUrl ?? null;
          detailReleasedDate = detail.releasedDate ?? null;
          detailLocation = detail.location;
          detailDepartment = detail.department?.label ?? null;
          detailEmploymentType = detail.typeOfEmployment?.label ?? null;
        } catch {
          return null;
        }

        if (!description || !description.trim()) {
          return null;
        }

        const effectiveLocation = detailLocation ?? posting.location;
        const department = detailDepartment ?? posting.department?.label ?? null;

        return {
          id,
          title: posting.name,
          company: this.name,
          location: formatSrLocation(effectiveLocation),
          url:
            detailUrl ||
            `https://jobs.smartrecruiters.com/${encodeURIComponent(companySlug)}/${encodeURIComponent(id)}`,
          departments: department ? [department] : [],
          postedAt: parsePostedDateToIso(detailReleasedDate ?? posting.releasedDate ?? null, now),
          content: description,
          employmentType: detailEmploymentType ?? posting.typeOfEmployment?.label ?? null,
          workplaceType: inferSrWorkplaceType(effectiveLocation),
          sector: this.sector,
          country: this.country,
        };
      }
    );

    const jobs = maybeJobs.filter((j): j is RawJob => j !== null);
    return { status: "ok", jobs };
  }
}

export function createSmartRecruitersAdapter(config: SmartRecruitersAdapterConfig): JobAdapter {
  return new SmartRecruitersJobAdapter(config);
}

// Legacy AtsAdapter compatibility
export const smartRecruitersAdapter: AtsAdapter = {
  name: "smartrecruiters",
  async fetchJobs(config: CompanyEntry): Promise<FetchResult> {
    const companyId = config.params.companyId || config.params.slug;
    if (!companyId) return { status: "error", message: "missing params.companyId" };
    return new SmartRecruitersJobAdapter({
      id: config.company.toLowerCase().replace(/\s+/g, "-"),
      name: config.company,
      sector: config.sector || "General",
      country: config.country || "Global",
      companyId,
    }).fetchJobs();
  },
};
