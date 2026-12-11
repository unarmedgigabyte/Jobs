import { NextRequest } from "next/server";
import { handleImportWebAiOutput } from "@/lib/web-ai-import-handler";

export async function POST(request: NextRequest) {
  return handleImportWebAiOutput(request);
}
