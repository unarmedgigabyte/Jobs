import { loadDashboardData } from "@/lib/dashboard-loader";
import { parseDashboardSearchParams } from "@/lib/landing-search";
import { DashboardWorkspace } from "@/components/dashboard/DashboardWorkspace";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    role?: string;
    title?: string;
    location?: string;
    experience?: string;
    level?: string;
    jobId?: string;
    page?: string;
    pageSize?: string;
  }>;
}) {
  const params = await searchParams;
  const initialFilters = parseDashboardSearchParams(params);
  const dashboardData = await loadDashboardData(undefined, {
    location: initialFilters.location,
    page: params.page,
    pageSize: params.pageSize,
  });
  const {
    jobs,
    savedJobs,
    page,
    pageSize,
    totalCount,
    totalPages,
    totalPublicJobs,
    hasMorePublicJobs,
    fullName,
    profiles,
    activeProfileId,
    careerMemories,
    candidate,
    candidateLanguages,
    isGuest,
  } = dashboardData;

  return (
    <DashboardWorkspace
      jobs={jobs}
      savedJobs={savedJobs}
      initialPage={page}
      initialPageSize={pageSize}
      totalCount={totalCount}
      totalPages={totalPages}
      totalPublicJobs={totalPublicJobs}
      hasMorePublicJobs={hasMorePublicJobs}
      fullName={fullName}
      initialProfiles={profiles}
      initialActiveProfileId={activeProfileId}
      careerMemories={careerMemories}
      candidate={candidate}
      candidateLanguages={candidateLanguages}
      isGuest={isGuest}
      initialRole={initialFilters.role}
      initialLocation={initialFilters.location}
      initialExperience={initialFilters.experience}
      initialJobId={initialFilters.jobId}
    />
  );
}
