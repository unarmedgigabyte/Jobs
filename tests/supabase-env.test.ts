import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { getSupabaseEnv } from "../src/lib/supabase/env";
import { createClient as createBrowserSupabaseClient } from "../src/lib/supabase/client";
import { createClient as createServerSupabaseClient } from "../src/lib/supabase/server";
import { middleware } from "../src/middleware";

async function withSupabaseEnv<T>(
  env: { url?: string; anonKey?: string },
  fn: () => T | Promise<T>
): Promise<T> {
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (env.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = env.url;

  if (env.anonKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = env.anonKey;

  try {
    return await fn();
  } finally {
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;

    if (prevKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevKey;
  }
}

test("getSupabaseEnv returns trimmed values when set and throws when missing", async () => {
  await withSupabaseEnv(
    { url: "  https://example.supabase.co  ", anonKey: "  test-anon-key  " },
    () => {
      assert.deepEqual(getSupabaseEnv(), {
        url: "https://example.supabase.co",
        anonKey: "test-anon-key",
      });
    }
  );

  await withSupabaseEnv({ url: undefined, anonKey: "test-anon-key" }, () => {
    assert.throws(() => getSupabaseEnv(), /NEXT_PUBLIC_SUPABASE_URL/);
  });

  await withSupabaseEnv({ url: "https://example.supabase.co", anonKey: "   " }, () => {
    assert.throws(() => getSupabaseEnv(), /NEXT_PUBLIC_SUPABASE_ANON_KEY/);
  });

  await withSupabaseEnv({ url: undefined, anonKey: undefined }, () => {
    assert.throws(
      () => getSupabaseEnv(),
      /NEXT_PUBLIC_SUPABASE_URL.*NEXT_PUBLIC_SUPABASE_ANON_KEY/
    );
  });
});

test("Supabase browser client throws explicitly when required env vars are missing", async () => {
  await withSupabaseEnv({ url: undefined, anonKey: undefined }, () => {
    assert.throws(() => createBrowserSupabaseClient(), /NEXT_PUBLIC_SUPABASE_URL/);
  });

  await withSupabaseEnv(
    { url: "https://example.supabase.co", anonKey: "test-anon-key" },
    () => {
      const client = createBrowserSupabaseClient();
      assert.ok(client);
    }
  );
});

test("Supabase server client throws explicitly when required env vars are missing", async () => {
  await withSupabaseEnv({ url: undefined, anonKey: "test-anon-key" }, async () => {
    await assert.rejects(
      () => createServerSupabaseClient(),
      /NEXT_PUBLIC_SUPABASE_URL/
    );
  });

  await withSupabaseEnv({ url: "https://example.supabase.co", anonKey: undefined }, async () => {
    await assert.rejects(
      () => createServerSupabaseClient(),
      /NEXT_PUBLIC_SUPABASE_ANON_KEY/
    );
  });
});

test("Next.js middleware throws explicitly when required Supabase env vars are missing", async () => {
  const req = new NextRequest("http://localhost:3000/dashboard");

  await withSupabaseEnv({ url: undefined, anonKey: undefined }, async () => {
    await assert.rejects(
      () => middleware(req),
      /NEXT_PUBLIC_SUPABASE_URL.*NEXT_PUBLIC_SUPABASE_ANON_KEY/
    );
  });
});
