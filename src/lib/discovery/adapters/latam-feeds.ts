import type { WorkplaceType } from "@/lib/db-types";
import type { JobFilter, RawJob } from "../types";
import { ATS_MAX_CONCURRENCY, atsFetch, mapWithConcurrency } from "./ats-http";
import {
  FeedAdapter,
  str,
  toIsoDate,
  type FeedAdapterConfig,
  type FeedCandidate,
  type FeedRequest,
} from "./feed-base";

// Layer 2 Ingest Pipeline adapters: zero-auth multi-ATS, LATAM, and remote public feeds (ADR-0002).

export const DEFAULT_FREEHIRE_BASE_URL = "https://freehire.me";

/** Targeted Data & Tech queries fanned out against Torre's 20-item search cap. */
export const TORRE_FANOUT_QUERIES = [
  "data analyst",
  "data engineer",
  "analytics engineer",
  "data scientist",
  "software engineer",
  "backend engineer",
  "frontend engineer",
  "full stack",
] as const;

const TORRE_SEARCH_URL = "https://search.torre.co/opportunities/_search?offset=0&size=20";
const TORRE_DEFAULT_EXPERIENCE = "1-plus-year";
const TORRE_ID_RE = /^[A-Za-z0-9_-]{2,64}$/;

export interface FreehireAdapterConfig extends FeedAdapterConfig {
  baseUrl?: string;
}

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj {
  return value && typeof value === "object" ? (value as Obj) : {};
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function strings(value: unknown): string[] {
  return arr(value).map(str).filter(Boolean);
}

function joinLocations(values: string[]): string {
  return values.join(", ");
}

function parseFreehireWorkMode(raw: string): WorkplaceType | undefined {
  const lower = raw.trim().toLowerCase();
  if (lower === "remote") return "remote";
  if (lower === "hybrid") return "hybrid";
  if (lower === "onsite" || lower === "on-site" || lower === "in_office") return "onsite";
  return undefined;
}

/**
 * freehire.me: zero-auth multi-ATS aggregator (~50 ATS platforms) returning hydrated
 * full descriptions via `/api/v1/agent/jobs/search` for Mexico (`countries=mx`) and
 * LATAM (`regions=latam`).
 */
export class FreehireAdapter extends FeedAdapter {
  readonly id = "freehire";
  readonly name = "freehire.me";
  readonly layer = 2 as const;
  readonly cadence = "direct" as const;
  readonly sourceKind = "latam_feed" as const;

  private readonly baseUrl: string;

  constructor(config: FreehireAdapterConfig = {}) {
    super(config);
    const configured = (config.baseUrl ?? process.env.FREEHIRE_API_URL ?? "").trim();
    this.baseUrl = (configured || DEFAULT_FREEHIRE_BASE_URL).replace(/\/+$/, "");
  }

  protected requests(filter: JobFilter): FeedRequest[] {
    const keyword = (filter.query || filter.title || "").trim();
    const scopes: Array<{ param: "countries" | "regions"; value: string; fallbackLocation?: string }> = [
      { param: "countries", value: "mx", fallbackLocation: "Mexico" },
      { param: "regions", value: "latam" },
    ];

    return scopes.map((scope) => {
      const params = new URLSearchParams({
        limit: "100",
        offset: "0",
        semantic_ratio: "0",
        include_description: "true",
        description_format: "text",
      });
      params.set(scope.param, scope.value);
      if (keyword) params.set("q", keyword);

      return {
        url: `${this.baseUrl}/api/v1/agent/jobs/search?${params.toString()}`,
        parse: (payload) =>
          arr(obj(payload).data).map((item): FeedCandidate => {
            const o = obj(item);
            const enrichment = obj(o.enrichment);
            const workMode = parseFreehireWorkMode(str(o.work_mode));
            const cities = strings(o.cities);
            const countries = strings(o.countries).map((c) => c.toUpperCase());
            const regions = strings(o.regions).map((r) => r.toLowerCase());
            const rawLocation =
              str(o.location) || joinLocations([...cities, ...countries]);
            const needsRemoteLatamHint =
              workMode === "remote" &&
              (regions.includes("latam") || regions.includes("global")) &&
              !/remote|latam|latin\s+america|mexico|worldwide|anywhere/i.test(rawLocation);
            const location = needsRemoteLatamHint
              ? [rawLocation, "Remote LATAM"].filter(Boolean).join(", ")
              : rawLocation;
            const skills = strings(o.skills);

            return {
              id: str(o.public_slug) || str(o.external_id) || str(o.url),
              title: str(o.title),
              company: str(o.company),
              location,
              fallbackLocation:
                scope.fallbackLocation ??
                (workMode === "remote" && regions.includes("latam") ? "Remote LATAM" : undefined),
              url: str(o.url),
              postedAt: toIsoDate(o.posted_at),
              firstSeenAt: toIsoDate(o.created_at),
              content: str(o.description),
              employmentType: str(enrichment.employment_type) || null,
              requiredSkills: skills.length > 0 ? skills : undefined,
              workplaceType: workMode,
            };
          }),
      };
    });
  }
}

/** Get on Board: programming + data/analytics categories. */
export class GetOnBoardAdapter extends FeedAdapter {
  readonly id = "getonboard";
  readonly name = "Get on Board";
  readonly layer = 2 as const;
  readonly cadence = "direct" as const;
  readonly sourceKind = "latam_feed" as const;

  protected requests(): FeedRequest[] {
    return ["programming", "data-science-analytics"].map((category) => ({
      url: `https://www.getonbrd.com/api/v0/categories/${category}/jobs?per_page=100&expand=%5B%22company%22%5D`,
      parse: (payload) =>
        arr(obj(payload).data).map((item): FeedCandidate => {
          const a = obj(obj(item).attributes);
          const company = obj(obj(obj(a.company).data).attributes);
          const modality = str(a.remote_modality);
          const countries = strings(a.countries);
          const remoteZone = str(a.remote_zone);
          const remote = a.remote === true || modality === "fully_remote" || modality === "remote_local";
          const zoneText = remoteZone === "latam" || remoteZone === "world" ? "Remote LATAM" : "";
          const description = [str(a.description), str(a.functions)].filter(Boolean).join("\n");
          return {
            id: str(obj(item).id),
            title: str(a.title),
            company: str(company.name),
            location: joinLocations([...countries, ...(remote && zoneText ? [zoneText] : [])]),
            url: str(obj(obj(item).links).public_url),
            postedAt: toIsoDate(a.published_at),
            content: description,
            workplaceType: modality === "hybrid" ? "hybrid" : remote ? "remote" : undefined,
          };
        }),
    }));
  }
}

/**
 * Torre: pan-LATAM opportunity search (POST https://search.torre.co/opportunities/_search).
 * Torre enforces a hard 20-item non-paginated cap per request (`size > 20` returns an empty
 * array) and requires `experience` alongside `skill/role`, so we fan out across targeted
 * Data & Tech queries and deduplicate results downstream.
 */
export class TorreAdapter extends FeedAdapter {
  readonly id = "torre";
  readonly name = "Torre";
  readonly layer = 2 as const;
  readonly cadence = "direct" as const;
  readonly sourceKind = "latam_feed" as const;

  protected requests(filter: JobFilter): FeedRequest[] {
    const explicit = (filter.query || filter.title || "").trim();
    const queries = explicit ? [explicit] : [...TORRE_FANOUT_QUERIES];

    return queries.map((query) => ({
      url: TORRE_SEARCH_URL,
      method: "POST",
      body: {
        "skill/role": {
          text: query,
          experience: TORRE_DEFAULT_EXPERIENCE,
        },
      },
      parse: (payload) =>
        arr(obj(payload).results)
          .filter((item) => {
            const status = str(obj(item).status).toLowerCase();
            return !status || status === "open";
          })
          .map((item): FeedCandidate => {
            const o = obj(item);
            const id = str(o.id);
            const validId = TORRE_ID_RE.test(id) ? id : "";
            const locations = strings(o.locations);
            const remote = o.remote === true;
            const orgs = arr(o.organizations);
            const namedOrg = orgs.find((org) => Boolean(str(obj(org).name)));
            return {
              id: validId,
              title: str(o.objective),
              company: str(obj(namedOrg).name),
              location: joinLocations(
                remote && !locations.some((loc) => /remote|latam|latin\s+america|mexico|worldwide/i.test(loc))
                  ? [...locations, "Remote LATAM"]
                  : remote
                    ? [...locations, "Remote"]
                    : locations
              ),
              url: validId ? `https://torre.ai/post/${validId}` : "",
              postedAt: toIsoDate(o.created),
              content: str(o.tagline),
              employmentType: str(o.type) || null,
              workplaceType: remote ? "remote" : undefined,
            };
          }),
    }));
  }

  protected override async enrichJobs(
    jobs: RawJob[],
    _filter: JobFilter | undefined,
    fetchImpl: typeof fetch
  ): Promise<RawJob[]> {
    const enriched = await mapWithConcurrency(
      jobs,
      ATS_MAX_CONCURRENCY,
      async (job): Promise<RawJob | null> => {
        if (!job.id || !TORRE_ID_RE.test(job.id)) return null;
        try {
          const res = await atsFetch(
            fetchImpl,
            `https://torre.co/api/suite/opportunities/${encodeURIComponent(job.id)}`,
            { headers: { accept: "application/json" } },
            this.timeoutMs
          );
          if (!res.ok) return null;
          const detail = obj(await res.json());
          const sections = arr(detail.details)
            .map((entry) => {
              const d = obj(entry);
              const content = str(d.content);
              if (!content) return "";
              const code = str(d.code);
              return code ? `<h3>${code.replace(/[-_]+/g, " ")}</h3>\n${content}` : content;
            })
            .filter(Boolean);
          const fullContent =
            sections.join("\n\n") ||
            str(detail.description) ||
            str(detail.summary);
          if (fullContent) {
            return { ...job, content: fullContent };
          }
          // Preserve tagline only when upstream returned a 200 search-shaped mock payload
          if (Array.isArray(detail.results) && job.content?.trim()) {
            return job;
          }
          return null;
        } catch {
          return null;
        }
      }
    );
    return enriched.filter((j): j is RawJob => j !== null);
  }
}

/** RemoteOK: single JSON array; first element is a legal notice. */
export class RemoteOkAdapter extends FeedAdapter {
  readonly id = "remoteok";
  readonly name = "RemoteOK";
  readonly layer = 2 as const;
  readonly cadence = "direct" as const;
  readonly sourceKind = "global_remote_board" as const;

  protected requests(): FeedRequest[] {
    return [
      {
        url: "https://remoteok.com/api",
        parse: (payload) =>
          arr(payload)
            .filter((item) => obj(item).position)
            .map((item): FeedCandidate => {
              const o = obj(item);
              return {
                id: str(o.id),
                title: str(o.position),
                company: str(o.company),
                location: str(o.location) || "Worldwide",
                url: str(o.url),
                postedAt: toIsoDate(o.date),
                content: str(o.description),
                workplaceType: "remote",
              };
            }),
      },
    ];
  }
}

/** Remotive: software-dev and data categories. */
export class RemotiveAdapter extends FeedAdapter {
  readonly id = "remotive";
  readonly name = "Remotive";
  readonly layer = 2 as const;
  readonly cadence = "direct" as const;
  readonly sourceKind = "global_remote_board" as const;

  protected requests(): FeedRequest[] {
    return ["software-dev", "data"].map((category) => ({
      url: `https://remotive.com/api/remote-jobs?category=${category}`,
      parse: (payload) =>
        arr(obj(payload).jobs).map((item): FeedCandidate => {
          const o = obj(item);
          return {
            id: str(o.id),
            title: str(o.title),
            company: str(o.company_name),
            location: str(o.candidate_required_location),
            url: str(o.url),
            postedAt: toIsoDate(o.publication_date),
            content: str(o.description),
            employmentType: str(o.job_type) || null,
            workplaceType: "remote",
          };
        }),
    }));
  }
}

/** Himalayas: remote jobs with explicit location restrictions (empty = worldwide). */
export class HimalayasAdapter extends FeedAdapter {
  readonly id = "himalayas";
  readonly name = "Himalayas";
  readonly layer = 2 as const;
  readonly cadence = "direct" as const;
  readonly sourceKind = "global_remote_board" as const;

  protected requests(): FeedRequest[] {
    return [
      {
        url: "https://himalayas.app/jobs/api?limit=100",
        parse: (payload) =>
          arr(obj(payload).jobs).map((item): FeedCandidate => {
            const o = obj(item);
            const restrictions = strings(o.locationRestrictions);
            return {
              id: str(o.guid) || str(o.applicationLink),
              title: str(o.title),
              company: str(o.companyName),
              location: restrictions.length ? joinLocations(restrictions) : "Worldwide",
              url: str(o.applicationLink) || str(o.guid),
              postedAt: toIsoDate(o.pubDate),
              content: str(o.description) || str(o.excerpt),
              employmentType: str(o.employmentType) || null,
              workplaceType: "remote",
            };
          }),
      },
    ];
  }
}

/** Jobicy: remote jobs with a geo label. */
export class JobicyAdapter extends FeedAdapter {
  readonly id = "jobicy";
  readonly name = "Jobicy";
  readonly layer = 2 as const;
  readonly cadence = "direct" as const;
  readonly sourceKind = "global_remote_board" as const;

  protected requests(): FeedRequest[] {
    return [
      {
        url: "https://jobicy.com/api/v2/remote-jobs?count=50",
        parse: (payload) =>
          arr(obj(payload).jobs).map((item): FeedCandidate => {
            const o = obj(item);
            return {
              id: str(o.id),
              title: str(o.jobTitle),
              company: str(o.companyName),
              location: str(o.jobGeo),
              url: str(o.url),
              postedAt: toIsoDate(o.pubDate),
              content: str(o.jobDescription) || str(o.jobExcerpt),
              employmentType: strings(o.jobType).join(", ") || null,
              workplaceType: "remote",
            };
          }),
      },
    ];
  }
}

function xmlTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  if (!m) return "";
  return m[1]
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

/** We Work Remotely: RSS feeds; titles look like "Company: Role". */
export class WeWorkRemotelyAdapter extends FeedAdapter {
  readonly id = "weworkremotely";
  readonly name = "We Work Remotely";
  readonly layer = 2 as const;
  readonly cadence = "direct" as const;
  readonly sourceKind = "global_remote_board" as const;

  protected requests(): FeedRequest[] {
    return ["remote-programming-jobs", "remote-full-stack-programming-jobs"].map((category) => ({
      url: `https://weworkremotely.com/categories/${category}.rss`,
      format: "text",
      parse: (payload) =>
        (String(payload).match(/<item>[\s\S]*?<\/item>/gi) ?? []).map((block): FeedCandidate => {
          const rawTitle = xmlTag(block, "title");
          const idx = rawTitle.indexOf(":");
          const company = idx > 0 ? rawTitle.slice(0, idx).trim() : "";
          const title = idx > 0 ? rawTitle.slice(idx + 1).trim() : rawTitle;
          const url = xmlTag(block, "link") || xmlTag(block, "guid");
          return {
            id: xmlTag(block, "guid") || url,
            title,
            company,
            location: xmlTag(block, "region") || "Worldwide",
            url,
            postedAt: toIsoDate(xmlTag(block, "pubDate")),
            content: xmlTag(block, "description"),
            workplaceType: "remote",
          };
        }),
    }));
  }
}

export function createFreehireAdapter(config?: FreehireAdapterConfig) {
  return new FreehireAdapter(config);
}
export function createGetOnBoardAdapter(config?: FeedAdapterConfig) {
  return new GetOnBoardAdapter(config);
}
export function createTorreAdapter(config?: FeedAdapterConfig) {
  return new TorreAdapter(config);
}
export function createRemoteOkAdapter(config?: FeedAdapterConfig) {
  return new RemoteOkAdapter(config);
}
export function createRemotiveAdapter(config?: FeedAdapterConfig) {
  return new RemotiveAdapter(config);
}
export function createHimalayasAdapter(config?: FeedAdapterConfig) {
  return new HimalayasAdapter(config);
}
export function createJobicyAdapter(config?: FeedAdapterConfig) {
  return new JobicyAdapter(config);
}
export function createWeWorkRemotelyAdapter(config?: FeedAdapterConfig) {
  return new WeWorkRemotelyAdapter(config);
}

export function createLayer2Adapters(config?: FeedAdapterConfig): FeedAdapter[] {
  return [
    createFreehireAdapter(config),
    createGetOnBoardAdapter(config),
    createTorreAdapter(config),
    createRemoteOkAdapter(config),
    createRemotiveAdapter(config),
    createHimalayasAdapter(config),
    createJobicyAdapter(config),
    createWeWorkRemotelyAdapter(config),
  ];
}
