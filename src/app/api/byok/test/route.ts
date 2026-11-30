import { NextRequest } from "next/server";
import { handleTestByok } from "@/lib/llm/byok-handler";

export async function POST(request: NextRequest) {
  return handleTestByok(request);
}
