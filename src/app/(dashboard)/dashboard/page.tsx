import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { createClient } from "@/lib/supabase/server";
import { listResumeProfiles, type ResumeProfilesSupabaseClient } from "@/lib/resume-profiles";
import { DashboardWorkspace } from "@/components/dashboard/DashboardWorkspace";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";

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

export default async function DashboardPage() {
  const jobs = getJobs();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let fullName: string | null = null;
  let profiles: CloudResumeProfile[] = [];
  let activeProfileId: string | null = null;

  if (user) {
    try {
      const [profileRes, resumeLibrary] = await Promise.all([
        supabase
          .from("profiles")
          .select("full_name")
          .eq("user_id", user.id)
          .maybeSingle(),
        listResumeProfiles({
          supabase: supabase as unknown as ResumeProfilesSupabaseClient,
        }),
      ]);
      fullName =
        profileRes.data?.full_name ??
        (user.user_metadata?.full_name as string | undefined) ??
        null;
      profiles = resumeLibrary.profiles;
      activeProfileId = resumeLibrary.activeProfileId;
    } catch (err) {
      console.warn("Could not load user profile or cloud Resume Profiles for Dashboard:", err);
      fullName = (user.user_metadata?.full_name as string) ?? null;
    }
  }

  return (
    <DashboardWorkspace
      jobs={jobs}
      fullName={fullName}
      initialProfiles={profiles}
      initialActiveProfileId={activeProfileId}
    />
  );
}
