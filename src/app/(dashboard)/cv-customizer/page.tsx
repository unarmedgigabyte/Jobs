import { PageHeader } from "@/components/layout/PageHeader";
import { ResumeProfileManager } from "@/components/cv/ResumeProfileManager";
import { getPublicJobById } from "@/lib/public-jobs";
import { loadCandidateLanguages } from "@/lib/profile-service";
import { listResumeProfiles, ResumeProfileAuthError } from "@/lib/resume-profiles";
import { resolveTailoredReviewDiffEntries } from "@/lib/tailored-cv-diff";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";

export default async function CvCustomizerPage({
  searchParams,
}: {
  searchParams: Promise<{
    jobId?: string;
    profileId?: string;
    baseProfileId?: string;
    review?: string;
    jobUrl?: string;
    jobTitle?: string;
    jobCompany?: string;
  }>;
}) {
  const params = await searchParams;
  const jobId = params?.jobId;
  const requestedProfileId = params?.profileId;
  const requestedBaseProfileId = params?.baseProfileId;
  const isTailoredReview = params?.review === "tailored";
  const rawJobUrl =
    typeof params?.jobUrl === "string" && /^https?:\/\//i.test(params.jobUrl.trim())
      ? params.jobUrl.trim()
      : undefined;

  const [loadedJob, resumeLibrary, candidateLanguages] = await Promise.all([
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

  const fallbackReviewJob: JobPosting | undefined =
    !loadedJob && (rawJobUrl || params?.jobTitle || params?.jobCompany)
      ? {
          id: jobId || "tailored-review-job",
          title: params?.jobTitle?.trim() || "Target Role",
          company: params?.jobCompany?.trim() || "",
          location: "",
          remote: false,
          countryCode: "MX",
          sector: "data",
          source: "manual",
          postedAt: new Date().toISOString(),
          url: rawJobUrl || "",
          matchScore: 0,
          keySkillsMatched: [],
          keySkillsMissing: [],
          requiredSkills: [],
          description: "",
        }
      : undefined;

  const targetJob = loadedJob
    ? {
        ...loadedJob,
        url: loadedJob.url || rawJobUrl || "",
      }
    : fallbackReviewJob;

  const reviewDiffEntries = isTailoredReview
    ? resolveTailoredReviewDiffEntries({
        profiles: resumeLibrary.profiles,
        selectedProfileId: requestedProfileId,
        baseProfileId: requestedBaseProfileId,
        activeProfileId: resumeLibrary.activeProfileId,
      })
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={isTailoredReview ? "PDF Review & Apply" : "CV"}
        description={
          isTailoredReview
            ? "Review and edit your tailored US Letter PDF inline, download with your preferred filename, and apply directly on the employer's site."
            : "Manage up to 5 structured Resume Profiles, set your Active Resume for Match Scores, sync career history to your Candidate Profile, and export ATS Vector PDFs."
        }
      />
      <ResumeProfileManager
        initialProfiles={resumeLibrary.profiles}
        initialActiveProfileId={resumeLibrary.activeProfileId}
        initialSelectedProfileId={requestedProfileId}
        initialBaseProfileId={requestedBaseProfileId}
        initialJobId={jobId}
        initialReviewMode={isTailoredReview}
        diffEntries={reviewDiffEntries}
        targetJob={targetJob}
        jobTitle={targetJob?.title || (jobId ? "Target Role" : undefined)}
        candidateLanguages={candidateLanguages}
      />
    </div>
  );
}
