import { NextRequest } from "next/server";
import { handlePostManualJobEntry } from "@/lib/manual-job-entry-handler";

export async function POST(request: NextRequest) {
  return handlePostManualJobEntry(request);
}
