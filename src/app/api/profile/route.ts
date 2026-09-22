import { NextRequest, NextResponse } from "next/server";
import type { UserProfile } from "@/lib/types";

// TODO: replace with a real query once Prisma is wired to Postgres
// (see /prisma/schema.prisma and the architecture doc, §1.2).
const MOCK_PROFILE: UserProfile = {
  id: "usr_1",
  name: "Morgan Ellis",
  headline: "Product-minded generalist targeting senior PM roles",
  baseCvId: null,
};

export async function GET() {
  return NextResponse.json(MOCK_PROFILE);
}

export async function PATCH(request: NextRequest) {
  const updates = await request.json();
  const updated: UserProfile = { ...MOCK_PROFILE, ...updates };
  // TODO: persist to Postgres via the profiles service.
  return NextResponse.json(updated);
}
