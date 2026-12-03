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
import { runWithMissingUserRowFallback } from "@/lib/supabase/user-row-fallback";

const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_COMPANY_LENGTH = 150;
const MAX_LOCATION_LENGTH = 150;
const MAX_URL_LENGTH = 2048;
const MAX_DESCRIPTION_LENGTH = 100_000;

type JobPostingRow = TableRow<"job_postings">;
type DbResult<T> = PromiseLike<{ data: T; error: { message: string } | null }>;

/**
 * Structural Supabase client contract for Manual Job Entry. It must be the
 * user-scoped (RLS-enforced) client, never the service-role client.
 */
export interface ManualEntrySupabaseClient extends SessionAuthSupabaseClient {
  from(table: "users"): {
    upsert(
      values: TableInsert<"users">,
      options?: { onConflict?: string }
    ): PromiseLike<{ error: { message: string } | null }>;
  };
  from(table: "job_postings"): {
    select(columns?: string): {
      eq(
        column: "source_url",
        value: string
      ): { maybeSingle(): DbResult<JobPostingRow | null> };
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
  let location = readField(body, "location", MAX_LOCATION_LENGTH);
  const sector = readField(body, "sector", 50);
  const postedAtRaw = readField(body, "postedAt", 64);

  if (sector === null) return json({ success: false, error: "Sector is invalid" }, 400);
  if (postedAtRaw === null) return json({ success: false, error: "Posted date is invalid" }, 400);
  if (!url || !isHttpUrl(url)) {
    return json({ success: false, error: "A valid http(s) job URL is required" }, 400);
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
            error: blockedGuidance,
            message: blockedGuidance,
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
    postedAt = extracted.job.postedAt ?? postedAt;
  } else {
    if (!title) return json({ success: false, error: "Title is required" }, 400);
    if (!company) return json({ success: false, error: "Company is required" }, 400);
    if (!description) return json({ success: false, error: "Description is required" }, 400);
    if (location === null) return json({ success: false, error: "Location is invalid" }, 400);
  }

  const sourceUrl = canonicalizeSourceUrl(url);
  if (!sourceUrl) return json({ success: false, error: "A valid http(s) job URL is required" }, 400);

  const { data: existing, error: lookupError } = await client
    .from("job_postings")
    .select("*")
    .eq("source_url", sourceUrl)
    .maybeSingle();
  if (lookupError) return json({ success: false, error: "Could not save job posting" }, 500);

  if (existing && existing.submitted_by_user_id !== user.id) {
    // Shared catalog row owned by the system or another user: never overwrite.
    return json({ success: true, duplicate: true, job: mapJobPostingRow(existing) }, 200);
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
      content: description,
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

  const {
    result: { data: saved, error },
    userUpsertError,
  } = await runWithMissingUserRowFallback(client, user, () =>
    existing
      ? client
          .from("job_postings")
          .update(payload)
          .eq("id", existing.id)
          .select("*")
          .single()
      : client
          .from("job_postings")
          .insert(payload)
          .select("*")
          .single()
  );
  if (userUpsertError) {
    return json({ success: false, error: "Could not save job posting" }, 500);
  }
  if (error || !saved) {
    return json({ success: false, error: "Could not save job posting" }, 409);
  }

  revalidatePublicJobsFeed();
  return json({ success: true, job: mapJobPostingRow(saved) }, existing ? 200 : 201);
}
