import { NextRequest } from "next/server";
import { handleToggleUserJobState } from "@/lib/user-job-states";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  const { jobId } = await context.params;
  return handleToggleUserJobState(request, jobId);
}
