#!/usr/bin/env tsx
// Standalone CLI script for running Ingest Pipeline adapters directly
// (local CLI or GitHub Actions scheduled sync writing to Supabase via service-role key).
//
// Usage:
//   npx tsx scripts/sync-jobs.ts [options]
//
// Options:
//   --cadence <fast|full|direct|quota> Run 2h fast MX/LatAm, 12h full + discovery, direct, or quota sync
//   --layer <1|2|3|4>          Filter adapters by Ingest Pipeline layer
//   --sector <name>            Filter adapters by sector (e.g. data, tech, all)
//   --location <text>          Filter jobs by location/URL substring (e.g. mexico)
//   --country <name>           Filter adapters by country (e.g. MX)
//   --limit <number>           Maximum jobs to fetch per adapter
//   --max-queries <number>     Per-run query cap for Layer 3 quota adapters (clamped 1..5)
//   --exclude-global-remote    Skip global middleman remote boards (Himalayas, RemoteOK, etc.)
//   --entry-level              Filter jobs for entry-level / recent-graduate signals
//   --no-persist               Dry run without persisting to Supabase job_postings
//   --help, -h                 Show this help message

import { defaultRegistry } from "../src/lib/discovery/registry";
import { runJobSync, SyncOptions } from "../src/lib/discovery/pipeline";
import { clampLayer3QueryBudget } from "../src/lib/discovery/adapters/mx-aggregators";
import type { IngestCadence, IngestLayer } from "../src/lib/discovery/types";

function parseArgs(args: string[]): SyncOptions & { help?: boolean } {
  const options: SyncOptions & { help?: boolean } = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--cadence" && i + 1 < args.length) {
      const val = args[++i].trim().toLowerCase();
      if (val === "fast" || val === "full" || val === "direct" || val === "quota") {
        options.cadence = val as IngestCadence;
      }
    } else if (arg === "--layer" && i + 1 < args.length) {
      const num = parseInt(args[++i], 10);
      if (num === 1 || num === 2 || num === 3 || num === 4) {
        options.layer = num as IngestLayer;
      }
    } else if (arg === "--sector" && i + 1 < args.length) {
      options.sector = args[++i];
    } else if (arg === "--location" && i + 1 < args.length) {
      options.location = args[++i];
    } else if (arg === "--country" && i + 1 < args.length) {
      options.country = args[++i];
    } else if (arg === "--limit" && i + 1 < args.length) {
      options.limit = parseInt(args[++i], 10);
    } else if (arg === "--max-queries" && i + 1 < args.length) {
      options.maxQueries = clampLayer3QueryBudget(parseInt(args[++i], 10));
    } else if (arg === "--exclude-global-remote") {
      options.excludeGlobalRemoteBoards = true;
    } else if (arg === "--entry-level" || arg === "--entryLevel") {
      options.requireEntryLevel = true;
    } else if (arg === "--no-persist") {
      options.persist = false;
    }
  }

  return options;
}

function printHelp() {
  console.log(`
Job Pipeline Sync CLI

Usage:
  npx tsx scripts/sync-jobs.ts [options]

Options:
  --cadence <fast|full|direct|quota>  Run 2h fast MX/LatAm, 12h full + discovery, direct, or quota sync
  --layer <1|2|3|4>         Filter adapters by Ingest Pipeline layer
  --sector <name>           Filter adapters by sector (e.g. data, tech, all)
  --location <text>         Filter jobs by location/URL substring (e.g. mexico)
  --country <name>          Filter adapters by country (e.g. MX)
  --limit <number>          Maximum postings to fetch per adapter
  --max-queries <number>    Per-run query cap for Layer 3 quota adapters (clamped 1..5)
  --exclude-global-remote   Skip global middleman remote boards
  --entry-level             Filter for entry-level / recent-graduate signals
  --no-persist              Dry run without persisting to Supabase job_postings
  --help, -h                Show this help message

Available registered adapters in registry:
${defaultRegistry.getAll().map((a) => `  - [L${a.layer ?? "?"}/${a.sector}] ${a.name} (${a.id}, country: ${a.country})`).join("\n")}
`);
}

async function main() {
  const args = process.argv.slice(2);
  const options = parseArgs(args);

  if (options.help) {
    printHelp();
    process.exit(0);
  }

  console.log("==================================================");
  console.log("  FLOWFRU ATS INGESTION PIPELINE SYNC");
  console.log("==================================================");
  console.log(`Cadence         : ${options.cadence ?? "all"}`);
  console.log(`Layer filter    : ${options.layer ?? "all"}`);
  console.log(`Sector filter   : ${options.sector ?? "all"}`);
  console.log(`Location filter : ${options.location ?? "none"}`);
  console.log(`Country filter  : ${options.country ?? "none"}`);
  console.log(`Max L3 queries  : ${options.maxQueries ?? "default (2)"}`);
  console.log(`Entry-level only: ${options.requireEntryLevel ? "yes" : "no"}`);
  console.log(`Persist to DB   : ${options.persist !== false ? "yes (Supabase job_postings)" : "no (dry run)"}`);
  console.log("--------------------------------------------------\n");

  const startTime = Date.now();
  const result = await runJobSync(options);
  const duration = ((Date.now() - startTime) / 1000).toFixed(2);

  console.log(`\nAdapters executed: ${result.adaptersRun.length} (${result.adaptersRun.join(", ")})`);
  console.log(`Fetch duration   : ${duration}s`);
  console.log(`Raw postings     : ${result.coverage.total}`);
  console.log(`After filter     : ${result.coverage.covered}`);
  console.log(`Upserted         : ${result.upserted ?? result.total} unique Job Postings`);
  console.log(`Closed (removed) : ${result.removedClosed ?? 0}`);
  console.log(`Closed (30d stale): ${result.staleClosed ?? 0}`);

  if (result.errors.length > 0) {
    console.log("\nErrors encountered during Ingest Pipeline run:");
    for (const err of result.errors) {
      console.log(`  - [${err.adapterId}]: ${err.message}`);
    }
  }

  if (result.jobs.length > 0) {
    console.log("\nSample newest jobs synced:");
    for (const job of result.jobs.slice(0, 5)) {
      console.log(`  * ${job.title} @ ${job.company} (${job.location})`);
      console.log(`    URL: ${job.url}`);
    }
    if (result.jobs.length > 5) {
      console.log(`  ... and ${result.jobs.length - 5} more jobs.`);
    }
  }

  console.log("\n==================================================");
  console.log(result.success ? "Sync completed successfully." : "Sync completed with warnings/errors.");
  console.log("==================================================\n");
}

main().catch((err) => {
  console.error("Fatal sync error:", err);
  process.exit(1);
});
