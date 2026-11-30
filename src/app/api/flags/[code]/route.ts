import type { NextRequest } from "next/server";
import { handleGetCountryFlag } from "@/lib/flag-handler";

export const runtime = "nodejs";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  const { code } = await context.params;
  return handleGetCountryFlag(code);
}
