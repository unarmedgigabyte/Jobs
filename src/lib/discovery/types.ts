import type { FreshnessVerdict, WorkplaceType } from "@/lib/db-types";

// Shared types for the four-layer Ingest Pipeline (ADR-0002).
// Every adapter across Layers 1–4 produces normalized RawJob records and optional
// upstream removal signals so core persistence, deduplication, Freshness Verdicts,
// and 30-day stale cleanup stay centralized in pipeline.ts.

export type IngestLayer = 1 | 2 | 3 | 4;

/**
 * Split zero-cost scheduling cadences (ADR-0002):
 * - "fast": Every 2 hours — fast Mexico/LatAm feeds + priority Company Watchlist.
 * - "full": Every 12 hours — heavy Layer 1 open-jobs + all Layer 2 + full static & dynamic Company Watchlist + $0 board discovery (+ optional Search API discovery when keys are configured).
 * - "direct": Legacy alias running all non-quota adapters (Layers 1/2/4) + $0 board discovery.
 * - "quota": Manual/optional quota-budgeted sync for free-tier Layer 3 / Search APIs (<=150 calls/month).
 */
export type IngestCadence = "fast" | "full" | "direct" | "quota";

/** Source classification used to separate direct employer feeds from global middleman remote boards. */
export type JobSourceKind =
  | "direct_ats"
  | "latam_feed"
  | "mx_aggregator"
  | "global_remote_board";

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
  /** Optional canonical source identifier override (defaults to adapter id). */
  source?: string;
  /** Optional deterministic primary key override for new rows (e.g. "open-jobs:<key>"). */
  externalKey?: string;
  /** Optional workplace arrangement hint from upstream feed. */
  workplaceType?: WorkplaceType;
  /** Optional employment type label (e.g. "Full-time", "Contract"). */
  employmentType?: string | null;
  /** Optional upstream first-seen ISO timestamp (e.g. from open-jobs). */
  firstSeenAt?: string | null;
  /** Optional upstream Freshness Verdict hint. */
  freshnessVerdict?: FreshnessVerdict;
  /** Optional explicit required skills from upstream feed. */
  requiredSkills?: string[];
  /** Optional explicit ISO-2 citizenship codes required by the posting. */
  requiresCitizenship?: string[];
  /** Application method ("ats" by default, or "email" for public recruiter email leads). */
  applyMethod?: "ats" | "email";
  /** Public recruiter email address when applyMethod is "email". */
  recruiterEmail?: string | null;
};

export type FetchResult =
  | {
      status: "ok";
      jobs: RawJob[];
      /** Upstream removed URLs (raw or canonical) to transition to status = "closed". */
      removedUrls?: string[];
      /** Upstream removed deterministic IDs (e.g. "open-jobs:<key>") to transition to status = "closed". */
      removedIds?: string[];
    }
  | { status: "gone" } // source slug/tenant doesn't exist (404) — company registry entry is stale
  | { status: "error"; message: string };

export type JobFilter = {
  location?: string;
  sector?: string;
  country?: string;
  title?: string;
  query?: string;
  limit?: number;
  /** Optional per-run query budget cap enforced by quota-budgeted Layer 3 adapters. */
  maxQueries?: number;
  requireEntryLevel?: boolean;
  /** Optional injectable fetch transport for offline/deterministic boundary tests. */
  fetchImpl?: typeof fetch;
  /** Optional reference clock for deterministic Freshness Verdict computation. */
  now?: Date;
};

export interface JobAdapter {
  readonly id: string;
  readonly name: string;
  readonly sector: string;
  readonly country: string;
  /** Ingest Pipeline layer (1=open-jobs, 2=LATAM/remote, 3=MX aggregators, 4=Company Watchlist ATS). */
  readonly layer?: IngestLayer;
  /** Scheduling cadence: "fast" (2h), "full" (12h), "direct" (legacy all non-quota), or "quota" (free-tier capped). */
  readonly cadence?: IngestCadence;
  /** Marks high-priority Company Watchlist employers polled on the 2-hour fast cadence. */
  readonly priority?: boolean;
  /** Source classification (e.g. direct_ats vs global_remote_board). */
  readonly sourceKind?: JobSourceKind;
  /** Whether the adapter runs by default in scheduled syncs (defaults to true). */
  readonly enabled?: boolean;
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
  adapter:
    | "greenhouse"
    | "lever"
    | "workday"
    | "safran-drupal"
    | "successfactors"
    | "ashby"
    | "workable"
    | "smartrecruiters";
  params: Record<string, string>;
  /** Verified primary corporate domain used for company logo/favicon resolution. */
  domain?: string;
  /** True if this entry's params have been checked against the live source. Unverified entries are still fetched, just flagged in the coverage report. */
  verified: boolean;
  sector?: string;
  country?: string;
};
