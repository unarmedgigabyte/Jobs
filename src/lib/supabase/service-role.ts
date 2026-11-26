import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db-types";
import { getSupabaseServiceRoleEnv } from "@/lib/supabase/env";

/**
 * Creates a server-only Supabase client authenticated with the service-role key
 * (bypasses RLS for server-side Ingest Pipeline catalog writes). Fails loudly if
 * NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.
 */
export function createServiceRoleClient() {
  const { url, serviceRoleKey } = getSupabaseServiceRoleEnv();
  return createSupabaseClient<Database>(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
