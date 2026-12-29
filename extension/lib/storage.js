/**
 * FlowFRU Browser Extension — Zero-Leak 3-Tier Storage Guard (ADR-0007)
 *
 * Tier 1 — chrome.storage.local:
 *   Non-PII connection config & consent flags ONLY. Never stores phone,
 *   address, full email, resume text, Candidate Profile PII, or EEO Responses.
 *
 * Tier 2 — chrome.storage.session (TRUSTED_CONTEXTS, RAM-only):
 *   Volatile decrypted non-EEO Candidate Profile snapshot with 15-minute TTL,
 *   immediately wiped on Disconnect or browser close.
 *
 * Tier 3 — EEO Responses (zero-cache in-flight only):
 *   NEVER written to chrome.storage.local or chrome.storage.session.
 */

export const DEFAULT_APP_BASE_URL = "https://flowfru.com";
export const CONSENT_VERSION = 1;
export const PROFILE_CACHE_TTL_MS = 15 * 60 * 1000;
export const WEB_AI_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
export const WEB_AI_PENDING_PASTE_TTL_MS = 2 * 60 * 1000;
export const SESSION_PROFILE_CACHE_KEY = "candidateProfileCache";
export const SESSION_PENDING_HANDOFF_KEY = "pendingConnectHandoff";
export const SESSION_WEB_AI_SESSIONS_KEY = "webAiLaunchSessions";
export const SESSION_WEB_AI_PENDING_PASTE_KEY = "webAiPendingPastes";

export const ALLOWED_LOCAL_KEYS = new Set([
  "appBaseUrl",
  "extensionToken",
  "tokenPrefix",
  "tokenLabel",
  "maskedEmail",
  "activeResumeTitle",
  "hasByokKey",
  "hasVerifiedCareerMemory",
  "consentAccepted",
  "consentAcceptedAt",
  "consentVersion",
  "eeoAutofillOptIn",
]);

const FORBIDDEN_EEO_AND_SECRET_KEYS = new Set([
  "eeo",
  "eeoResponse",
  "eeoResponses",
  "gender",
  "raceEthnicity",
  "race_ethnicity",
  "veteranStatus",
  "veteran_status",
  "disabilityStatus",
  "disability_status",
  "hispanicLatino",
  "apiKey",
  "byok",
  "byokKey",
  "byokCredentials",
  "byok_credentials_encrypted",
]);

const FORBIDDEN_LOCAL_PII_KEYS = new Set([
  ...FORBIDDEN_EEO_AND_SECRET_KEYS,
  "phone",
  "phone_encrypted",
  "address",
  "address_encrypted",
  "email",
  "fullName",
  "full_name",
  "resumeText",
  "resumeContent",
  "structuredContent",
  "syncedCareer",
  "synced_career_json",
  "profile",
  "primaryCitizenship",
  "secondaryCitizenship",
  "citizenship",
  "languageProficiencies",
  "languages_json",
]);

export class StorageIsolationError extends Error {
  constructor(message) {
    super(message);
    this.name = "StorageIsolationError";
  }
}

function getChromeApi(chromeApi) {
  const api =
    chromeApi ??
    (typeof globalThis !== "undefined" ? globalThis.browser || globalThis.chrome : null);
  if (!api || !api.storage || !api.storage.local) {
    throw new StorageIsolationError("Extension storage API is unavailable.");
  }
  return api;
}

function assertNoForbiddenKeys(value, forbiddenSet, contextLabel, seen = new Set()) {
  if (!value || typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      assertNoForbiddenKeys(item, forbiddenSet, contextLabel, seen);
    }
    return;
  }

  for (const [key, nested] of Object.entries(value)) {
    if (forbiddenSet.has(key)) {
      throw new StorageIsolationError(
        `Refused to write forbidden key "${key}" to ${contextLabel} (ADR-0007).`
      );
    }
    assertNoForbiddenKeys(nested, forbiddenSet, contextLabel, seen);
  }
}

export function normalizeAppBaseUrl(rawUrl) {
  const candidate = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!candidate) return DEFAULT_APP_BASE_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return DEFAULT_APP_BASE_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_APP_BASE_URL;
  }
}

async function setLocalStrict(chromeApi, patch) {
  const api = getChromeApi(chromeApi);
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new StorageIsolationError("chrome.storage.local write payload must be an object.");
  }

  const sanitized = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!ALLOWED_LOCAL_KEYS.has(key)) {
      throw new StorageIsolationError(
        `Key "${key}" is not allowlisted for chrome.storage.local (ADR-0007).`
      );
    }
    assertNoForbiddenKeys(value, FORBIDDEN_LOCAL_PII_KEYS, "chrome.storage.local");
    sanitized[key] = value;
  }

  await api.storage.local.set(sanitized);
}

export async function ensureTrustedSessionAccessLevel(chromeApi) {
  const api = getChromeApi(chromeApi);
  if (
    api.storage.session &&
    typeof api.storage.session.setAccessLevel === "function"
  ) {
    await api.storage.session.setAccessLevel({
      accessLevel: "TRUSTED_CONTEXTS",
    });
  }
}

export async function getConsentState(chromeApi) {
  const api = getChromeApi(chromeApi);
  const stored = await api.storage.local.get([
    "consentAccepted",
    "consentAcceptedAt",
    "consentVersion",
    "eeoAutofillOptIn",
  ]);
  return {
    consentAccepted: stored.consentAccepted === true,
    consentAcceptedAt:
      typeof stored.consentAcceptedAt === "string" ? stored.consentAcceptedAt : null,
    consentVersion:
      typeof stored.consentVersion === "number" ? stored.consentVersion : null,
    // Strictly OFF by default until explicit user opt-in (ADR-0007)
    eeoAutofillOptIn: stored.eeoAutofillOptIn === true,
  };
}

export async function saveConsentState(
  chromeApi,
  { consentAccepted, eeoAutofillOptIn = false, now = () => new Date() }
) {
  const accepted = consentAccepted === true;
  const eeoOptIn = accepted && eeoAutofillOptIn === true;
  const acceptedAt = accepted ? now().toISOString() : null;

  const next = {
    consentAccepted: accepted,
    consentAcceptedAt: acceptedAt,
    consentVersion: CONSENT_VERSION,
    eeoAutofillOptIn: eeoOptIn,
  };

  await setLocalStrict(chromeApi, next);
  return next;
}

export async function setEeoAutofillOptIn(chromeApi, enabled) {
  const consent = await getConsentState(chromeApi);
  if (!consent.consentAccepted && enabled) {
    throw new StorageIsolationError(
      "Privacy consent must be accepted before opting in to EEO Response autofill."
    );
  }
  const nextValue = Boolean(enabled);
  await setLocalStrict(chromeApi, { eeoAutofillOptIn: nextValue });
  return { ...consent, eeoAutofillOptIn: nextValue };
}

export async function getConnectionConfig(chromeApi) {
  const api = getChromeApi(chromeApi);
  const stored = await api.storage.local.get([
    "appBaseUrl",
    "extensionToken",
    "tokenPrefix",
    "tokenLabel",
    "maskedEmail",
    "activeResumeTitle",
    "hasByokKey",
    "hasVerifiedCareerMemory",
  ]);

  const hasStoredAppBaseUrl =
    typeof stored.appBaseUrl === "string" && stored.appBaseUrl.trim().length > 0;

  return {
    appBaseUrl: normalizeAppBaseUrl(stored.appBaseUrl),
    hasStoredAppBaseUrl,
    extensionToken:
      typeof stored.extensionToken === "string" ? stored.extensionToken.trim() : "",
    tokenPrefix:
      typeof stored.tokenPrefix === "string" ? stored.tokenPrefix : null,
    tokenLabel: typeof stored.tokenLabel === "string" ? stored.tokenLabel : null,
    maskedEmail:
      typeof stored.maskedEmail === "string" ? stored.maskedEmail : null,
    activeResumeTitle:
      typeof stored.activeResumeTitle === "string"
        ? stored.activeResumeTitle
        : null,
    hasByokKey: stored.hasByokKey === true,
    hasVerifiedCareerMemory: stored.hasVerifiedCareerMemory === true,
  };
}

export async function saveConnectionConfig(chromeApi, config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new StorageIsolationError("Connection config must be an object.");
  }

  for (const key of Object.keys(config)) {
    if (!ALLOWED_LOCAL_KEYS.has(key)) {
      throw new StorageIsolationError(
        `Refused to store disallowed field "${key}" in chrome.storage.local (ADR-0007).`
      );
    }
  }
  assertNoForbiddenKeys(config, FORBIDDEN_LOCAL_PII_KEYS, "chrome.storage.local");

  const patch = {};
  if ("appBaseUrl" in config) {
    patch.appBaseUrl = normalizeAppBaseUrl(config.appBaseUrl);
  }
  if ("extensionToken" in config) {
    patch.extensionToken =
      typeof config.extensionToken === "string" ? config.extensionToken.trim() : "";
  }
  if ("tokenPrefix" in config) {
    patch.tokenPrefix =
      typeof config.tokenPrefix === "string" ? config.tokenPrefix : null;
  }
  if ("tokenLabel" in config) {
    patch.tokenLabel =
      typeof config.tokenLabel === "string" ? config.tokenLabel : null;
  }
  if ("maskedEmail" in config) {
    patch.maskedEmail =
      typeof config.maskedEmail === "string" ? config.maskedEmail : null;
  }
  if ("activeResumeTitle" in config) {
    patch.activeResumeTitle =
      typeof config.activeResumeTitle === "string"
        ? config.activeResumeTitle
        : null;
  }
  if ("hasByokKey" in config) {
    patch.hasByokKey = config.hasByokKey === true;
  }
  if ("hasVerifiedCareerMemory" in config) {
    patch.hasVerifiedCareerMemory = config.hasVerifiedCareerMemory === true;
  }

  await setLocalStrict(chromeApi, patch);
  return getConnectionConfig(chromeApi);
}

export async function cacheCandidateProfileSession(
  chromeApi,
  payload,
  now = () => new Date()
) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session) {
    throw new StorageIsolationError("chrome.storage.session is unavailable.");
  }

  // ADR-0007: EEO Responses & BYOK Keys must NEVER be cached in chrome.storage.session
  assertNoForbiddenKeys(
    payload,
    FORBIDDEN_EEO_AND_SECRET_KEYS,
    "chrome.storage.session"
  );

  await ensureTrustedSessionAccessLevel(api);

  const cachedAtMs = now().getTime();
  const entry = {
    data: payload,
    cachedAt: cachedAtMs,
    expiresAt: cachedAtMs + PROFILE_CACHE_TTL_MS,
  };

  await api.storage.session.set({ [SESSION_PROFILE_CACHE_KEY]: entry });
  return entry;
}

export async function getCachedCandidateProfileSession(
  chromeApi,
  now = () => new Date()
) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session) return null;

  await ensureTrustedSessionAccessLevel(api);

  const stored = await api.storage.session.get([SESSION_PROFILE_CACHE_KEY]);
  const entry = stored?.[SESSION_PROFILE_CACHE_KEY];
  if (!entry || typeof entry !== "object") return null;

  const nowMs = now().getTime();
  if (typeof entry.expiresAt !== "number" || nowMs >= entry.expiresAt) {
    await api.storage.session.remove(SESSION_PROFILE_CACHE_KEY);
    return null;
  }

  return entry.data ?? null;
}

export async function clearSessionRam(chromeApi) {
  const api = getChromeApi(chromeApi);
  if (api.storage.session) {
    await ensureTrustedSessionAccessLevel(api);
    await api.storage.session.clear();
  }
}

export async function savePendingConnectHandoffSession(chromeApi, handoff) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session) return;
  assertNoForbiddenKeys(
    handoff,
    FORBIDDEN_EEO_AND_SECRET_KEYS,
    "chrome.storage.session"
  );
  await ensureTrustedSessionAccessLevel(api);
  await api.storage.session.set({
    [SESSION_PENDING_HANDOFF_KEY]: {
      token: typeof handoff.token === "string" ? handoff.token.trim() : "",
      appBaseUrl: normalizeAppBaseUrl(handoff.appBaseUrl),
      tokenPrefix:
        typeof handoff.tokenPrefix === "string" ? handoff.tokenPrefix : null,
      label: typeof handoff.label === "string" ? handoff.label : null,
    },
  });
}

export async function getPendingConnectHandoffSession(chromeApi) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session) return null;
  await ensureTrustedSessionAccessLevel(api);
  const stored = await api.storage.session.get([SESSION_PENDING_HANDOFF_KEY]);
  const item = stored?.[SESSION_PENDING_HANDOFF_KEY];
  if (!item || typeof item !== "object" || !item.token) return null;
  return item;
}

export async function clearPendingConnectHandoffSession(chromeApi) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session) return;
  await api.storage.session.remove(SESSION_PENDING_HANDOFF_KEY);
}

function sanitizeWebAiSessionRecord(tabId, session, nowMs) {
  const rawJob =
    session?.job && typeof session.job === "object" && !Array.isArray(session.job)
      ? session.job
      : null;
  const sanitizedJob = rawJob
    ? {
        ...(typeof rawJob.id === "string" && rawJob.id.trim()
          ? { id: rawJob.id.trim().slice(0, 200) }
          : {}),
        ...(typeof rawJob.title === "string" && rawJob.title.trim()
          ? { title: rawJob.title.trim().slice(0, 200) }
          : {}),
        ...(typeof rawJob.company === "string" && rawJob.company.trim()
          ? { company: rawJob.company.trim().slice(0, 150) }
          : {}),
        ...(typeof rawJob.url === "string" &&
        /^https?:\/\//i.test(rawJob.url.trim())
          ? { url: rawJob.url.trim().slice(0, 1000) }
          : {}),
      }
    : null;

  const sanitizedSelectedKeywords = [];
  if (Array.isArray(session?.selectedKeywords)) {
    const seen = new Set();
    for (const raw of session.selectedKeywords) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim().slice(0, 80);
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      sanitizedSelectedKeywords.push(trimmed);
      if (sanitizedSelectedKeywords.length >= 60) break;
    }
  }

  return {
    tabId: typeof tabId === "number" ? tabId : null,
    provider:
      typeof session?.provider === "string"
        ? session.provider.trim().toLowerCase()
        : null,
    depth:
      session?.depth === "quick" || session?.depth === "deep"
        ? session.depth
        : null,
    baseProfileId:
      typeof session?.baseProfileId === "string" && session.baseProfileId.trim()
        ? session.baseProfileId.trim().slice(0, 128)
        : null,
    selectedKeywords: sanitizedSelectedKeywords,
    job:
      sanitizedJob && Object.keys(sanitizedJob).length > 0 ? sanitizedJob : null,
    appBaseUrl: session?.appBaseUrl
      ? normalizeAppBaseUrl(session.appBaseUrl)
      : null,
    launchedAt: nowMs,
    expiresAt: nowMs + WEB_AI_SESSION_TTL_MS,
  };
}

export async function saveWebAiTabSession(
  chromeApi,
  tabId,
  session,
  now = () => new Date()
) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session) return null;
  assertNoForbiddenKeys(
    session,
    FORBIDDEN_EEO_AND_SECRET_KEYS,
    "chrome.storage.session"
  );
  await ensureTrustedSessionAccessLevel(api);

  const nowMs = now().getTime();
  const stored = await api.storage.session.get([SESSION_WEB_AI_SESSIONS_KEY]);
  const existing = stored?.[SESSION_WEB_AI_SESSIONS_KEY] || {};
  const byTab =
    existing.byTab && typeof existing.byTab === "object" ? { ...existing.byTab } : {};
  const latestByProvider =
    existing.latestByProvider && typeof existing.latestByProvider === "object"
      ? { ...existing.latestByProvider }
      : {};

  // Prune expired entries
  for (const [key, item] of Object.entries(byTab)) {
    if (!item || typeof item.expiresAt !== "number" || nowMs >= item.expiresAt) {
      delete byTab[key];
    }
  }
  for (const [key, item] of Object.entries(latestByProvider)) {
    if (!item || typeof item.expiresAt !== "number" || nowMs >= item.expiresAt) {
      delete latestByProvider[key];
    }
  }

  const record = sanitizeWebAiSessionRecord(tabId, session, nowMs);
  if (typeof tabId === "number") {
    byTab[String(tabId)] = record;
  }
  if (record.provider) {
    latestByProvider[record.provider] = record;
  }

  await api.storage.session.set({
    [SESSION_WEB_AI_SESSIONS_KEY]: { byTab, latestByProvider },
  });
  return record;
}

export async function getWebAiTabSession(
  chromeApi,
  { tabId = null, provider = null } = {},
  now = () => new Date()
) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session) return null;
  await ensureTrustedSessionAccessLevel(api);

  const nowMs = now().getTime();
  const stored = await api.storage.session.get([SESSION_WEB_AI_SESSIONS_KEY]);
  const existing = stored?.[SESSION_WEB_AI_SESSIONS_KEY];
  if (!existing || typeof existing !== "object") return null;

  const isFresh = (item) =>
    Boolean(item) &&
    typeof item === "object" &&
    typeof item.expiresAt === "number" &&
    nowMs < item.expiresAt;

  if (typeof tabId === "number" && existing.byTab) {
    const exact = existing.byTab[String(tabId)];
    if (isFresh(exact)) return exact;
  }

  const normalizedProvider =
    typeof provider === "string" ? provider.trim().toLowerCase() : "";
  if (normalizedProvider && existing.latestByProvider) {
    const byProv = existing.latestByProvider[normalizedProvider];
    if (isFresh(byProv)) return byProv;
  }

  return null;
}

export async function savePendingWebAiPaste(
  chromeApi,
  tabId,
  pendingPaste,
  now = () => new Date()
) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session || typeof tabId !== "number") return null;
  assertNoForbiddenKeys(
    pendingPaste,
    FORBIDDEN_EEO_AND_SECRET_KEYS,
    "chrome.storage.session"
  );
  await ensureTrustedSessionAccessLevel(api);

  const nowMs = now().getTime();
  const stored = await api.storage.session.get([SESSION_WEB_AI_PENDING_PASTE_KEY]);
  const map =
    stored?.[SESSION_WEB_AI_PENDING_PASTE_KEY] &&
    typeof stored[SESSION_WEB_AI_PENDING_PASTE_KEY] === "object"
      ? { ...stored[SESSION_WEB_AI_PENDING_PASTE_KEY] }
      : {};

  for (const [key, item] of Object.entries(map)) {
    if (!item || typeof item.expiresAt !== "number" || nowMs >= item.expiresAt) {
      delete map[key];
    }
  }

  const entry = {
    tabId,
    provider:
      typeof pendingPaste?.provider === "string"
        ? pendingPaste.provider.trim().toLowerCase()
        : null,
    prompt: typeof pendingPaste?.prompt === "string" ? pendingPaste.prompt : "",
    createdAt: nowMs,
    expiresAt: nowMs + WEB_AI_PENDING_PASTE_TTL_MS,
  };
  map[String(tabId)] = entry;

  await api.storage.session.set({ [SESSION_WEB_AI_PENDING_PASTE_KEY]: map });
  return entry;
}

export async function getPendingWebAiPaste(
  chromeApi,
  tabId,
  now = () => new Date()
) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session || typeof tabId !== "number") return null;
  await ensureTrustedSessionAccessLevel(api);

  const nowMs = now().getTime();
  const stored = await api.storage.session.get([SESSION_WEB_AI_PENDING_PASTE_KEY]);
  const map = stored?.[SESSION_WEB_AI_PENDING_PASTE_KEY];
  if (!map || typeof map !== "object") return null;

  const entry = map[String(tabId)];
  if (!entry || typeof entry !== "object") return null;
  if (typeof entry.expiresAt !== "number" || nowMs >= entry.expiresAt) {
    await clearPendingWebAiPaste(api, tabId);
    return null;
  }
  return entry;
}

export async function clearPendingWebAiPaste(chromeApi, tabId) {
  const api = getChromeApi(chromeApi);
  if (!api.storage.session || typeof tabId !== "number") return;
  await ensureTrustedSessionAccessLevel(api);

  const stored = await api.storage.session.get([SESSION_WEB_AI_PENDING_PASTE_KEY]);
  const map = stored?.[SESSION_WEB_AI_PENDING_PASTE_KEY];
  if (!map || typeof map !== "object" || !(String(tabId) in map)) return;

  const next = { ...map };
  delete next[String(tabId)];
  await api.storage.session.set({ [SESSION_WEB_AI_PENDING_PASTE_KEY]: next });
}

export async function disconnectAndWipe(chromeApi) {
  const api = getChromeApi(chromeApi);
  await clearSessionRam(api);
  await api.storage.local.remove([
    "extensionToken",
    "tokenPrefix",
    "tokenLabel",
    "maskedEmail",
    "activeResumeTitle",
    "hasByokKey",
    "hasVerifiedCareerMemory",
  ]);
}
