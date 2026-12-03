import type { NextRequest } from "next/server";
import { handleDeleteAccount } from "@/lib/account-data-handler";

export async function POST(request: NextRequest) {
  return handleDeleteAccount(request);
}
