import type { NextRequest } from "next/server";
import { handleOpenRouterOAuthCallback } from "@/lib/llm/openrouter-oauth-handler";

export async function GET(request: NextRequest) {
  return handleOpenRouterOAuthCallback(request);
}
