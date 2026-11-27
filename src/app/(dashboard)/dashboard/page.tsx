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
  }>;
}) {
  const [params, dashboardData] = await Promise.all([
    searchParams,
    loadDashboardData(),
  ]);
  const initialFilters = parseDashboardSearchParams(params);
  const { jobs, fullName, profiles, activeProfileId, candidate, isGuest } =
    dashboardData;

  return (
    <DashboardWorkspace
      jobs={jobs}
      fullName={fullName}
      initialProfiles={profiles}
      initialActiveProfileId={activeProfileId}
      candidate={candidate}
      isGuest={isGuest}
      initialRole={initialFilters.role}
      initialLocation={initialFilters.location}
      initialExperience={initialFilters.experience}
      initialJobId={initialFilters.jobId}
    />
  );
}
