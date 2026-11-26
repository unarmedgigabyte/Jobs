import { NextRequest, NextResponse } from "next/server";
import {
  runJobSync,
  type IngestSupabaseClient,
  type SyncOptions,
  type SyncResult,
} from "@/lib/discovery/pipeline";
import type { AdapterRegistry } from "@/lib/discovery/registry";
import type { IngestLayer } from "@/lib/discovery/types";
import { clampPaginationLimit } from "@/lib/public-jobs";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import {
  getAuthenticatedUser,
  hasValidBearerSecret,
  type SessionAuthSupabaseClient,
} from "@/lib/api-auth";

export interface JobSyncHandlerDeps {
  supabase?: SessionAuthSupabaseClient;
  serviceSupabase?: IngestSupabaseClient;
  cronSecret?: string;
  registry?: AdapterRegistry;
  fetchImpl?: typeof fetch;
  now?: Date;
  runSync?: (options: SyncOptions) => Promise<SyncResult>;
}

export async function handleGetJobSync(): Promise<NextResponse> {
  return NextResponse.json(
    { success: false, error: "Method not allowed. Use POST." },
    { status: 405, headers: { Allow: "POST" } }
  );
}

function parseLayer(raw: unknown): IngestLayer | undefined {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim()
        ? Number.parseInt(raw, 10)
        : Number.NaN;
  if (num === 1 || num === 2 || num === 3 || num === 4) return num;
  return undefined;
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
    const adapterId =
      (typeof body.adapterId === "string" && body.adapterId) ||
      request.nextUrl.searchParams.get("adapterId") ||
      undefined;
    const layer = parseLayer(
      body.layer ?? request.nextUrl.searchParams.get("layer")
    );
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

    const serviceSupabase: IngestSupabaseClient | undefined = deps.runSync
      ? deps.serviceSupabase
      : deps.serviceSupabase ??
        (persist
          ? (createServiceRoleClient() as unknown as IngestSupabaseClient)
          : undefined);

    const executeSync = deps.runSync ?? runJobSync;
    const result = await executeSync({
      sector,
      location,
      country,
      limit,
      layer,
      adapterId,
      persist,
      requireEntryLevel,
      registry: deps.registry,
      supabase: serviceSupabase,
      fetchImpl: deps.fetchImpl,
      now: deps.now,
    });

    return NextResponse.json(result, { status: result.success ? 200 : 500 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: (err as Error).message },
      { status: 500 }
    );
  }
}
