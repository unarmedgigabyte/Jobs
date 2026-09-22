import { NextRequest, NextResponse } from "next/server";
import { runJobSync } from "@/lib/discovery/pipeline";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const sector = searchParams.get("sector") ?? undefined;
    const location = searchParams.get("location") ?? undefined;
    const country = searchParams.get("country") ?? undefined;
    const limit = searchParams.get("limit") ? parseInt(searchParams.get("limit")!, 10) : undefined;
    const persist = searchParams.get("persist") !== "false";
    const requireEntryLevel = searchParams.get("entryLevel") === "true";

    const result = await runJobSync({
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

export async function POST(request: NextRequest) {
  try {
    let body: Record<string, unknown> = {};
    try {
      body = await request.json();
    } catch {
      // Empty body is valid; fall back to empty object
    }

    const sector = (body.sector as string) || request.nextUrl.searchParams.get("sector") || undefined;
    const location = (body.location as string) || request.nextUrl.searchParams.get("location") || undefined;
    const country = (body.country as string) || request.nextUrl.searchParams.get("country") || undefined;
    const limit = typeof body.limit === "number" ? body.limit : undefined;
    const persist = body.persist !== false;
    const requireEntryLevel = body.requireEntryLevel === true;

    const result = await runJobSync({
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
