import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { PageHeader } from "@/components/layout/PageHeader";
import { ResumeProfileManager } from "@/components/cv/ResumeProfileManager";
import type { JobPosting, CvDiffEntry } from "@/lib/types";

function getJobById(jobId?: string): JobPosting | undefined {
  if (!jobId) return undefined;
  const path = join(process.cwd(), "data", "jobs.json");
  if (!existsSync(path)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(path, "utf-8"));
    const jobs: JobPosting[] = Array.isArray(raw.jobs) ? raw.jobs : [];
    return jobs.find((j) => j.id === jobId);
  } catch {
    return undefined;
  }
}

export default async function CvCustomizerPage({
  searchParams,
}: {
  searchParams: Promise<{ jobId?: string; profileId?: string }>;
}) {
  const params = await searchParams;
  const jobId = params?.jobId;
  const targetJob = getJobById(jobId);

  return (
    <>
      <PageHeader
        title="Resume profiles &amp; editor"
        description="Manage multi-role CV profiles, edit markdown in real time with live preview, and export to PDF or markdown."
      />
      <ResumeProfileManager
        initialJobId={jobId}
        targetJob={targetJob}
        jobTitle={targetJob?.title || (jobId ? "Target Role" : undefined)}
      />
    </>
  );
}
