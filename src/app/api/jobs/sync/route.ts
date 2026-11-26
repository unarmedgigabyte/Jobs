import { NextRequest } from "next/server";
import { handleGetJobSync, handlePostJobSync } from "@/lib/jobs-sync-handler";

export async function GET(_request: NextRequest) {
  return handleGetJobSync();
}

export async function POST(request: NextRequest) {
  return handlePostJobSync(request);
}
