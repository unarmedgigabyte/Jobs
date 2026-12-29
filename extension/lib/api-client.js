/**
 * FlowFRU Browser Extension — Authenticated API Client (ADR-0007)
 *
 * Enforces:
 *  - First-open privacy consent gate before any token use or API call.
 *  - Non-PII connection metadata only in chrome.storage.local.
 *  - Non-EEO Candidate Profile cached in RAM-only chrome.storage.session (15-min TTL).
 *  - EEO Responses fetched zero-cache in-flight only when explicitly opted in.
 *  - Zero PII, EEO, or token logging.
 */

import {
  cacheCandidateProfileSession,
  getCachedCandidateProfileSession,
  getConnectionConfig,
  getConsentState,
  normalizeAppBaseUrl,
  saveConnectionConfig,
} from "./storage.js";

function resolveFetch(fetchImpl) {
  const fn = fetchImpl ?? (typeof globalThis !== "undefined" ? globalThis.fetch : null);
  if (typeof fn !== "function") {
    throw new Error("fetch implementation is unavailable.");
  }
  return fn;
}

async function parseJsonSafe(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function requireConsent(chromeApi) {
  const consent = await getConsentState(chromeApi);
  if (!consent.consentAccepted) {
    return {
      ok: false,
      code: "CONSENT_REQUIRED",
      error: "Complete the first-open privacy consent screen before using FlowFRU.",
    };
  }
  return { ok: true, consent };
}

async function requireConnection(chromeApi) {
  const consentCheck = await requireConsent(chromeApi);
  if (!consentCheck.ok) return consentCheck;

  const config = await getConnectionConfig(chromeApi);
  if (!config.extensionToken) {
    return {
      ok: false,
      code: "NOT_CONNECTED",
      error: "Connect your FlowFRU account from /profile or paste an Extension Token first.",
    };
  }

  return { ok: true, consent: consentCheck.consent, config };
}

async function requestExtensionApi(
  { fetchImpl },
  { appBaseUrl, token, path, method = "GET", body }
) {
  const fetchFn = resolveFetch(fetchImpl);
  const baseUrl = normalizeAppBaseUrl(appBaseUrl);
  const headers = {
    Authorization: `Bearer ${token}`,
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let response;
  try {
    response = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers,
      cache: "no-store",
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      code: "NETWORK_ERROR",
      error: `Could not reach FlowFRU at ${baseUrl}. Check that the server is running and the URL is correct.`,
    };
  }

  const data = await parseJsonSafe(response);
  if (!response.ok) {
    const serverMessage =
      data && typeof data.error === "string"
        ? data.error
        : `FlowFRU returned HTTP ${response.status}.`;
    return {
      ok: false,
      status: response.status,
      code: response.status === 401 ? "UNAUTHORIZED" : "HTTP_ERROR",
      error: serverMessage,
      data,
    };
  }

  return {
    ok: true,
    status: response.status,
    data,
  };
}

export async function verifyExtensionHealth(
  deps,
  { appBaseUrl, token } = {}
) {
  const consentCheck = await requireConsent(deps.chromeApi);
  if (!consentCheck.ok) return consentCheck;

  const stored = await getConnectionConfig(deps.chromeApi);
  const effectiveBaseUrl = normalizeAppBaseUrl(appBaseUrl || stored.appBaseUrl);
  const effectiveToken =
    typeof token === "string" && token.trim()
      ? token.trim()
      : stored.extensionToken;

  if (!effectiveToken) {
    return {
      ok: false,
      code: "NOT_CONNECTED",
      error: "Enter a FlowFRU Extension Token to verify connection.",
    };
  }

  const res = await requestExtensionApi(deps, {
    appBaseUrl: effectiveBaseUrl,
    token: effectiveToken,
    path: "/api/extension/health",
    method: "GET",
  });

  if (!res.ok) return res;
  if (!res.data || res.data.connected !== true) {
    return {
      ok: false,
      code: "INVALID_RESPONSE",
      error: "Unexpected health response from FlowFRU.",
    };
  }

  return {
    ok: true,
    appBaseUrl: effectiveBaseUrl,
    health: {
      connected: true,
      maskedEmail:
        typeof res.data.maskedEmail === "string" ? res.data.maskedEmail : null,
      activeResumeTitle:
        typeof res.data.activeResumeTitle === "string"
          ? res.data.activeResumeTitle
          : null,
      tokenLabel:
        typeof res.data.tokenLabel === "string" ? res.data.tokenLabel : null,
      tokenPrefix:
        typeof res.data.tokenPrefix === "string" ? res.data.tokenPrefix : null,
      hasByokKey: res.data.hasByokKey === true,
      hasVerifiedCareerMemory: res.data.hasVerifiedCareerMemory === true,
    },
  };
}

export async function connectWithToken(deps, { appBaseUrl, token }) {
  const trimmedToken = typeof token === "string" ? token.trim() : "";
  if (!trimmedToken) {
    return {
      ok: false,
      code: "INVALID_TOKEN",
      error: "Extension Token is required.",
    };
  }

  const verified = await verifyExtensionHealth(deps, {
    appBaseUrl,
    token: trimmedToken,
  });
  if (!verified.ok) return verified;

  await saveConnectionConfig(deps.chromeApi, {
    appBaseUrl: verified.appBaseUrl,
    extensionToken: trimmedToken,
    tokenPrefix: verified.health.tokenPrefix,
    tokenLabel: verified.health.tokenLabel,
    maskedEmail: verified.health.maskedEmail,
    activeResumeTitle: verified.health.activeResumeTitle,
    hasByokKey: verified.health.hasByokKey,
    hasVerifiedCareerMemory: verified.health.hasVerifiedCareerMemory,
  });

  return {
    ok: true,
    appBaseUrl: verified.appBaseUrl,
    health: verified.health,
  };
}

export async function attemptSilentAutoConnect(deps, { appBaseUrl } = {}) {
  const consentCheck = await requireConsent(deps.chromeApi);
  if (!consentCheck.ok) return consentCheck;

  const stored = await getConnectionConfig(deps.chromeApi);
  const effectiveBaseUrl = normalizeAppBaseUrl(appBaseUrl || stored.appBaseUrl);

  let fetchFn;
  try {
    fetchFn = resolveFetch(deps.fetchImpl);
  } catch {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      error: "fetch implementation is unavailable.",
    };
  }

  let response;
  try {
    response = await fetchFn(`${effectiveBaseUrl}/api/extension/auto-connect`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
    });
  } catch {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      error: `Could not reach FlowFRU at ${effectiveBaseUrl}.`,
    };
  }

  const data = await parseJsonSafe(response);
  if (!response.ok || !data || data.connected !== true || !data.token) {
    return {
      ok: false,
      status: response.status,
      code: response.status === 401 ? "NOT_SIGNED_IN" : "AUTO_CONNECT_FAILED",
      error:
        (data && typeof data.error === "string" && data.error) ||
        "Not signed in to FlowFRU.",
    };
  }

  const connected = await connectWithToken(deps, {
    appBaseUrl: effectiveBaseUrl,
    token: data.token,
  });
  if (!connected.ok) return connected;

  return {
    ok: true,
    autoConnected: true,
    appBaseUrl: connected.appBaseUrl,
    health: connected.health,
  };
}

export async function clipJobToFlowFru(deps, jobPayload) {
  const conn = await requireConnection(deps.chromeApi);
  if (!conn.ok) return conn;

  const payload = {
    title: typeof jobPayload?.title === "string" ? jobPayload.title.trim() : "",
    company:
      typeof jobPayload?.company === "string" ? jobPayload.company.trim() : "",
    location:
      typeof jobPayload?.location === "string" ? jobPayload.location.trim() : "",
    postedAt:
      typeof jobPayload?.postedAt === "string" ? jobPayload.postedAt.trim() : "",
    url: typeof jobPayload?.url === "string" ? jobPayload.url.trim() : "",
    description:
      typeof jobPayload?.description === "string"
        ? jobPayload.description.trim()
        : "",
    ...(typeof jobPayload?.descriptionHtml === "string" &&
    jobPayload.descriptionHtml.trim()
      ? { descriptionHtml: jobPayload.descriptionHtml.trim() }
      : {}),
    source:
      typeof jobPayload?.source === "string" && jobPayload.source.trim()
        ? jobPayload.source.trim()
        : "extension",
  };

  const res = await requestExtensionApi(deps, {
    appBaseUrl: conn.config.appBaseUrl,
    token: conn.config.extensionToken,
    path: "/api/extension/clip-job",
    method: "POST",
    body: payload,
  });

  if (!res.ok) return res;

  const jobId = typeof res.data?.jobId === "string" ? res.data.jobId : "";
  const status = res.data?.status === "duplicate" ? "duplicate" : "created";
  const fallbackDashboardUrl = jobId
    ? `${conn.config.appBaseUrl}/dashboard?jobId=${encodeURIComponent(jobId)}`
    : `${conn.config.appBaseUrl}/dashboard`;
  const dashboardUrl =
    typeof res.data?.dashboardUrl === "string" && res.data.dashboardUrl
      ? res.data.dashboardUrl
      : fallbackDashboardUrl;

  return {
    ok: true,
    status,
    jobId,
    dashboardUrl,
    job: res.data?.job ?? null,
  };
}

export async function getCandidateProfileWithSessionCache(
  deps,
  { forceRefresh = false } = {}
) {
  const conn = await requireConnection(deps.chromeApi);
  if (!conn.ok) return conn;

  const now = deps.now ?? (() => new Date());

  if (!forceRefresh) {
    const cached = await getCachedCandidateProfileSession(deps.chromeApi, now);
    if (cached) {
      return {
        ok: true,
        fromCache: true,
        data: cached,
      };
    }
  }

  const res = await requestExtensionApi(deps, {
    appBaseUrl: conn.config.appBaseUrl,
    token: conn.config.extensionToken,
    path: "/api/extension/profile",
    method: "GET",
  });

  if (!res.ok) return res;

  const safePayload = {
    profile: res.data?.profile ?? null,
    activeResume: res.data?.activeResume ?? null,
  };

  await cacheCandidateProfileSession(deps.chromeApi, safePayload, now);

  return {
    ok: true,
    fromCache: false,
    data: safePayload,
  };
}

/**
 * Fetches decrypted EEO Response strictly in-flight for a single autofill pass.
 * ADR-0007 invariant: NEVER writes EEO Responses to chrome.storage.local or
 * chrome.storage.session. Blocked whenever eeoAutofillOptIn is false.
 */
export async function fetchEeoResponseInFlight(deps) {
  const conn = await requireConnection(deps.chromeApi);
  if (!conn.ok) return conn;

  if (conn.consent.eeoAutofillOptIn !== true) {
    return {
      ok: false,
      code: "EEO_OPT_OUT",
      error:
        "EEO Response autofill is OFF. Enable opt-in inside the FlowFRU extension Privacy settings to use it.",
    };
  }

  const res = await requestExtensionApi(deps, {
    appBaseUrl: conn.config.appBaseUrl,
    token: conn.config.extensionToken,
    path: "/api/extension/eeo",
    method: "GET",
  });

  if (!res.ok) return res;

  return {
    ok: true,
    cached: false,
    eeo: res.data?.eeo ?? {
      gender: "",
      raceEthnicity: "",
      veteranStatus: "",
      disabilityStatus: "",
    },
  };
}

function parseContentDispositionFilename(headerValue) {
  if (typeof headerValue !== "string" || !headerValue) return "Resume.pdf";
  const utf8Match = headerValue.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match && utf8Match[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      // Fall through to quoted filename
    }
  }
  const plainMatch = headerValue.match(/filename\s*=\s*"([^"]+)"/i) ||
    headerValue.match(/filename\s*=\s*([^;]+)/i);
  if (plainMatch && plainMatch[1]) {
    return plainMatch[1].trim().replace(/^["']|["']$/g, "");
  }
  return "Resume.pdf";
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

/**
 * Streams the candidate's Active Resume ATS Vector PDF bytes + configured
 * filename from GET /api/extension/active-resume.pdf without writing to disk.
 */
export async function fetchActiveResumePdf(
  deps,
  { company = "", jobTitle = "" } = {}
) {
  const conn = await requireConnection(deps.chromeApi);
  if (!conn.ok) return conn;

  const fetchFn = resolveFetch(deps.fetchImpl);
  const baseUrl = normalizeAppBaseUrl(conn.config.appBaseUrl);
  const params = new URLSearchParams();
  if (typeof company === "string" && company.trim()) {
    params.set("company", company.trim());
  }
  if (typeof jobTitle === "string" && jobTitle.trim()) {
    params.set("jobTitle", jobTitle.trim());
  }
  const query = params.toString();
  const url = `${baseUrl}/api/extension/active-resume.pdf${query ? `?${query}` : ""}`;

  let response;
  try {
    response = await fetchFn(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${conn.config.extensionToken}`,
      },
      cache: "no-store",
    });
  } catch {
    return {
      ok: false,
      status: 0,
      code: "NETWORK_ERROR",
      error: `Could not reach FlowFRU at ${baseUrl} to download your Active ATS Vector PDF.`,
    };
  }

  if (!response.ok) {
    const errData = await parseJsonSafe(response);
    return {
      ok: false,
      status: response.status,
      code: response.status === 401 ? "UNAUTHORIZED" : "HTTP_ERROR",
      error:
        (errData && typeof errData.error === "string" && errData.error) ||
        `Unable to fetch Active ATS Vector PDF (HTTP ${response.status}).`,
    };
  }

  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const filename = parseContentDispositionFilename(
    response.headers.get("content-disposition")
  );

  return {
    ok: true,
    filename,
    base64Bytes: bytesToBase64(bytes),
    byteLength: bytes.byteLength,
    resumeId: response.headers.get("x-resume-id") || null,
    resumeName: response.headers.get("x-resume-name") || null,
  };
}

/**
 * Drafts or iteratively refines an open-ended ATS application answer on the
 * FlowFRU server using verified Career Memory + server-encrypted BYOK Key.
 */
export async function draftOpenEndedAnswer(deps, params = {}) {
  const conn = await requireConnection(deps.chromeApi);
  if (!conn.ok) return conn;

  const question = typeof params.question === "string" ? params.question.trim() : "";
  if (!question) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "Question text is required to draft an answer.",
    };
  }

  const instruction =
    typeof params.refinementInstruction === "string" && params.refinementInstruction.trim()
      ? params.refinementInstruction.trim()
      : typeof params.userInstruction === "string" && params.userInstruction.trim()
        ? params.userInstruction.trim()
        : "";

  const body = {
    question,
    ...(typeof params.jobTitle === "string" && params.jobTitle.trim()
      ? { jobTitle: params.jobTitle.trim() }
      : {}),
    ...(typeof params.company === "string" && params.company.trim()
      ? { company: params.company.trim() }
      : {}),
    ...(typeof params.jobDescription === "string" && params.jobDescription.trim()
      ? { jobDescription: params.jobDescription.trim() }
      : {}),
    ...(typeof params.previousDraft === "string" && params.previousDraft.trim()
      ? { previousDraft: params.previousDraft.trim() }
      : {}),
    ...(instruction ? { refinementInstruction: instruction } : {}),
    ...(typeof params.maxLength === "number" && params.maxLength > 0
      ? { maxLength: params.maxLength }
      : {}),
    ...(typeof params.wordLimit === "number" && params.wordLimit > 0
      ? { wordLimit: params.wordLimit }
      : {}),
  };

  const res = await requestExtensionApi(deps, {
    appBaseUrl: conn.config.appBaseUrl,
    token: conn.config.extensionToken,
    path: "/api/extension/draft-answer",
    method: "POST",
    body,
  });

  if (!res.ok) return res;

  return {
    ok: true,
    draft: typeof res.data?.draft === "string" ? res.data.draft : "",
    provider: typeof res.data?.provider === "string" ? res.data.provider : null,
    model: typeof res.data?.model === "string" ? res.data.model : null,
    usage: res.data?.usage ?? null,
    groundedMemories: Array.isArray(res.data?.groundedMemories)
      ? res.data.groundedMemories
      : [],
  };
}

/**
 * Persists a candidate-finalized open-ended ATS answer into FlowFRU Career Memory
 * (`kind: "reusable_answer"`, `provenance: "autofill_learned"`, `status: "verified"`).
 */
export async function learnOpenEndedAnswer(deps, params = {}) {
  const conn = await requireConnection(deps.chromeApi);
  if (!conn.ok) return conn;

  const questionPrompt =
    typeof params.questionPrompt === "string" && params.questionPrompt.trim()
      ? params.questionPrompt.trim()
      : typeof params.question === "string" && params.question.trim()
        ? params.question.trim()
        : "";
  const answer = typeof params.answer === "string" ? params.answer.trim() : "";

  if (!questionPrompt || !answer) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "Both question prompt and finalized answer are required to save to Career Memory.",
    };
  }

  const res = await requestExtensionApi(deps, {
    appBaseUrl: conn.config.appBaseUrl,
    token: conn.config.extensionToken,
    path: "/api/extension/learn-answer",
    method: "POST",
    body: {
      questionPrompt,
      answer,
      ...(Array.isArray(params.skills) ? { skills: params.skills } : {}),
    },
  });

  if (!res.ok) return res;

  return {
    ok: true,
    memory: res.data?.memory ?? null,
  };
}

/**
 * Sends an explicit user-captured Web AI payload (`newCareerMemories[]` and/or
 * `tailoredResume`) from gemini.google.com, chatgpt.com, or claude.ai to
 * FlowFRU's authenticated import endpoint for review. Never writes to local
 * storage and never mutates Resume Profiles from the extension.
 */
export async function importWebAiCapture(deps, params = {}) {
  const conn = await requireConnection(deps.chromeApi);
  if (!conn.ok) return conn;

  const hasRaw =
    typeof params.rawOutput === "string" && params.rawOutput.trim().length > 0;
  const hasStructured =
    Array.isArray(params.newCareerMemories) ||
    (params.tailoredResume && typeof params.tailoredResume === "object");

  if (!hasRaw && !hasStructured) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error: "No Web AI JSON output was captured from the active tab.",
    };
  }

  const body = {
    ...(hasRaw ? { rawOutput: params.rawOutput.trim() } : {}),
    ...(Array.isArray(params.newCareerMemories)
      ? { newCareerMemories: params.newCareerMemories }
      : {}),
    ...(params.tailoredResume && typeof params.tailoredResume === "object"
      ? { tailoredResume: params.tailoredResume }
      : {}),
    ...(typeof params.assistantReply === "string" && params.assistantReply.trim()
      ? { assistantReply: params.assistantReply.trim() }
      : {}),
    ...(typeof params.sourceProvider === "string" && params.sourceProvider.trim()
      ? { sourceProvider: params.sourceProvider.trim().toLowerCase() }
      : {}),
    ...(typeof params.sourceUrl === "string" && params.sourceUrl.trim()
      ? { sourceUrl: params.sourceUrl.trim() }
      : {}),
    saveMemories: params.saveMemories !== false,
  };

  const res = await requestExtensionApi(deps, {
    appBaseUrl: conn.config.appBaseUrl,
    token: conn.config.extensionToken,
    path: "/api/extension/web-ai-import",
    method: "POST",
    body,
  });

  if (!res.ok) return res;

  const savedMemories = Array.isArray(res.data?.savedMemories)
    ? res.data.savedMemories
    : [];
  const reviewUrl =
    typeof res.data?.reviewUrl === "string" && res.data.reviewUrl
      ? res.data.reviewUrl
      : `${conn.config.appBaseUrl}/memory`;

  return {
    ok: true,
    sourceProvider: res.data?.sourceProvider ?? null,
    memoryCount:
      typeof res.data?.memoryCount === "number"
        ? res.data.memoryCount
        : savedMemories.length,
    savedMemories,
    tailoredResume: res.data?.tailoredResume ?? null,
    tailoredMarkdown: res.data?.tailoredMarkdown ?? null,
    resumeChanges: Array.isArray(res.data?.resumeChanges)
      ? res.data.resumeChanges
      : [],
    assistantReply: res.data?.assistantReply ?? null,
    warnings: Array.isArray(res.data?.warnings) ? res.data.warnings : [],
    lockedFieldViolations: Array.isArray(res.data?.lockedFieldViolations)
      ? res.data.lockedFieldViolations
      : [],
    reviewUrl,
  };
}

/**
 * Uploads an explicit user-triggered Web AI closing JSON block (`tailoredResume`
 * + optional `newCareerMemories`) to FlowFRU's pending tailored CV endpoint
 * (`POST /api/extension/pending-tailored-cv`) under ADR-0009.
 * Never writes resume/memory data to local storage and never mutates Resume Profiles
 * directly — FlowFRU surfaces a 1-click Yes/No confirmation prompt upon return.
 */
export async function uploadPendingTailoredCv(deps, params = {}) {
  const conn = await requireConnection(deps.chromeApi);
  if (!conn.ok) return conn;

  const hasRaw =
    typeof params.rawOutput === "string" && params.rawOutput.trim().length > 0;
  const hasResumeObj =
    params.tailoredResume &&
    typeof params.tailoredResume === "object" &&
    !Array.isArray(params.tailoredResume);

  if (!hasRaw && !hasResumeObj) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      error:
        "No valid closing JSON block containing tailoredResume was found in the active Web AI response yet.",
    };
  }

  const rawJob =
    params.job && typeof params.job === "object" && !Array.isArray(params.job)
      ? params.job
      : null;

  const selectedKeywords = Array.isArray(params.selectedKeywords)
    ? params.selectedKeywords
        .filter((k) => typeof k === "string" && k.trim())
        .map((k) => k.trim().slice(0, 80))
        .slice(0, 60)
    : [];

  const body = {
    ...(hasRaw ? { rawOutput: params.rawOutput.trim() } : {}),
    ...(hasResumeObj ? { tailoredResume: params.tailoredResume } : {}),
    ...(Array.isArray(params.newCareerMemories)
      ? { newCareerMemories: params.newCareerMemories }
      : {}),
    ...(typeof params.assistantReply === "string" && params.assistantReply.trim()
      ? { assistantReply: params.assistantReply.trim() }
      : {}),
    ...(typeof params.sourceProvider === "string" && params.sourceProvider.trim()
      ? { sourceProvider: params.sourceProvider.trim().toLowerCase() }
      : {}),
    ...(typeof params.baseProfileId === "string" && params.baseProfileId.trim()
      ? { baseProfileId: params.baseProfileId.trim() }
      : {}),
    ...(selectedKeywords.length > 0 ? { selectedKeywords } : {}),
    ...(rawJob ? { job: rawJob } : {}),
    ...(typeof params.name === "string" && params.name.trim()
      ? { name: params.name.trim() }
      : {}),
  };

  const res = await requestExtensionApi(deps, {
    appBaseUrl: conn.config.appBaseUrl,
    token: conn.config.extensionToken,
    path: "/api/extension/pending-tailored-cv",
    method: "POST",
    body,
  });

  if (!res.ok) {
    if (
      res.status === 409 &&
      res.data?.code === "RESUME_PROFILE_LIMIT_REACHED"
    ) {
      return {
        ok: true,
        saved: false,
        needsSlotSelection: true,
        code: "RESUME_PROFILE_LIMIT_REACHED",
        message:
          typeof res.data?.message === "string" && res.data.message.trim()
            ? res.data.message.trim()
            : "All 5 Resume Profile slots are full. Choose which CV slot to replace in FlowFRU.",
        maxProfiles:
          typeof res.data?.maxProfiles === "number" ? res.data.maxProfiles : 5,
        profiles: Array.isArray(res.data?.profiles) ? res.data.profiles : [],
        activeProfileId: res.data?.activeProfileId ?? null,
        pending: res.data?.pending ?? null,
        memoryCount:
          typeof res.data?.memoryCount === "number"
            ? res.data.memoryCount
            : Array.isArray(res.data?.pending?.newCareerMemories)
              ? res.data.pending.newCareerMemories.length
              : 0,
        warnings: Array.isArray(res.data?.warnings) ? res.data.warnings : [],
        lockedFieldViolations: Array.isArray(res.data?.lockedFieldViolations)
          ? res.data.lockedFieldViolations
          : [],
        reviewUrl:
          typeof res.data?.reviewUrl === "string" && res.data.reviewUrl
            ? res.data.reviewUrl
            : `${conn.config.appBaseUrl}/dashboard`,
        appBaseUrl: conn.config.appBaseUrl,
      };
    }
    return res;
  }

  return {
    ok: true,
    saved: res.data?.saved !== false,
    needsSlotSelection: Boolean(res.data?.needsSlotSelection),
    message:
      typeof res.data?.message === "string" && res.data.message.trim()
        ? res.data.message.trim()
        : "Tailored CV saved",
    savedProfile: res.data?.savedProfile ?? null,
    profiles: Array.isArray(res.data?.profiles) ? res.data.profiles : [],
    activeProfileId: res.data?.activeProfileId ?? null,
    profileSynced: Boolean(res.data?.profileSynced),
    savedMemories: Array.isArray(res.data?.savedMemories)
      ? res.data.savedMemories
      : [],
    pending: res.data?.pending ?? null,
    memoryCount:
      typeof res.data?.memoryCount === "number"
        ? res.data.memoryCount
        : Array.isArray(res.data?.savedMemories)
          ? res.data.savedMemories.length
          : 0,
    resumeChanges: Array.isArray(res.data?.resumeChanges)
      ? res.data.resumeChanges
      : [],
    warnings: Array.isArray(res.data?.warnings) ? res.data.warnings : [],
    lockedFieldViolations: Array.isArray(res.data?.lockedFieldViolations)
      ? res.data.lockedFieldViolations
      : [],
    reviewUrl:
      typeof res.data?.reviewUrl === "string" && res.data.reviewUrl
        ? res.data.reviewUrl
        : `${conn.config.appBaseUrl}/cv-customizer?review=tailored`,
    appBaseUrl: conn.config.appBaseUrl,
  };
}
