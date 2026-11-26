import type { NextRequest } from "next/server";
import {
  handleDeleteResumeProfile,
  handleGetResumeProfile,
  handleUpdateResumeProfile,
} from "@/lib/resume-profiles-handler";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleGetResumeProfile(request, id);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleUpdateResumeProfile(request, id);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleDeleteResumeProfile(request, id);
}
