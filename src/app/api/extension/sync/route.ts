import { NextResponse } from "next/server";

// Consumed by the Chrome extension (Phase 2) to pull the latest profile
// and base CV for autofill. Deliberately returns a reduced, extension-
// scoped shape — no credentials or application history cross this route,
// consistent with the extension-token permission split in the security
// framework (see architecture doc, §2.2).
export async function GET() {
  return NextResponse.json({
    profile: {
      name: "Morgan Ellis",
      headline: "Product-minded generalist targeting senior PM roles",
    },
    baseCv: { id: "cv_1", updatedAt: "2026-08-20" },
  });
}
