import type { NextRequest } from "next/server";
import {
  handleGetByokModels,
  handlePostByokModels,
} from "@/lib/llm/byok-models-handler";

export async function GET(request: NextRequest) {
  return handleGetByokModels(request);
}

export async function POST(request: NextRequest) {
  return handlePostByokModels(request);
}
