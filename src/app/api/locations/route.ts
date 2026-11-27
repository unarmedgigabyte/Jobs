import type { NextRequest } from "next/server";
import { handleGetLocations } from "@/lib/locations-handler";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  return handleGetLocations(request);
}
