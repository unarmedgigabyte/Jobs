import { NextRequest } from "next/server";
import { handleEnrichKeywords } from "@/lib/llm/keyword-enrichment-handler";

export async function POST(request: NextRequest) {
  return handleEnrichKeywords(request);
}
