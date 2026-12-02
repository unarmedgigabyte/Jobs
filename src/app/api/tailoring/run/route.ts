import type { NextRequest } from "next/server";
import { handleRunTailoringHarness } from "@/lib/llm/tailoring-harness/route-handler";

export async function POST(request: NextRequest) {
  return handleRunTailoringHarness(request);
}
