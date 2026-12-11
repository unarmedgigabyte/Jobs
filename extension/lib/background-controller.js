/**
 * FlowFRU Browser Extension — Background Service Worker Controller
 *
 * Pure testable message router handling privacy consent, 1-click /profile
 * token handoff, manual connection, Disconnect & Wipe RAM, on-demand
 * Job Posting clipping, RAM-cached Candidate Profile, and zero-cache EEO.
 */

import {
  attemptSilentAutoConnect,
  clipJobToFlowFru,
  connectWithToken,
  draftOpenEndedAnswer,
  fetchActiveResumePdf,
  fetchEeoResponseInFlight,
  getCandidateProfileWithSessionCache,
  importWebAiCapture,
  learnOpenEndedAnswer,
  verifyExtensionHealth,
} from "./api-client.js";
import {
  clearPendingConnectHandoffSession,
  disconnectAndWipe,
  ensureTrustedSessionAccessLevel,
  getConnectionConfig,
  getConsentState,
  getPendingConnectHandoffSession,
  normalizeAppBaseUrl,
  saveConnectionConfig,
  saveConsentState,
  savePendingConnectHandoffSession,
  setEeoAutofillOptIn,
} from "./storage.js";

function extractOrigin(url) {
  if (typeof url !== "string" || !url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function isAllowedConnectPath(url) {
  if (typeof url !== "string" || !url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.pathname === "/profile" ||
      parsed.pathname.startsWith("/profile/") ||
      parsed.pathname === "/settings" ||
      parsed.pathname.startsWith("/settings/")
    );
  } catch {
    return false;
  }
}

/**
 * @param {{ chromeApi?: any, fetchImpl?: any, now?: () => Date }} [options]
 */
export function createBackgroundController(options = {}) {
  const { chromeApi, fetchImpl, now = () => new Date() } = options;
  const deps = { chromeApi, fetchImpl, now };
  let suppressAutoConnect = false;

  async function detectOpenFlowFruOrigin() {
    if (!chromeApi?.tabs?.query) return null;
    try {
      const tabs = await chromeApi.tabs.query({});
      for (const tab of tabs || []) {
        const origin = extractOrigin(tab?.url || "");
        if (!origin) continue;
        if (
          origin === "http://localhost:3000" ||
          origin === "http://127.0.0.1:3000" ||
          origin === "https://flowfru.com" ||
          /^https:\/\/[a-z0-9-]+\.flowfru\.com$/i.test(origin)
        ) {
          return origin;
        }
      }
    } catch {
      // Ignore tab query errors
    }
    return null;
  }

  async function buildStatusResponse() {
    const [consent, config, pendingHandoff] = await Promise.all([
      getConsentState(chromeApi),
      getConnectionConfig(chromeApi),
      getPendingConnectHandoffSession(chromeApi),
    ]);

    return {
      ok: true,
      consent,
      connected: Boolean(config.extensionToken),
      appBaseUrl: config.appBaseUrl,
      maskedEmail: config.maskedEmail,
      activeResumeTitle: config.activeResumeTitle,
      tokenPrefix: config.tokenPrefix,
      tokenLabel: config.tokenLabel,
      hasByokKey: config.hasByokKey,
      hasVerifiedCareerMemory: config.hasVerifiedCareerMemory,
      hasPendingHandoff: Boolean(pendingHandoff?.token),
      pendingHandoffBaseUrl: pendingHandoff?.appBaseUrl ?? null,
    };
  }

  async function handleMessage(message, sender = {}) {
    await ensureTrustedSessionAccessLevel(chromeApi);

    const type = message?.type;
    const payload = message?.payload ?? {};

    switch (type) {
      case "GET_STATUS": {
        const [consent, config, pendingHandoff] = await Promise.all([
          getConsentState(chromeApi),
          getConnectionConfig(chromeApi),
          getPendingConnectHandoffSession(chromeApi),
        ]);

        if (consent.consentAccepted) {
          if (config.extensionToken) {
            const health = await verifyExtensionHealth(deps, {
              appBaseUrl: config.appBaseUrl,
              token: config.extensionToken,
            });
            if (!health.ok && health.code === "UNAUTHORIZED") {
              await disconnectAndWipe(chromeApi);
            } else if (health.ok && health.health) {
              await saveConnectionConfig(chromeApi, {
                hasByokKey: health.health.hasByokKey,
                hasVerifiedCareerMemory: health.health.hasVerifiedCareerMemory,
                activeResumeTitle: health.health.activeResumeTitle,
                maskedEmail: health.health.maskedEmail,
              });
            }
          } else if (!suppressAutoConnect && !pendingHandoff?.token) {
            const detectedOrigin =
              payload.appBaseUrl || (await detectOpenFlowFruOrigin()) || config.appBaseUrl;
            await attemptSilentAutoConnect(deps, { appBaseUrl: detectedOrigin });
          }
        }
        return buildStatusResponse();
      }

      case "AUTO_CONNECT": {
        suppressAutoConnect = false;
        const config = await getConnectionConfig(chromeApi);
        const detectedOrigin =
          payload.appBaseUrl || (await detectOpenFlowFruOrigin()) || config.appBaseUrl;
        const result = await attemptSilentAutoConnect(deps, {
          appBaseUrl: detectedOrigin,
        });
        const status = await buildStatusResponse();
        return { ...status, autoConnectResult: result };
      }

      case "SAVE_CONSENT": {
        suppressAutoConnect = false;
        const consent = await saveConsentState(chromeApi, {
          consentAccepted: payload.consentAccepted === true,
          eeoAutofillOptIn: payload.eeoAutofillOptIn === true,
          now,
        });

        // If user clicked 1-click "Connect Extension" on /profile prior to
        // completing first-open consent, finalize that staged handoff now.
        let connectResult = null;
        if (consent.consentAccepted) {
          const pending = await getPendingConnectHandoffSession(chromeApi);
          if (pending?.token) {
            connectResult = await connectWithToken(deps, {
              appBaseUrl: pending.appBaseUrl,
              token: pending.token,
            });
            await clearPendingConnectHandoffSession(chromeApi);
          }
        }

        const status = await buildStatusResponse();
        return {
          ...status,
          consent,
          handoffResult: connectResult,
        };
      }

      case "UPDATE_EEO_OPT_IN": {
        const consent = await setEeoAutofillOptIn(
          chromeApi,
          payload.eeoAutofillOptIn === true
        );
        return { ok: true, consent };
      }

      case "CONNECT_TOKEN": {
        suppressAutoConnect = false;
        const result = await connectWithToken(deps, {
          appBaseUrl: payload.appBaseUrl,
          token: payload.token,
        });
        if (!result.ok) return result;
        const status = await buildStatusResponse();
        return { ...status, health: result.health };
      }

      case "CONNECT_HANDOFF": {
        suppressAutoConnect = false;
        const token = typeof payload.token === "string" ? payload.token.trim() : "";
        if (!token || !token.startsWith("ffru_ext_")) {
          return {
            ok: false,
            code: "INVALID_TOKEN",
            error: "Invalid FlowFRU Extension Token.",
          };
        }

        const senderUrl = sender?.url || sender?.tab?.url || "";
        const senderOrigin = extractOrigin(senderUrl);
        const requestedBaseUrl = normalizeAppBaseUrl(
          payload.appBaseUrl || senderOrigin || ""
        );
        const requestedOrigin = extractOrigin(requestedBaseUrl);

        if (
          !senderOrigin ||
          !requestedOrigin ||
          senderOrigin !== requestedOrigin ||
          !isAllowedConnectPath(senderUrl)
        ) {
          return {
            ok: false,
            code: "ORIGIN_MISMATCH",
            error: "1-click connection handoff is only accepted from FlowFRU /profile or /settings.",
          };
        }

        const consent = await getConsentState(chromeApi);
        if (!consent.consentAccepted) {
          await savePendingConnectHandoffSession(chromeApi, {
            token,
            appBaseUrl: requestedOrigin,
            tokenPrefix: payload.tokenPrefix,
            label: payload.label,
          });
          return {
            ok: false,
            code: "CONSENT_REQUIRED",
            pendingConsent: true,
            ack: false,
            error:
              "Open the FlowFRU Browser Extension popup to review and accept privacy consent before connecting.",
          };
        }

        const result = await connectWithToken(deps, {
          appBaseUrl: requestedOrigin,
          token,
        });
        if (!result.ok) return { ...result, ack: false };

        return {
          ok: true,
          connected: true,
          ack: true,
          health: result.health,
        };
      }

      case "VERIFY_HEALTH":
        return verifyExtensionHealth(deps, {
          appBaseUrl: payload.appBaseUrl,
          token: payload.token,
        });

      case "DISCONNECT_AND_WIPE": {
        suppressAutoConnect = true;
        await disconnectAndWipe(chromeApi);
        const status = await buildStatusResponse();
        return { ...status, wiped: true };
      }

      case "CLIP_JOB":
        return clipJobToFlowFru(deps, payload);

      case "GET_PROFILE_CACHED":
        return getCandidateProfileWithSessionCache(deps, {
          forceRefresh: payload.forceRefresh === true,
        });

      case "FETCH_EEO_IN_FLIGHT":
        return fetchEeoResponseInFlight(deps);

      case "FETCH_ACTIVE_RESUME_PDF":
        return fetchActiveResumePdf(deps, payload);

      case "DRAFT_OPEN_ENDED_ANSWER":
        return draftOpenEndedAnswer(deps, payload);

      case "LEARN_OPEN_ENDED_ANSWER":
        return learnOpenEndedAnswer(deps, payload);

      case "IMPORT_WEB_AI_CAPTURE":
        return importWebAiCapture(deps, payload);

      default:
        return {
          ok: false,
          code: "UNKNOWN_MESSAGE",
          error: `Unsupported extension message type: ${String(type)}`,
        };
    }
  }

  return {
    handleMessage,
    buildStatusResponse,
  };
}
