import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/db-types";
import { getSupabaseEnv } from "@/lib/supabase/env";

export function createClient() {
  const { url, anonKey } = getSupabaseEnv();
  return createBrowserClient<Database>(url, anonKey);
}
