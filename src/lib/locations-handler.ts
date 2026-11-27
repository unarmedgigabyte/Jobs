import { NextRequest, NextResponse } from "next/server";
import { searchWorldwideLocations } from "./locations-search";
import type { LocationKind, LocationSearchResponse } from "./location-types";

const VALID_KINDS = new Set<LocationKind>(["worldwide", "remote", "country", "city"]);

function parseBooleanParam(raw: string | null, defaultValue: boolean): boolean {
  if (raw === null) return defaultValue;
  const lowered = raw.trim().toLowerCase();
  if (lowered === "false" || lowered === "0" || lowered === "no") return false;
  if (lowered === "true" || lowered === "1" || lowered === "yes") return true;
  return defaultValue;
}

function parseLimitParam(raw: string | null, defaultValue = 12): number {
  if (!raw) return defaultValue;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return defaultValue;
  return Math.min(50, Math.max(1, parsed));
}

function parseKindsParam(raw: string | null): LocationKind[] | undefined {
  if (!raw || raw.trim().toLowerCase() === "all") return undefined;
  const kinds = raw
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter((k): k is LocationKind => VALID_KINDS.has(k as LocationKind));
  return kinds.length > 0 ? kinds : undefined;
}

export async function handleGetLocations(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = request.nextUrl;
  const q = (searchParams.get("q") ?? "").slice(0, 120);
  const limit = parseLimitParam(searchParams.get("limit"), 12);
  const includeWorldwide = parseBooleanParam(searchParams.get("includeWorldwide"), true);
  const includeRemote = parseBooleanParam(searchParams.get("includeRemote"), true);
  const kinds = parseKindsParam(searchParams.get("kinds"));

  const results = searchWorldwideLocations({
    q,
    limit,
    includeWorldwide,
    includeRemote,
    kinds,
  });

  const payload: LocationSearchResponse = {
    query: q.trim(),
    total: results.length,
    results,
  };

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      "Cache-Control": "public, max-age=300",
    },
  });
}
