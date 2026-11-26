import { loadDashboardData } from "@/lib/dashboard-loader";
import { DashboardWorkspace } from "@/components/dashboard/DashboardWorkspace";

export default async function DashboardPage() {
  const { jobs, fullName, profiles, activeProfileId, candidate } =
    await loadDashboardData();

  return (
    <DashboardWorkspace
      jobs={jobs}
      fullName={fullName}
      initialProfiles={profiles}
      initialActiveProfileId={activeProfileId}
      candidate={candidate}
    />
  );
}
