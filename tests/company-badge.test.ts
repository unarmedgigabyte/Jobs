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

test("resolveCompanyDomain derives domains from ATS tenant/board slugs and normalized brands while never returning aggregator hosts", () => {
  // Direct ATS tenant/board slugs derive employer domain (e.g. Workday, Greenhouse, Lever, Workable)
  assert.equal(
    resolveCompanyDomain(
      "Mystery Startup",
      "https://boards.greenhouse.io/mysterystartup/jobs/101"
    ),
    "mysterystartup.com"
  );
  assert.equal(
    resolveCompanyDomain(
      "Mystery Startup",
      "https://jobs.lever.co/mysterystartup/abc"
    ),
    "mysterystartup.com"
  );
  assert.equal(
    resolveCompanyDomain(
      "Mystery Startup",
      "https://apply.workable.com/mysterystartup/j/123/"
    ),
    "mysterystartup.com"
  );
  assert.equal(
    resolveCompanyDomain(
      "FTMEX Fortrea Clinical Development Mexico S.DeR.L.DeC.V.",
      "https://fortrea.wd1.myworkdayjobs.com/en-US/Fortrea_Careers/job/Mexico/1"
    ),
    "fortrea.com"
  );

  // Middleman aggregators & boards must never be mistaken for company domains
  for (const aggregatorUrl of [
    "https://mx.indeed.com/viewjob?jk=1",
    "https://himalayas.app/companies/foo/jobs/bar",
    "https://freehire.me/jobs/123",
    "https://torre.ai/post/123",
    "https://www.getonbrd.com/jobs/data-123",
  ]) {
    assert.equal(resolveCompanyDomain("Unknown Company", aggregatorUrl), null);
    const derived = resolveCompanyDomain("Fortrea", aggregatorUrl);
    assert.equal(derived, "fortrea.com");
  }

  // Empty or placeholder company names return null so clean initials fallback is used
  assert.equal(resolveCompanyDomain("Unknown Company"), null);
  assert.equal(resolveCompanyDomain("Confidential"), null);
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
