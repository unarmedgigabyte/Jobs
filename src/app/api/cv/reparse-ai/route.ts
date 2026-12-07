import type { NextRequest } from "next/server";
import { reparseCvWithAiRequest } from "@/lib/cv-ai-reparse-handler";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  return reparseCvWithAiRequest(request);
}
