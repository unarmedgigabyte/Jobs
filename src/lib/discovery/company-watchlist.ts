import type { AdapterRegistry } from "./registry";
import type { CompanyEntry } from "./types";

// The Company Watchlist (ADR-0002, Layer 4): the single canonical list of
// employers polled directly through ATS Adapters, independent of broad feeds.
//
// Focus: 63 Mexico/CDMX & LATAM banks, fintechs, consultancies, and tech employers
// hiring in Mexico for Data & Analytics and Software & Tech roles with 100%
// direct employer ATS application URLs and verified corporate domains. Slugs are
// verified against live public ATS endpoints and the `open-jobs` slug directory.
//
// Dormant entries (aerospace/automotive) are kept so those Sectors can be
// switched on later without re-researching sources; they are not registered
// for scheduled syncs unless explicitly requested.
//
// HOW TO ADD A COMPANY:
//   1. Open the employer's real careers page and look at the URL.
//   2. boards.greenhouse.io/{slug}        -> adapter "greenhouse",      params { slug }
//      jobs.lever.co/{site}               -> adapter "lever",           params { site }
//      jobs.ashbyhq.com/{board}           -> adapter "ashby",           params { board }
//      apply.workable.com/{account}       -> adapter "workable",        params { account }
//      jobs.smartrecruiters.com/{id}      -> adapter "smartrecruiters", params { companyId }
//      {tenant}.wd{N}.myworkdayjobs.com/{site}
//                                         -> adapter "workday",         params { tenant, site, dataCenter: "wd{N}" }
//   3. Always add a verified root `domain` (used for zero-key company favicon badges).
//   4. Keep verified: false until confirmed live; wrong slugs surface cleanly as status "gone".
//   5. Add `dormant: true` for employers in Sectors that are not enabled yet.

export type WatchlistCategory = "bank" | "fintech" | "consultancy" | "tech" | "enterprise";

export type WatchlistEntry = CompanyEntry & {
  /** Verified root corporate domain for company logo/favicon resolution. */
  domain: string;
  /** Employer segment for documentation and analytics. */
  category?: WatchlistCategory;
  /** High-priority Mexico/LatAm employer polled on the 2-hour fast cadence. */
  priority?: boolean;
  /** Retained for a future Sector but excluded from default syncs. */
  dormant?: boolean;
};

export const COMPANY_WATCHLIST: WatchlistEntry[] = [
  // =========================================================================
  // Active: Banks & Financial Institutions (14)
  // =========================================================================
  {
    company: "BBVA",
    adapter: "workday",
    params: { tenant: "bbva", site: "BBVA", dataCenter: "wd3" },
    domain: "bbva.mx",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
    priority: true,
  },
  {
    company: "Santander",
    adapter: "workday",
    params: { tenant: "santander", site: "SantanderCareers", dataCenter: "wd3" },
    domain: "santander.com.mx",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
    priority: true,
  },
  {
    company: "Citi",
    adapter: "workday",
    params: { tenant: "citi", site: "2", dataCenter: "wd5" },
    domain: "citigroup.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
    priority: true,
  },
  {
    company: "Mastercard",
    adapter: "workday",
    params: { tenant: "mastercard", site: "CorporateCareers", dataCenter: "wd1" },
    domain: "mastercard.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Visa",
    adapter: "smartrecruiters",
    params: { companyId: "Visa" },
    domain: "visa.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
    priority: true,
  },
  {
    company: "Capital One",
    adapter: "workday",
    params: { tenant: "capitalone", site: "Capital_One", dataCenter: "wd12" },
    domain: "capitalone.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
    priority: true,
  },
  {
    company: "BlackRock",
    adapter: "workday",
    params: { tenant: "blackrock", site: "BlackRock_Professional", dataCenter: "wd1" },
    domain: "blackrock.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "PayPal",
    adapter: "workday",
    params: { tenant: "paypal", site: "jobs", dataCenter: "wd1" },
    domain: "paypal.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "State Street",
    adapter: "workday",
    params: { tenant: "statestreet", site: "Global", dataCenter: "wd1" },
    domain: "statestreet.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "FIS",
    adapter: "workday",
    params: { tenant: "fis", site: "SearchJobs", dataCenter: "wd5" },
    domain: "fisglobal.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Fiserv",
    adapter: "workday",
    params: { tenant: "fiserv", site: "EXT", dataCenter: "wd5" },
    domain: "fiserv.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Equifax",
    adapter: "workday",
    params: { tenant: "equifax", site: "External", dataCenter: "wd5" },
    domain: "equifax.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "Experian",
    adapter: "smartrecruiters",
    params: { companyId: "Experian" },
    domain: "experian.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  {
    company: "TransUnion",
    adapter: "workday",
    params: { tenant: "transunion", site: "TransUnion", dataCenter: "wd5" },
    domain: "transunion.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "bank",
  },
  // =========================================================================
  // Active: Fintechs (14)
  // =========================================================================
  {
    company: "Nubank",
    adapter: "greenhouse",
    params: { slug: "nubank" },
    domain: "nubank.com.br",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Bitso",
    adapter: "greenhouse",
    params: { slug: "bitso" },
    domain: "bitso.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Kavak",
    adapter: "lever",
    params: { site: "kavak" },
    domain: "kavak.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Kueski",
    adapter: "ashby",
    params: { board: "kueski" },
    domain: "kueski.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Clara",
    adapter: "greenhouse",
    params: { slug: "clara" },
    domain: "clara.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Plata Card",
    adapter: "greenhouse",
    params: { slug: "platacard" },
    domain: "platacard.mx",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Belvo",
    adapter: "ashby",
    params: { board: "belvo" },
    domain: "belvo.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "dLocal",
    adapter: "lever",
    params: { site: "dlocal" },
    domain: "dlocal.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Yuno",
    adapter: "lever",
    params: { site: "yuno" },
    domain: "y.uno",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Revolut",
    adapter: "workable",
    params: { account: "revolut" },
    domain: "revolut.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Stripe",
    adapter: "greenhouse",
    params: { slug: "stripe" },
    domain: "stripe.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Brex",
    adapter: "greenhouse",
    params: { slug: "brex" },
    domain: "brex.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  {
    company: "Deel",
    adapter: "ashby",
    params: { board: "deel" },
    domain: "deel.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
    priority: true,
  },
  {
    company: "Oportun",
    adapter: "greenhouse",
    params: { slug: "oportun" },
    domain: "oportun.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "fintech",
  },
  // =========================================================================
  // Active: Consultancies & IT Services (7)
  // =========================================================================
  {
    company: "Accenture",
    adapter: "workday",
    params: { tenant: "accenture", site: "AccentureCareers", dataCenter: "wd103" },
    domain: "accenture.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "PwC",
    adapter: "workday",
    params: { tenant: "pwc", site: "Global_Experienced_Careers", dataCenter: "wd3" },
    domain: "pwc.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "Wizeline",
    adapter: "greenhouse",
    params: { slug: "wizeline" },
    domain: "wizeline.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
    priority: true,
  },
  {
    company: "NEORIS",
    adapter: "greenhouse",
    params: { slug: "neoris" },
    domain: "neoris.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
    priority: true,
  },
  {
    company: "Endava",
    adapter: "smartrecruiters",
    params: { companyId: "Endava" },
    domain: "endava.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
  },
  {
    company: "DaCodes",
    adapter: "workable",
    params: { account: "dacodes-mx" },
    domain: "dacodes.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
    priority: true,
  },
  {
    company: "Kyndryl",
    adapter: "workday",
    params: { tenant: "kyndryl", site: "KyndrylProfessionalCareers", dataCenter: "wd5" },
    domain: "kyndryl.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "consultancy",
  },
  // =========================================================================
  // Active: Tech & Enterprise Employers (28)
  // =========================================================================
  {
    company: "Platzi",
    adapter: "workable",
    params: { account: "platzi" },
    domain: "platzi.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
    priority: true,
  },
  {
    company: "Tiendanube",
    adapter: "workable",
    params: { account: "tiendanube-nuvemshop" },
    domain: "tiendanube.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
    priority: true,
  },
  {
    company: "Cabify",
    adapter: "workable",
    params: { account: "cabify" },
    domain: "cabify.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "tech",
    priority: true,
  },
  {
    company: "DiDi",
    adapter: "greenhouse",
    params: { slug: "didi" },
    domain: "didiglobal.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "tech",
    priority: true,
  },
  {
    company: "DoorDash Mexico",
    adapter: "greenhouse",
    params: { slug: "doordashmexico" },
    domain: "doordash.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "tech",
    priority: true,
  },
  {
    company: "Wellhub",
    adapter: "greenhouse",
    params: { slug: "gympass" },
    domain: "wellhub.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
    priority: true,
  },
  {
    company: "Despegar",
    adapter: "lever",
    params: { site: "despegar" },
    domain: "despegar.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "tech",
    priority: true,
  },
  {
    company: "Airbnb",
    adapter: "greenhouse",
    params: { slug: "airbnb" },
    domain: "airbnb.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Cloudflare",
    adapter: "greenhouse",
    params: { slug: "cloudflare" },
    domain: "cloudflare.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Datadog",
    adapter: "greenhouse",
    params: { slug: "datadog" },
    domain: "datadoghq.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Databricks",
    adapter: "greenhouse",
    params: { slug: "databricks" },
    domain: "databricks.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "MongoDB",
    adapter: "greenhouse",
    params: { slug: "mongodb" },
    domain: "mongodb.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Twilio",
    adapter: "greenhouse",
    params: { slug: "twilio" },
    domain: "twilio.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Snowflake",
    adapter: "ashby",
    params: { board: "snowflake" },
    domain: "snowflake.com",
    verified: true,
    sector: "data",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Samsara",
    adapter: "greenhouse",
    params: { slug: "samsara" },
    domain: "samsara.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Dropbox",
    adapter: "greenhouse",
    params: { slug: "dropbox" },
    domain: "dropbox.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Lyft",
    adapter: "greenhouse",
    params: { slug: "lyft" },
    domain: "lyft.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Elastic",
    adapter: "greenhouse",
    params: { slug: "elastic" },
    domain: "elastic.co",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "GitLab",
    adapter: "greenhouse",
    params: { slug: "gitlab" },
    domain: "gitlab.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "tech",
  },
  {
    company: "Bosch",
    adapter: "smartrecruiters",
    params: { companyId: "BoschGroup" },
    domain: "bosch.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "ServiceNow",
    adapter: "smartrecruiters",
    params: { companyId: "ServiceNow" },
    domain: "servicenow.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Salesforce",
    adapter: "workday",
    params: { tenant: "salesforce", site: "External_Career_Site", dataCenter: "wd12" },
    domain: "salesforce.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "NVIDIA",
    adapter: "workday",
    params: { tenant: "nvidia", site: "NVIDIAExternalCareerSite", dataCenter: "wd5" },
    domain: "nvidia.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Intel",
    adapter: "workday",
    params: { tenant: "intel", site: "External", dataCenter: "wd1" },
    domain: "intel.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "HP",
    adapter: "workday",
    params: { tenant: "hp", site: "ExternalCareerSite", dataCenter: "wd5" },
    domain: "hp.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Cisco",
    adapter: "workday",
    params: { tenant: "cisco", site: "Cisco_Careers", dataCenter: "wd5" },
    domain: "cisco.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Adobe",
    adapter: "workday",
    params: { tenant: "adobe", site: "external_experienced", dataCenter: "wd5" },
    domain: "adobe.com",
    verified: true,
    sector: "tech",
    country: "Mexico",
    category: "enterprise",
  },
  {
    company: "Workday",
    adapter: "workday",
    params: { tenant: "workday", site: "Workday", dataCenter: "wd5" },
    domain: "workday.com",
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
    domain: "safran-group.com",
    verified: true,
    sector: "aerospace",
    country: "Mexico",
    dormant: true,
  },
  {
    company: "GE Aerospace",
    adapter: "workday",
    params: { tenant: "geaerospace", site: "GE_ExternalSite", dataCenter: "wd5" },
    domain: "geaerospace.com",
    verified: true,
    sector: "aerospace",
    country: "Mexico",
    dormant: true,
  },
  {
    company: "Airbus",
    adapter: "workday",
    params: { tenant: "ag", site: "Airbus", dataCenter: "wd3" },
    domain: "airbus.com",
    verified: true,
    sector: "aerospace",
    country: "Mexico",
    dormant: true,
  },
  {
    company: "Collins Aerospace",
    adapter: "workday",
    params: { tenant: "globalhr", site: "REC_RTX_Ext_Gateway", dataCenter: "wd5" },
    domain: "collinsaerospace.com",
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

const WATCHLIST_DOMAIN_BY_KEY = new Map<string, string>(
  COMPANY_WATCHLIST.map((entry) => [slugify(entry.company), entry.domain])
);

/**
 * Resolves a verified corporate domain from the Company Watchlist for a given
 * employer display name (case- and diacritic-insensitive). Returns `null` when
 * the employer is not on the Watchlist.
 */
export function getWatchlistCompanyDomain(companyName?: string | null): string | null {
  if (!companyName) return null;
  const key = slugify(companyName);
  if (!key) return null;
  return WATCHLIST_DOMAIN_BY_KEY.get(key) ?? null;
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
      priority: Boolean(entry.priority),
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
      case "workable":
        registry.registerCompany({ type: "workable", ...base, account: params.account });
        break;
      case "smartrecruiters":
        registry.registerCompany({
          type: "smartrecruiters",
          ...base,
          companyId: params.companyId,
        });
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
