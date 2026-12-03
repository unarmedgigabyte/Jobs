import type { NextRequest } from "next/server";
import { handleExportAccountData } from "@/lib/account-data-handler";

export async function GET(request: NextRequest) {
  return handleExportAccountData(request);
}
