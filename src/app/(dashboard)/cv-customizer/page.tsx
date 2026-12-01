import { PageHeader } from "@/components/layout/PageHeader";
import { ResumeProfileManager } from "@/components/cv/ResumeProfileManager";
import { getPublicJobById } from "@/lib/public-jobs";
import { loadCandidateLanguages } from "@/lib/profile-service";
import { listResumeProfiles, ResumeProfileAuthError } from "@/lib/resume-profiles";
import type { CloudResumeProfile } from "@/lib/types";

export default async function CvCustomizerPage({
  searchParams,
}: {
  searchParams: Promise<{ jobId?: string; profileId?: string }>;
}) {
  const params = await searchParams;
  const jobId = params?.jobId;
  const requestedProfileId = params?.profileId;

  const [targetJob, resumeLibrary, candidateLanguages] = await Promise.all([
    jobId ? getPublicJobById(jobId) : Promise.resolve(null),
    listResumeProfiles().catch((error): {
      profiles: CloudResumeProfile[];
      activeProfileId: string | null;
    } => {
      if (!(error instanceof ResumeProfileAuthError)) {
        console.warn("Could not preload cloud Resume Profiles:", error);
      }
      return { profiles: [], activeProfileId: null };
    }),
    loadCandidateLanguages().catch(() => []),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="CV"
        description="Manage up to 5 structured Resume Profiles, set your Active Resume for Match Scores, sync career history to your Candidate Profile, and export ATS Vector PDFs."
      />
      <ResumeProfileManager
        initialProfiles={resumeLibrary.profiles}
        initialActiveProfileId={resumeLibrary.activeProfileId}
        initialSelectedProfileId={requestedProfileId}
        initialJobId={jobId}
        targetJob={targetJob ?? undefined}
        jobTitle={targetJob?.title || (jobId ? "Target Role" : undefined)}
        candidateLanguages={candidateLanguages}
      />
    </div>
  );
}
