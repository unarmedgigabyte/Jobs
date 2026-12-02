import type { NextRequest } from "next/server";
import { handleVerifyCareerMemoriesBatch } from "@/lib/career-memory-handler";

export async function POST(request: NextRequest) {
  return handleVerifyCareerMemoriesBatch(request);
}
