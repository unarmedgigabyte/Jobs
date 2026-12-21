import { exec, execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";

const TOTAL_STAGES = 3;
let currentStage = 0;

export const SUPABASE_MIGRATION_FILES = [
  "supabase/migrations/20261126000001_canonical_schema.sql",
  "supabase/migrations/20261127000001_structured_resume_and_profile_sync.sql",
  "supabase/migrations/20261130000001_nullable_job_posted_at.sql",
  "supabase/migrations/20261130000002_language_proficiency.sql",
  "supabase/migrations/20261202000001_wave2_career_memory_and_extension.sql",
  "supabase/migrations/20261203000001_user_job_states.sql",
  "supabase/migrations/20261203000002_private_external_jobs_rls.sql",
  "supabase/migrations/20261203000003_wave3_resume_pdf_fidelity.sql",
  "supabase/migrations/20261203000004_private_external_jobs_partial_unique.sql",
  "supabase/migrations/20261207000001_screening_defaults.sql",
  "supabase/migrations/20261207000002_high_volume_discovery_and_email_apply.sql",
  "supabase/migrations/20261211000001_screening_defaults_company_exceptions.sql",
  "supabase/migrations/20261211000002_resume_original_docx_metadata.sql",
  "supabase/migrations/20261215000001_pending_tailored_cvs.sql",
] as const;

const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";
const BLUE = "\x1b[34m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";

function clearScreen() {
  process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
}

function openUrl(url: string) {
  console.log(`  ${GREEN}↗ opening${RESET} ${url}`);
  const platform = process.platform;
  try {
    if (platform === "win32") {
      exec(`start "" "${url}"`);
    } else if (platform === "darwin") {
      exec(`open "${url}"`);
    } else {
      exec(`xdg-open "${url}"`);
    }
  } catch {
    console.log(`  ${YELLOW}⚠ Could not open browser automatically. Please visit:${RESET} ${url}`);
  }
}

function pause(promptText = "Press Enter to continue..."): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(`  ${DIM}${promptText}${RESET} `, () => {
      rl.close();
      resolve();
    });
  });
}

function askSecret(promptText: string): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(`  ${BOLD}${promptText}${RESET} `);
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    const stdin = process.stdin;
    const isRaw = stdin.isRaw;
    if (stdin.setRawMode) {
      stdin.setRawMode(true);
    }

    let input = "";
    const onData = (char: Buffer) => {
      const c = char.toString("utf8");
      if (c === "\n" || c === "\r" || c === "\u0004") {
        stdin.removeListener("data", onData);
        if (stdin.setRawMode) stdin.setRawMode(isRaw);
        process.stdout.write("\n");
        rl.close();
        resolve(input.trim());
      } else if (c === "\u0003") {
        process.exit(0);
      } else if (c === "\b" || c === "\x7f") {
        if (input.length > 0) {
          input = input.slice(0, -1);
        }
      } else {
        input += c;
      }
    };

    stdin.on("data", onData);
  });
}

function writeEnv(key: string, value: string, targetFile = ".env") {
  const envPath = path.resolve(process.cwd(), targetFile);
  let content = "";
  if (fs.existsSync(envPath)) {
    content = fs.readFileSync(envPath, "utf-8");
  }

  const lines = content.split(/\r?\n/).filter((l) => !l.startsWith(`${key}=`));
  lines.push(`${key}="${value}"`);
  fs.writeFileSync(envPath, lines.join("\n").trim() + "\n", "utf-8");
  console.log(`  ${GREEN}✓ wrote${RESET} ${key} → ${targetFile}`);
}

function stage(name: string) {
  clearScreen();
  currentStage++;
  console.log(`\n${BOLD}${BLUE}▸ Stage ${currentStage}/${TOTAL_STAGES} · ${name}${RESET}\n`);
}

async function run() {
  clearScreen();
  console.log(`\n${BOLD}${BLUE}  Supabase Database Setup for FlowFRU${RESET}`);
  console.log(`${DIM}  ${TOTAL_STAGES} stages${RESET}\n`);
  console.log(`${DIM}  Configures DATABASE_URL and verifies the canonical 6-table Supabase SQL migration.${RESET}\n`);
  await pause("Ready to start?");

  stage("Supabase: Project Dashboard");
  openUrl("https://supabase.com/dashboard/projects");
  console.log(`  ${BLUE}•${RESET} Select your FlowFRU Supabase project (or create a new one).`);
  console.log(`  ${BLUE}•${RESET} Ensure your database password is ready.`);
  await pause();

  stage("Supabase: Copy Connection URI");
  openUrl("https://supabase.com/dashboard/project/_/settings/database");
  console.log(`  ${BLUE}•${RESET} Go to Project Settings -> Database -> Connection string (URI).`);
  console.log(`  ${DIM}Format: postgresql://postgres.[ref]:[password]@aws-0-[region].pooler.supabase.com:6543/postgres${RESET}\n`);

  let dbUrl = "";
  while (!dbUrl) {
    dbUrl = await askSecret("Paste the full connection string (DATABASE_URL):");
    if (!dbUrl.startsWith("postgres://") && !dbUrl.startsWith("postgresql://")) {
      console.log(`  ${YELLOW}⚠ Invalid connection string. Must start with postgresql:// or postgres://${RESET}`);
      dbUrl = "";
    }
  }

  writeEnv("DATABASE_URL", dbUrl, ".env");

  stage("Verification: Canonical 6-Table Migration & RLS Check");
  console.log("  Running npm run db:verify against Postgres...\n");
  try {
    execSync("npm run db:verify", { stdio: "inherit" });
    console.log(`\n  ${GREEN}✓ Supabase canonical schema verified!${RESET}`);
  } catch {
    console.log(`\n  ${YELLOW}⚠ Database verification reported an issue.${RESET}`);
  }
  await pause("Press Enter to complete setup...");

  clearScreen();
  console.log(`\n${BOLD}${GREEN}  ✓ FlowFRU Supabase Setup Complete!${RESET}\n`);
  console.log(`  ${DIM}Apply these SQL migrations in order via Supabase SQL Editor or CLI:${RESET}`);
  for (const migrationFile of SUPABASE_MIGRATION_FILES) {
    console.log(`  ${DIM}  • ${migrationFile}${RESET}`);
  }
  console.log(
    `  ${DIM}If PostgREST reports a stale schema cache (PGRST204), run in SQL Editor: NOTIFY pgrst, 'reload schema';${RESET}`
  );
  console.log(`  ${DIM}Re-run verification anytime with: npm run db:verify${RESET}\n`);
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].replace(/\\/g, "/").endsWith("scripts/setup-supabase-db.ts");

if (isDirectExecution) {
  run().catch((err) => {
    console.error("Setup error:", err);
    process.exit(1);
  });
}
