import { exec, execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";

const TOTAL_STAGES = 5;
let currentStage = 0;

// ANSI Colors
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

    // Using readline with muted output for password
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
        // Ctrl+C
        process.exit(0);
      } else if (c === "\b" || c === "\x7f") {
        // Backspace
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
  console.log(`\n${BOLD}${BLUE}  Supabase Database Setup for NEEDJOB${RESET}`);
  console.log(`${DIM}  ${TOTAL_STAGES} stages${RESET}\n`);
  console.log(`${DIM}  This wizard opens each required page in your browser and automatically`);
  console.log(`  configures your .env file and Prisma database connection.${RESET}\n`);
  await pause("Ready to start?");

  // ── Stage 1: Supabase Project ──────────────────────────────────────────
  stage("Supabase: Project Dashboard");
  console.log("  We will connect your Supabase PostgreSQL database to Prisma.");
  console.log("  If you do not have a project yet, click 'New Project' and set your database password.");
  openUrl("https://supabase.com/dashboard/projects");
  console.log(`  ${BLUE}•${RESET} Select your Supabase project (or create a new one).`);
  console.log(`  ${BLUE}•${RESET} Make sure you have your database password ready.`);
  await pause();

  // ── Stage 2: Enable pgvector ───────────────────────────────────────────
  stage("Supabase: Enable pgvector Extension");
  console.log("  NEEDJOB uses pgvector for semantic CV & Job posting matching.");
  openUrl("https://supabase.com/dashboard/project/_/database/extensions");
  console.log(`  ${BLUE}•${RESET} In Supabase sidebar, go to Database -> Extensions.`);
  console.log(`  ${BLUE}•${RESET} Search for 'vector' and toggle it ON to enable 'pgvector'.`);
  console.log(`  ${DIM}Alternative: In SQL Editor, run: CREATE EXTENSION IF NOT EXISTS vector;${RESET}`);
  await pause("Press Enter once pgvector is enabled...");

  // ── Stage 3: Grab Connection String ────────────────────────────────────
  stage("Supabase: Copy Connection URI");
  console.log("  We need your PostgreSQL connection string.");
  openUrl("https://supabase.com/dashboard/project/_/settings/database");
  console.log(`  ${BLUE}•${RESET} In Supabase sidebar, go to Project Settings -> Database.`);
  console.log(`  ${BLUE}•${RESET} Scroll to 'Connection string' -> Select 'URI' tab.`);
  console.log(`  ${BLUE}•${RESET} Choose Mode: 'Session' (port 5432) or 'Transaction' (port 6543).`);
  console.log(`  ${BLUE}•${RESET} Copy the URI and replace [YOUR-PASSWORD] with your real database password.`);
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
  if (fs.existsSync(path.resolve(process.cwd(), "backend"))) {
    writeEnv("DATABASE_URL", dbUrl, "backend/.env");
  }

  // ── Stage 4: Run Prisma Schema Migration ───────────────────────────────
  stage("Prisma: Generate & Push Schema");
  console.log("  Generating Prisma client and pushing schema to Supabase...");
  try {
    execSync("npx prisma generate", { stdio: "inherit" });
    execSync("npx prisma db push --accept-data-loss", { stdio: "inherit" });
    console.log(`\n  ${GREEN}✓ Prisma schema applied successfully!${RESET}`);
  } catch (err) {
    console.log(`\n  ${YELLOW}⚠ Prisma schema push encountered an error.${RESET}`);
    console.log("  Please check your connection string, password, or network access.");
  }
  await pause();

  // ── Stage 5: Healthcheck Verification ──────────────────────────────────
  stage("Verification: Database Liveness Check");
  console.log("  Running healthcheck script to verify database connection...\n");
  try {
    execSync("npx tsx scripts/verify-db-connection.ts", { stdio: "inherit" });
    console.log(`\n  ${GREEN}✓ Database connection verified!${RESET}`);
  } catch (err) {
    console.log(`\n  ${YELLOW}⚠ Database verification test reported an issue.${RESET}`);
  }
  await pause("Press Enter to complete setup...");

  // Finish screen
  clearScreen();
  console.log(`\n${BOLD}${GREEN}  ✓ Supabase Setup Complete!${RESET}\n`);
  console.log(`  ${DIM}Your application is now connected to PostgreSQL + pgvector.${RESET}`);
  console.log(`  ${DIM}You can re-test the connection anytime with: npm run db:verify${RESET}\n`);
}

run().catch((err) => {
  console.error("Setup error:", err);
  process.exit(1);
});
