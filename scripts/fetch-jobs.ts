// Runs the whole discovery pipeline once: fetch every company in the
// registry, filter to Mexico + entry-level/recent-graduate, and write
// the survivors to data/jobs.json — which /api/jobs reads if present.
//
// Run it with: npx tsx scripts/fetch-jobs.ts
//
// Reports coverage the way pinloop does: the fraction that made it
// through comes first, then the specific reason for every drop — never
// a silent "some were filtered out."

import { writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { COMPANY_WATCHLIST } from "../src/lib/discovery/company-watchlist";
import { greenhouseAdapter } from "../src/lib/discovery/adapters/greenhouse";
import { leverAdapter } from "../src/lib/discovery/adapters/lever";
import { workdayAdapter } from "../src/lib/discovery/adapters/workday";
import { ashbyAdapter } from "../src/lib/discovery/adapters/ashby";
import { safranDrupalAdapter } from "../src/lib/discovery/adapters/safran-drupal";
import { runDiscoveryFilter } from "../src/lib/discovery/filters";
import { normalizeToJobPosting } from "../src/lib/discovery/normalize";
import type { AtsAdapter, RawJob } from "../src/lib/discovery/types";

const ADAPTERS: Record<string, AtsAdapter> = {
  greenhouse: greenhouseAdapter,
  lever: leverAdapter,
  workday: workdayAdapter,
  ashby: ashbyAdapter,
  "safran-drupal": safranDrupalAdapter,
};

// Dormant (aerospace/automotive) entries are skipped unless --include-dormant is passed.
const INCLUDE_DORMANT = process.argv.includes("--include-dormant");
const WATCHLIST = COMPANY_WATCHLIST.filter((entry) => INCLUDE_DORMANT || !entry.dormant);

async function main() {
  console.log(`Fetching ${WATCHLIST.length} companies from the Company Watchlist...\n`);

  const allJobs: RawJob[] = [];
  const perCompanyReport: string[] = [];

  for (const entry of WATCHLIST) {
    const adapter = ADAPTERS[entry.adapter];
    const verifiedTag = entry.verified ? "verified" : "UNVERIFIED";
    try {
      const result = await adapter.fetchJobs(entry);
      if (result.status === "ok") {
        allJobs.push(...result.jobs);
        perCompanyReport.push(`  ${entry.company} (${entry.adapter}, ${verifiedTag}): ${result.jobs.length} postings fetched`);
      } else if (result.status === "gone") {
        perCompanyReport.push(`  ${entry.company} (${entry.adapter}, ${verifiedTag}): source returned 404 — registry entry is stale`);
      } else {
        perCompanyReport.push(`  ${entry.company} (${entry.adapter}, ${verifiedTag}): ERROR — ${result.message}`);
      }
    } catch (err) {
      perCompanyReport.push(`  ${entry.company} (${entry.adapter}, ${verifiedTag}): THREW — ${(err as Error).message}`);
    }
  }

  console.log("Per-company fetch results:");
  console.log(perCompanyReport.join("\n"));
  console.log(`\nTotal postings fetched across all companies: ${allJobs.length}`);

  const { survivors, dropped, coverage } = runDiscoveryFilter(allJobs, {
    locationSubstring: "mexico",
    requireEntryLevelSignal: true,
  });

  console.log(`\nFilter coverage: ${coverage.covered}/${coverage.total} postings kept (Mexico + entry-level/recent-grad signal)`);
  if (dropped.length > 0) {
    console.log("\nDropped, with reasons:");
    for (const d of dropped.slice(0, 20)) {
      console.log(`  [${d.id}] ${d.title} — ${d.reason}`);
    }
    if (dropped.length > 20) {
      console.log(`  ... and ${dropped.length - 20} more (see the full list by removing this slice in the script if you need it)`);
    }
  }

  const jobPostings = survivors.map((job) =>
    normalizeToJobPosting(job, job.company.toLowerCase().replace(/\s+/g, "-"))
  );

  if (jobPostings.length === 0) {
    console.log("\n0 survivors — keeping existing data/jobs.json intact. Fix source errors above first.");
    return;
  }

  const outDir = join(__dirname, "..", "data");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, "jobs.json");
  writeFileSync(outPath, JSON.stringify({ fetchedAt: new Date().toISOString(), jobs: jobPostings }, null, 2));

  console.log(`\nWrote ${jobPostings.length} postings to ${outPath}`);
  console.log("/api/jobs will serve these automatically the next time it's called.");
}

main().catch((err) => {
  console.error("fetch-jobs failed:", err);
  process.exit(1);
});
