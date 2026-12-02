import type { NextRequest } from "next/server";
import { handleExtensionOptions } from "@/lib/extension-auth";
import { handlePostExtensionDraftAnswer } from "@/lib/extension-api-handler";

export async function OPTIONS(request: NextRequest) {
  return handleExtensionOptions(request);
}

export async function POST(request: NextRequest) {
  return handlePostExtensionDraftAnswer(request);
}
