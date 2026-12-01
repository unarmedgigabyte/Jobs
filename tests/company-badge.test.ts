import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCompanyLogoUrl,
  resolveCompanyDomain,
} from "../src/lib/company-logo";
import { companyDomain } from "../src/components/dashboard/CompanyBadge";

test("resolveCompanyDomain prioritizes explicit Company Watchlist verified domains over ATS URLs", () => {
  assert.equal(
    resolveCompanyDomain("DiDi", "https://boards.greenhouse.io/didi/jobs/123"),
    "didiglobal.com"
  );
  assert.equal(
    resolveCompanyDomain("Datadog", "https://boards.greenhouse.io/datadog/jobs/456"),
    "datadoghq.com"
  );
  assert.equal(
    resolveCompanyDomain("Kavak", "https://boards.greenhouse.io/kavak/jobs/789"),
    "kavak.com"
  );
  assert.equal(
    resolveCompanyDomain("Plata Card", "https://boards.greenhouse.io/platacard/jobs/1"),
    "platacard.mx"
  );
  assert.equal(
    resolveCompanyDomain("Yuno", "https://jobs.lever.co/yuno/abc"),
    "y.uno"
  );
  // Diacritic- and case-insensitive Watchlist matching (with regional suffix)
  assert.equal(resolveCompanyDomain("bbva mexico"), "bbva.mx");
});

test("resolveCompanyDomain extracts root employer domain from non-aggregator corporate source_url", () => {
  assert.equal(
    resolveCompanyDomain(
      "Acme Fintech MX",
      "https://careers.acme-fintech.com.mx/openings/data-analyst"
    ),
    "acme-fintech.com.mx"
  );
  assert.equal(
    resolveCompanyDomain(
      "Banamex Digital",
      "https://empleos.banamex.com.mx/vacante/42"
    ),
    "banamex.com.mx"
  );
  assert.equal(
    resolveCompanyDomain(
      "Unknown Direct Corp",
      "https://www.unknowndirect.io/jobs/backend"
    ),
    "unknowndirect.io"
  );
});

test("resolveCompanyDomain returns null for non-watchlist companies on ATS or aggregator hosts so monogram fallback is used", () => {
  // Direct ATS hosts belong to the ATS vendor, not the employer
  assert.equal(
    resolveCompanyDomain(
      "Mystery Startup",
      "https://boards.greenhouse.io/mysterystartup/jobs/101"
    ),
    null
  );
  assert.equal(
    resolveCompanyDomain(
      "Mystery Startup",
      "https://jobs.lever.co/mysterystartup/abc"
    ),
    null
  );
  assert.equal(
    resolveCompanyDomain(
      "Mystery Startup",
      "https://apply.workable.com/mysterystartup/j/123/"
    ),
    null
  );
  assert.equal(
    resolveCompanyDomain(
      "Mystery Startup",
      "https://mystery.wd5.myworkdayjobs.com/External/job/CDMX/1"
    ),
    null
  );

  // Middleman aggregators & boards must never be mistaken for company domains
  assert.equal(
    resolveCompanyDomain("Mystery Startup", "https://mx.indeed.com/viewjob?jk=1"),
    null
  );
  assert.equal(
    resolveCompanyDomain("Mystery Startup", "https://himalayas.app/companies/foo/jobs/bar"),
    null
  );
  assert.equal(
    resolveCompanyDomain("Mystery Startup", "https://freehire.me/jobs/123"),
    null
  );
  assert.equal(
    resolveCompanyDomain("Mystery Startup", "https://torre.ai/post/123"),
    null
  );
  assert.equal(
    resolveCompanyDomain("Mystery Startup", "https://www.getonbrd.com/jobs/data-123"),
    null
  );

  // No Watchlist entry and no URL -> null (clean initials fallback)
  assert.equal(resolveCompanyDomain("Unknown Boutique Studio"), null);
  assert.equal(resolveCompanyDomain(""), null);
  assert.equal(companyDomain(""), null);
});

test("buildCompanyLogoUrl uses zero-key Google Favicons at sz=128 and never Clearbit", () => {
  const url = buildCompanyLogoUrl("kavak.com");
  assert.equal(
    url,
    "https://www.google.com/s2/favicons?domain=kavak.com&sz=128"
  );
  assert.ok(!url.includes("clearbit"));
  assert.equal(buildCompanyLogoUrl(null), null);
  assert.equal(buildCompanyLogoUrl(""), null);
});
