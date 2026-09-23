// Shared types for the discovery engine. Deliberately modeled after
// open-jobs' AtsFetcher pattern (one interface, one implementation per
// ATS platform) and pinloop's structured-row philosophy: every adapter
// hands back the same shape, however different the source's own API is.

export type RawJob = {
  /** The ID the source itself uses — unique within that source, not globally. */
  id: string;
  title: string;
  company: string;
  location: string | null;
  /** Absolute URL to the real listing on the company's own site/board. */
  url: string;
  departments: string[];
  postedAt: string | null; // ISO 8601, or null if the source doesn't say
  /** Full job description, as HTML or plain text — whatever the source gives. */
  content: string | null;
  sector?: string;
  country?: string;
};

export type FetchResult =
  | { status: "ok"; jobs: RawJob[] }
  | { status: "gone" } // source slug/tenant doesn't exist (404) — company registry entry is stale
  | { status: "error"; message: string };

export type JobFilter = {
  location?: string;
  sector?: string;
  country?: string;
  title?: string;
  query?: string;
  limit?: number;
  requireEntryLevel?: boolean;
};

export interface JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  fetchJobs(filter?: JobFilter): Promise<FetchResult>;
}

export interface AtsAdapter {
  /** Which adapter this is — shown in coverage/error reporting. */
  readonly name: string;
  fetchJobs(companyConfig: CompanyEntry): Promise<FetchResult>;
}

// One row in the company registry — see company-registry.ts. `params`
// is deliberately loose (Record<string, string>) since each adapter
// needs different identifiers (a Greenhouse "slug" isn't a Workday
// "tenant"/"site" pair).
export type CompanyEntry = {
  company: string;
  adapter: "greenhouse" | "lever" | "workday" | "safran-drupal" | "successfactors";
  params: Record<string, string>;
  /** True if this entry's params have been checked against the live source. Unverified entries are still fetched, just flagged in the coverage report. */
  verified: boolean;
  sector?: string;
  country?: string;
};

