import type { AdapterRegistry } from "./registry";
import type { CompanyEntry } from "./types";

// The Company Watchlist (ADR-0002, Layer 4): the single canonical list of
// employers polled directly through ATS Adapters, independent of broad feeds.
//
// Focus: 50 Mexico/CDMX banks, fintechs, consultancies, and tech employers
// hiring in Mexico for Data & Analytics and Software & Tech roles with 100%
// direct employer ATS application URLs.
//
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
//   3. Keep verified: false until confirmed live; wrong slugs surface cleanly as status "gone".
//   4. Add `dormant: true` for employers in Sectors that are not enabled yet.

export type WatchlistCategory = "bank" | "fintech" | "consultancy" | "tech" | "enterprise";

export type WatchlistEntry = CompanyEntry & {
  /** Employer segment for documentation and analytics. */
  category?: WatchlistCategory;
  /** Retained for a future Sector but excluded from default syncs. */
  dormant?: boolean;
};

export const COMPANY_WATCHLIST: WatchlistEntry[] = [
  // =========================================================================
  // Active: Mexico/CDMX Banks & Financial Institutions (12)
  // =========================================================================
  {
    company: "BBVA",
    adapter: "workday",
    params: { tenant: "bbva", site: "BBVA", dataCenter: "wd3" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Santander",
    adapter: "workday",
    params: { tenant: "santander", site: "SantanderCareers", dataCenter: "wd3" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Citi",
    adapter: "workday",
    params: { tenant: "citi", site: "2", dataCenter: "wd5" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "HSBC",
    adapter: "workday",
    params: { tenant: "hsbc", site: "HSBC_External", dataCenter: "wd3" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Scotiabank",
    adapter: "workday",
    params: { tenant: "scotiabank", site: "Scotiabank", dataCenter: "wd3" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "JPMorgan Chase",
    adapter: "workday",
    params: { tenant: "jpmc", site: "JPMC_External", dataCenter: "wd5" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "American Express",
    adapter: "workday",
    params: { tenant: "aexp", site: "AMEX", dataCenter: "wd5" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Mastercard",
    adapter: "workday",
    params: { tenant: "mastercard", site: "CorporateCareers", dataCenter: "wd1" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Visa",
    adapter: "workday",
    params: { tenant: "visa", site: "Visa_Careers", dataCenter: "wd1" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Capital One",
    adapter: "workday",
    params: { tenant: "capitalone", site: "Capital_One", dataCenter: "wd1" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "BlackRock",
    adapter: "workday",
    params: { tenant: "blackrock", site: "BlackRock_Professional", dataCenter: "wd1" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "PayPal",
    adapter: "workday",
    params: { tenant: "paypal", site: "jobs", dataCenter: "wd1" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "bank",
  },

  // =========================================================================
  // Active: Mexico & LATAM Fintechs & Unicorns (16)
  // =========================================================================
  {
    company: "Nubank",
    adapter: "greenhouse",
    params: { slug: "nubank" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Bitso",
    adapter: "greenhouse",
    params: { slug: "bitso" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Kavak",
    adapter: "greenhouse",
    params: { slug: "kavak" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Clip",
    adapter: "greenhouse",
    params: { slug: "clip" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Kueski",
    adapter: "greenhouse",
    params: { slug: "kueski" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Stori",
    adapter: "lever",
    params: { site: "stori" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Konfío",
    adapter: "lever",
    params: { site: "konfio" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Clara",
    adapter: "ashby",
    params: { board: "clara" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Plata Card",
    adapter: "ashby",
    params: { board: "platacard" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Belvo",
    adapter: "greenhouse",
    params: { slug: "belvo" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Kushki",
    adapter: "lever",
    params: { site: "kushki" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "dLocal",
    adapter: "lever",
    params: { site: "dlocal" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Stripe",
    adapter: "greenhouse",
    params: { slug: "stripe" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Brex",
    adapter: "greenhouse",
    params: { slug: "brex" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Revolut",
    adapter: "greenhouse",
    params: { slug: "revolut" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Deel",
    adapter: "ashby",
    params: { board: "deel" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "fintech",
  },

  // =========================================================================
  // Active: Consultancies & Enterprise IT in CDMX / Mexico (10)
  // =========================================================================
  {
    company: "Accenture",
    adapter: "workday",
    params: { tenant: "accenture", site: "AccentureCareers", dataCenter: "wd3" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "PwC",
    adapter: "workday",
    params: { tenant: "pwc", site: "Global_Experienced_Careers", dataCenter: "wd3" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "Deloitte",
    adapter: "workday",
    params: { tenant: "deloitte", site: "DeloitteCareers", dataCenter: "wd1" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "EY",
    adapter: "workday",
    params: { tenant: "ey", site: "EY", dataCenter: "wd3" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "KPMG",
    adapter: "workday",
    params: { tenant: "kpmg", site: "KPMG", dataCenter: "wd1" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "Bain & Company",
    adapter: "workday",
    params: { tenant: "bain", site: "Bain", dataCenter: "wd5" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "Capgemini",
    adapter: "workday",
    params: { tenant: "capgemini", site: "Capgemini", dataCenter: "wd3" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "Globant",
    adapter: "workday",
    params: { tenant: "globant", site: "Globant", dataCenter: "wd3" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "Wizeline",
    adapter: "lever",
    params: { site: "wizeline" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "EPAM Systems",
    adapter: "workday",
    params: { tenant: "epam", site: "EPAM", dataCenter: "wd3" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
  },

  // =========================================================================
  // Active: Tech, Cloud, Mobility & Enterprise Hiring in CDMX / Mexico (12)
  // =========================================================================
  {
    company: "Uber",
    adapter: "workday",
    params: { tenant: "uber", site: "Uber", dataCenter: "wd5" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Rappi",
    adapter: "lever",
    params: { site: "rappi" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Airbnb",
    adapter: "greenhouse",
    params: { slug: "airbnb" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Cloudflare",
    adapter: "greenhouse",
    params: { slug: "cloudflare" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Datadog",
    adapter: "greenhouse",
    params: { slug: "datadog" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Databricks",
    adapter: "greenhouse",
    params: { slug: "databricks" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "MongoDB",
    adapter: "greenhouse",
    params: { slug: "mongodb" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Twilio",
    adapter: "greenhouse",
    params: { slug: "twilio" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Salesforce",
    adapter: "workday",
    params: { tenant: "salesforce", site: "External_Career_Site", dataCenter: "wd12" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Walmart",
    adapter: "workday",
    params: { tenant: "walmart", site: "WalmartExternal", dataCenter: "wd5" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Snowflake",
    adapter: "ashby",
    params: { board: "snowflake" },
    verified: false,
    sector: "data",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Rippling",
    adapter: "ashby",
    params: { board: "rippling" },
    verified: false,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },

  // =========================================================================
  // Dormant: Aerospace & Automotive support employers (retained per ADR-0004)
  // =========================================================================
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
  return company
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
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
