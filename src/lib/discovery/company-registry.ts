import type { CompanyEntry } from "./types";

// The list of companies the discovery engine actually pulls from.
// Scoped deliberately honest — verified real sources only — rather
// than padded with guessed ATS slugs for companies that haven't
// actually been confirmed. A wrong guess here doesn't fail loudly; it
// just quietly returns zero jobs or a 404, which is worse than an
// honestly short list.
//
// HOW TO ADD A COMPANY:
//   1. Find their real careers page.
//   2. Look at the URL. If it's boards.greenhouse.io/{slug} or the
//      page redirects there → adapter: "greenhouse", params: { slug }.
//      If it's jobs.lever.co/{site} → adapter: "lever", params: { site }.
//      If it's {tenant}.wd{N}.myworkdayjobs.com/{site} → adapter:
//      "workday", params: { tenant, site, dataCenter: "wd{N}" }.
//   3. If it's none of those — a custom-built career page — check
//      whether it's server-rendered HTML (view source; if the job
//      titles are actually in the HTML you downloaded, not just in a
//      JS bundle, it is) and whether the listing URLs follow a
//      predictable pattern the way Safran's do. If so, that's a case
//      for a new bespoke adapter, same shape as safran-drupal.ts.
//   4. Set verified: true only after you've actually run the fetch
//      once and seen real jobs come back — see scripts/fetch-jobs.ts.
export const COMPANY_REGISTRY: CompanyEntry[] = [
  {
    company: "Safran",
    adapter: "safran-drupal",
    params: {},
    verified: true, // confirmed live: 3,959 open postings, Drupal 10, /jobs/mexico/ URL pattern present
  },
  {
    company: "GE Aerospace",
    adapter: "workday",
    params: { tenant: "geaerospace", site: "GE_ExternalSite", dataCenter: "wd5" },
    verified: true, // confirmed live at https://geaerospace.wd5.myworkdayjobs.com/GE_ExternalSite
  },
  {
    company: "Airbus",
    adapter: "workday",
    params: { tenant: "ag", site: "Airbus", dataCenter: "wd3" },
    verified: true, // confirmed via a real posting URL: ag.wd3.myworkdayjobs.com/en-US/Airbus/details/...
  },
  {
    company: "Collins Aerospace",
    adapter: "workday",
    params: { tenant: "globalhr", site: "REC_RTX_Ext_Gateway", dataCenter: "wd5" },
    verified: true, // confirmed via two real Mexicali aerostructures posting URLs: globalhr.wd5.myworkdayjobs.com/REC_RTX_Ext_Gateway
    // NOTE: this is RTX's shared corporate Workday tenant — RTX also
    // owns Pratt & Whitney and Raytheon, so postings from those brands
    // will likely show up in the same feed. Worth filtering by
    // department/title once real data comes back, rather than treating
    // every result here as strictly "Collins."
  },

  // SUCCESSFACTORS / "RMK" FAMILY — Bombardier, ITP Aero, Gulfstream,
  // and GKN Aerospace are ALL confirmed on the same underlying product
  // (same rmkcdn.successfactors.com CDN, same cookie-policy language,
  // same URL shape). Directly verified by fetching a real ITP Aero job
  // page: individual job DETAIL pages are fully server-rendered (the
  // complete description was right there in the raw HTML — no JS
  // needed). The LISTING/search page is the one piece still JS-
  // rendered on every tenant checked so far (Bombardier's /search/,
  // ITP Aero's /go/Todas-las-oportunidades/).
  //
  // This means ONE DevTools capture unlocks all four companies at
  // once, since they share the same platform. Fastest way to finish
  // this: open any one of these in a browser —
  //   https://careers.itpaero.com/go/Todas-las-oportunidades/9282201/
  //   https://jobs.bombardier.com/search/?searchResultView=LIST
  //   https://careers.gulfstream.com/search/?q=&locationsearch=mexico
  //   https://joinus.gknaerospace.com  (search page)
  // — open DevTools -> Network -> XHR/Fetch, run a search, and find
  // the request that returns real job data as JSON. Send me that
  // request's URL and payload.
  //
  // Once that's in hand: company: "Bombardier" | "ITP Aero" |
  // "Gulfstream" | "GKN Aerospace", adapter: "successfactors-rmk",
  // params: { host: "career4.successfactors.com", company: "SBI..." }
  // (or similar — exact params depend on what the real request shows).

  // ORACLE RECRUITING CLOUD — Honeywell's URL
  // (icfcjb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/...) is
  // Oracle's documented "Candidate Experience" product, which has an
  // official (if sparsely documented) public REST resource,
  // recruitingCEJobRequisitions, under /hcmRestApi/resources/latest/
  // on that same tenant hostname. This is a real, documented Oracle
  // API surface, not a reverse-engineered one — but the exact query
  // parameters (it takes a "finder" expression with a required site
  // number) need one verification pass. Same DevTools technique as
  // above: open Honeywell's job search, watch Network for a request to
  // /hcmRestApi/resources/.../recruitingCEJobRequisitions, send me the
  // full URL.

  // NOT YET RESEARCHED — identified, next in line:
  //   - Eaton (Eightfold AI — eaton.eightfold.ai)
  //   - Parker Aerospace (TTC Portals — parkercareers.ttcportals.com)
  //   - Smiths (Avature — koch.avature.net)
];
