import type { NextRequest } from "next/server";
import { handleGetByokModels } from "@/lib/llm/byok-models-handler";

export async function GET(request: NextRequest) {
  return handleGetByokModels(request);
}
