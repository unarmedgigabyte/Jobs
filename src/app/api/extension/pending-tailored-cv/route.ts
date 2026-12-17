import { NextRequest } from "next/server";
import { handleExtensionOptions } from "@/lib/extension-auth";
import { handlePostExtensionPendingTailoredCv } from "@/lib/pending-tailored-cv-handler";

export async function OPTIONS(request: NextRequest) {
  return handleExtensionOptions(request);
}

export async function POST(request: NextRequest) {
  return handlePostExtensionPendingTailoredCv(request);
}
