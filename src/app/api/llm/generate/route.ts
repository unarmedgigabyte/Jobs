import { NextRequest } from "next/server";
import { handleGenerateLlm } from "@/lib/llm/generate-handler";

export async function POST(request: NextRequest) {
  return handleGenerateLlm(request);
}
