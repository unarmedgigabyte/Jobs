import { NextRequest } from "next/server";
import { handleAuthCallback } from "@/lib/auth-flow";

export async function GET(request: NextRequest) {
  return handleAuthCallback(request);
}
