import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import {
  handlePostExtensionAutoConnect,
  handleRevokeExtensionToken,
  revokeAutoConnectedExtensionTokens,
} from "@/lib/extension-tokens-handler";
import { handleGetExtensionHealth } from "@/lib/extension-api-handler";

test("Slice 1: POST /api/extension/auto-connect rejects unauthenticated browser sessions with 401 and no-store", async () => {
  const store = createInMemorySupabaseStore();
  const req = new NextRequest("http://localhost:3000/api/extension/auto-connect", {
    method: "POST",
    headers: {
      origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
    },
  });

  const res = await handlePostExtensionAutoConnect(req, {
    supabase: store.asAnon() as never,
  });

  assert.equal(res.status, 401);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const json = (await res.json()) as { connected?: boolean; error?: string };
  assert.equal(json.connected, false);
  assert.ok(json.error);
});

test("Slice 1: POST /api/extension/auto-connect silently mints a revocable scoped token for an active FlowFRU web session", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "sofia.garza@example.com",
    createPublicUser: true,
  });

  const req = new NextRequest("http://localhost:3000/api/extension/auto-connect", {
    method: "POST",
    headers: {
      origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
    },
  });

  const res = await handlePostExtensionAutoConnect(req, {
    supabase: store.asUser(alice.id) as never,
  });

  assert.equal(res.status, 201);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(
    res.headers.get("access-control-allow-origin"),
    "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
  );
  assert.equal(res.headers.get("access-control-allow-credentials"), "true");

  const json = (await res.json()) as {
    connected: boolean;
    token: string;
    tokenRecord: { id: string; label: string; tokenPrefix: string };
    maskedEmail: string | null;
  };
  assert.equal(json.connected, true);
  assert.ok(json.token.startsWith("ffru_ext_"));
  assert.equal(json.tokenRecord.label, "Browser Extension (Auto-Connect)");
  assert.ok(json.maskedEmail?.includes("***"));

  // Token works against /api/extension/health
  const healthRes = await handleGetExtensionHealth(
    new NextRequest("http://localhost:3000/api/extension/health", {
      method: "GET",
      headers: {
        authorization: `Bearer ${json.token}`,
        origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
      },
    }),
    { supabase: store.asServiceRole() as never }
  );
  assert.equal(healthRes.status, 200);

  // Revoking in Settings invalidates the auto-connected token immediately
  const revokeRes = await handleRevokeExtensionToken(
    new NextRequest(
      `http://localhost:3000/api/extension/tokens/${json.tokenRecord.id}`,
      { method: "DELETE" }
    ),
    json.tokenRecord.id,
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(revokeRes.status, 200);

  const healthAfterRevoke = await handleGetExtensionHealth(
    new NextRequest("http://localhost:3000/api/extension/health", {
      method: "GET",
      headers: {
        authorization: `Bearer ${json.token}`,
        origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
      },
    }),
    { supabase: store.asServiceRole() as never }
  );
  assert.equal(healthAfterRevoke.status, 401);
});

test("Slice 1: signing out revokes auto-connected extension tokens so extension disconnects cleanly", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "sofia.garza@example.com",
    createPublicUser: true,
  });

  const res = await handlePostExtensionAutoConnect(
    new NextRequest("http://localhost:3000/api/extension/auto-connect", {
      method: "POST",
    }),
    { supabase: store.asUser(alice.id) as never }
  );
  assert.equal(res.status, 201);
  const { token } = (await res.json()) as { token: string };

  await revokeAutoConnectedExtensionTokens(
    store.asUser(alice.id) as never,
    alice.id
  );

  const healthAfterSignOut = await handleGetExtensionHealth(
    new NextRequest("http://localhost:3000/api/extension/health", {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
    }),
    { supabase: store.asServiceRole() as never }
  );
  assert.equal(healthAfterSignOut.status, 401);
});

import { createBackgroundController } from "../extension/lib/background-controller.js";
import { saveConsentState } from "../extension/lib/storage.js";

function createMockChromeForAutoConnect() {
  const localData = new Map<string, unknown>();
  const sessionData = new Map<string, unknown>();
  const makeArea = (store: Map<string, unknown>, withAccessLevel = false) => {
    const area: Record<string, unknown> = {
      async get(keys?: string | string[] | null) {
        if (!keys) return Object.fromEntries(store.entries());
        if (typeof keys === "string") {
          return store.has(keys) ? { [keys]: store.get(keys) } : {};
        }
        const out: Record<string, unknown> = {};
        for (const k of keys) {
          if (store.has(k)) out[k] = store.get(k);
        }
        return out;
      },
      async set(items: Record<string, unknown>) {
        for (const [k, v] of Object.entries(items)) {
          store.set(k, v);
        }
      },
      async remove(keys: string | string[]) {
        for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
      },
      async clear() {
        store.clear();
      },
    };
    if (withAccessLevel) {
      area.setAccessLevel = async () => {};
    }
    return area;
  };
  return {
    chromeApi: {
      storage: {
        local: makeArea(localData, false),
        session: makeArea(sessionData, true),
      },
    },
    localData,
    sessionData,
  };
}

test("Slice 2: background GET_STATUS silently auto-connects using active FlowFRU web session and disconnects cleanly when token is revoked", async () => {
  const { chromeApi, localData } = createMockChromeForAutoConnect();
  await saveConsentState(chromeApi, { consentAccepted: true, eeoAutofillOptIn: false });

  const mintedToken = "ffru_ext_" + "c".repeat(64);
  let tokenRevoked = false;
  const fetchCalls: Array<{ url: string; method: string; credentials?: string }> = [];

  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    fetchCalls.push({
      url,
      method: init.method || "GET",
      credentials: init.credentials,
    });
    if (url.endsWith("/api/extension/auto-connect")) {
      return new Response(
        JSON.stringify({
          connected: true,
          token: mintedToken,
          tokenRecord: {
            id: "tok-auto-1",
            label: "Browser Extension (Auto-Connect)",
            tokenPrefix: "ffru_ext_cccccccc",
          },
          maskedEmail: "s***a@flowfru.mx",
        }),
        { status: 201 }
      );
    }
    if (url.endsWith("/api/extension/health")) {
      if (tokenRevoked) {
        return new Response(
          JSON.stringify({ error: "Extension Token is invalid or has been revoked." }),
          { status: 401 }
        );
      }
      return new Response(
        JSON.stringify({
          connected: true,
          maskedEmail: "s***a@flowfru.mx",
          activeResumeTitle: "Data Engineer CV",
          tokenLabel: "Browser Extension (Auto-Connect)",
          tokenPrefix: "ffru_ext_cccccccc",
          hasByokKey: true,
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  const controller = createBackgroundController({ chromeApi, fetchImpl });

  // 1. Opening popup (GET_STATUS) silently auto-connects with zero manual token entry
  const status1 = (await controller.handleMessage({ type: "GET_STATUS" })) as Record<
    string,
    any
  >;
  assert.equal(status1.ok, true);
  assert.equal(status1.connected, true);
  assert.equal(status1.maskedEmail, "s***a@flowfru.mx");
  assert.equal(status1.activeResumeTitle, "Data Engineer CV");
  assert.equal(localData.get("extensionToken"), mintedToken);
  assert.ok(
    fetchCalls.some(
      (c) =>
        c.url.endsWith("/api/extension/auto-connect") &&
        c.method === "POST" &&
        c.credentials === "include"
    )
  );

  // 2. Revoking in Settings or signing out on web causes next GET_STATUS to disconnect & wipe cleanly
  tokenRevoked = true;
  const status2 = (await controller.handleMessage({ type: "GET_STATUS" })) as Record<
    string,
    any
  >;
  assert.equal(status2.ok, true);
  assert.equal(status2.connected, false);
  assert.equal(localData.has("extensionToken"), false);
});

test("CONNECT_HANDOFF succeeds from both /profile and /settings FlowFRU pages and rejects unrelated paths", async () => {
  const { chromeApi } = createMockChromeForAutoConnect();
  await saveConsentState(chromeApi, { consentAccepted: true, eeoAutofillOptIn: false });

  const fetchImpl = async (url: string) => {
    if (url.endsWith("/api/extension/health")) {
      return new Response(
        JSON.stringify({
          connected: true,
          maskedEmail: "s***a@flowfru.mx",
          activeResumeTitle: "Data Engineer CV",
          tokenLabel: "Extension",
          tokenPrefix: "ffru_ext_dddddddd",
          hasByokKey: true,
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  const controller = createBackgroundController({ chromeApi, fetchImpl });
  const token = "ffru_ext_" + "d".repeat(64);

  const settingsRes = (await controller.handleMessage(
    {
      type: "CONNECT_HANDOFF",
      payload: { token, appBaseUrl: "http://localhost:3000", tokenPrefix: "ffru_ext_dddddddd" },
    },
    { url: "http://localhost:3000/settings?tab=extension" }
  )) as Record<string, any>;
  assert.equal(settingsRes.ok, true);
  assert.equal(settingsRes.ack, true);

  const profileRes = (await controller.handleMessage(
    {
      type: "CONNECT_HANDOFF",
      payload: { token, appBaseUrl: "http://localhost:3000", tokenPrefix: "ffru_ext_dddddddd" },
    },
    { url: "http://localhost:3000/profile" }
  )) as Record<string, any>;
  assert.equal(profileRes.ok, true);
  assert.equal(profileRes.ack, true);

  const otherRes = (await controller.handleMessage(
    {
      type: "CONNECT_HANDOFF",
      payload: { token, appBaseUrl: "http://localhost:3000", tokenPrefix: "ffru_ext_dddddddd" },
    },
    { url: "http://localhost:3000/jobs" }
  )) as Record<string, any>;
  assert.equal(otherRes.ok, false);
  assert.equal(otherRes.code, "ORIGIN_MISMATCH");
});

