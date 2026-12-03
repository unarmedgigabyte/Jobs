import type { NextRequest } from "next/server";
import { handleAccountPassword } from "@/lib/account-settings";

export async function POST(request: NextRequest) {
  return handleAccountPassword(request);
}
