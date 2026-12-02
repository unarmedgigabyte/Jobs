import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import {
  handleGetExtensionEeo,
  handleGetExtensionHealth,
  handleGetExtensionProfile,
  handlePostExtensionClipJob,
} from "../src/lib/extension-api-handler";
import { generateExtensionToken } from "../src/lib/extension-auth";
import { encryptField } from "../src/lib/encryption";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import {
  clipJobToFlowFru,
  connectWithToken,
  fetchEeoResponseInFlight,
  getCandidateProfileWithSessionCache,
} from "../extension/lib/api-client.js";
import { createBackgroundController } from "../extension/lib/background-controller.js";
import {
  saveConsentState,
  setEeoAutofillOptIn,
} from "../extension/lib/storage.js";

function createMockChrome() {
  const localData = new Map<string, unknown>();
  const sessionData = new Map<string, unknown>();
  const localWrites: Array<Record<string, unknown>> = [];
  const sessionWrites: Array<Record<string, unknown>> = [];

  const makeArea = (
    store: Map<string, unknown>,
    writes: Array<Record<string, unknown>>,
    withAccessLevel = false
  ) => {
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
        writes.push({ ...items });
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
        local: makeArea(localData, localWrites, false),
        session: makeArea(sessionData, sessionWrites, true),
      },
    },
    localData,
    sessionData,
    localWrites,
    sessionWrites,
  };
}

test("Slice 2: refuses token use and API calls before first-open privacy consent is accepted", async () => {
  const { chromeApi } = createMockChrome();
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ connected: true }), { status: 200 });
  };

  const connectRes: Record<string, any> = await connectWithToken(
    { chromeApi, fetchImpl },
    {
      appBaseUrl: "http://localhost:3000",
      token: "ffru_ext_1234567890abcdef1234567890abcdef",
    }
  );
  assert.equal(connectRes.ok, false);
  assert.equal(connectRes.code, "CONSENT_REQUIRED");

  const clipRes: Record<string, any> = await clipJobToFlowFru(
    { chromeApi, fetchImpl },
    {
      title: "Data Engineer",
      company: "Acme",
      url: "https://example.com/jobs/1",
      description: "Build pipelines",
    }
  );
  assert.equal(clipRes.ok, false);
  assert.equal(clipRes.code, "CONSENT_REQUIRED");
  assert.equal(fetchCalls, 0);
});

test("Slice 2: connect verifies /api/extension/health, caches profile in session RAM only, enforces EEO opt-in and zero-cache EEO fetch", async () => {
  const { chromeApi, localData, sessionData, localWrites, sessionWrites } =
    createMockChrome();
  const requests: Array<{ url: string; method: string; auth: string | null; cache?: string }> = [];

  await saveConsentState(chromeApi, {
    consentAccepted: true,
    eeoAutofillOptIn: false,
  });

  const fetchImpl = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    requests.push({
      url,
      method: init?.method || "GET",
      auth: headers.get("authorization"),
      cache: init?.cache,
    });

    if (url.endsWith("/api/extension/health")) {
      return new Response(
        JSON.stringify({
          connected: true,
          maskedEmail: "c***a@flowfru.mx",
          activeResumeTitle: "Lead Analytics Engineer",
          tokenLabel: "Edge Work",
          tokenPrefix: "ffru_ext_aabbccdd",
          hasByokKey: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.endsWith("/api/extension/profile")) {
      return new Response(
        JSON.stringify({
          profile: {
            fullName: "Carla Ruiz",
            email: "carla@flowfru.mx",
            phone: "+52 55 4444 3333",
            address: "Polanco 100",
            primaryCitizenship: "MX",
          },
          activeResume: { id: "r-1", name: "Lead Analytics Engineer" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.endsWith("/api/extension/eeo")) {
      return new Response(
        JSON.stringify({
          eeo: {
            gender: "Woman",
            raceEthnicity: "Hispanic or Latino",
            veteranStatus: "Not a veteran",
            disabilityStatus: "No",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.endsWith("/api/extension/clip-job")) {
      return new Response(
        JSON.stringify({
          status: "created",
          jobId: "job-777",
          dashboardUrl: "http://localhost:3000/dashboard?jobId=job-777",
          job: { id: "job-777", title: "Analytics Engineer" },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
  };

  // Connect via token -> verifies /api/extension/health
  const token = "ffru_ext_aabbccdd11223344556677889900aabb";
  const connectRes: Record<string, any> = await connectWithToken(
    { chromeApi, fetchImpl },
    { appBaseUrl: "http://localhost:3000", token }
  );
  assert.equal(connectRes.ok, true);
  assert.equal(connectRes.health.maskedEmail, "c***a@flowfru.mx");
  assert.equal(requests[0].url, "http://localhost:3000/api/extension/health");
  assert.equal(requests[0].auth, `Bearer ${token}`);

  // Profile fetch -> caches in session RAM for 15 min, hits cache on second call
  let clock = new Date("2026-12-01T12:00:00.000Z");
  const now = () => clock;
  const p1: Record<string, any> = await getCandidateProfileWithSessionCache({
    chromeApi,
    fetchImpl,
    now,
  });
  assert.equal(p1.ok, true);
  assert.equal(p1.fromCache, false);
  assert.equal(p1.data.profile.fullName, "Carla Ruiz");

  const p2: Record<string, any> = await getCandidateProfileWithSessionCache({
    chromeApi,
    fetchImpl,
    now,
  });
  assert.equal(p2.ok, true);
  assert.equal(p2.fromCache, true);
  assert.equal(
    requests.filter((r) => r.url.endsWith("/api/extension/profile")).length,
    1
  );

  // Advance clock 16 min -> cache expired -> refetches
  clock = new Date("2026-12-01T12:16:00.000Z");
  const p3: Record<string, any> = await getCandidateProfileWithSessionCache({
    chromeApi,
    fetchImpl,
    now,
  });
  assert.equal(p3.ok, true);
  assert.equal(p3.fromCache, false);
  assert.equal(
    requests.filter((r) => r.url.endsWith("/api/extension/profile")).length,
    2
  );

  // EEO fetch blocked while opt-in is OFF
  const eeoBlocked: Record<string, any> = await fetchEeoResponseInFlight({
    chromeApi,
    fetchImpl,
  });
  assert.equal(eeoBlocked.ok, false);
  assert.equal(eeoBlocked.code, "EEO_OPT_OUT");
  assert.equal(
    requests.filter((r) => r.url.endsWith("/api/extension/eeo")).length,
    0
  );

  // Enable EEO opt-in -> fetches zero-cache in-flight with ZERO writes to local or session
  await setEeoAutofillOptIn(chromeApi, true);
  const localWritesBeforeEeo = localWrites.length;
  const sessionWritesBeforeEeo = sessionWrites.length;

  const eeoRes: Record<string, any> = await fetchEeoResponseInFlight({
    chromeApi,
    fetchImpl,
  });
  assert.equal(eeoRes.ok, true);
  assert.equal(eeoRes.eeo.gender, "Woman");
  assert.equal(localWrites.length, localWritesBeforeEeo);
  assert.equal(sessionWrites.length, sessionWritesBeforeEeo);

  const localDump = JSON.stringify(Object.fromEntries(localData.entries()));
  const sessionDump = JSON.stringify(Object.fromEntries(sessionData.entries()));
  assert.ok(!localDump.includes("Hispanic or Latino"));
  assert.ok(!sessionDump.includes("Hispanic or Latino"));
  assert.ok(!localDump.includes("Carla Ruiz"));
  assert.ok(!localDump.includes("+52 55 4444 3333"));

  // Clip Job Posting -> POST /api/extension/clip-job
  const clipRes: Record<string, any> = await clipJobToFlowFru(
    { chromeApi, fetchImpl },
    {
      title: "Analytics Engineer",
      company: "Nubank",
      location: "Mexico City",
      postedAt: "2026-11-30",
      url: "https://boards.greenhouse.io/nubank/jobs/1234",
      description: "SQL, dbt, Python",
      source: "greenhouse",
    }
  );
  assert.equal(clipRes.ok, true);
  assert.equal(clipRes.status, "created");
  assert.equal(clipRes.jobId, "job-777");
  assert.equal(
    clipRes.dashboardUrl,
    "http://localhost:3000/dashboard?jobId=job-777"
  );
});

test("Slice 3: 1-click /profile handoff respects consent gate, validates sender origin, auto-connects on consent, and wipes RAM on Disconnect", async () => {
  const { chromeApi, localData, sessionData } = createMockChrome();
  let healthCalls = 0;

  const fetchImpl = async (input: string | URL) => {
    const url = String(input);
    if (url.endsWith("/api/extension/health")) {
      healthCalls += 1;
      return new Response(
        JSON.stringify({
          connected: true,
          maskedEmail: "m***o@flowfru.mx",
          activeResumeTitle: "Data Scientist",
          tokenLabel: "Browser Extension",
          tokenPrefix: "ffru_ext_11223344",
          hasByokKey: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ error: "Unexpected" }), { status: 404 });
  };

  const controller = createBackgroundController({ chromeApi, fetchImpl });

  // Reject cross-origin handoff spoofing
  const spoofed: Record<string, any> = await controller.handleMessage(
    {
      type: "CONNECT_HANDOFF",
      payload: {
        token: "ffru_ext_11223344556677889900112233445566",
        appBaseUrl: "http://localhost:3000",
        tokenPrefix: "ffru_ext_11223344",
        label: "Browser Extension",
      },
    },
    { url: "https://evil.example.com/profile" }
  );
  assert.equal(spoofed.ok, false);
  assert.equal(spoofed.code, "ORIGIN_MISMATCH");
  assert.equal(healthCalls, 0);

  // Valid /profile handoff BEFORE consent -> staged in session RAM, zero health calls
  const preConsent: Record<string, any> = await controller.handleMessage(
    {
      type: "CONNECT_HANDOFF",
      payload: {
        token: "ffru_ext_11223344556677889900112233445566",
        appBaseUrl: "http://localhost:3000",
        tokenPrefix: "ffru_ext_11223344",
        label: "Browser Extension",
      },
    },
    { url: "http://localhost:3000/profile" }
  );
  assert.equal(preConsent.ok, false);
  assert.equal(preConsent.code, "CONSENT_REQUIRED");
  assert.equal(preConsent.pendingConsent, true);
  assert.equal(healthCalls, 0);
  assert.equal(localData.has("extensionToken"), false);

  // Accepting consent completes the staged handoff via /api/extension/health
  const consentRes: Record<string, any> = await controller.handleMessage({
    type: "SAVE_CONSENT",
    payload: { consentAccepted: true, eeoAutofillOptIn: false },
  });
  assert.equal(consentRes.ok, true);
  assert.equal(consentRes.connected, true);
  assert.equal(consentRes.consent.eeoAutofillOptIn, false);
  assert.equal(healthCalls, 1);

  const status: Record<string, any> = await controller.handleMessage({
    type: "GET_STATUS",
  });
  assert.equal(status.ok, true);
  assert.equal(status.connected, true);
  assert.equal(status.maskedEmail, "m***o@flowfru.mx");
  assert.equal("extensionToken" in status, false);

  // Disconnect & Wipe RAM clears session and local token
  const wiped: Record<string, any> = await controller.handleMessage({
    type: "DISCONNECT_AND_WIPE",
  });
  assert.equal(wiped.ok, true);
  assert.equal(sessionData.size, 0);
  assert.equal(localData.has("extensionToken"), false);

  // After consent is already accepted, 1-click /profile handoff connects immediately with ack: true
  const directHandoff: Record<string, any> = await controller.handleMessage(
    {
      type: "CONNECT_HANDOFF",
      payload: {
        token: "ffru_ext_11223344556677889900112233445566",
        appBaseUrl: "http://localhost:3000",
        tokenPrefix: "ffru_ext_11223344",
        label: "Browser Extension",
      },
    },
    { url: "http://localhost:3000/profile#extension-connection" }
  );
  assert.equal(directHandoff.ok, true);
  assert.equal(directHandoff.connected, true);
  assert.equal(directHandoff.ack, true);
});

test("Slice 3b: extension client integrates end-to-end with FlowFRU /api/extension/* handlers (health, created vs duplicate clip-job, profile RAM cache, zero-cache EEO)", async () => {
  const previousKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "sofia.garcia@flowfru.mx",
      createPublicUser: true,
    });
    const serviceClient = store.asServiceRole() as any;

    const generated = generateExtensionToken();
    await serviceClient.from("extension_tokens").insert({
      user_id: user.id,
      label: "Chrome Personal",
      token_hash: generated.hash,
      token_prefix: generated.prefix,
    });
    await serviceClient.from("profiles").insert({
      user_id: user.id,
      full_name: "Sofia Garcia",
      phone_encrypted: encryptField("+52 55 1010 2020"),
      address_encrypted: encryptField("Roma Norte 55, CDMX"),
      primary_citizenship: "MX",
    });
    await serviceClient.from("eeo_responses").insert({
      user_id: user.id,
      gender_encrypted: encryptField("Woman"),
      race_ethnicity_encrypted: encryptField("Hispanic or Latino"),
      veteran_status_encrypted: encryptField("No"),
      disability_status_encrypted: encryptField("No"),
    });
    await serviceClient.from("resume_profiles").insert({
      user_id: user.id,
      name: "Senior Data Engineer CV",
      target_role: "Senior Data Engineer",
      content: "# Sofia Garcia\nSQL, Python, dbt",
      is_active: true,
    });

    const fetchImpl = async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const req = new NextRequest(url, {
        method: init?.method || "GET",
        headers: {
          ...(init?.headers as Record<string, string>),
          origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
        },
        body: init?.body as string | undefined,
      });

      if (url.endsWith("/api/extension/health")) {
        return handleGetExtensionHealth(req, { supabase: serviceClient });
      }
      if (url.endsWith("/api/extension/clip-job")) {
        return handlePostExtensionClipJob(req, { supabase: serviceClient });
      }
      if (url.endsWith("/api/extension/profile")) {
        return handleGetExtensionProfile(req, { supabase: serviceClient });
      }
      if (url.endsWith("/api/extension/eeo")) {
        return handleGetExtensionEeo(req, { supabase: serviceClient });
      }
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    };

    const { chromeApi, localData, sessionData } = createMockChrome();
    await saveConsentState(chromeApi, {
      consentAccepted: true,
      eeoAutofillOptIn: true,
    });

    const connected: Record<string, any> = await connectWithToken(
      { chromeApi, fetchImpl },
      { appBaseUrl: "http://localhost:3000", token: generated.plaintext }
    );
    assert.equal(connected.ok, true);
    assert.equal(connected.health.activeResumeTitle, "Senior Data Engineer CV");

    // First clip -> created (201), second identical clip -> duplicate (200)
    const clipPayload = {
      title: "Senior Analytics Engineer",
      company: "Kavak",
      location: "Mexico City",
      postedAt: "2026-11-30",
      url: "https://jobs.lever.co/kavak/role-100?utm_source=linkedin",
      description: "Own Snowflake, dbt, and Looker models across LATAM.",
      source: "lever",
    };

    const firstClip: Record<string, any> = await clipJobToFlowFru(
      { chromeApi, fetchImpl },
      clipPayload
    );
    assert.equal(firstClip.ok, true);
    assert.equal(firstClip.status, "created");
    assert.ok(firstClip.dashboardUrl.includes(`/dashboard?jobId=${encodeURIComponent(firstClip.jobId)}`));

    const secondClip: Record<string, any> = await clipJobToFlowFru(
      { chromeApi, fetchImpl },
      clipPayload
    );
    assert.equal(secondClip.ok, true);
    assert.equal(secondClip.status, "duplicate");
    assert.equal(secondClip.jobId, firstClip.jobId);

    // Profile cached in session RAM, EEO fetched zero-cache in-flight
    const profileRes: Record<string, any> =
      await getCandidateProfileWithSessionCache({
        chromeApi,
        fetchImpl,
      });
    assert.equal(profileRes.ok, true);
    assert.equal(profileRes.data.profile.fullName, "Sofia Garcia");
    assert.equal(profileRes.data.profile.phone, "+52 55 1010 2020");

    const eeoRes: Record<string, any> = await fetchEeoResponseInFlight({
      chromeApi,
      fetchImpl,
    });
    assert.equal(eeoRes.ok, true);
    assert.equal(eeoRes.eeo.gender, "Woman");

    // Confirm zero PII in local and zero EEO in both local & session
    const localDump = JSON.stringify(Object.fromEntries(localData.entries()));
    const sessionDump = JSON.stringify(Object.fromEntries(sessionData.entries()));
    assert.ok(!localDump.includes("Sofia Garcia"));
    assert.ok(!localDump.includes("+52 55 1010 2020"));
    assert.ok(!localDump.includes("Hispanic or Latino"));
    assert.ok(!sessionDump.includes("Hispanic or Latino"));
  } finally {
    if (previousKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = previousKey;
  }
});
