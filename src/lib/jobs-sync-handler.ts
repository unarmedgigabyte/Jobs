import { NextRequest, NextResponse } from "next/server";
import { runJobSync, type SyncOptions, type SyncResult } from "@/lib/discovery/pipeline";
import { clampPaginationLimit } from "@/lib/public-jobs";
import {
  getAuthenticatedUser,
  hasValidBearerSecret,
  type SessionAuthSupabaseClient,
} from "@/lib/api-auth";

export interface JobSyncHandlerDeps {
  supabase?: SessionAuthSupabaseClient;
  cronSecret?: string;
  runSync?: (options: SyncOptions) => Promise<SyncResult>;
}

export async function handleGetJobSync(): Promise<NextResponse> {
  return NextResponse.json(
    { success: false, error: "Method not allowed. Use POST." },
    { status: 405, headers: { Allow: "POST" } }
  );
}

export async function handlePostJobSync(
  request: NextRequest,
  deps: JobSyncHandlerDeps = {}
): Promise<NextResponse> {
  const cronAuthorized = hasValidBearerSecret(request, deps.cronSecret);
  const user = cronAuthorized ? null : await getAuthenticatedUser(deps.supabase);

  if (!cronAuthorized && !user) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    let body: Record<string, unknown> = {};
    try {
      body = await request.json();
    } catch {
      // Empty body is valid; fall back to empty object
    }

    const sector =
      (typeof body.sector === "string" && body.sector) ||
      request.nextUrl.searchParams.get("sector") ||
      undefined;
    const location =
      (typeof body.location === "string" && body.location) ||
      request.nextUrl.searchParams.get("location") ||
      undefined;
    const country =
      (typeof body.country === "string" && body.country) ||
      request.nextUrl.searchParams.get("country") ||
      undefined;
    const rawLimit =
      typeof body.limit === "number"
        ? body.limit
        : request.nextUrl.searchParams.get("limit");
    const limit =
      rawLimit !== null && rawLimit !== undefined
        ? clampPaginationLimit(rawLimit)
        : undefined;
    const persist = body.persist !== false;
    const requireEntryLevel = body.requireEntryLevel === true;

    const executeSync = deps.runSync ?? runJobSync;
    const result = await executeSync({
      sector,
      location,
      country,
      limit,
      persist,
      requireEntryLevel,
    });

    return NextResponse.json(result, { status: result.success ? 200 : 500 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: (err as Error).message },
      { status: 500 }
    );
  }
}
