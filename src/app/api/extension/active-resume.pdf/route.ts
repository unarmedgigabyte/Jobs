import type { NextRequest } from "next/server";
import { handleExtensionOptions } from "@/lib/extension-auth";
import { handleGetExtensionActiveResumePdf } from "@/lib/extension-api-handler";

export async function OPTIONS(request: NextRequest) {
  return handleExtensionOptions(request);
}

export async function GET(request: NextRequest) {
  return handleGetExtensionActiveResumePdf(request);
}
