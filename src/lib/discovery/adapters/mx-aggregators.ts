import {
  FeedAdapter,
  str,
  toIsoDate,
  type FeedAdapterConfig,
  type FeedCandidate,
  type FeedRequest,
} from "./feed-base";
import { selectPreferredApplyUrl, type ApplyOptionInput } from "../source-classification";
import type { JobFilter, JobSourceKind } from "../types";

// Layer 3 Ingest Pipeline adapters: broad Mexico aggregators & optional direct-ATS
// free-tier APIs (ADR-0002). Each provider activates only when its API key env var
// is present and enforces strict per-run query budgets so daily runs stay inside
// free monthly tiers (<=150 calls/month, $0 cost).

export const MAX_MONTHLY_FREE_API_CALLS = 150;
export const DAILY_RUNS_PER_MONTH = 30;
/** Hard ceiling of 5 queries per daily run (= 150 calls/month max). */
export const MAX_LAYER3_QUERIES_PER_RUN = Math.floor(
  MAX_MONTHLY_FREE_API_CALLS / DAILY_RUNS_PER_MONTH
);
/** Default daily query budget (2 calls/run = 60 calls/month, strictly $0). */
export const DEFAULT_LAYER3_QUERIES_PER_RUN = 2;

export const DEFAULT_FANTASTIC_JOBS_HOST = "active-jobs-db.p.rapidapi.com";
export const DEFAULT_FANTASTIC_JOBS_BASE_URL = `https://${DEFAULT_FANTASTIC_JOBS_HOST}/active-ats-7d`;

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

const DEFAULT_QUERIES = [
  "data analyst",
  "software engineer",
  "data engineer",
  "analytics engineer",
  "backend engineer",
];

export function clampLayer3QueryBudget(raw?: number | null): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_LAYER3_QUERIES_PER_RUN;
  }
  return Math.min(MAX_LAYER3_QUERIES_PER_RUN, Math.max(1, Math.trunc(raw)));
}

function parseApplyOptions(raw: unknown): ApplyOptionInput[] {
  return arr(raw).map((opt) => {
    const o = obj(opt);
    return {
      title: str(o.title) || str(o.publisher) || null,
      link: str(o.link) || str(o.apply_link) || null,
    };
  });
}

export interface Layer3AdapterConfig extends FeedAdapterConfig {
  env?: Record<string, string | undefined>;
  /** Optional per-run query budget override (clamped to 1..MAX_LAYER3_QUERIES_PER_RUN). */
  maxQueriesPerRun?: number;
  /** Optional base URL override for Fantastic.jobs (useful in tests or alternate endpoints). */
  baseUrl?: string;
}

abstract class KeyedAggregatorAdapter extends FeedAdapter {
  readonly layer = 3 as const;
  readonly cadence = "quota" as const;
  readonly sourceKind: JobSourceKind = "mx_aggregator";
  protected readonly env: Record<string, string | undefined>;
  protected readonly maxQueriesPerRun: number;

  constructor(config: Layer3AdapterConfig = {}) {
    super(config);
    this.env = config.env ?? process.env;
    this.maxQueriesPerRun = clampLayer3QueryBudget(config.maxQueriesPerRun);
  }

  protected env_(name: string): string {
    return (this.env[name] ?? "").trim();
  }

  protected queriesFor(filter: JobFilter): string[] {
    const budget = clampLayer3QueryBudget(filter.maxQueries ?? this.maxQueriesPerRun);
    const explicit = (filter.query || filter.title || "").trim();
    const candidates = explicit ? [explicit] : DEFAULT_QUERIES;
    return candidates.slice(0, budget);
  }
}

/** Adzuna Mexico (country=mx). Adzuna only accepts credentials as query params. */
export class AdzunaMxAdapter extends KeyedAggregatorAdapter {
  readonly id = "adzuna-mx";
  readonly name = "Adzuna Mexico";

  get enabled(): boolean {
    return Boolean(this.env_("ADZUNA_APP_ID") && this.env_("ADZUNA_APP_KEY"));
  }

  protected requests(filter: JobFilter): FeedRequest[] {
    return this.queriesFor(filter).map((what) => {
      const params = new URLSearchParams({
        app_id: this.env_("ADZUNA_APP_ID"),
        app_key: this.env_("ADZUNA_APP_KEY"),
        results_per_page: "50",
        what,
      });
      return {
        url: `https://api.adzuna.com/v1/api/jobs/mx/search/1?${params.toString()}`,
        parse: (payload) =>
          arr(obj(payload).results).map((item): FeedCandidate => {
            const o = obj(item);
            return {
              id: str(o.id),
              title: str(o.title),
              company: str(obj(o.company).display_name),
              location: str(obj(o.location).display_name),
              fallbackLocation: "Mexico",
              url: str(o.redirect_url),
              postedAt: toIsoDate(o.created),
              content: str(o.description),
              employmentType: str(o.contract_time) || null,
            };
          }),
      };
    });
  }
}

/** Jooble Mexico. Jooble's API embeds the key in the URL path. */
export class JoobleMxAdapter extends KeyedAggregatorAdapter {
  readonly id = "jooble-mx";
  readonly name = "Jooble Mexico";

  get enabled(): boolean {
    return Boolean(this.env_("JOOBLE_API_KEY"));
  }

  protected requests(filter: JobFilter): FeedRequest[] {
    return this.queriesFor(filter).map((keywords) => ({
      url: `https://jooble.org/api/${encodeURIComponent(this.env_("JOOBLE_API_KEY"))}`,
      method: "POST",
      body: { keywords, location: "Mexico" },
      parse: (payload) =>
        arr(obj(payload).jobs).map((item): FeedCandidate => {
          const o = obj(item);
          return {
            id: str(o.id) || str(o.link),
            title: str(o.title),
            company: str(o.company),
            location: str(o.location),
            fallbackLocation: "Mexico",
            url: str(o.link),
            postedAt: toIsoDate(o.updated),
            content: str(o.snippet),
            employmentType: str(o.type) || null,
          };
        }),
    }));
  }
}

/**
 * Google Jobs via JSearch (RapidAPI, key sent as a header) when JSEARCH_API_KEY is set,
 * otherwise SerpApi (key as query param, the only mode it supports) when SERPAPI_API_KEY is set.
 * Inspects all `apply_options` and prefers direct employer/ATS domains over middleman aggregators.
 */
export class GoogleJobsMxAdapter extends KeyedAggregatorAdapter {
  readonly id = "google-jobs-mx";
  readonly name = "Google Jobs Mexico";

  get enabled(): boolean {
    return Boolean(this.env_("JSEARCH_API_KEY") || this.env_("SERPAPI_API_KEY"));
  }

  protected requests(filter: JobFilter): FeedRequest[] {
    const jsearchKey = this.env_("JSEARCH_API_KEY");
    return this.queriesFor(filter).map((query) => {
      if (jsearchKey) {
        const params = new URLSearchParams({
          query: `${query} in Mexico`,
          country: "mx",
          num_pages: "1",
        });
        return {
          url: `https://jsearch.p.rapidapi.com/search?${params.toString()}`,
          headers: {
            "X-RapidAPI-Key": jsearchKey,
            "X-RapidAPI-Host": "jsearch.p.rapidapi.com",
          },
          parse: (payload) =>
            arr(obj(payload).data).map((item): FeedCandidate => {
              const o = obj(item);
              const company = str(o.employer_name);
              const place = [str(o.job_city), str(o.job_state), str(o.job_country)]
                .filter(Boolean)
                .join(", ");
              const applyOptions = parseApplyOptions(o.apply_options);
              const preferredUrl = selectPreferredApplyUrl(applyOptions, {
                companyName: company,
                fallbackUrl: str(o.job_apply_link),
              });
              return {
                id: str(o.job_id),
                title: str(o.job_title),
                company,
                location: place,
                fallbackLocation: "Mexico",
                url: preferredUrl,
                postedAt: toIsoDate(o.job_posted_at_datetime_utc),
                content: str(o.job_description),
                employmentType: str(o.job_employment_type) || null,
                workplaceType: o.job_is_remote === true ? "remote" : undefined,
              };
            }),
        };
      }
      const params = new URLSearchParams({
        engine: "google_jobs",
        q: `${query} Mexico`,
        gl: "mx",
        hl: "es",
        api_key: this.env_("SERPAPI_API_KEY"),
      });
      return {
        url: `https://serpapi.com/search.json?${params.toString()}`,
        parse: (payload) =>
          arr(obj(payload).jobs_results).map((item): FeedCandidate => {
            const o = obj(item);
            const ext = obj(o.detected_extensions);
            const company = str(o.company_name);
            const applyOptions = parseApplyOptions(o.apply_options);
            const preferredUrl = selectPreferredApplyUrl(applyOptions, {
              companyName: company,
              fallbackUrl: str(o.share_link),
            });
            return {
              id: str(o.job_id),
              title: str(o.title),
              company,
              location: str(o.location),
              fallbackLocation: "Mexico",
              url: preferredUrl,
              postedAt: null,
              content: str(o.description),
              employmentType: str(ext.schedule_type) || null,
              workplaceType: ext.work_from_home === true ? "remote" : undefined,
            };
          }),
      };
    });
  }
}

/**
 * Optional Fantastic.jobs direct-ATS adapter slot (ADR-0002).
 * Self-enabled only when FANTASTIC_JOBS_API_KEY is configured, sending the API key
 * strictly in the `X-RapidAPI-Key` header and querying Mexico roles by title keyword
 * with direct employer ATS URLs.
 */
export class FantasticJobsMxAdapter extends KeyedAggregatorAdapter {
  readonly id = "fantastic-jobs-mx";
  readonly name = "Fantastic.jobs Mexico";
  readonly sourceKind: JobSourceKind = "direct_ats";

  private readonly baseUrl: string;

  constructor(config: Layer3AdapterConfig = {}) {
    super(config);
    this.baseUrl = (
      config.baseUrl ??
      this.env_("FANTASTIC_JOBS_BASE_URL") ??
      DEFAULT_FANTASTIC_JOBS_BASE_URL
    ).replace(/\/+$/, "");
  }

  get enabled(): boolean {
    return Boolean(this.env_("FANTASTIC_JOBS_API_KEY"));
  }

  protected requests(filter: JobFilter): FeedRequest[] {
    const apiKey = this.env_("FANTASTIC_JOBS_API_KEY");
    const host = this.env_("FANTASTIC_JOBS_API_HOST") || DEFAULT_FANTASTIC_JOBS_HOST;
    return this.queriesFor(filter).map((titleKeyword) => {
      const params = new URLSearchParams({
        title_filter: titleKeyword,
        location_filter: "Mexico",
        description_type: "text",
        limit: "50",
      });
      return {
        url: `${this.baseUrl}?${params.toString()}`,
        headers: {
          "X-RapidAPI-Key": apiKey,
          "X-RapidAPI-Host": host,
        },
        parse: (payload) => {
          const items = Array.isArray(payload)
            ? payload
            : arr(obj(payload).jobs).length > 0
              ? arr(obj(payload).jobs)
              : arr(obj(payload).data);

          return items.map((item): FeedCandidate => {
            const o = obj(item);
            const derivedLocations = strings(o.locations_derived);
            const cityParts = [
              ...strings(o.cities_derived),
              ...strings(o.regions_derived),
              ...strings(o.countries_derived),
            ];
            const location =
              derivedLocations.join("; ") ||
              cityParts.join(", ") ||
              str(o.location) ||
              "";
            const employmentList = strings(o.employment_type);
            const employmentType =
              employmentList.join(", ") || str(o.employment_type) || null;
            const remote =
              o.remote_derived === true ||
              str(o.location_type).toUpperCase() === "TELECOMMUTE";
            const directUrl =
              str(o.url) || str(o.apply_url) || str(o.external_apply_url);

            return {
              id: str(o.id) || directUrl,
              title: str(o.title),
              company:
                str(o.organization) || str(o.company) || str(o.company_name),
              location,
              fallbackLocation: "Mexico",
              url: directUrl,
              postedAt: toIsoDate(
                o.date_posted || o.date_created || o.posted_at
              ),
              content:
                str(o.description_text) ||
                str(o.description) ||
                str(o.description_html),
              employmentType,
              workplaceType: remote ? "remote" : undefined,
            };
          });
        },
      };
    });
  }
}

export function createAdzunaMxAdapter(config?: Layer3AdapterConfig) {
  return new AdzunaMxAdapter(config);
}
export function createJoobleMxAdapter(config?: Layer3AdapterConfig) {
  return new JoobleMxAdapter(config);
}
export function createGoogleJobsMxAdapter(config?: Layer3AdapterConfig) {
  return new GoogleJobsMxAdapter(config);
}
export function createFantasticJobsMxAdapter(config?: Layer3AdapterConfig) {
  return new FantasticJobsMxAdapter(config);
}

export function createLayer3Adapters(config?: Layer3AdapterConfig): FeedAdapter[] {
  return [
    createAdzunaMxAdapter(config),
    createJoobleMxAdapter(config),
    createGoogleJobsMxAdapter(config),
    createFantasticJobsMxAdapter(config),
  ];
}
