import { NextRequest } from "next/server";
import { handlePostExtensionWebAiImport } from "@/lib/extension-api-handler";
import { handleExtensionOptions } from "@/lib/extension-auth";

export async function OPTIONS(request: NextRequest) {
  return handleExtensionOptions(request);
}

export async function POST(request: NextRequest) {
  return handlePostExtensionWebAiImport(request);
}
