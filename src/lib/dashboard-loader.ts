import type { TableRow } from "@/lib/db-types";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import { mapJobPostingRow, MAX_PUBLIC_JOBS_LIMIT } from "@/lib/public-jobs";
import {
  listResumeProfiles,
  type ResumeProfilesSupabaseClient,
} from "@/lib/resume-profiles";
import type { CloudResumeProfile, JobPosting } from "@/lib/types";
import {
  DEFAULT_CANDIDATE_DASHBOARD_CONTEXT,
  type CandidateDashboardContext,
} from "@/lib/dashboard-jobs";

export interface DashboardPageData {
  jobs: JobPosting[];
  fullName: string | null;
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
  candidate: CandidateDashboardContext;
  isGuest: boolean;
}

type ProfileDashboardRow = Pick<
  TableRow<"profiles">,
  | "full_name"
  | "primary_citizenship"
  | "secondary_citizenship"
  | "apply_scope"
  | "apply_countries"
  | "hide_restricted_citizenship_jobs"
>;

export interface DashboardSupabaseClient {
  auth: {
    getUser(): PromiseLike<{
      data: {
        user: {
          id: string;
          email?: string | null;
          user_metadata?: Record<string, unknown>;
        } | null;
      };
      error?: unknown;
    }>;
  };
  from(table: "job_postings"): {
    select(columns?: "*"): {
      eq(column: "status", value: "active"): {
        order(
          column: "posted_at",
          options?: { ascending?: boolean }
        ): {
          range(
            from: number,
            to: number
          ): PromiseLike<{
            data: TableRow<"job_postings">[] | null;
            error: { message: string } | null;
          }>;
        };
      };
    };
  };
  from(table: "profiles"): {
    select(columns: string): {
      eq(
        column: "user_id",
        value: string
      ): {
        maybeSingle(): PromiseLike<{
          data: ProfileDashboardRow | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
  from(table: "resume_profiles"): ReturnType<ResumeProfilesSupabaseClient["from"]>;
}

/**
 * Loads active Job Postings, user preferences (never touching eeo_responses),
 * and cloud Resume Profiles directly from Supabase for the authenticated Dashboard.
 */
export async function loadDashboardData(
  supabaseClient?: DashboardSupabaseClient
): Promise<DashboardPageData> {
  const supabase =
    supabaseClient ?? ((await createClient()) as unknown as DashboardSupabaseClient);

  const [jobsRes, authRes] = await Promise.all([
    supabase
      .from("job_postings")
      .select("*")
      .eq("status", "active")
      .order("posted_at", { ascending: false })
      .range(0, MAX_PUBLIC_JOBS_LIMIT - 1),
    getRequestAuthUser(supabase),
  ]);

  if (jobsRes.error) {
    console.warn("Could not load active job_postings from Supabase:", jobsRes.error.message);
  }

  const jobs = (jobsRes.data ?? []).map(mapJobPostingRow);
  const user = authRes.data.user;

  const isGuest = !user;

  let fullName: string | null = null;
  let profiles: CloudResumeProfile[] = [];
  let activeProfileId: string | null = null;
  let candidate: CandidateDashboardContext = isGuest
    ? {
        ...DEFAULT_CANDIDATE_DASHBOARD_CONTEXT,
        applyScope: "worldwide",
        applyCountries: [],
      }
    : { ...DEFAULT_CANDIDATE_DASHBOARD_CONTEXT };

  if (user) {
    try {
      const [profileRes, resumeLibrary] = await Promise.all([
        supabase
          .from("profiles")
          .select(
            "full_name, primary_citizenship, secondary_citizenship, apply_scope, apply_countries, hide_restricted_citizenship_jobs"
          )
          .eq("user_id", user.id)
          .maybeSingle(),
        listResumeProfiles({
          supabase: supabase as unknown as ResumeProfilesSupabaseClient,
          user,
        }),
      ]);

      const profileRow = profileRes.data;
      fullName =
        profileRow?.full_name ??
        (user.user_metadata?.full_name as string | undefined) ??
        null;

      if (profileRow) {
        candidate = {
          primaryCitizenship: profileRow.primary_citizenship ?? null,
          secondaryCitizenship: profileRow.secondary_citizenship ?? null,
          applyScope: profileRow.apply_scope ?? "specific",
          applyCountries:
            Array.isArray(profileRow.apply_countries) &&
            profileRow.apply_countries.length > 0
              ? profileRow.apply_countries
              : ["MX"],
          hideRestrictedCitizenshipJobs: Boolean(
            profileRow.hide_restricted_citizenship_jobs
          ),
        };
      }

      profiles = resumeLibrary.profiles;
      activeProfileId = resumeLibrary.activeProfileId;
    } catch (err) {
      console.warn(
        "Could not load user profile or cloud Resume Profiles for Dashboard:",
        err
      );
      fullName = (user.user_metadata?.full_name as string) ?? null;
    }
  }

  return {
    jobs,
    fullName,
    profiles,
    activeProfileId,
    candidate,
    isGuest,
  };
}
