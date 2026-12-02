import type { NextRequest } from "next/server";
import { handleRevokeExtensionToken } from "@/lib/extension-tokens-handler";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleRevokeExtensionToken(request, id);
}
