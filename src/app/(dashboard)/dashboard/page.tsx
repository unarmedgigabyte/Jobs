import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { createClient } from "@/lib/supabase/server";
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

export default async function DashboardPage() {
  const jobs = getJobs();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let fullName: string | null = null;
  let skills: string[] = [];

  if (user) {
    try {
      const [profileRes, resumeRes] = await Promise.all([
        supabase
          .from("profiles")
          .select("full_name")
          .eq("user_id", user.id)
          .maybeSingle(),
        supabase
          .from("resume_profiles")
          .select("parsed_skills")
          .eq("user_id", user.id)
          .order("is_active", { ascending: false })
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      fullName =
        profileRes.data?.full_name ??
        (user.user_metadata?.full_name as string | undefined) ??
        null;
      skills = resumeRes.data?.parsed_skills ?? [];
    } catch (err) {
      console.warn("Could not load user profile for CvPanel:", err);
      fullName = (user.user_metadata?.full_name as string) ?? null;
    }
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_320px]">
      <JobBoard jobs={jobs} />
      <CvPanel fullName={fullName} skills={skills} />
    </div>
  );
}
