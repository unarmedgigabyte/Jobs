import type { NextRequest } from "next/server";
import { handleUploadResumeOriginal } from "@/lib/resume-profiles-handler";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleUploadResumeOriginal(request, id);
}
