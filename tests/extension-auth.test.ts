import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import {
  authenticateExtensionRequest,
  handleExtensionOptions,
  withExtensionCors,
  EXTENSION_TOKEN_PREFIX,
} from "@/lib/extension-auth";
import {
  handleCreateExtensionToken,
  handleListExtensionTokens,
  handleRevokeExtensionToken,
} from "@/lib/extension-tokens-handler";

function makeRequest(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): NextRequest {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  return new NextRequest(url, {
    method: options.method ?? "GET",
    headers,
    body,
  });
}

test("Slice 1: Extension Token management routes reject unauthenticated requests with 401", async () => {
  const store = createInMemorySupabaseStore();
  const anon = store.asAnon();

  const listRes = await handleListExtensionTokens(
    makeRequest("http://localhost:3000/api/extension/tokens"),
    { supabase: anon as never }
  );
  assert.equal(listRes.status, 401);

  const createRes = await handleCreateExtensionToken(
    makeRequest("http://localhost:3000/api/extension/tokens", {
      method: "POST",
      body: { label: "Chrome Laptop" },
    }),
    { supabase: anon as never }
  );
  assert.equal(createRes.status, 401);

  const revokeRes = await handleRevokeExtensionToken(
    makeRequest("http://localhost:3000/api/extension/tokens/tok-1", {
      method: "DELETE",
    }),
    "tok-1",
    { supabase: anon as never }
  );
  assert.equal(revokeRes.status, 401);
});

test("Slice 1: POST /api/extension/tokens stores SHA-256 hash only, returns plaintext once, and GET isolates users", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice@example.com",
    createPublicUser: true,
  });
  const bob = seedAuthUser(store, {
    email: "bob@example.com",
    createPublicUser: true,
  });

  const createRes = await handleCreateExtensionToken(
    makeRequest("http://localhost:3000/api/extension/tokens", {
      method: "POST",
      body: { label: "Work Chrome" },
    }),
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(createRes.status, 201);
  assert.match(createRes.headers.get("cache-control") ?? "", /no-store/i);

  const createdBody = (await createRes.json()) as {
    token: string;
    tokenRecord: {
      id: string;
      label: string;
      tokenPrefix: string;
      lastUsedAt: string | null;
      revokedAt: string | null;
      createdAt: string;
    };
  };

  assert.ok(createdBody.token.startsWith(EXTENSION_TOKEN_PREFIX));
  assert.ok(createdBody.token.length >= EXTENSION_TOKEN_PREFIX.length + 64);
  assert.equal(createdBody.tokenRecord.label, "Work Chrome");
  assert.equal(
    createdBody.tokenRecord.tokenPrefix,
    createdBody.token.slice(0, EXTENSION_TOKEN_PREFIX.length + 8)
  );
  assert.equal(createdBody.tokenRecord.lastUsedAt, null);
  assert.equal(createdBody.tokenRecord.revokedAt, null);

  // Confirm DB stores only the SHA-256 hash, never plaintext
  const expectedHash = createHash("sha256")
    .update(createdBody.token, "utf8")
    .digest("hex");
  const dbRows = store.tables.extension_tokens;
  assert.equal(dbRows.length, 1);
  assert.equal(dbRows[0].token_hash, expectedHash);
  assert.notEqual(dbRows[0].token_hash, createdBody.token);
  assert.equal(
    JSON.stringify(dbRows[0]).includes(createdBody.token),
    false,
    "plaintext token must never be stored in database"
  );

  // Alice sees her token without token_hash or plaintext
  const aliceListRes = await handleListExtensionTokens(
    makeRequest("http://localhost:3000/api/extension/tokens"),
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(aliceListRes.status, 200);
  const aliceListText = await aliceListRes.text();
  assert.equal(aliceListText.includes(createdBody.token), false);
  assert.equal(aliceListText.includes(expectedHash), false);
  const aliceList = JSON.parse(aliceListText) as {
    tokens: Array<{ id: string; label: string }>;
  };
  assert.equal(aliceList.tokens.length, 1);
  assert.equal(aliceList.tokens[0].id, createdBody.tokenRecord.id);

  // Bob sees zero tokens and cannot revoke Alice's token
  const bobListRes = await handleListExtensionTokens(
    makeRequest("http://localhost:3000/api/extension/tokens"),
    { supabase: store.asUser(bob.id) as never }
  );
  assert.equal(bobListRes.status, 200);
  const bobList = (await bobListRes.json()) as { tokens: unknown[] };
  assert.equal(bobList.tokens.length, 0);

  const bobRevokeRes = await handleRevokeExtensionToken(
    makeRequest(
      `http://localhost:3000/api/extension/tokens/${createdBody.tokenRecord.id}`,
      { method: "DELETE" }
    ),
    createdBody.tokenRecord.id,
    { supabase: store.asUser(bob.id) as never }
  );
  assert.equal(bobRevokeRes.status, 404);
});

test("Slice 1: Bearer auth verifies SHA-256 hash, updates last_used_at, and immediately fails after revocation", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice@example.com",
    createPublicUser: true,
  });

  const createRes = await handleCreateExtensionToken(
    makeRequest("http://localhost:3000/api/extension/tokens", {
      method: "POST",
      body: { label: "Edge Personal" },
    }),
    { supabase: store.asUser(alice.id) as never }
  );
  const { token, tokenRecord } = (await createRes.json()) as {
    token: string;
    tokenRecord: { id: string };
  };

  const serviceRole = store.asServiceRole();

  // Missing / malformed / invalid tokens -> 401
  const missingAuth = await authenticateExtensionRequest(
    makeRequest("http://localhost:3000/api/extension/health"),
    { supabase: serviceRole as never }
  );
  assert.equal(missingAuth.ok, false);
  if (!missingAuth.ok) assert.equal(missingAuth.response.status, 401);

  const wrongToken = await authenticateExtensionRequest(
    makeRequest("http://localhost:3000/api/extension/health", {
      headers: { authorization: `Bearer ${EXTENSION_TOKEN_PREFIX}${"0".repeat(64)}` },
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(wrongToken.ok, false);
  if (!wrongToken.ok) assert.equal(wrongToken.response.status, 401);

  // Valid token authenticates and updates last_used_at
  const validAuth = await authenticateExtensionRequest(
    makeRequest("http://localhost:3000/api/extension/health", {
      headers: { authorization: `Bearer ${token}` },
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(validAuth.ok, true);
  if (validAuth.ok) {
    assert.equal(validAuth.auth.userId, alice.id);
    assert.equal(validAuth.auth.tokenId, tokenRecord.id);
  }
  assert.ok(
    store.tables.extension_tokens[0].last_used_at,
    "last_used_at should be updated on valid Bearer authentication"
  );

  // Revoke token -> immediate 401
  const revokeRes = await handleRevokeExtensionToken(
    makeRequest(`http://localhost:3000/api/extension/tokens/${tokenRecord.id}`, {
      method: "DELETE",
    }),
    tokenRecord.id,
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(revokeRes.status, 200);
  assert.ok(store.tables.extension_tokens[0].revoked_at);

  const revokedAuth = await authenticateExtensionRequest(
    makeRequest("http://localhost:3000/api/extension/health", {
      headers: { authorization: `Bearer ${token}` },
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(revokedAuth.ok, false);
  if (!revokedAuth.ok) assert.equal(revokedAuth.response.status, 401);
});

test("Slice 1: Strict CORS allows chrome-extension:// origins and rejects web origins", () => {
  const validOrigin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
  const extReq = makeRequest("http://localhost:3000/api/extension/health", {
    method: "OPTIONS",
    headers: { origin: validOrigin },
  });
  const extPreflight = handleExtensionOptions(extReq);
  assert.equal(extPreflight.status, 204);
  assert.equal(extPreflight.headers.get("access-control-allow-origin"), validOrigin);
  assert.match(extPreflight.headers.get("vary") ?? "", /Origin/i);
  assert.match(
    extPreflight.headers.get("access-control-expose-headers") ?? "",
    /Content-Disposition/i
  );

  const evilReq = makeRequest("http://localhost:3000/api/extension/health", {
    method: "OPTIONS",
    headers: { origin: "https://evil.example.com" },
  });
  const evilPreflight = handleExtensionOptions(evilReq);
  assert.equal(evilPreflight.status, 403);
  assert.equal(evilPreflight.headers.get("access-control-allow-origin"), null);

  const wrappedEvil = withExtensionCors(
    makeRequest("http://localhost:3000/api/extension/health", {
      headers: { origin: "https://evil.example.com" },
    }),
    new Response(JSON.stringify({ ok: true }), { status: 200 })
  );
  assert.equal(wrappedEvil.headers.get("access-control-allow-origin"), null);
  assert.match(wrappedEvil.headers.get("vary") ?? "", /Origin/i);
});
