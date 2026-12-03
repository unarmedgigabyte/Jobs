import { NextRequest, NextResponse } from "next/server";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { decryptFieldOrEmpty } from "@/lib/encryption";
import type { Json, TableRow } from "@/lib/db-types";

function safeDecrypt(value: Json | null | undefined): string {
  if (!value) return "";
  try {
    return decryptFieldOrEmpty(value);
  } catch {
    return "";
  }
}

interface StorageBucketClientLike {
  list: (prefix?: string) => Promise<{
    data: Array<{ name: string }> | null;
    error: { message: string } | null;
  }>;
  remove: (paths: string[]) => Promise<{
    data: unknown;
    error: { message: string } | null;
  }>;
}

export interface AccountDataSupabaseClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string; email?: string | null } | null };
      error: { message: string } | null;
    }>;
    signOut: () => Promise<{ error: { message: string } | null }>;
  };
  from: (table: string) => {
    select: (columns?: string) => {
      eq: (column: string, value: unknown) => PromiseLike<{
        data: unknown[] | null;
        error: { message: string } | null;
      }> & {
        maybeSingle: () => PromiseLike<{
          data: unknown | null;
          error: { message: string } | null;
        }>;
      };
    };
    delete: () => {
      eq: (column: string, value: unknown) => PromiseLike<{
        error: { message: string } | null;
      }>;
    };
  };
}

export interface AccountAdminSupabaseClient {
  auth: {
    admin: {
      deleteUser: (userId: string) => Promise<{
        data: unknown;
        error: { message: string } | null;
      }>;
    };
  };
  storage?: {
    listBuckets?: () => Promise<{
      data: Array<{ name: string }> | null;
      error: { message: string } | null;
    }>;
    from: (bucket: string) => StorageBucketClientLike;
  };
  from: (table: string) => {
    delete: () => {
      eq: (column: string, value: unknown) => PromiseLike<{
        error: { message: string } | null;
      }>;
    };
  };
}

/**
 * Exports all candidate-owned data as a downloadable JSON payload without exposing encrypted key blobs.
 */
export async function handleExportAccountData(
  _request: NextRequest,
  deps?: { supabase?: AccountDataSupabaseClient }
): Promise<NextResponse> {
  const supabase =
    deps?.supabase ?? ((await createClient()) as unknown as AccountDataSupabaseClient);
  const {
    data: { user },
    error: authError,
  } = await getRequestAuthUser(supabase);

  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [
    profileRes,
    eeoRes,
    resumesRes,
    memoriesRes,
    interviewsRes,
    externalJobsRes,
    jobStatesRes,
  ] = await Promise.all([
    supabase.from("profiles").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("eeo_responses").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("resume_profiles").select("*").eq("user_id", user.id),
    supabase.from("career_memories").select("*").eq("user_id", user.id),
    supabase.from("career_interview_sessions").select("*").eq("user_id", user.id),
    supabase
      .from("job_postings")
      .select("*")
      .eq("submitted_by_user_id", user.id),
    supabase.from("user_job_states").select("*").eq("user_id", user.id),
  ]);

  const rawProfile = profileRes.data as TableRow<"profiles"> | null;
  const profile = rawProfile
    ? {
        user_id: rawProfile.user_id,
        full_name: rawProfile.full_name,
        headline: rawProfile.headline,
        city: rawProfile.city,
        region: rawProfile.region,
        country: rawProfile.country,
        phone: safeDecrypt(rawProfile.phone_encrypted),
        address: safeDecrypt(rawProfile.address_encrypted),
        linkedin: rawProfile.linkedin,
        primary_citizenship: rawProfile.primary_citizenship,
        secondary_citizenship: rawProfile.secondary_citizenship,
        apply_scope: rawProfile.apply_scope,
        apply_countries: rawProfile.apply_countries,
        hide_restricted_citizenship_jobs:
          rawProfile.hide_restricted_citizenship_jobs,
        employment_types: rawProfile.employment_types,
        languages_json: rawProfile.languages_json,
        created_at: rawProfile.created_at,
        updated_at: rawProfile.updated_at,
      }
    : null;

  const rawEeo = eeoRes.data as TableRow<"eeo_responses"> | null;
  const eeoResponse = rawEeo
    ? {
        gender: safeDecrypt(rawEeo.gender_encrypted),
        raceEthnicity: safeDecrypt(rawEeo.race_ethnicity_encrypted),
        veteranStatus: safeDecrypt(rawEeo.veteran_status_encrypted),
        disabilityStatus: safeDecrypt(rawEeo.disability_status_encrypted),
        updated_at: rawEeo.updated_at,
      }
    : null;

  const exportPayload = {
    exportedAt: new Date().toISOString(),
    account: {
      id: user.id,
      email: user.email ?? null,
    },
    profile,
    eeoResponse,
    resumeProfiles: resumesRes.data ?? [],
    careerMemories: memoriesRes.data ?? [],
    careerInterviewSessions: interviewsRes.data ?? [],
    externalJobs: externalJobsRes.data ?? [],
    jobStates: jobStatesRes.data ?? [],
  };

  return new NextResponse(JSON.stringify(exportPayload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="flowfru-data-export.json"',
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Deletes the candidate's isolated EEO Response record.
 */
export async function handleClearEeoResponses(
  _request: NextRequest,
  deps?: { supabase?: AccountDataSupabaseClient }
): Promise<NextResponse> {
  const supabase =
    deps?.supabase ?? ((await createClient()) as unknown as AccountDataSupabaseClient);
  const {
    data: { user },
    error: authError,
  } = await getRequestAuthUser(supabase);

  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { error } = await supabase
    .from("eeo_responses")
    .delete()
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json(
      { error: error.message || "Failed to clear EEO Responses." },
      { status: 500 }
    );
  }

  return NextResponse.json({ cleared: true });
}

async function purgeUserStorageFiles(
  adminSupabase: AccountAdminSupabaseClient,
  userId: string
): Promise<void> {
  if (!adminSupabase.storage) return;

  const bucketNames = new Set<string>();
  if (adminSupabase.storage.listBuckets) {
    const { data: buckets } = await adminSupabase.storage.listBuckets();
    for (const bucket of buckets ?? []) {
      if (bucket.name) bucketNames.add(bucket.name);
    }
  } else {
    bucketNames.add("resumes");
    bucketNames.add("avatars");
    bucketNames.add("exports");
    bucketNames.add("resume-originals");
  }

  for (const bucketName of bucketNames) {
    try {
      const bucket = adminSupabase.storage.from(bucketName);
      const { data: objects } = await bucket.list(userId);
      if (objects && objects.length > 0) {
        const paths = objects
          .map((obj) => obj.name)
          .filter(Boolean)
          .map((name) => (name.startsWith(`${userId}/`) ? name : `${userId}/${name}`));
        if (paths.length > 0) {
          await bucket.remove(paths);
        }
      }
    } catch {
      // Bucket may not exist in all environments; continue purging remaining data
    }
  }
}

/**
 * Permanently deletes all Storage files, Postgres rows, and the Supabase Auth user after typed `DELETE` confirmation.
 */
export async function handleDeleteAccount(
  request: NextRequest,
  deps?: {
    supabase?: AccountDataSupabaseClient;
    adminSupabase?: AccountAdminSupabaseClient;
  }
): Promise<NextResponse> {
  const supabase =
    deps?.supabase ?? ((await createClient()) as unknown as AccountDataSupabaseClient);
  const {
    data: { user },
    error: authError,
  } = await getRequestAuthUser(supabase);

  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { confirmation?: unknown };
  try {
    body = (await request.json()) as { confirmation?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (body.confirmation !== "DELETE") {
    return NextResponse.json(
      { error: 'Please type "DELETE" exactly to confirm permanent account deletion.' },
      { status: 400 }
    );
  }

  const adminSupabase =
    deps?.adminSupabase ??
    (createServiceRoleClient() as unknown as AccountAdminSupabaseClient);

  // 1. Purge any Supabase Storage objects under user.id
  await purgeUserStorageFiles(adminSupabase, user.id);

  // 2. Purge all user-owned Postgres rows in FK-safe order
  const userOwnedDeletes: Array<{ table: string; column: string }> = [
    { table: "user_job_states", column: "user_id" },
    { table: "extension_tokens", column: "user_id" },
    { table: "career_interview_sessions", column: "user_id" },
    { table: "career_memories", column: "user_id" },
    { table: "onboarding_drafts", column: "user_id" },
    { table: "resume_profiles", column: "user_id" },
    { table: "eeo_responses", column: "user_id" },
    { table: "profiles", column: "user_id" },
    { table: "job_postings", column: "submitted_by_user_id" },
    { table: "users", column: "id" },
  ];

  for (const target of userOwnedDeletes) {
    const { error } = await adminSupabase
      .from(target.table)
      .delete()
      .eq(target.column, user.id);
    if (error) {
      return NextResponse.json(
        { error: `Failed to purge ${target.table}: ${error.message}` },
        { status: 500 }
      );
    }
  }

  // 3. Delete Supabase Auth user
  const { error: deleteAuthError } = await adminSupabase.auth.admin.deleteUser(
    user.id
  );
  if (deleteAuthError) {
    return NextResponse.json(
      { error: deleteAuthError.message || "Failed to delete Auth user." },
      { status: 500 }
    );
  }

  // 4. Clear current session cookie
  await supabase.auth.signOut().catch(() => null);

  return NextResponse.json({ deleted: true });
}
