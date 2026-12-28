import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, type SessionAuthSupabaseClient } from "@/lib/api-auth";
import type { TableInsert, TableRow } from "@/lib/db-types";
import { normalizeToDbJobPosting, parsePostedDateToIso } from "@/lib/discovery/normalize";
import { canonicalizeSourceUrl } from "@/lib/discovery/url";
import {
  extractJobFromUrl,
  type ExtractJobFromUrlOptions,
} from "@/lib/job-url-extractor";
import { mapJobPostingRow, revalidatePublicJobsFeed } from "@/lib/public-jobs";
import { createClient } from "@/lib/supabase/server";
import {
  isMissingOptionalColumnError,
  OPTIONAL_JOB_POSTING_EMAIL_COLUMNS,
  stripOptionalColumns,
} from "@/lib/supabase/schema-cache-fallback";
import { runWithMissingUserRowFallback } from "@/lib/supabase/user-row-fallback";

const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_COMPANY_LENGTH = 150;
const MAX_LOCATION_LENGTH = 150;
const MAX_URL_LENGTH = 2048;
const MAX_DESCRIPTION_LENGTH = 100_000;

type JobPostingRow = TableRow<"job_postings">;
type DbErrorLike = {
  code?: string | null;
  message: string;
  details?: string | null;
  hint?: string | null;
};
type DbResult<T> = PromiseLike<{ data: T; error: DbErrorLike | null }>;

/**
 * Structural Supabase client contract for External Job persistence. It must be
 * the user-scoped (RLS-enforced) client, never the service-role client.
 */
export interface ManualEntrySupabaseClient extends SessionAuthSupabaseClient {
  from(table: "users"): {
    upsert(
      values: TableInsert<"users">,
      options?: { onConflict?: string }
    ): PromiseLike<{ error: DbErrorLike | null }>;
  };
  from(table: "job_postings"): {
    select(columns?: string): {
      eq(
        column: "source_url",
        value: string
      ): {
        eq(
          column: "submitted_by_user_id",
          value: string
        ): { maybeSingle(): DbResult<JobPostingRow | null> };
      };
    };
    insert(
      values: TableInsert<"job_postings">
    ): { select(columns?: string): { single(): DbResult<JobPostingRow | null> } };
    update(
      values: Partial<TableInsert<"job_postings">>
    ): {
      eq(
        column: "id",
        value: string
      ): { select(columns?: string): { single(): DbResult<JobPostingRow | null> } };
    };
  };
}

function json(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status });
}

function readField(body: Record<string, unknown>, key: string, max: number): string | null {
  const value = body[key];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > max ? null : trimmed;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function mapPersistenceWriteError(error: DbErrorLike | null): {
  httpStatus: number;
  status: string;
  error: string;
} {
  const code = error?.code ?? "";
  if (code === "23505") {
    return {
      httpStatus: 409,
      status: "duplicate_conflict",
      error: "This External Job URL is already saved in your External Jobs list.",
    };
  }
  if (code === "42501") {
    return {
      httpStatus: 403,
      status: "permission_denied",
      error:
        "You do not have permission to save this External Job. Please sign in again and retry.",
    };
  }
  if (code === "23514" || code === "23502" || code === "22P02") {
    return {
      httpStatus: 400,
      status: "validation_failed",
      error:
        "Some extracted Job Posting details were invalid and could not be saved. Try capturing this role with the FlowFRU Browser Extension.",
    };
  }
  if (code === "42703" || code === "PGRST204") {
    return {
      httpStatus: 500,
      status: "schema_error",
      error:
        "The External Job database schema is temporarily out of sync. Please try again shortly.",
    };
  }
  return {
    httpStatus: 500,
    status: "persistence_failed",
    error:
      "We could not save this External Job to your workspace right now. Please try again in a moment.",
  };
}

/**
 * External Job capture: an authenticated candidate submits either a job URL
 * (auto-extracted via public ATS APIs / structured metadata) or pre-extracted
 * job fields. Login-walled or bot-blocked portals return `422` with
 * `blocked: true` directing the candidate to the Browser Extension.
 */
export async function handlePostManualJobEntry(
  request: NextRequest,
  supabase?: ManualEntrySupabaseClient,
  extractOptions?: ExtractJobFromUrlOptions
): Promise<NextResponse> {
  const client = supabase ?? ((await createClient()) as unknown as ManualEntrySupabaseClient);
  const user = await getAuthenticatedUser(client);
  if (!user) return json({ success: false, error: "Unauthorized" }, 401);

  if (Number(request.headers.get("content-length") || 0) > MAX_REQUEST_BYTES) {
    return json({ success: false, error: "Submission is too large" }, 413);
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ success: false, error: "Request body must be a JSON object" }, 400);
  }

  let title = readField(body, "title", MAX_TITLE_LENGTH);
  let company = readField(body, "company", MAX_COMPANY_LENGTH);
  let url = readField(body, "url", MAX_URL_LENGTH);
  let description = readField(body, "description", MAX_DESCRIPTION_LENGTH);
  let descriptionHtml = readField(body, "descriptionHtml", MAX_DESCRIPTION_LENGTH);
  let location = readField(body, "location", MAX_LOCATION_LENGTH);
  const sector = readField(body, "sector", 50);
  const postedAtRaw = readField(body, "postedAt", 64);

  if (descriptionHtml === null) return json({ success: false, error: "Description HTML is invalid" }, 400);
  if (sector === null) return json({ success: false, error: "Sector is invalid" }, 400);
  if (postedAtRaw === null) return json({ success: false, error: "Posted date is invalid" }, 400);
  if (!url || !isHttpUrl(url)) {
    return json(
      {
        success: false,
        status: "invalid_url",
        error: "Please enter a valid http(s) Job Posting URL.",
      },
      400
    );
  }

  let postedAt = postedAtRaw ? parsePostedDateToIso(postedAtRaw) : null;
  const isUrlOnlyCapture = title === "" && company === "" && description === "";

  if (isUrlOnlyCapture) {
    const extracted = await extractJobFromUrl(url, extractOptions);
    if (extracted.status !== "extracted") {
      const blockedGuidance =
        "This site requires sign-in or blocks automated capture. Use the FlowFRU Browser Extension to capture this External Job in one click.";
      const statusResponses: Record<
        string,
        { httpStatus: number; body: Record<string, unknown> }
      > = {
        blocked: {
          httpStatus: 422,
          body: {
            success: false,
            status: "blocked",
            blocked: true,
            url: extracted.url,
            error: extracted.reason || blockedGuidance,
            message: extracted.reason || blockedGuidance,
          },
        },
        ssrf_blocked: {
          httpStatus: 400,
          body: { success: false, status: extracted.status, error: extracted.reason },
        },
        invalid_url: {
          httpStatus: 400,
          body: { success: false, status: extracted.status, error: extracted.reason },
        },
        timeout: {
          httpStatus: 504,
          body: {
            success: false,
            status: "timeout",
            url: extracted.url ?? url,
            error: extracted.reason,
            message: extracted.reason,
          },
        },
        too_large: {
          httpStatus: 413,
          body: {
            success: false,
            status: "too_large",
            url: extracted.url ?? url,
            error: extracted.reason,
            message: extracted.reason,
          },
        },
      };
      const mapped = statusResponses[extracted.status] ?? {
        httpStatus: 422,
        body: {
          success: false,
          status: extracted.status,
          blocked: false,
          url: extracted.url ?? url,
          error: extracted.reason,
          message: extracted.reason,
        },
      };
      return json(mapped.body, mapped.httpStatus);
    }

    title = extracted.job.title.slice(0, MAX_TITLE_LENGTH);
    company = extracted.job.company.slice(0, MAX_COMPANY_LENGTH);
    location = extracted.job.location.slice(0, MAX_LOCATION_LENGTH);
    url = extracted.job.url || url;
    description = extracted.job.description.slice(0, MAX_DESCRIPTION_LENGTH);
    descriptionHtml = extracted.job.descriptionHtml
      ? extracted.job.descriptionHtml.slice(0, MAX_DESCRIPTION_LENGTH)
      : "";
    postedAt = extracted.job.postedAt ?? postedAt;
  } else {
    if (!title) return json({ success: false, error: "Title is required" }, 400);
    if (!company) return json({ success: false, error: "Company is required" }, 400);
    if (!description) return json({ success: false, error: "Description is required" }, 400);
    if (location === null) return json({ success: false, error: "Location is invalid" }, 400);
  }

  const sourceUrl = canonicalizeSourceUrl(url);
  if (!sourceUrl) {
    return json(
      {
        success: false,
        status: "invalid_url",
        error: "Please enter a valid http(s) Job Posting URL.",
      },
      400
    );
  }

  const { data: existing, error: lookupError } = await client
    .from("job_postings")
    .select("*")
    .eq("source_url", sourceUrl)
    .eq("submitted_by_user_id", user.id)
    .maybeSingle();
  if (lookupError) {
    console.error("[external-job] Failed to check existing External Job:", {
      code: lookupError.code,
      message: lookupError.message,
      details: lookupError.details,
      userId: user.id,
      sourceUrl,
    });
    return json(
      {
        success: false,
        status: "persistence_failed",
        error:
          "We could not check your saved External Jobs right now. Please try again in a moment.",
      },
      500
    );
  }

  const privateJobId =
    existing?.id ??
    `manual_${user.id}_${createHash("sha256").update(sourceUrl).digest("hex").slice(0, 16)}`;

  const row = normalizeToDbJobPosting(
    {
      id: sourceUrl,
      title,
      company,
      location: location || null,
      url: sourceUrl,
      departments: [],
      postedAt,
      content: descriptionHtml || description,
      source: "manual",
      sector: sector || undefined,
    },
    {
      source: "manual",
      enabledSectorsOnly: false,
      fallbackSector: "tech",
      existingId: privateJobId,
      existingFirstSeenAt: existing?.first_seen_at ?? null,
      existingPostedAt: existing?.posted_at ?? null,
    }
  );
  if (!row) return json({ success: false, error: "Could not classify job posting" }, 400);

  const payload: TableInsert<"job_postings"> = {
    ...row,
    submitted_by_user_id: user.id,
  };

  let omitOptionalEmailColumns = false;
  const executeJobPostingWrite = (writePayload: TableInsert<"job_postings">) =>
    existing
      ? client
          .from("job_postings")
          .update(writePayload)
          .eq("id", existing.id)
          .select("*")
          .single()
      : client
          .from("job_postings")
          .insert(writePayload)
          .select("*")
          .single();

  const persistWithSchemaDriftFallback = async () => {
    const candidatePayload = omitOptionalEmailColumns
      ? (stripOptionalColumns(
          payload as Record<string, unknown>,
          OPTIONAL_JOB_POSTING_EMAIL_COLUMNS
        ).stripped as TableInsert<"job_postings">)
      : payload;

    const first = await executeJobPostingWrite(candidatePayload);
    if (
      first.error &&
      !omitOptionalEmailColumns &&
      isMissingOptionalColumnError(first.error, OPTIONAL_JOB_POSTING_EMAIL_COLUMNS)
    ) {
      omitOptionalEmailColumns = true;
      console.warn(
        "[external-job] Target job_postings schema is missing optional columns (apply_method, recruiter_email); retrying write without them.",
        { code: first.error.code, message: first.error.message }
      );
      const { stripped } = stripOptionalColumns(
        payload as Record<string, unknown>,
        OPTIONAL_JOB_POSTING_EMAIL_COLUMNS
      );
      return executeJobPostingWrite(stripped as TableInsert<"job_postings">);
    }
    return first;
  };

  const {
    result: { data: saved, error },
    userUpsertError,
  } = await runWithMissingUserRowFallback(client, user, persistWithSchemaDriftFallback);

  if (userUpsertError) {
    console.error("[external-job] Failed to bootstrap public.users row:", {
      code: userUpsertError.code,
      message: userUpsertError.message,
      userId: user.id,
    });
    return json(
      {
        success: false,
        status: "account_sync_failed",
        error:
          "Your account profile could not be initialized before saving this External Job. Please refresh and try again.",
      },
      500
    );
  }

  if (error || !saved) {
    if (error?.code === "23505") {
      const { data: raced } = await client
        .from("job_postings")
        .select("*")
        .eq("source_url", sourceUrl)
        .eq("submitted_by_user_id", user.id)
        .maybeSingle();
      if (raced) {
        revalidatePublicJobsFeed();
        return json({ success: true, duplicate: true, job: mapJobPostingRow(raced) }, 200);
      }
    }

    console.error("[external-job] Failed to persist job_postings row:", {
      code: error?.code,
      message: error?.message,
      details: error?.details,
      hint: error?.hint,
      userId: user.id,
      sourceUrl,
      isUpdate: Boolean(existing),
    });
    const mapped = mapPersistenceWriteError(error);
    return json(
      {
        success: false,
        status: mapped.status,
        error: mapped.error,
        message: mapped.error,
      },
      mapped.httpStatus
    );
  }

  revalidatePublicJobsFeed();
  return json({ success: true, job: mapJobPostingRow(saved) }, existing ? 200 : 201);
}
