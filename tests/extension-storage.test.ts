import test from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_LOCAL_KEYS,
  PROFILE_CACHE_TTL_MS,
  StorageIsolationError,
  cacheCandidateProfileSession,
  disconnectAndWipe,
  ensureTrustedSessionAccessLevel,
  getCachedCandidateProfileSession,
  getConnectionConfig,
  getConsentState,
  saveConnectionConfig,
  saveConsentState,
} from "../extension/lib/storage.js";

function createMockChromeStorage() {
  const localData = new Map<string, unknown>();
  const sessionData = new Map<string, unknown>();
  const accessLevelCalls: Array<{ accessLevel: string }> = [];
  const localWriteLog: Array<Record<string, unknown>> = [];
  const sessionWriteLog: Array<Record<string, unknown>> = [];

  const makeArea = (
    store: Map<string, unknown>,
    writeLog: Array<Record<string, unknown>>,
    withAccessLevel = false
  ) => {
    const area: Record<string, unknown> = {
      async get(keys?: string | string[] | Record<string, unknown> | null) {
        if (keys === null || keys === undefined) {
          return Object.fromEntries(store.entries());
        }
        if (typeof keys === "string") {
          return store.has(keys) ? { [keys]: store.get(keys) } : {};
        }
        if (Array.isArray(keys)) {
          const out: Record<string, unknown> = {};
          for (const k of keys) {
            if (store.has(k)) out[k] = store.get(k);
          }
          return out;
        }
        const out: Record<string, unknown> = {};
        for (const [k, fallback] of Object.entries(keys)) {
          out[k] = store.has(k) ? store.get(k) : fallback;
        }
        return out;
      },
      async set(items: Record<string, unknown>) {
        writeLog.push({ ...items });
        for (const [k, v] of Object.entries(items)) {
          store.set(k, v);
        }
      },
      async remove(keys: string | string[]) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) store.delete(k);
      },
      async clear() {
        store.clear();
      },
    };
    if (withAccessLevel) {
      area.setAccessLevel = async (opts: { accessLevel: string }) => {
        accessLevelCalls.push(opts);
      };
    }
    return area;
  };

  return {
    chromeApi: {
      storage: {
        local: makeArea(localData, localWriteLog, false),
        session: makeArea(sessionData, sessionWriteLog, true),
      },
    },
    localData,
    sessionData,
    accessLevelCalls,
    localWriteLog,
    sessionWriteLog,
  };
}

test("Slice 1: first-open consent defaults to unaccepted with EEO Response opt-in strictly OFF", async () => {
  const { chromeApi, localData } = createMockChromeStorage();

  const initial = await getConsentState(chromeApi);
  assert.equal(initial.consentAccepted, false);
  assert.equal(initial.eeoAutofillOptIn, false);
  assert.equal(initial.consentAcceptedAt, null);

  const saved = await saveConsentState(chromeApi, {
    consentAccepted: true,
    eeoAutofillOptIn: false,
    now: () => new Date("2026-12-01T10:00:00.000Z"),
  });
  assert.equal(saved.consentAccepted, true);
  assert.equal(saved.eeoAutofillOptIn, false);
  assert.equal(saved.consentAcceptedAt, "2026-12-01T10:00:00.000Z");

  for (const key of localData.keys()) {
    assert.ok(
      ALLOWED_LOCAL_KEYS.has(key),
      `Unexpected chrome.storage.local key: ${key}`
    );
  }
});

test("Slice 1: chrome.storage.local rejects any PII or EEO fields", async () => {
  const { chromeApi, localData } = createMockChromeStorage();

  await assert.rejects(
    () =>
      saveConnectionConfig(chromeApi, {
        appBaseUrl: "http://localhost:3000",
        extensionToken: "ffru_ext_1234567890abcdef1234567890abcdef",
        phone: "+52 55 1234 5678",
      } as Record<string, unknown>),
    StorageIsolationError
  );

  await assert.rejects(
    () =>
      saveConnectionConfig(chromeApi, {
        appBaseUrl: "http://localhost:3000",
        eeo: { gender: "Prefer not to say" },
      } as Record<string, unknown>),
    StorageIsolationError
  );

  await assert.rejects(
    () =>
      saveConnectionConfig(chromeApi, {
        appBaseUrl: "http://localhost:3000",
        address: "Av. Reforma 222, CDMX",
      } as Record<string, unknown>),
    StorageIsolationError
  );

  assert.equal(localData.size, 0);
});

test("Slice 1: chrome.storage.session enforces TRUSTED_CONTEXTS, 15-min TTL, rejects EEO, and wipes instantly on Disconnect", async () => {
  const { chromeApi, localData, sessionData, accessLevelCalls } =
    createMockChromeStorage();

  await ensureTrustedSessionAccessLevel(chromeApi);
  assert.deepEqual(accessLevelCalls[0], { accessLevel: "TRUSTED_CONTEXTS" });

  await saveConnectionConfig(chromeApi, {
    appBaseUrl: "http://localhost:3000/",
    extensionToken: "ffru_ext_1234567890abcdef1234567890abcdef",
    tokenPrefix: "ffru_ext_12345678",
    tokenLabel: "Work Chrome",
    maskedEmail: "a***a@flowfru.mx",
    activeResumeTitle: "Staff Data Engineer",
    hasByokKey: true,
  });

  const cfg = await getConnectionConfig(chromeApi);
  assert.equal(cfg.appBaseUrl, "http://localhost:3000");
  assert.equal(cfg.tokenPrefix, "ffru_ext_12345678");
  assert.equal(cfg.maskedEmail, "a***a@flowfru.mx");

  // Rejects EEO fields inside session profile cache
  await assert.rejects(
    () =>
      cacheCandidateProfileSession(
        chromeApi,
        {
          profile: { fullName: "Ana Lopez", gender: "Female" },
          eeo: { gender: "Female" },
        },
        () => new Date("2026-12-01T10:00:00.000Z")
      ),
    StorageIsolationError
  );
  assert.equal(sessionData.size, 0);

  // Caches non-EEO Candidate Profile in session RAM with 15-min TTL
  assert.equal(PROFILE_CACHE_TTL_MS, 15 * 60 * 1000);
  const t0 = new Date("2026-12-01T10:00:00.000Z");
  await cacheCandidateProfileSession(
    chromeApi,
    {
      profile: {
        fullName: "Ana Lopez",
        email: "ana@example.com",
        phone: "+52 55 9999 0000",
        primaryCitizenship: "MX",
      },
      activeResume: { id: "res-1", name: "Staff Data Engineer" },
    },
    () => t0
  );

  // Zero PII written to chrome.storage.local
  const serializedLocal = JSON.stringify(Object.fromEntries(localData.entries()));
  assert.ok(!serializedLocal.includes("Ana Lopez"));
  assert.ok(!serializedLocal.includes("+52 55 9999 0000"));
  assert.ok(!serializedLocal.includes("ana@example.com"));

  // Within 15 min -> cache hit
  const hit = await getCachedCandidateProfileSession(
    chromeApi,
    () => new Date(t0.getTime() + 14 * 60 * 1000)
  );
  assert.equal(hit?.profile?.fullName, "Ana Lopez");

  // Past 15 min -> expired and auto-cleared from session RAM
  const miss = await getCachedCandidateProfileSession(
    chromeApi,
    () => new Date(t0.getTime() + 15 * 60 * 1000 + 1)
  );
  assert.equal(miss, null);
  assert.equal(sessionData.has("candidateProfileCache"), false);

  // Re-cache, then Disconnect & Wipe RAM
  await cacheCandidateProfileSession(
    chromeApi,
    { profile: { fullName: "Ana Lopez" }, activeResume: null },
    () => t0
  );
  assert.equal(sessionData.size > 0, true);

  await disconnectAndWipe(chromeApi);
  assert.equal(sessionData.size, 0);
  const afterDisconnect = await getConnectionConfig(chromeApi);
  assert.equal(afterDisconnect.extensionToken, "");
  assert.equal(afterDisconnect.maskedEmail, null);
  assert.equal(afterDisconnect.activeResumeTitle, null);
});
