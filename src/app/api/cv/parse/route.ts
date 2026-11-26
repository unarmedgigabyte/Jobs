import type { NextRequest } from "next/server";
import { parseResumeUploadRequest } from "@/lib/cv-parse-handler";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  return parseResumeUploadRequest(request);
}
