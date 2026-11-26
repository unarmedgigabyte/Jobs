import { NextRequest } from "next/server";
import { handlePostCommunityJob } from "@/lib/community-job-handler";

export async function POST(request: NextRequest) {
  return handlePostCommunityJob(request);
}
