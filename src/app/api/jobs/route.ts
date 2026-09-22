import { NextRequest, NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

// Reads data/jobs.json written by `npm run discover` (scripts/fetch-jobs.ts).
// No backend process required — file is the source of truth for now.

type JobPosting = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  remote: boolean;
  source: string;
  postedAt: string | null;
  matchScore: number;
  keySkillsMatched: string[];
  keySkillsMissing: string[];
  description: string | null;
  url: string;
};

function loadJobs(): JobPosting[] {
  const path = join(process.cwd(), "data", "jobs.json");
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf-8"));
    return Array.isArray(raw.jobs) ? raw.jobs : [];
  } catch {
    return [];
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const location = searchParams.get("location")?.toLowerCase();
  const title = searchParams.get("title")?.toLowerCase();
  const limit = parseInt(searchParams.get("limit") ?? "50", 10);

  let jobs = loadJobs();

  if (location) jobs = jobs.filter((j) => j.location?.toLowerCase().includes(location));
  if (title) jobs = jobs.filter((j) => j.title.toLowerCase().includes(title));
  jobs = jobs.slice(0, limit);

  return NextResponse.json({ jobs, total: jobs.length });
}

// POST /api/jobs — trigger discovery inline (no backend needed)
export async function POST(_request: NextRequest) {
  return NextResponse.json(
    { message: "Run `npm run discover` in terminal to refresh jobs." },
    { status: 200 }
  );
}
