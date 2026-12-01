import { NextRequest } from "next/server";
import { handlePostParseJobUrl } from "@/lib/parse-job-url-handler";

export async function POST(request: NextRequest) {
  return handlePostParseJobUrl(request);
}
