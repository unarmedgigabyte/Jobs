import type { NextRequest } from "next/server";
import { handleOpenRouterOAuthStart } from "@/lib/llm/openrouter-oauth-handler";

export async function GET(request: NextRequest) {
  return handleOpenRouterOAuthStart(request);
}
