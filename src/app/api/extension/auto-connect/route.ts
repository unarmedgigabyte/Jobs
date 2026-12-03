import type { NextRequest } from "next/server";
import { handleExtensionOptions } from "@/lib/extension-auth";
import { handlePostExtensionAutoConnect } from "@/lib/extension-tokens-handler";

export async function OPTIONS(request: NextRequest) {
  return handleExtensionOptions(request);
}

export async function POST(request: NextRequest) {
  return handlePostExtensionAutoConnect(request);
}
