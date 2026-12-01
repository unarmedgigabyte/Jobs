import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";
import { createServerClient } from "@supabase/ssr";
import { createClient as createSupabaseJsClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { Database } from "@/lib/db-types";
import { getSupabaseEnv } from "@/lib/supabase/env";
export { createServiceRoleClient } from "@/lib/supabase/service-role";

export interface AuthUserSummary {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

export interface AuthGetUserResponse {
  data: { user: AuthUserSummary | null };
  error: { message: string } | null;
}

export interface AuthGetUserClient {
  auth: {
    getUser(): PromiseLike<{
      data: { user: AuthUserSummary | null };
      error?: { message: string } | unknown | null;
    }>;
  };
}

interface RequestAuthStore {
  userByClient: WeakMap<object, Promise<AuthGetUserResponse>>;
}

const requestAuthStorage = new AsyncLocalStorage<RequestAuthStore>();

/**
 * Runs an async operation inside a request-scoped authentication deduplication boundary.
 * In Next.js Server Components and Server Actions, React.cache() already scopes deduplication
 * to the active request; this helper provides the same boundary in non-RSC runtimes and tests.
 */
export function runWithRequestAuthScope<T>(fn: () => Promise<T>): Promise<T> {
  return requestAuthStorage.run({ userByClient: new WeakMap() }, fn);
}

const createRequestServerClient = cache(async () => {
  const { url, anonKey } = getSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // The `setAll` method was called from a Server Component.
        }
      },
    },
  });
});

export async function createClient() {
  return createRequestServerClient();
}

/**
 * Stateless, cookie-free anonymous Supabase client suitable for reading public
 * non-personalized `job_postings` rows inside Next.js `unstable_cache()`.
 */
export function createPublicAnonClient() {
  const { url, anonKey } = getSupabaseEnv();
  return createSupabaseJsClient<Database>(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

const getCachedAuthResultForClient = cache(
  async (client: AuthGetUserClient): Promise<AuthGetUserResponse> => {
    const res = await client.auth.getUser();
    const error =
      res.error && typeof res.error === "object" && "message" in res.error
        ? { message: String((res.error as { message: unknown }).message) }
        : res.error
          ? { message: String(res.error) }
          : null;
    return {
      data: { user: res.data?.user ?? null },
      error,
    };
  }
);

/**
 * Request-scoped Supabase user verification deduplicated via React.cache()
 * (and AsyncLocalStorage inside runWithRequestAuthScope). Guarantees
 * supabase.auth.getUser() executes at most once per request/action.
 */
export async function getRequestAuthUser(
  supabaseClient?: AuthGetUserClient
): Promise<AuthGetUserResponse> {
  const client =
    supabaseClient ?? ((await createClient()) as unknown as AuthGetUserClient);

  const scopedStore = requestAuthStorage.getStore();
  if (scopedStore) {
    let pending = scopedStore.userByClient.get(client);
    if (!pending) {
      pending = getCachedAuthResultForClient(client);
      scopedStore.userByClient.set(client, pending);
    }
    return pending;
  }

  return getCachedAuthResultForClient(client);
}
