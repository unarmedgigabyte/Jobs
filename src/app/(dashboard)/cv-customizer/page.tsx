import { PageHeader } from "@/components/layout/PageHeader";
import { ResumeProfileManager } from "@/components/cv/ResumeProfileManager";
import { getPublicJobById } from "@/lib/public-jobs";

export default async function CvCustomizerPage({
  searchParams,
}: {
  searchParams: Promise<{ jobId?: string; profileId?: string }>;
}) {
  const params = await searchParams;
  const jobId = params?.jobId;
  const targetJob = jobId ? (await getPublicJobById(jobId)) ?? undefined : undefined;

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
