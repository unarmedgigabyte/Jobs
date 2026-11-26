import {
  FeedAdapter,
  str,
  toIsoDate,
  type FeedAdapterConfig,
  type FeedCandidate,
  type FeedRequest,
} from "./feed-base";
import type { JobFilter } from "../types";

// Layer 3 Ingest Pipeline adapters: broad Mexico aggregators (ADR-0002).
// Each provider activates only when its API key env var is present.

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj {
  return value && typeof value === "object" ? (value as Obj) : {};
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

const DEFAULT_QUERIES = ["data analyst", "software engineer"];

function queriesFor(filter: JobFilter): string[] {
  const q = (filter.query || filter.title || "").trim();
  return q ? [q] : DEFAULT_QUERIES;
}

export interface Layer3AdapterConfig extends FeedAdapterConfig {
  env?: Record<string, string | undefined>;
}

abstract class KeyedAggregatorAdapter extends FeedAdapter {
  readonly layer = 3 as const;
  protected readonly env: Record<string, string | undefined>;

  constructor(config: Layer3AdapterConfig = {}) {
    super(config);
    this.env = config.env ?? process.env;
  }

  protected env_(name: string): string {
    return (this.env[name] ?? "").trim();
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
    return queriesFor(filter).map((what) => {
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
    return queriesFor(filter).map((keywords) => ({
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
 */
export class GoogleJobsMxAdapter extends KeyedAggregatorAdapter {
  readonly id = "google-jobs-mx";
  readonly name = "Google Jobs Mexico";

  get enabled(): boolean {
    return Boolean(this.env_("JSEARCH_API_KEY") || this.env_("SERPAPI_API_KEY"));
  }

  protected requests(filter: JobFilter): FeedRequest[] {
    const jsearchKey = this.env_("JSEARCH_API_KEY");
    return queriesFor(filter).map((query) => {
      if (jsearchKey) {
        const params = new URLSearchParams({ query: `${query} in Mexico`, country: "mx", num_pages: "1" });
        return {
          url: `https://jsearch.p.rapidapi.com/search?${params.toString()}`,
          headers: { "X-RapidAPI-Key": jsearchKey, "X-RapidAPI-Host": "jsearch.p.rapidapi.com" },
          parse: (payload) =>
            arr(obj(payload).data).map((item): FeedCandidate => {
              const o = obj(item);
              const place = [str(o.job_city), str(o.job_state), str(o.job_country)].filter(Boolean).join(", ");
              return {
                id: str(o.job_id),
                title: str(o.job_title),
                company: str(o.employer_name),
                location: place,
                fallbackLocation: "Mexico",
                url: str(o.job_apply_link),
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
            return {
              id: str(o.job_id),
              title: str(o.title),
              company: str(o.company_name),
              location: str(o.location),
              fallbackLocation: "Mexico",
              url: str(obj(arr(o.apply_options)[0]).link) || str(o.share_link),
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

export function createAdzunaMxAdapter(config?: Layer3AdapterConfig) {
  return new AdzunaMxAdapter(config);
}
export function createJoobleMxAdapter(config?: Layer3AdapterConfig) {
  return new JoobleMxAdapter(config);
}
export function createGoogleJobsMxAdapter(config?: Layer3AdapterConfig) {
  return new GoogleJobsMxAdapter(config);
}

export function createLayer3Adapters(config?: Layer3AdapterConfig): FeedAdapter[] {
  return [createAdzunaMxAdapter(config), createJoobleMxAdapter(config), createGoogleJobsMxAdapter(config)];
}
