import type { NextRequest } from "next/server";
import { handleSignOutAllDevices } from "@/lib/account-settings";

export async function POST(request: NextRequest) {
  return handleSignOutAllDevices(request);
}
