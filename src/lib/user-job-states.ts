import { NextRequest, NextResponse } from "next/server";
import type { TableInsert, TableRow } from "@/lib/db-types";
import { createClient } from "@/lib/supabase/server";
import {
  runWithMissingUserRowFallback,
  type SupabaseWriteErrorLike,
  type UsersUpsertClient,
} from "@/lib/supabase/user-row-fallback";

export interface UserJobStateRecord {
  jobPostingId: string;
  isLiked: boolean;
  likedAt: string | null;
  isApplied: boolean;
  appliedAt: string | null;
}

export function mapUserJobStateRow(
  row: TableRow<"user_job_states">
): UserJobStateRecord {
  return {
    jobPostingId: row.job_posting_id,
    isLiked: Boolean(row.is_liked),
    likedAt: row.liked_at ?? null,
    isApplied: Boolean(row.is_applied),
    appliedAt: row.applied_at ?? null,
  };
}

export interface UserJobStatesSupabaseClient {
  auth: {
    getUser(): PromiseLike<{
      data: { user: { id: string; email?: string | null } | null };
      error?: unknown;
    }>;
  };
  from(table: "users"): ReturnType<UsersUpsertClient["from"]>;
  from(table: "job_postings"): {
    select(columns: string): {
      eq(
        column: "id",
        value: string
      ): {
        maybeSingle(): PromiseLike<{
          data: { id: string } | null;
          error: { message: string; code?: string | null } | null;
        }>;
      };
    };
  };
  from(table: "user_job_states"): {
    select(columns: string): {
      eq(
        column: "user_id",
        value: string
      ): {
        eq(
          column: "job_posting_id",
          value: string
        ): {
          maybeSingle(): PromiseLike<{
            data: TableRow<"user_job_states"> | null;
            error: { message: string; code?: string | null } | null;
          }>;
        };
      };
    };
    upsert(
      values: TableInsert<"user_job_states">,
      options?: { onConflict?: string }
    ): {
      select(columns: string): {
        single(): PromiseLike<{
          data: TableRow<"user_job_states"> | null;
          error: (SupabaseWriteErrorLike & { message: string }) | null;
        }>;
      };
    };
  };
}

/**
 * Authenticated handler for toggling per-user `isLiked` / `isApplied` state
 * on a Job Posting in `user_job_states`.
 */
export async function handleToggleUserJobState(
  request: NextRequest,
  jobId: string,
  supabaseClient?: UserJobStatesSupabaseClient
): Promise<NextResponse> {
  const normalizedJobId = jobId?.trim();
  if (!normalizedJobId) {
    return NextResponse.json({ error: "jobId is required." }, { status: 400 });
  }

  const supabase =
    supabaseClient ??
    ((await createClient()) as unknown as UserJobStatesSupabaseClient);

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;
  const hasLiked = typeof payload.isLiked === "boolean";
  const hasApplied = typeof payload.isApplied === "boolean";

  if (!hasLiked && !hasApplied) {
    return NextResponse.json(
      { error: "Provide boolean isLiked and/or isApplied." },
      { status: 400 }
    );
  }

  const { data: jobRow, error: jobErr } = await supabase
    .from("job_postings")
    .select("id")
    .eq("id", normalizedJobId)
    .maybeSingle();

  if (jobErr) {
    return NextResponse.json({ error: jobErr.message }, { status: 500 });
  }
  if (!jobRow) {
    return NextResponse.json({ error: "Job Posting not found." }, { status: 404 });
  }

  const { data: existing, error: existingErr } = await supabase
    .from("user_job_states")
    .select("*")
    .eq("user_id", user.id)
    .eq("job_posting_id", normalizedJobId)
    .maybeSingle();

  if (existingErr) {
    return NextResponse.json({ error: existingErr.message }, { status: 500 });
  }

  const nowIso = new Date().toISOString();

  const nextIsLiked = hasLiked
    ? (payload.isLiked as boolean)
    : Boolean(existing?.is_liked);
  const nextLikedAt = hasLiked
    ? nextIsLiked
      ? existing?.is_liked && existing.liked_at
        ? existing.liked_at
        : nowIso
      : null
    : existing?.liked_at ?? null;

  const nextIsApplied = hasApplied
    ? (payload.isApplied as boolean)
    : Boolean(existing?.is_applied);
  const nextAppliedAt = hasApplied
    ? nextIsApplied
      ? existing?.is_applied && existing.applied_at
        ? existing.applied_at
        : nowIso
      : null
    : existing?.applied_at ?? null;

  const { result: saveResult, userUpsertError } =
    await runWithMissingUserRowFallback(supabase, user, () =>
      supabase
        .from("user_job_states")
        .upsert(
          {
            user_id: user.id,
            job_posting_id: normalizedJobId,
            is_liked: nextIsLiked,
            liked_at: nextLikedAt,
            is_applied: nextIsApplied,
            applied_at: nextAppliedAt,
          },
          { onConflict: "user_id,job_posting_id" }
        )
        .select("*")
        .single()
    );

  if (userUpsertError) {
    return NextResponse.json(
      {
        error:
          userUpsertError.message ??
          "Could not initialize your account record to save job state.",
      },
      { status: 500 }
    );
  }

  const { data: saved, error: saveErr } = saveResult;

  if (saveErr || !saved) {
    return NextResponse.json(
      { error: saveErr?.message ?? "Failed to update job state." },
      { status: 500 }
    );
  }

  return NextResponse.json({ state: mapUserJobStateRow(saved) });
}
