import type { NextRequest } from "next/server";
import {
  handleCreateResumeProfile,
  handleListResumeProfiles,
} from "@/lib/resume-profiles-handler";

export async function GET(request: NextRequest) {
  return handleListResumeProfiles(request);
}

export async function POST(request: NextRequest) {
  return handleCreateResumeProfile(request);
}
