import type { AdapterRegistry } from "./registry";
import type { CompanyEntry } from "./types";

// The Company Watchlist (ADR-0002, Layer 4): the single canonical list of
// employers polled directly through ATS Adapters, independent of broad feeds.
//
// Focus: employers that hire in Mexico for tech and data roles.
// Dormant entries (aerospace/automotive) are kept so those Sectors can be
// switched on later without re-researching sources; they are not registered
// for scheduled syncs unless explicitly requested.
//
// HOW TO ADD A COMPANY:
//   1. Open the employer's real careers page and look at the URL.
//   2. boards.greenhouse.io/{slug}        -> adapter "greenhouse", params { slug }
//      jobs.lever.co/{site}               -> adapter "lever",      params { site }
//      jobs.ashbyhq.com/{board}           -> adapter "ashby",      params { board }
//      {tenant}.wd{N}.myworkdayjobs.com/{site}
//                                         -> adapter "workday",    params { tenant, site, dataCenter: "wd{N}" }
//   3. Keep verified: false until you have run the adapter once and seen real
//      postings come back (see scripts/fetch-jobs.ts).
//   4. Add `dormant: true` for employers in Sectors that are not enabled yet.

export type WatchlistEntry = CompanyEntry & {
  /** Retained for a future Sector but excluded from default syncs. */
  dormant?: boolean;
};

export const COMPANY_WATCHLIST: WatchlistEntry[] = [
  // --- Active: Mexico-hiring tech & data employers -------------------------
  // Slugs below are best-known board identifiers and are NOT yet verified
  // against the live sources; a wrong slug surfaces as status "gone".
  {
    company: "Bitso",
    adapter: "greenhouse",
    params: { slug: "bitso" },
    verified: false,
    sector: "tech",
    country: "Mexico",
  },
  {
    company: "Kavak",
    adapter: "greenhouse",
    params: { slug: "kavak" },
    verified: false,
    sector: "tech",
    country: "Mexico",
  },
  {
    company: "Stori",
    adapter: "lever",
    params: { site: "stori" },
    verified: false,
    sector: "data",
    country: "Mexico",
  },
  {
    company: "Clara",
    adapter: "ashby",
    params: { board: "clara" },
    verified: false,
    sector: "tech",
    country: "Mexico",
  },

  // --- Dormant: aerospace & automotive support employers -------------------
  {
    company: "Safran",
    adapter: "safran-drupal",
    params: {},
    verified: true, // confirmed live: Drupal 10, /jobs/mexico/ URL pattern present
    sector: "aerospace",
    country: "Mexico",
    dormant: true,
  },
  {
    company: "GE Aerospace",
    adapter: "workday",
    params: { tenant: "geaerospace", site: "GE_ExternalSite", dataCenter: "wd5" },
    verified: true, // https://geaerospace.wd5.myworkdayjobs.com/GE_ExternalSite
    sector: "aerospace",
    country: "Mexico",
    dormant: true,
  },
  {
    company: "Airbus",
    adapter: "workday",
    params: { tenant: "ag", site: "Airbus", dataCenter: "wd3" },
    verified: true, // ag.wd3.myworkdayjobs.com/en-US/Airbus
    sector: "aerospace",
    country: "Mexico",
    dormant: true,
  },
  {
    company: "Collins Aerospace",
    adapter: "workday",
    // RTX's shared corporate Workday tenant: Pratt & Whitney and Raytheon
    // postings appear in the same feed, so filter by department/title later.
    params: { tenant: "globalhr", site: "REC_RTX_Ext_Gateway", dataCenter: "wd5" },
    verified: true,
    sector: "aerospace",
    country: "Mexico",
    dormant: true,
  },
];

function slugify(company: string): string {
  return company.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Registers Company Watchlist employers as Layer 4 ATS Adapters.
 * Dormant (aerospace/automotive) entries are skipped unless `includeDormant` is set.
 */
export function registerCompanyWatchlist(
  registry: AdapterRegistry,
  options: { includeDormant?: boolean; entries?: readonly WatchlistEntry[] } = {}
): AdapterRegistry {
  for (const entry of options.entries ?? COMPANY_WATCHLIST) {
    if (entry.dormant && !options.includeDormant) continue;

    const base = {
      id: `watchlist-${slugify(entry.company)}`,
      name: entry.company,
      sector: entry.sector ?? "tech",
      country: entry.country ?? "Mexico",
    };
    const { params } = entry;

    switch (entry.adapter) {
      case "greenhouse":
        registry.registerCompany({ type: "greenhouse", ...base, slug: params.slug });
        break;
      case "lever":
        registry.registerCompany({ type: "lever", ...base, site: params.site });
        break;
      case "ashby":
        registry.registerCompany({ type: "ashby", ...base, board: params.board });
        break;
      case "workday":
        registry.registerCompany({
          type: "workday",
          ...base,
          tenant: params.tenant,
          site: params.site,
          dataCenter: params.dataCenter,
        });
        break;
      case "safran-drupal":
        registry.registerCompany({ type: "safran-drupal", ...base });
        break;
      case "successfactors":
        registry.registerCompany({ type: "successfactors", ...base, companyId: params.companyId });
        break;
    }
  }
  return registry;
}
