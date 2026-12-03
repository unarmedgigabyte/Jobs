import type { NextRequest } from "next/server";
import { handleDownloadResumePdf } from "@/lib/resume-profiles-handler";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleDownloadResumePdf(request, id);
}
