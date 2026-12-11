import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUser, type SessionAuthSupabaseClient } from "@/lib/api-auth";
import {
  extractJobFromUrl,
  type ExtractJobFromUrlOptions,
} from "@/lib/job-url-extractor";
import { createClient } from "@/lib/supabase/server";

const MAX_REQUEST_BYTES = 16 * 1024;

function json(body: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(body, { status });
}

/**
 * Authenticated, SSRF-hardened Job Posting URL auto-extraction endpoint.
 * Resolves official public ATS JSON APIs first, falls back to schema.org/JobPosting
 * JSON-LD, semantic HTML readability (<main>/<article>/headings), and OpenGraph
 * metadata, and returns a graceful non-blocking fallback for bot-protected portals
 * (LinkedIn, Indeed, Glassdoor, Cloudflare challenges).
 */
export async function handlePostParseJobUrl(
  request: NextRequest,
  supabase?: SessionAuthSupabaseClient,
  options?: ExtractJobFromUrlOptions
): Promise<NextResponse> {
  const client = supabase ?? ((await createClient()) as unknown as SessionAuthSupabaseClient);
  const user = await getAuthenticatedUser(client);
  if (!user) {
    return json({ success: false, status: "unauthorized", error: "Unauthorized" }, 401);
  }

  if (Number(request.headers.get("content-length") || 0) > MAX_REQUEST_BYTES) {
    return json({ success: false, status: "invalid_url", error: "Request body is too large" }, 413);
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid JSON body");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json(
      { success: false, status: "invalid_url", error: "Request body must be a JSON object" },
      400
    );
  }

  const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
  if (!rawUrl) {
    return json(
      { success: false, status: "invalid_url", error: "A valid HTTPS job posting URL is required" },
      400
    );
  }

  const result = await extractJobFromUrl(rawUrl, options);

  switch (result.status) {
    case "extracted":
      return json(
        {
          success: true,
          status: "extracted",
          job: result.job,
        },
        200
      );

    case "blocked":
      return json(
        {
          success: false,
          status: "blocked",
          blocked: true,
          url: result.url,
          message: result.reason,
        },
        200
      );

    case "no_job_data":
    case "fetch_failed":
      return json(
        {
          success: false,
          status: result.status,
          blocked: false,
          url: result.url ?? rawUrl,
          message: result.reason,
        },
        200
      );

    case "timeout":
      return json(
        {
          success: false,
          status: "timeout",
          url: result.url ?? rawUrl,
          error: result.reason,
          message: result.reason,
        },
        504
      );

    case "too_large":
      return json(
        {
          success: false,
          status: "too_large",
          url: result.url ?? rawUrl,
          error: result.reason,
          message: result.reason,
        },
        413
      );

    case "ssrf_blocked":
    case "invalid_url":
      return json(
        {
          success: false,
          status: result.status,
          error: result.reason,
          message: result.reason,
        },
        400
      );
  }
}
