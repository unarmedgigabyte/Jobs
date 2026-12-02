import type { NextRequest } from "next/server";
import {
  handleCreateExtensionToken,
  handleListExtensionTokens,
} from "@/lib/extension-tokens-handler";

export async function GET(request: NextRequest) {
  return handleListExtensionTokens(request);
}

export async function POST(request: NextRequest) {
  return handleCreateExtensionToken(request);
}
