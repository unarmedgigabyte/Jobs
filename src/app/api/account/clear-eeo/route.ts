import type { NextRequest } from "next/server";
import { handleClearEeoResponses } from "@/lib/account-data-handler";

export async function POST(request: NextRequest) {
  return handleClearEeoResponses(request);
}
