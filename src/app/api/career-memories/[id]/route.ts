import type { NextRequest } from "next/server";
import {
  handleDeleteCareerMemory,
  handleGetCareerMemory,
  handleUpdateCareerMemory,
} from "@/lib/career-memory-handler";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleGetCareerMemory(request, id);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleUpdateCareerMemory(request, id);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleDeleteCareerMemory(request, id);
}
