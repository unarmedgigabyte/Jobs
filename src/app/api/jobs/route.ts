import { NextRequest } from "next/server";
import { handleGetPublicJobs } from "@/lib/public-jobs";

export async function GET(request: NextRequest) {
  return handleGetPublicJobs(request);
}
