import type { AdapterRegistry } from "./registry";
import type { CompanyEntry } from "./types";

// The Company Watchlist (ADR-0002, Layer 4): the single canonical list of
// employers polled directly through ATS Adapters, independent of broad feeds.
//
// Focus: 46 Mexico/CDMX banks, fintechs, consultancies, and tech employers
// hiring in Mexico for Data & Analytics and Software & Tech roles with 100%
// direct employer ATS application URLs. Every active entry was probed live\r\n// against its public ATS endpoint (Workday CXS sequentially; Workday returns\r\n// 429 on parallel bursts, so polling must stay serialized per tenant).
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
  // Active: Banks & Financial Institutions (12)
  // =========================================================================
  {
    company: "BBVA",
    adapter: "workday",
    params: { tenant: "bbva", site: "BBVA", dataCenter: "wd3" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Santander",
    adapter: "workday",
    params: { tenant: "santander", site: "SantanderCareers", dataCenter: "wd3" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Citi",
    adapter: "workday",
    params: { tenant: "citi", site: "2", dataCenter: "wd5" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Mastercard",
    adapter: "workday",
    params: { tenant: "mastercard", site: "CorporateCareers", dataCenter: "wd1" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Capital One",
    adapter: "workday",
    params: { tenant: "capitalone", site: "Capital_One", dataCenter: "wd12" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "BlackRock",
    adapter: "workday",
    params: { tenant: "blackrock", site: "BlackRock_Professional", dataCenter: "wd1" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "PayPal",
    adapter: "workday",
    params: { tenant: "paypal", site: "jobs", dataCenter: "wd1" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "State Street",
    adapter: "workday",
    params: { tenant: "statestreet", site: "Global", dataCenter: "wd1" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "FIS",
    adapter: "workday",
    params: { tenant: "fis", site: "SearchJobs", dataCenter: "wd5" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Fiserv",
    adapter: "workday",
    params: { tenant: "fiserv", site: "EXT", dataCenter: "wd5" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Equifax",
    adapter: "workday",
    params: { tenant: "equifax", site: "External", dataCenter: "wd5" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "TransUnion",
    adapter: "workday",
    params: { tenant: "transunion", site: "TransUnion", dataCenter: "wd5" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  // =========================================================================
  // Active: Fintechs (11)
  // =========================================================================
  {
    company: "Nubank",
    adapter: "greenhouse",
    params: { slug: "nubank" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Kavak",
    adapter: "lever",
    params: { site: "kavak" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Kueski",
    adapter: "ashby",
    params: { board: "kueski" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Clara",
    adapter: "greenhouse",
    params: { slug: "clara" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Plata Card",
    adapter: "greenhouse",
    params: { slug: "platacard" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Belvo",
    adapter: "ashby",
    params: { board: "belvo" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "dLocal",
    adapter: "lever",
    params: { site: "dlocal" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Stripe",
    adapter: "greenhouse",
    params: { slug: "stripe" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Brex",
    adapter: "greenhouse",
    params: { slug: "brex" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Deel",
    adapter: "ashby",
    params: { board: "deel" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Oportun",
    adapter: "greenhouse",
    params: { slug: "oportun" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  // =========================================================================
  // Active: Consultancies & IT Services (4)
  // =========================================================================
  {
    company: "Accenture",
    adapter: "workday",
    params: { tenant: "accenture", site: "AccentureCareers", dataCenter: "wd103" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "PwC",
    adapter: "workday",
    params: { tenant: "pwc", site: "Global_Experienced_Careers", dataCenter: "wd3" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "Wizeline",
    adapter: "greenhouse",
    params: { slug: "wizeline" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "Kyndryl",
    adapter: "workday",
    params: { tenant: "kyndryl", site: "KyndrylProfessionalCareers", dataCenter: "wd5" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
  },
  // =========================================================================
  // Active: Tech Employers (19)
  // =========================================================================
  {
    company: "Airbnb",
    adapter: "greenhouse",
    params: { slug: "airbnb" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Cloudflare",
    adapter: "greenhouse",
    params: { slug: "cloudflare" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Datadog",
    adapter: "greenhouse",
    params: { slug: "datadog" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Databricks",
    adapter: "greenhouse",
    params: { slug: "databricks" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "MongoDB",
    adapter: "greenhouse",
    params: { slug: "mongodb" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Twilio",
    adapter: "greenhouse",
    params: { slug: "twilio" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Snowflake",
    adapter: "ashby",
    params: { board: "snowflake" },
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Samsara",
    adapter: "greenhouse",
    params: { slug: "samsara" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Dropbox",
    adapter: "greenhouse",
    params: { slug: "dropbox" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Lyft",
    adapter: "greenhouse",
    params: { slug: "lyft" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Elastic",
    adapter: "greenhouse",
    params: { slug: "elastic" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "GitLab",
    adapter: "greenhouse",
    params: { slug: "gitlab" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Salesforce",
    adapter: "workday",
    params: { tenant: "salesforce", site: "External_Career_Site", dataCenter: "wd12" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "NVIDIA",
    adapter: "workday",
    params: { tenant: "nvidia", site: "NVIDIAExternalCareerSite", dataCenter: "wd5" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Intel",
    adapter: "workday",
    params: { tenant: "intel", site: "External", dataCenter: "wd1" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "HP",
    adapter: "workday",
    params: { tenant: "hp", site: "ExternalCareerSite", dataCenter: "wd5" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Cisco",
    adapter: "workday",
    params: { tenant: "cisco", site: "Cisco_Careers", dataCenter: "wd5" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Adobe",
    adapter: "workday",
    params: { tenant: "adobe", site: "external_experienced", dataCenter: "wd5" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Workday",
    adapter: "workday",
    params: { tenant: "workday", site: "Workday", dataCenter: "wd5" },
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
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
