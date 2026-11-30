import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";

export interface SessionAuthUser {
  id: string;
  email?: string | null;
}

export interface SessionAuthSupabaseClient {
  auth: {
    getUser(): Promise<{
      data: { user: SessionAuthUser | null };
      error: { message: string } | null;
    }>;
  };
}

export async function getAuthenticatedUser(
  supabaseClient?: SessionAuthSupabaseClient
): Promise<SessionAuthUser | null> {
  const supabase =
    supabaseClient ??
    ((await createClient()) as unknown as SessionAuthSupabaseClient);
  const {
    data: { user },
    error,
  } = await getRequestAuthUser(supabase);
  if (error || !user) return null;
  return user;
}

export function hasValidBearerSecret(
  request: NextRequest,
  expectedSecret?: string
): boolean {
  const secret = (expectedSecret ?? process.env.CRON_SECRET ?? "").trim();
  if (!secret) return false;

  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const provided = header.slice("Bearer ".length).trim();
  if (!provided) return false;

  const expectedBuf = Buffer.from(secret, "utf-8");
  const providedBuf = Buffer.from(provided, "utf-8");
  if (expectedBuf.length !== providedBuf.length) return false;

  return timingSafeEqual(expectedBuf, providedBuf);
}
