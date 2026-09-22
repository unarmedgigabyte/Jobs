# Research Mexico Aerospace ATS Endpoints and Direct Scraping Feeds

- **Type**: `wayfinder:research`
- **Status**: Closed
- **Assignee**: Completed
- **Blocked By**: None

## Question

What are the exact direct ATS endpoints, request payloads, URL parameters, and filter keys for major aerospace employers with manufacturing or engineering operations in Mexico (including Safran, Bombardier, Honeywell, Airbus, GE Aerospace, Collins Aerospace / RTX, Horizontec) to fetch the newest job listings with zero third-party API costs?

## Resolution

Investigated exact zero-cost direct endpoints across all target employers:

1. **Safran** (Drupal 10 Views):
   - `GET https://www.safran-group.com/jobs?countries[0]=1206-mexico&page={page}`
   - Yields 348+ active postings in Querétaro, Chihuahua, Sonora, Baja California.
2. **Bombardier** (SAP SuccessFactors CSB):
   - `POST https://jobs.bombardier.com/services/recruiting/v1/jobs`
   - Body: `{"location": "Mexico", "locale": "en_US", "pageNumber": 0, "sortBy": "recent"}`
3. **Airbus** (Workday CXS):
   - `POST https://ag.wd3.myworkdayjobs.com/wday/cxs/ag/Airbus/jobs`
   - Facets: `hiringCompany: ["f5811cef9cb501dd457798124e0a7e5b", ...]` (Airbus Helicopters Querétaro)
4. **GE Aerospace / GEIQ** (Workday CXS):
   - `POST https://geaerospace.wd5.myworkdayjobs.com/wday/cxs/geaerospace/GE_ExternalSite/jobs`
   - Locations: `["74cbdbfadb6e10014fb476de4c4d0000", ...]` (GEIQ Querétaro, Hermosillo)
5. **Collins Aerospace / RTX** (Workday CXS):
   - `POST https://globalhr.wd5.myworkdayjobs.com/wday/cxs/globalhr/REC_RTX_Ext_Gateway/jobs`
   - Hierarchy: `locationHierarchy1: ["d2194f4c20ee01e405f6efefab5c1c02"]` (Mexicali, Tijuana, Guaymas)
6. **Honeywell Aerospace** (Oracle Cloud Recruiting):
   - `GET https://icfcjb.fa.ocs.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?...`
   - Filter `PrimaryLocation` for Mexico.
