import type { NextRequest } from "next/server";
import {
  handleCreateCareerMemory,
  handleListCareerMemories,
} from "@/lib/career-memory-handler";

export async function GET(request: NextRequest) {
  return handleListCareerMemories(request);
}

export async function POST(request: NextRequest) {
  return handleCreateCareerMemory(request);
}
