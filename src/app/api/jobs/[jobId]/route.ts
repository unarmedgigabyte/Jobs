import { NextRequest } from "next/server";
import { handleGetPublicJobById } from "@/lib/public-jobs";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  const { jobId } = await context.params;
  return handleGetPublicJobById(request, jobId);
}
