import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { JobBoard } from "@/components/dashboard/JobBoard";
import { CvPanel } from "@/components/dashboard/CvPanel";
import type { JobPosting } from "@/lib/types";

function getJobs(): JobPosting[] {
  const path = join(process.cwd(), "data", "jobs.json");
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf-8"));
    return Array.isArray(raw.jobs) ? raw.jobs : [];
  } catch {
    return [];
  }
}

// Left column (nav) comes from AppShell — this page is the middle
// (job board) and right (CV) columns together.
export default function DashboardPage() {
  const jobs = getJobs();

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_320px]">
      <JobBoard jobs={jobs} />
      <CvPanel />
    </div>
  );
}
